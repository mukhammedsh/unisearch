import { addFooterProductLinks, loadGlobalLayout, renderErrorScreen } from "./components.js";
import { wakeBackend } from "./components/backend-wake.js";
import { syncBottomNav } from "./components/bottom-nav.js";
import { classifyError, initNetworkStatusMonitor } from "./components/network-status.js";
import { API_BASE, aiName, bindImageFallbacks, initTheme, ensureExamConfig, ensureLanguageConfig, ensureCityDatabase, initGlobalApiLoadingIndicator, frontendStaticAsset, prefersReducedMotion } from "./utils.js";
import { applyTranslations, ensureNamespaces, getCurrentLanguage, initI18n, namespacesForPage } from "./i18n.js";
import { hydrateHeroIcons } from "./icons.js";
import { initUniversityTranslations } from "./university-translations.js";
import { applyRouteLinks, extractUniversityIdFromLocation, isAboutPath, isComparePath, isGuidePath, isPrivacyPath, isProfilePath, isTermsPath, isUniversitiesListPath, isUniversityDetailPath, resolveAppBasePath, resolveAppBaseUrl, routeGuide } from "./routes.js";
import { safeParseUrl } from "./utils/runtime.js";
import { safeSessionStorage } from "./utils/safe-storage.js";
import {
  hasStaticReviewedAdmissions,
  hasStaticSnapshotAssets,
  isStaticSnapshotReady,
  loadStaticAdmissionsTranslations,
  loadStaticSnapshotManifest,
  loadStaticStudyOptions,
  loadStaticUniversityDetail,
} from "./utils/static-snapshot.js";
import { ensureAdmissionsMembership } from "./utils/admissions-membership.js";
import { startRatesLoading } from "./currency.js";
import { initGlobalNavbarSearch, hideGlobalSearchSuggestions, syncMobileSearchOverlay } from "./components/navbar-search.js";
import { bindInfoTooltips } from "./tooltip.js";
import {
  captureCatalogReturnSnapshot,
  clearCatalogReturnSnapshot,
  clearPendingCatalogRestore,
  getCatalogReturnHref,
  registerActiveCoverTransition,
  rememberCoverSource,
  setPendingCatalogRestore,
  takeCoverHandoff,
  takeReverseCoverHandoff,
  waitForCoverTransition,
} from "./components/cover-transition.js";
import { getCatalogMapTransitionBridge } from "./components/cover-transition-map.js";
import { hasInstantUniversityDetail } from "./pages/shared/cache.js";
import { clearUniversitySeed, mountUniversitySeedShell, peekUniversitySeed } from "./pages/university/seed-preview.js";

const PROFILE_RETURN_URL_KEY = "unisearch_profile_return_url";

const BACKEND_WAKE_PING_KEY = "unisearch_backend_wake_ping_ts";
const BACKEND_WAKE_PING_INTERVAL_MS = 4 * 60_000;
const GUIDE_SECTION_HASH_RE = /^#guide-[a-z0-9-]+$/i;

const routeModuleLoaders = {
  universities: () => import("./pages/universities.js"),
  compare: () => import("./pages/compare.js"),
  university: () => import("./pages/university.js"),
  guide: () => import("./pages/guide.js"),
  privacy: () => import("./pages/legal.js"),
  terms: () => import("./pages/legal.js"),
  profile: () => import("./pages/profile.js"),
};
const ROUTE_DISPOSERS = {
  universities: "disposeUniversitiesPage",
  compare: "disposeComparePage",
  university: "disposeUniversityPage",
  guide: "disposeGuidePage",
  privacy: "disposeLegalPage",
  terms: "disposeLegalPage",
  profile: "disposeProfilePage",
};
bindInfoTooltips();
const routeModulePromises = new Map();
/** @type {Map<number, { scrollY: number, mapState: ReturnType<NonNullable<ReturnType<typeof getCatalogMapTransitionBridge>>["captureViewState"]> }>} */
const historyEntryViewStates = new Map();
let lastLoadedAppRouteUrl = "";
let activeAppRouteHistoryIndex = 0;
let catalogBackHistoryIndex = null;
let appRouteNavigationSequence = 0;
let coverVideosWarmed = false;

function warmUniversityCoverVideos() {
  if (coverVideosWarmed) return;
  coverVideosWarmed = true;
  import("./pages/university/cover-video-data.js")
    .then((mod) => mod.loadUniversityVideos())
    .catch(() => { coverVideosWarmed = false; });
}

function captureCurrentHistoryViewState() {
  const scrollY = Math.max(0, Math.round(window.scrollY || window.pageYOffset || 0));
  const mapState = getCatalogMapTransitionBridge()?.captureViewState?.() || null;
  historyEntryViewStates.set(activeAppRouteHistoryIndex, { scrollY, mapState });
  return { scrollY, mapState };
}

function readTargetHistoryViewState(targetIndex) {
  if (Number.isInteger(targetIndex) && historyEntryViewStates.has(targetIndex)) {
    return historyEntryViewStates.get(targetIndex) || null;
  }
  const state = window.history.state && typeof window.history.state === "object" ? window.history.state : null;
  if (!state) return null;
  const scrollY = typeof state.appRouteScrollY === "number" && Number.isFinite(state.appRouteScrollY)
    ? Math.max(0, Math.round(state.appRouteScrollY))
    : null;
  const mapState = state.appRouteMapState && typeof state.appRouteMapState === "object"
    ? state.appRouteMapState
    : null;
  if (scrollY === null && !mapState) return null;
  return { scrollY, mapState };
}

function loadRouteModule(routeName) {
  const key = String(routeName || "").trim().toLowerCase();
  const loader = routeModuleLoaders[key];
  if (!loader) return Promise.resolve(null);
  if (!routeModulePromises.has(key)) {
    routeModulePromises.set(key, loader());
  }
  return routeModulePromises.get(key);
}

/**
 * Collects page-level disposers for the routes being left before SPA DOM replacement.
 * @param {{ currentPage: string, currentPathPage: string, leavingUniversitiesPage: boolean }} params
 * @returns {Promise<Array<() => void>>}
 */
async function collectRouteDisposers({ currentPage, currentPathPage, leavingUniversitiesPage }) {
  const routeKeys = new Set();
  if (leavingUniversitiesPage) routeKeys.add("universities");

  for (const candidate of [currentPage, currentPathPage]) {
    if (!candidate || candidate === "universities") continue;
    if (Object.hasOwn(ROUTE_DISPOSERS, candidate)) routeKeys.add(candidate);
  }
  if (document.getElementById("profileModal")?.classList.contains("is-open")) {
    routeKeys.add("profile");
  }

  const disposers = [];
  const seenFns = new Set();
  for (const key of routeKeys) {
    const modulePromise = routeModulePromises.get(key);
    if (!modulePromise) continue;
    // Sequential lookup over at most 2 active route modules keeps disposal order deterministic.
    // oxlint-disable-next-line no-await-in-loop
    const module = await modulePromise;
    const disposeFn = module?.[ROUTE_DISPOSERS[key]];
    if (typeof disposeFn === "function" && !seenFns.has(disposeFn)) {
      seenFns.add(disposeFn);
      disposers.push(() => disposeFn());
    }
  }
  return disposers;
}

/**
 * Tells the worker which cross-origin backend to cache and which release it belongs to.
 * @param {string} scriptPath
 * @returns {string}
 */
function serviceWorkerScriptUrl(scriptPath) {
  const params = new URLSearchParams();
  try {
    const apiOrigin = new URL(API_BASE, window.location.href).origin;
    if (apiOrigin !== window.location.origin) params.set("api", apiOrigin);
  } catch (error) {
    console.warn("Service worker cannot cache the API origin:", error);
  }
  if (window.APP_VERSION) params.set("v", window.APP_VERSION);
  const query = params.toString();
  return query ? `${scriptPath}?${query}` : scriptPath;
}

async function registerServiceWorker() {
  if (!("serviceWorker" in navigator)) return;
  try {
    const swScriptUrl = serviceWorkerScriptUrl(frontendStaticAsset("sw.js"));
    const swScope = frontendStaticAsset("");
    await navigator.serviceWorker.register(swScriptUrl, {
      scope: swScope.endsWith("/") ? swScope : `${swScope}/`,
      updateViaCache: "none",
    });
  } catch (e) {
    console.warn("Service worker registration failed:", e);
  }
}

function applyAINameConfig(root = document) {
  const scope = root && typeof root.querySelectorAll === "function" ? root : document;
  const tokens = {
    fit: aiName("fit"),
    chance: aiName("chance"),
  };

  const replace = (template) =>
    String(template || "")
      .replaceAll("{fit}", tokens.fit)
      .replaceAll("{chance}", tokens.chance);

  scope.querySelectorAll("[data-ai-template]").forEach((el) => {
    el.textContent = replace(el.getAttribute("data-ai-template"));
  });

  scope.querySelectorAll("[data-ai-name]").forEach((el) => {
    const key = String(el.getAttribute("data-ai-name") || "").trim().toLowerCase();
    if (tokens[key]) el.textContent = tokens[key];
  });
}

function maybeWakeBackend({ silent = false } = {}) {
  const now = Date.now();
  const last = Number(safeSessionStorage.get(BACKEND_WAKE_PING_KEY, "0") || 0);
  if (Number.isFinite(last) && (now - last) < BACKEND_WAKE_PING_INTERVAL_MS) return;
  safeSessionStorage.set(BACKEND_WAKE_PING_KEY, String(now));
  wakeBackend({ silent }).catch((error) => console.warn("Backend wake-up failed:", error));
}

function getUniversitiesSkeletonCount({ listEl, skeletonEl, limit = 24 } = {}) {
  const renderedColumns = listEl
    ? getComputedStyle(listEl).gridTemplateColumns.split(" ").filter(Boolean).length
    : 0;
  const width = Math.max(
    Number(listEl?.clientWidth || 0),
    Number(skeletonEl?.parentElement?.clientWidth || 0),
    Number(window.innerWidth || 0)
  );
  const cardMinWidth = 280;
  const gridGap = 20;
  const columns = renderedColumns || Math.max(1, Math.floor((width + gridGap) / (cardMinWidth + gridGap)));
  const rows = 3;
  return Math.min(limit, Math.max(columns, columns * rows));
}

function isFrontendRootPath(pathname) {
  return /^\/frontend\/?$/i.test(String(pathname || "").trim());
}

function routePageFromPath(pathname) {
  if (isFrontendRootPath(pathname) || isUniversitiesListPath(pathname)) return "universities";
  if (isComparePath(pathname)) return "compare";
  if (isUniversityDetailPath(pathname)) return "university";
  if (isGuidePath(pathname)) return "guide";
  if (isAboutPath(pathname)) return "about";
  if (isPrivacyPath(pathname)) return "privacy";
  if (isTermsPath(pathname)) return "terms";
  if (isProfilePath(pathname)) return "profile";
  return "";
}

function isAppRouteUrl(url) {
  if (!(url instanceof URL)) return false;
  if (url.origin !== window.location.origin) return false;
  return Boolean(routePageFromPath(url.pathname));
}

function currentRouteContext(path = window.location.pathname) {
  const pageFromPath = routePageFromPath(path);
  const page = String(document.body.dataset.page || pageFromPath || "home").trim().toLowerCase();
  const normalizedPage = page === "university" ? "university" : (pageFromPath || page || "home");
  const isCompare = Boolean(isComparePath(path) || (document.getElementById("compareResultsPane") && (normalizedPage === "compare" || document.body.dataset.page === "compare")));
  return {
    path,
    page: normalizedPage,
    navPage: normalizedPage === "university" ? "universities" : (normalizedPage === "compare" ? "universities" : normalizedPage),
    isUniversitiesPage: Boolean(!isCompare && (isUniversitiesListPath(path) || document.getElementById("universitiesList"))),
    isComparePage: isCompare,
    isUniversityPage: Boolean(isUniversityDetailPath(path) || document.getElementById("detailCard")),
    isGuidePage: Boolean(isGuidePath(path) || document.getElementById("guidePage")),
    isPrivacyPage: Boolean(normalizedPage === "privacy" || isPrivacyPath(path) || document.getElementById("legalPage") && document.body.dataset.page === "privacy"),
    isTermsPage: Boolean(normalizedPage === "terms" || isTermsPath(path) || document.getElementById("legalPage") && document.body.dataset.page === "terms"),
    isProfilePage: Boolean(normalizedPage === "profile" || isProfilePath(path) || (document.getElementById("profilePage") && document.body.dataset.page === "profile")),
  };
}

function syncBodyPageFromRoute() {
  const page = routePageFromPath(window.location.pathname);
  if (page) document.body.dataset.page = page;
}

function primeRouteLoadingUi(ctx = currentRouteContext(), { skipLoadingSkeleton = false } = {}) {
  if (ctx.isUniversitiesPage) {
    const skeletonEl = document.getElementById("universitiesSkeleton");
    const listEl = document.getElementById("universitiesList");
    const paginationEl = document.getElementById("pagination");
    if (listEl?.dataset?.hydratedFromSnapshot === "1") return;
    if (skeletonEl && !skeletonEl.innerHTML.trim()) {
      const skeletonCount = getUniversitiesSkeletonCount({ listEl, skeletonEl });
      skeletonEl.dataset.count = String(skeletonCount);
      skeletonEl.innerHTML = Array.from({ length: skeletonCount }, () => `
        <article class="uni-card u-skeleton-card is-skeleton" aria-hidden="true">
          <div class="uni-media">
          </div>
          <div class="uni-body">
            <div class="skeleton-line u-skeleton-title"></div>
            <div class="skeleton-line u-skeleton-title u-skeleton-title--short"></div>
            <div class="skeleton-line u-skeleton-location"></div>
            <div class="u-skeleton-metric">
              <span class="skeleton-line u-skeleton-metric-icon"></span>
              <span class="skeleton-line u-skeleton-metric-label"></span>
              <span class="skeleton-line u-skeleton-metric-value"></span>
            </div>
            <div class="uni-footer u-skeleton-footer">
              <div class="u-skeleton-price">
                <div class="skeleton-line u-skeleton-price-value"></div>
                <div class="skeleton-line u-skeleton-price-period"></div>
              </div>
              <div class="skeleton-line u-skeleton-details"></div>
            </div>
          </div>
        </article>
      `).join("");
    }
    if (skeletonEl) {
      skeletonEl.style.display = "grid";
      skeletonEl.setAttribute("aria-hidden", "false");
    }
    if (listEl) listEl.style.visibility = "hidden";
    if (paginationEl) paginationEl.style.visibility = "hidden";
    return;
  }

  if (ctx.isUniversityPage) {
    if (skipLoadingSkeleton || document.getElementById("detailCard")?.classList.contains("is-mounted")) return;
    const detailLoading = document.getElementById("detailLoading");
    if (detailLoading) {
      detailLoading.classList.add("is-visible");
      detailLoading.setAttribute("aria-hidden", "false");
    }
    return;
  }

  if (ctx.isComparePage) {
    const comparePane = document.getElementById("compareResultsPane");
    if (comparePane && !comparePane.innerHTML.trim()) {
      comparePane.innerHTML = `
        <div class="compare-results-loading" role="status">
          <div class="skeleton-line compare-results-loading__title"></div>
          <div class="skeleton-line compare-results-loading__summary"></div>
          <div class="skeleton-line compare-results-loading__body"></div>
        </div>
      `;
    }
  }
}

function syncNavbarSearchVisibility(ctx) {
  const navbar = document.querySelector(".navbar");
  const search = document.getElementById("universitySearch");
  if (navbar) navbar.classList.add("has-university-search");
  if (search) search.hidden = false;
  if (!ctx.isComparePage) {
    initGlobalNavbarSearch();
  } else {
    hideGlobalSearchSuggestions();
    syncMobileSearchOverlay();
  }
}

function syncSkipLinkTarget() {
  const skipLink = document.querySelector(".skip-link");
  const main = document.querySelector("main");
  if (!skipLink || !main) return;

  if (!main.id) main.id = "mainContent";
  main.setAttribute("tabindex", "-1");
  skipLink.setAttribute("href", `#${main.id}`);
  if (skipLink.dataset.bound !== "1") {
    skipLink.dataset.bound = "1";
    skipLink.addEventListener("click", (event) => {
      event.preventDefault();
      const targetId = String(skipLink.getAttribute("href") || "").replace(/^#/, "");
      const target = document.getElementById(targetId) || document.querySelector("main");
      target?.focus({ preventScroll: true });
      target?.scrollIntoView({ block: "start" });
    });
  }
}

function hydrateRouteShell(ctx = currentRouteContext(), options = {}) {
  syncNavbarSearchVisibility(ctx);
  syncBottomNav();
  syncSkipLinkTarget();
  applyRouteLinks(document);
  hydrateHeroIcons(document);
  bindImageFallbacks(document);
  applyAINameConfig();
  addFooterProductLinks();
  applyTranslations(document);
  primeRouteLoadingUi(ctx, options);
}

async function initRoutePage(ctx = currentRouteContext(), { skipLoadingSkeleton = false } = {}) {
  const usesAdmissionsMembership = ctx.isUniversitiesPage || ctx.isUniversityPage || ctx.isComparePage || ctx.isProfilePage;
  if (usesAdmissionsMembership || ctx.isGuidePage) {
    await loadStaticSnapshotManifest();
  }
  if (ctx.isUniversitiesPage || ctx.isUniversityPage || ctx.isComparePage) {
    try {
      await initUniversityTranslations();
    } catch (e) {
      console.warn("university translations init failed, using local fallback pack:", e);
    }
  }

  if (document.body.dataset.page === "error-404") return;

  if (ctx.isUniversitiesPage || ctx.isComparePage || ctx.isUniversityPage || ctx.isProfilePage || ctx.isGuidePage) {
    // When the static snapshot serves public browsing, wake the backend quietly in the background
    // so UniFit and requirements checks are warm without showing a sleep banner over instant catalog pages.
    maybeWakeBackend({ silent: isStaticSnapshotReady() && !ctx.isProfilePage });
  }

  if (usesAdmissionsMembership) await ensureAdmissionsMembership();

  if (ctx.isComparePage) {
    const [module] = await Promise.all([
      loadRouteModule("compare"),
      ensureExamConfig(),
      ensureLanguageConfig(),
    ]);
    return module?.initComparePage?.();
  }

  if (ctx.isUniversitiesPage) {
    const [module] = await Promise.all([
      loadRouteModule("universities"),
      ensureExamConfig(),
      ensureLanguageConfig(),
      ensureCityDatabase(),
    ]);
    await module?.initUniversitiesPage?.();
    return;
  }
  if (ctx.isUniversityPage) {
    const [module] = await Promise.all([
      loadRouteModule("university"),
      ensureExamConfig(),
      ensureLanguageConfig(),
    ]);
    return module?.initUniversityPage?.({ skipLoadingSkeleton });
  }
  if (ctx.isGuidePage) {
    const [module] = await Promise.all([
      loadRouteModule("guide"),
      ensureExamConfig(),
      ensureLanguageConfig(),
    ]);
    return module?.initGuidePage?.();
  }
  if (ctx.isPrivacyPage || ctx.isTermsPage) {
    try {
      const module = await loadRouteModule(ctx.isPrivacyPage ? "privacy" : "terms");
      return module?.initLegalPage?.();
    } catch (e) {
      console.warn("Legal page interactive module failed to load, keeping static markup:", e);
      return;
    }
  }
  if (ctx.isProfilePage) {
    const [module] = await Promise.all([
      loadRouteModule("profile"),
      ensureExamConfig(),
      ensureLanguageConfig(),
    ]);
    return module?.initProfilePage?.();
  }
  return undefined;
}

async function initializeCurrentRoute(options = {}) {
  syncBodyPageFromRoute();
  const ctx = currentRouteContext();
  hydrateRouteShell(ctx, options);

  const compareTray = document.getElementById("compareTray");
  if (compareTray && !ctx.isUniversitiesPage) {
    compareTray.hidden = true;
    compareTray.replaceChildren();
  }

  const mobileFilterToggle = document.getElementById("mobileFilterToggle");
  if (mobileFilterToggle && !ctx.isUniversitiesPage) {
    mobileFilterToggle.hidden = true;
    mobileFilterToggle.remove();
  }

  await initRoutePage(ctx, options);
}

function syncDocumentBase(pathname = window.location.pathname) {
  if (!/^https?:$/i.test(String(window.location?.protocol || ""))) return;
  const baseEl = document.querySelector("base");
  if (!baseEl) return;
  const nextHref = resolveAppBasePath(pathname);
  if (baseEl.getAttribute("href") !== nextHref) {
    baseEl.setAttribute("href", nextHref);
  }
}

function stylesheetKeyFrom(link, baseUrl) {
  const href = String(link.getAttribute("href") || "").trim();
  if (!href) return "";
  return safeParseUrl(href, baseUrl)?.href || href;
}

async function syncDocumentHeadFromRoute(nextDoc, routeUrl) {
  const resolvedRouteUrl = routeUrl instanceof URL
    ? routeUrl
    : new URL(String(routeUrl || window.location.href), window.location.href);
  const assetBaseUrl = resolveAppBaseUrl(resolvedRouteUrl);
  syncDocumentBase(resolvedRouteUrl.pathname);

  const nextTitle = nextDoc.querySelector("title");
  if (nextTitle) {
    const currentTitle = document.querySelector("title");
    const importedTitle = document.importNode(nextTitle, true);
    if (currentTitle) currentTitle.replaceWith(importedTitle);
    else document.head.appendChild(importedTitle);
  }

  const existingStyles = new Set(
    Array.from(document.querySelectorAll('link[rel~="stylesheet"][href]'))
      .map((link) => stylesheetKeyFrom(link, assetBaseUrl))
      .filter(Boolean)
  );

  const stylePromises = [];
  nextDoc.querySelectorAll('link[rel~="stylesheet"][href]').forEach((link) => {
    const key = stylesheetKeyFrom(link, assetBaseUrl);
    if (!key || existingStyles.has(key)) return;
    const clone = document.importNode(link, true);
    clone.setAttribute("href", key);

    const waitPromise = new Promise((resolve) => {
      let resolved = false;
      const done = () => {
        if (!resolved) {
          resolved = true;
          resolve();
        }
      };
      clone.addEventListener("load", done, { once: true });
      clone.addEventListener("error", done, { once: true });
      window.setTimeout(done, 1500);
    });
    stylePromises.push(waitPromise);

    document.head.appendChild(clone);
    existingStyles.add(key);
  });

  if (stylePromises.length > 0) {
    await Promise.all(stylePromises);
  }
}

function replaceRouteDom(nextDoc) {
  const nextMain = nextDoc.querySelector("main");
  if (!nextMain) throw new Error("Route document has no main element");

  const currentMain = document.querySelector("main");
  const importedMain = document.importNode(nextMain, true);
  if (currentMain) currentMain.replaceWith(importedMain);
  else document.body.appendChild(importedMain);

  const nextFooter = nextDoc.querySelector("footer.site-footer");
  const currentFooter = document.querySelector("footer.site-footer");
  if (nextFooter) {
    const importedFooter = document.importNode(nextFooter, true);
    if (currentFooter) currentFooter.replaceWith(importedFooter);
    else document.body.appendChild(importedFooter);
  } else if (currentFooter) {
    currentFooter.remove();
  }

  const nextPage = String(nextDoc.body?.dataset?.page || "").trim().toLowerCase();
  if (nextPage) document.body.dataset.page = nextPage;
}

let appRouteNavigationInFlight = null;
const routeHtmlCache = new Map();
const ROUTE_CACHE_MAX_SIZE = 20;
const ROUTE_CACHE_TTL_MS = 30000;

function getCachedRouteHtml(urlHref) {
  const entry = routeHtmlCache.get(urlHref);
  if (!entry) return null;
  if (Date.now() - entry.savedAt > ROUTE_CACHE_TTL_MS) {
    routeHtmlCache.delete(urlHref);
    return null;
  }
  return entry.html;
}

function setCachedRouteHtml(urlHref, html) {
  if (routeHtmlCache.size >= ROUTE_CACHE_MAX_SIZE) {
    const oldestKey = routeHtmlCache.keys().next().value;
    if (oldestKey) routeHtmlCache.delete(oldestKey);
  }
  routeHtmlCache.set(urlHref, { html, savedAt: Date.now() });
}

async function fetchRouteHtml(urlHref, signal) {
  const cached = getCachedRouteHtml(urlHref);
  if (cached) return cached;
  const response = await fetch(urlHref, {
    credentials: "same-origin",
    headers: { Accept: "text/html" },
    signal,
  });
  if (!response.ok) throw new Error(`Route load failed: ${response.status}`);
  const html = await response.text();
  setCachedRouteHtml(urlHref, html);
  return html;
}

export function prefetchRoute(href) {
  if (typeof window === "undefined") return;
  const url = safeParseUrl(href, window.location.href);
  if (!url || !isAppRouteUrl(url)) return;
  if (isUniversityDetailPath(url.pathname)) {
    loadRouteModule("university").catch(() => {});
    warmUniversityCoverVideos();
    if (hasStaticSnapshotAssets()) {
      import("./pages/university/cover-credit.js").then((mod) => mod.loadPhotoCredits()).catch(() => {});
    }
    if (isStaticSnapshotReady()) {
      const uniId = extractUniversityIdFromLocation(url);
      if (uniId) {
        const lang = getCurrentLanguage();
        void loadStaticUniversityDetail(uniId, lang).catch(() => {});
        if (hasStaticReviewedAdmissions(uniId)) {
          void loadStaticAdmissionsTranslations(uniId, lang).catch(() => {});
          void loadStaticStudyOptions(uniId).catch(() => {});
        }
      }
    }
  }
  if (getCachedRouteHtml(url.href)) return;
  fetchRouteHtml(url.href).catch(() => {});
}

function shouldPrefetchLink(link) {
  if (!link) return false;
  if (link.hasAttribute("download")) return false;
  const target = String(link.getAttribute("target") || "").trim().toLowerCase();
  if (target && target !== "_self") return false;
  const rawHref = String(link.getAttribute("href") || "").trim();
  if (!rawHref || rawHref.startsWith("#")) return false;
  if (link.closest(".legal-nav, .guide-nav")) return false;
  const url = safeParseUrl(rawHref, window.location.href);
  return Boolean(url && isAppRouteUrl(url));
}

function focusRouteDestination(hash = "") {
  if (hash && hash.length > 1) {
    try {
      const hashTarget = document.querySelector(hash);
      if (hashTarget instanceof HTMLElement) {
        hashTarget.scrollIntoView({ block: "start" });
        if (!hashTarget.hasAttribute("tabindex") && !hashTarget.matches("a[href], button, input, select, textarea, summary")) {
          hashTarget.setAttribute("tabindex", "-1");
        }
        hashTarget.focus({ preventScroll: true });
        return;
      }
    } catch {
      // Ignore invalid hash selectors and fall back to the main destination heading.
    }
  }
  const target =
    document.querySelector("main h1:not([hidden]), #mainContent h1:not([hidden])") ||
    document.querySelector("main, #mainContent");
  if (target instanceof HTMLElement) {
    if (!target.hasAttribute("tabindex") && !target.matches("a[href], button, input, select, textarea, summary")) {
      target.setAttribute("tabindex", "-1");
    }
    target.focus({ preventScroll: true });
  }
}

async function guardProfileRouteLeave(currentUrl, navigationSequence, options) {
  const profileModalOpen = document.getElementById("profileModal")?.classList.contains("is-open");
  if (document.body.dataset.page !== "profile" && !isProfilePath(currentUrl.pathname) && !profileModalOpen) {
    return true;
  }
  const profileModule = await loadRouteModule("profile");
  const canLeave = await profileModule?.requestProfileNavigationClose?.();
  if (navigationSequence !== appRouteNavigationSequence) return false;
  if (canLeave !== false) return true;
  if (options.history === false) {
    const targetIndex = options.targetAppRouteHistoryIndex;
    const restoreIndex = options.restoreAppRouteHistoryIndex ?? activeAppRouteHistoryIndex;
    if (Number.isInteger(targetIndex) && Number.isInteger(restoreIndex)) {
      const delta = restoreIndex - targetIndex;
      if (delta) window.history.go(delta);
    } else if (lastLoadedAppRouteUrl) {
      const state = window.history.state && typeof window.history.state === "object" ? window.history.state : {};
      window.history.pushState({ ...state, appRoute: true, appRouteHistoryIndex: restoreIndex }, "", lastLoadedAppRouteUrl);
    }
  }
  return false;
}

function recordDepartedHistoryAndSnapshot(url, currentUrl, leavingUniversitiesPage, options) {
  const departedViewState = captureCurrentHistoryViewState();
  if (options.history !== false && !options.replace) {
    const prevState = window.history.state && typeof window.history.state === "object" ? window.history.state : {};
    window.history.replaceState(
      {
        ...prevState,
        appRoute: true,
        appRouteHistoryIndex: activeAppRouteHistoryIndex,
        appRouteScrollY: departedViewState.scrollY,
        appRouteMapState: departedViewState.mapState,
      },
      "",
      currentUrl.href
    );
  }
  if (leavingUniversitiesPage) {
    const catalogUrl = options.history === false ? currentUrl : new URL(window.location.href);
    captureCatalogReturnSnapshot(catalogUrl, url);
  } else if (!isUniversitiesListPath(url.pathname)) {
    clearCatalogReturnSnapshot();
  }
}

function resolveIncomingCatalogHistoryState(url, options) {
  const isReturningHistory = options.history === false;
  const isCatalogReturn = Boolean(options.preserveCatalogScroll || isReturningHistory);
  const savedHistoryViewState = isReturningHistory
    ? readTargetHistoryViewState(options.targetAppRouteHistoryIndex)
    : null;

  if (isUniversitiesListPath(url.pathname)) {
    if (savedHistoryViewState) {
      setPendingCatalogRestore(savedHistoryViewState);
    } else if (!isCatalogReturn) {
      clearPendingCatalogRestore();
    }
  } else {
    clearPendingCatalogRestore();
  }
  return savedHistoryViewState;
}

async function loadAppRoute(rawHref, options = {}) {
  const url = new URL(rawHref, window.location.href);
  if (!isAppRouteUrl(url)) {
    window.location.href = url.href;
    return false;
  }

  const currentUrl = new URL(
    options.history === false
      ? (lastLoadedAppRouteUrl || window.location.href)
      : window.location.href
  );
  const leavingUniversitiesPage = currentRouteContext(currentUrl.pathname).isUniversitiesPage
    && !isUniversitiesListPath(url.pathname);
  if (isProfilePath(url.pathname) && !isProfilePath(currentUrl.pathname)) {
    safeSessionStorage.set(PROFILE_RETURN_URL_KEY, currentUrl.href);
  }

  const sameDocumentPath = url.pathname === currentUrl.pathname && url.search === currentUrl.search;
  if (!options.force && sameDocumentPath && url.hash && url.hash !== currentUrl.hash) {
    const nextHistoryIndex = activeAppRouteHistoryIndex + 1;
    const state = window.history.state && typeof window.history.state === "object" ? window.history.state : {};
    window.history.pushState({ ...state, appRoute: true, appRouteHistoryIndex: nextHistoryIndex }, "", url.href);
    activeAppRouteHistoryIndex = nextHistoryIndex;
    lastLoadedAppRouteUrl = url.href;
    document.querySelector(url.hash)?.scrollIntoView({ block: "start" });
    return true;
  }
  if (!options.force && url.href === currentUrl.href) return true;
  const navigationSequence = ++appRouteNavigationSequence;

  if (!(await guardProfileRouteLeave(currentUrl, navigationSequence, options))) {
    return false;
  }

  if (appRouteNavigationInFlight) {
    try {
      if (!appRouteNavigationInFlight.signal?.aborted) {
        appRouteNavigationInFlight.abort();
      }
    } catch {
      appRouteNavigationInFlight = null;
    }
  }

  const controller = new AbortController();
  appRouteNavigationInFlight = controller;
  document.body.classList.add("route-loading");

  try {
    const targetRoutePage = routePageFromPath(url.pathname);
    const [html] = await Promise.all([
      fetchRouteHtml(url.href, controller.signal),
      targetRoutePage ? ensureNamespaces(namespacesForPage(targetRoutePage)) : Promise.resolve(true),
    ]);
    controller.signal.throwIfAborted();
    const nextDoc = new DOMParser().parseFromString(html, "text/html");
    const nextDocPage = String(nextDoc.body?.dataset?.page || targetRoutePage || "").trim().toLowerCase();
    if (nextDocPage && nextDocPage !== targetRoutePage) {
      await ensureNamespaces(namespacesForPage(nextDocPage));
      controller.signal.throwIfAborted();
    }

    applyTranslations(nextDoc);
    applyAINameConfig(nextDoc);
    hydrateHeroIcons(nextDoc);

    recordDepartedHistoryAndSnapshot(url, currentUrl, leavingUniversitiesPage, options);
    const disposeCallbacks = await collectRouteDisposers({
      currentPage: String(document.body.dataset.page || "").trim().toLowerCase(),
      currentPathPage: routePageFromPath(currentUrl.pathname),
      leavingUniversitiesPage,
    });

    await syncDocumentHeadFromRoute(nextDoc, url.href);
    controller.signal.throwIfAborted();

    const savedHistoryViewState = resolveIncomingCatalogHistoryState(url, options);

    const updateDomAndState = ({ preserveScroll = false } = {}) => {
      controller.signal.throwIfAborted();
      disposeCallbacks.forEach((dispose) => dispose());
      replaceRouteDom(nextDoc);

      if (options.history !== false) {
        const method = options.replace ? "replaceState" : "pushState";
        const nextHistoryIndex = options.replace ? activeAppRouteHistoryIndex : activeAppRouteHistoryIndex + 1;
        const state = window.history.state && typeof window.history.state === "object" ? window.history.state : {};
        window.history[method](
          {
            ...state,
            appRoute: true,
            appRouteHistoryIndex: nextHistoryIndex,
            appRouteSubDepth: 0,
            appRouteScrollY: 0,
            appRouteMapState: null,
          },
          "",
          url.href
        );
        activeAppRouteHistoryIndex = nextHistoryIndex;
        catalogBackHistoryIndex = (!options.replace && leavingUniversitiesPage && isUniversityDetailPath(url.pathname))
          ? nextHistoryIndex
          : null;
      } else if (Number.isInteger(options.targetAppRouteHistoryIndex)) {
        activeAppRouteHistoryIndex = options.targetAppRouteHistoryIndex;
        if (!isUniversityDetailPath(url.pathname)) catalogBackHistoryIndex = null;
      }
      lastLoadedAppRouteUrl = url.href;

      if (!preserveScroll) {
        const restoreY = !isUniversitiesListPath(url.pathname) && savedHistoryViewState?.scrollY
          ? savedHistoryViewState.scrollY
          : 0;
        window.scrollTo({ top: restoreY, left: 0, behavior: "auto" });
      }
    };

    const animate = !prefersReducedMotion();
    const supportsViewTransition = animate && typeof document.startViewTransition === "function";
    // Always consumed so a remembered card photo never leaks into a later navigation.
    const forwardHandoff = takeCoverHandoff(url);
    const reverseHandoff = !forwardHandoff && !leavingUniversitiesPage && isUniversitiesListPath(url.pathname)
      ? takeReverseCoverHandoff(currentUrl, url)
      : null;
    const activeReverseHandoff = supportsViewTransition ? reverseHandoff : null;
    if (!supportsViewTransition && !leavingUniversitiesPage) clearCatalogReturnSnapshot();
    const coverHandoff = forwardHandoff || activeReverseHandoff;
    const targetUniversityId = isUniversityDetailPath(url.pathname) ? extractUniversityIdFromLocation(url) : "";
    const canRenderUniversityInTransition = Boolean(
      forwardHandoff
      && targetUniversityId
      && routeModulePromises.has("university")
      && hasInstantUniversityDetail(targetUniversityId),
    );
    const seedUniversity = forwardHandoff && targetUniversityId && !canRenderUniversityInTransition
      ? peekUniversitySeed(targetUniversityId, url.href)
      : null;
    clearUniversitySeed();
    const useSeededShellInTransition = Boolean(seedUniversity);

    let routeInitialized = false;
    if (supportsViewTransition) {
      if (coverHandoff?.prepareSource) {
        await coverHandoff.prepareSource(controller.signal);
        controller.signal.throwIfAborted();
      }
      coverHandoff?.markSource();
      let resolveCoverTransition = () => {};
      if (coverHandoff) {
        registerActiveCoverTransition(new Promise((resolve) => {
          resolveCoverTransition = resolve;
        }));
      }
      let transition;
      try {
        transition = document.startViewTransition(async () => {
          updateDomAndState({ preserveScroll: Boolean(activeReverseHandoff?.preserveScroll) });
          if (forwardHandoff) {
            forwardHandoff.inject({ useLoadingCover: !canRenderUniversityInTransition && !useSeededShellInTransition });
          } else if (coverHandoff) {
            await coverHandoff.inject();
          }
          if (canRenderUniversityInTransition) {
            await initializeCurrentRoute({ skipLoadingSkeleton: true });
            routeInitialized = true;
            forwardHandoff.ensureMountedTarget();
          } else if (useSeededShellInTransition) {
            mountUniversitySeedShell(seedUniversity);
            forwardHandoff.ensureMountedTarget();
          }
        });
      } catch (transitionError) {
        resolveCoverTransition();
        throw transitionError;
      }
      if (coverHandoff) {
        coverHandoff.startOnReady?.(transition.ready);
      }
      const settleCover = () => {
        resolveCoverTransition();
        coverHandoff?.settle();
      };
      void transition.finished.then(settleCover, settleCover);
      // Initialize the new route while its snapshot is fading in.
      await transition.updateCallbackDone;
    } else {
      updateDomAndState();
      if (animate) document.querySelector("main")?.classList.add("route-enter");
    }

    controller.signal.throwIfAborted();
    if (!routeInitialized) {
      await initializeCurrentRoute({ skipLoadingSkeleton: useSeededShellInTransition });
    }
    if (coverHandoff) {
      await waitForCoverTransition();
    }
    window.requestAnimationFrame(() => {
      if (!controller.signal.aborted && lastLoadedAppRouteUrl === url.href) focusRouteDestination(url.hash);
    });
    return true;
  } catch (error) {
    if (error?.name === "AbortError") return false;
    console.warn("Client-side route failed, falling back to full navigation:", error);
    if (options.history === false) window.location.reload();
    else window.location.href = url.href;
    return false;
  } finally {
    if (appRouteNavigationInFlight === controller) {
      appRouteNavigationInFlight = null;
      document.body.classList.remove("route-loading");
    }
  }
}

function shouldHandleLinkClick(event, link) {
  if (!link || event.defaultPrevented) return false;
  if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return false;
  if (link.hasAttribute("download")) return false;
  const target = String(link.getAttribute("target") || "").trim().toLowerCase();
  if (target && target !== "_self") return false;

  const rawHref = String(link.getAttribute("href") || "").trim();
  if (rawHref.startsWith("#")) return false;
  if (link.closest(".legal-nav, .guide-nav")) return false;

  const url = new URL(link.getAttribute("href") || "", window.location.href);
  if (!isAppRouteUrl(url)) return false;

  const currentUrl = new URL(window.location.href);
  if (url.pathname === currentUrl.pathname && url.search === currentUrl.search && url.hash) return false;
  return true;
}

function installClientRouter() {
  if (window.__unisearchClientRouterInstalled) return;
  window.__unisearchClientRouterInstalled = true;

  const initialState = window.history.state && typeof window.history.state === "object" ? window.history.state : {};
  if (!Number.isInteger(initialState.appRouteHistoryIndex)) {
    activeAppRouteHistoryIndex = 0;
    window.history.replaceState(
      { ...initialState, appRoute: true, appRouteHistoryIndex: activeAppRouteHistoryIndex, appRouteSubDepth: 0 },
      "",
      window.location.href
    );
  } else {
    activeAppRouteHistoryIndex = initialState.appRouteHistoryIndex;
  }
  lastLoadedAppRouteUrl = window.location.href;

  const handlePrefetchPointer = (event) => {
    const target = event.target instanceof Element ? event.target : null;
    const link = target?.closest("a[href]");
    if (shouldPrefetchLink(link)) {
      prefetchRoute(link.href);
    }
  };
  document.addEventListener("pointerover", handlePrefetchPointer, { passive: true });
  document.addEventListener("pointerdown", handlePrefetchPointer, { passive: true });

  document.addEventListener("click", (event) => {
    const target = event.target instanceof Element ? event.target : null;
    const link = target?.closest("a[href]");
    if (!shouldHandleLinkClick(event, link)) return;
    event.preventDefault();
    if (link.id === "detailBackBtn") {
      const returnHref = getCatalogReturnHref(window.location.href);
      const histState = window.history.state && typeof window.history.state === "object" ? window.history.state : null;
      const canHistoryGoBack = Boolean(
        returnHref
        && catalogBackHistoryIndex !== null
        && catalogBackHistoryIndex === activeAppRouteHistoryIndex
        && histState?.appRouteHistoryIndex === activeAppRouteHistoryIndex
        && Number.isInteger(histState?.appRouteSubDepth)
        && histState.appRouteSubDepth >= 0
        && window.history.length > 1
      );
      if (canHistoryGoBack) {
        window.history.go(-(histState.appRouteSubDepth + 1));
        return;
      }
      const destHref = returnHref || link.href;
      loadAppRoute(destHref, returnHref ? { preserveCatalogScroll: true } : undefined).catch((error) => {
        console.warn("Client-side navigation failed:", error);
        window.location.href = destHref;
      });
      return;
    }
    rememberCoverSource(link);
    loadAppRoute(link.href).catch((error) => {
      console.warn("Client-side navigation failed:", error);
      window.location.href = link.href;
    });
  });

  window.addEventListener("app:navigate", (event) => {
    const detail = event.detail || {};
    if (!detail.href) return;
    detail.handled = true;
    loadAppRoute(detail.href, { replace: !!detail.replace }).catch((error) => {
      console.warn("Client-side navigation failed:", error);
      window.location.href = detail.href;
    });
  });

  window.addEventListener("popstate", (event) => {
    const targetHistoryIndex = Number.isInteger(event.state?.appRouteHistoryIndex) ? event.state.appRouteHistoryIndex : null;
    if (targetHistoryIndex === activeAppRouteHistoryIndex) {
      if (window.location.href === lastLoadedAppRouteUrl) return;
      const prevUrl = safeParseUrl(lastLoadedAppRouteUrl);
      if (
        prevUrl
        && isUniversityDetailPath(window.location.pathname)
        && isUniversityDetailPath(prevUrl.pathname)
        && extractUniversityIdFromLocation(window.location) === extractUniversityIdFromLocation(prevUrl)
      ) {
        lastLoadedAppRouteUrl = window.location.href;
        return;
      }
    }
    loadAppRoute(window.location.href, {
      history: false,
      force: true,
      targetAppRouteHistoryIndex: targetHistoryIndex,
      restoreAppRouteHistoryIndex: activeAppRouteHistoryIndex,
    }).catch((error) => {
      console.warn("Client-side popstate navigation failed, reloading:", error);
      window.location.reload();
    });
  });
}

function shouldRedirectHomeGuideHash(path = window.location.pathname, hash = window.location.hash) {
  return (isUniversitiesListPath(path) || isFrontendRootPath(path)) && GUIDE_SECTION_HASH_RE.test(String(hash || "").trim());
}

function createSiteLoaderController(isHomePage) {
  const siteLoader = document.getElementById("siteInitialLoader");
  let dismissed = false;
  if (siteLoader && !isHomePage) document.body.classList.add("initial-loading");
  return () => {
    if (!siteLoader || dismissed) return;
    dismissed = true;
    siteLoader.classList.add("is-hidden");
    document.body.classList.remove("initial-loading");
    setTimeout(() => siteLoader.remove(), 600);
  };
}

document.addEventListener("DOMContentLoaded", async () => {
  bindImageFallbacks(document);

  const path = window.location.pathname;
  const hash = String(window.location.hash || "").trim();
  if (shouldRedirectHomeGuideHash(path, hash)) {
    window.location.replace(`${routeGuide()}${hash}`);
    return;
  }

  const dismissSiteLoader = createSiteLoaderController(
    Boolean(routePageFromPath(path) === "home" || document.body.dataset.page === "home")
  );

  try {
    initTheme();
    syncBodyPageFromRoute();
    const initialPage = String(routePageFromPath(path) || document.body.dataset.page || "").trim().toLowerCase();
    const i18nInitPromise = initI18n({ page: initialPage }).catch((e) => {
      console.warn("i18n init failed, continuing with source text:", e);
    });
    initGlobalApiLoadingIndicator();
    initNetworkStatusMonitor();
    registerServiceWorker();
    // Every page converts prices, so live rates load with the interface text rather than only in the catalog.
    const ratesPromise = startRatesLoading();

    await Promise.all([i18nInitPromise, ratesPromise]);
    syncDocumentBase(window.location.pathname);
    await loadGlobalLayout();
    installClientRouter();
    syncBodyPageFromRoute();

    const ctx = currentRouteContext();
    hydrateRouteShell(ctx);
    window.dispatchEvent(new CustomEvent("languageChanged"));

    await initRoutePage(ctx);
    dismissSiteLoader();

  } catch (error) {
    console.error("Initialization failed:", error);
    const mainEl = document.querySelector("main") || document.body;
    const page = String(document.body.dataset.page || "").trim().toLowerCase();
    const isStaticInformationalPage = ["error-404", "privacy", "terms", "about"].includes(page);
    if (mainEl && !isStaticInformationalPage) {
      const classified = classifyError(error);
      renderErrorScreen({
        type: classified.type,
        targetEl: mainEl,
        onRetry: () => window.location.reload()
      });
    }
  } finally {
    dismissSiteLoader();
  }

  window.addEventListener("languageChanged", () => {
    applyAINameConfig();
    applyTranslations(document);
  });
});
