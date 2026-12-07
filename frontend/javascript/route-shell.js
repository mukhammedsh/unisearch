// Route detection and per-route page setup shared by the first page load and client-side navigation.
import { addFooterProductLinks } from "./components.js";
import { wakeBackend } from "./components/backend-wake.js";
import { syncBottomNav } from "./components/bottom-nav.js";
import { getActiveMain, primeRouteLoadingUi } from "./components/app-router-dom.js";
import { isNodeInParkedCatalog } from "./components/catalog-keep-alive.js";
import { initGlobalNavbarSearch, hideGlobalSearchSuggestions, syncMobileSearchOverlay } from "./components/navbar-search.js";
import { applyTranslations } from "./i18n.js";
import { hydrateHeroIcons } from "./icons.js";
import { loadRouteModule } from "./route-modules.js";
import { applyRouteLinks, isAboutPath, isComparePath, isGuidePath, isPrivacyPath, isProfilePath, isTermsPath, isUniversitiesListPath, isUniversityDetailPath } from "./routes.js";
import { initUniversityTranslations } from "./university-translations.js";
import { aiName, bindImageFallbacks, ensureCityDatabase, ensureExamConfig, ensureLanguageConfig } from "./utils.js";
import { ensureAdmissionsMembership } from "./utils/admissions-membership.js";
import { safeSessionStorage } from "./utils/safe-storage.js";
import { isStaticSnapshotReady, loadStaticSnapshotManifest } from "./utils/static-snapshot.js";

const BACKEND_WAKE_PING_KEY = "unisearch_backend_wake_ping_ts";
const BACKEND_WAKE_PING_INTERVAL_MS = 4 * 60_000;

/**
 * @typedef {ReturnType<typeof currentRouteContext>} RouteContext
 */

/**
 * @param {string} pathname
 * @returns {boolean}
 */
export function isFrontendRootPath(pathname) {
  return /^\/frontend\/?$/i.test(String(pathname || "").trim());
}

/**
 * @param {string} pathname
 * @returns {string} the app route page name, or "" for paths outside the client router
 */
export function routePageFromPath(pathname) {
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

/**
 * @param {unknown} url
 * @returns {boolean}
 */
export function isAppRouteUrl(url) {
  if (!(url instanceof URL)) return false;
  if (url.origin !== window.location.origin) return false;
  return Boolean(routePageFromPath(url.pathname));
}

export function currentRouteContext(path = window.location.pathname) {
  const pageFromPath = routePageFromPath(path);
  const page = String(document.body.dataset.page || pageFromPath || "home").trim().toLowerCase();
  const normalizedPage = page === "university" ? "university" : (pageFromPath || page || "home");
  const activeMain = getActiveMain();
  const isCompare = Boolean(isComparePath(path) || (activeMain?.querySelector("#compareResultsPane") && (normalizedPage === "compare" || document.body.dataset.page === "compare")));
  return {
    path,
    page: normalizedPage,
    navPage: normalizedPage === "university" ? "universities" : (normalizedPage === "compare" ? "universities" : normalizedPage),
    isUniversitiesPage: Boolean(!isCompare && (isUniversitiesListPath(path) || activeMain?.querySelector("#universitiesList"))),
    isComparePage: isCompare,
    isUniversityPage: Boolean(isUniversityDetailPath(path) || activeMain?.querySelector("#detailCard")),
    isGuidePage: Boolean(isGuidePath(path) || document.getElementById("guidePage")),
    isPrivacyPage: Boolean(normalizedPage === "privacy" || isPrivacyPath(path) || document.getElementById("legalPage") && document.body.dataset.page === "privacy"),
    isTermsPage: Boolean(normalizedPage === "terms" || isTermsPath(path) || document.getElementById("legalPage") && document.body.dataset.page === "terms"),
    isProfilePage: Boolean(normalizedPage === "profile" || isProfilePath(path) || (document.getElementById("profilePage") && document.body.dataset.page === "profile")),
  };
}

export function syncBodyPageFromRoute() {
  const page = routePageFromPath(window.location.pathname);
  if (page) document.body.dataset.page = page;
}

/**
 * Fills `data-ai-template` / `data-ai-name` elements with the configured UniFit feature names.
 * @param {Document | Element} [root]
 */
export function applyAINameConfig(root = document) {
  const tokens = {
    fit: aiName("fit"),
    chance: aiName("chance"),
  };

  /** @param {string | null} template */
  const replace = (template) =>
    String(template || "")
      .replaceAll("{fit}", tokens.fit)
      .replaceAll("{chance}", tokens.chance);

  root.querySelectorAll("[data-ai-template]").forEach((el) => {
    el.textContent = replace(el.getAttribute("data-ai-template"));
  });

  root.querySelectorAll("[data-ai-name]").forEach((el) => {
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

/**
 * @param {RouteContext} ctx
 */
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

/**
 * Resolves the keyboard skip-link destination inside the active `<main>`.
 * Prefers a visible `[data-skip-target]` (such as the Guide article column)
 * so keyboard users bypass page-level sidebars, falling back to `<main>` when
 * that target is hidden (for example in the mobile Guide hub view).
 * @param {HTMLElement | null} main
 * @returns {HTMLElement | null}
 */
function resolveSkipLinkTarget(main) {
  if (!main) return null;
  const preferred = main.querySelector("[data-skip-target]");
  if (preferred instanceof HTMLElement && preferred.getClientRects().length > 0) {
    return preferred;
  }
  return main;
}

function syncSkipLinkTarget() {
  const skipLink = document.querySelector(".skip-link");
  const main = getActiveMain();
  if (!skipLink || !main) return;

  const preferred = main.querySelector("[data-skip-target]");
  if (preferred instanceof HTMLElement) {
    if (!preferred.id) preferred.id = "skipTarget";
    preferred.setAttribute("tabindex", "-1");
  }

  if (!main.id) main.id = "mainContent";
  main.setAttribute("tabindex", "-1");

  const initialTarget = resolveSkipLinkTarget(main);
  skipLink.setAttribute("href", `#${initialTarget?.id || main.id}`);
  if (skipLink.dataset.bound !== "1") {
    skipLink.dataset.bound = "1";
    skipLink.addEventListener("click", (event) => {
      event.preventDefault();
      const target = resolveSkipLinkTarget(getActiveMain());
      if (!target) return;
      if (!target.hasAttribute("tabindex")) target.setAttribute("tabindex", "-1");
      target.focus({ preventScroll: true });
      target.scrollIntoView({ block: "start" });
    });
  }
}

/**
 * Navbar search, bottom navigation, skip link, and route links for the route now in the DOM.
 * @param {RouteContext} ctx
 */
export function syncRouteChrome(ctx) {
  syncNavbarSearchVisibility(ctx);
  syncBottomNav();
  syncSkipLinkTarget();
  applyRouteLinks(document);
}

/**
 * @param {RouteContext} [ctx]
 * @param {{ skipLoadingSkeleton?: boolean }} [options]
 */
export function hydrateRouteShell(ctx = currentRouteContext(), options = {}) {
  syncRouteChrome(ctx);
  hydrateHeroIcons(document);
  bindImageFallbacks(document);
  applyAINameConfig();
  addFooterProductLinks();
  applyTranslations(document);
  primeRouteLoadingUi(ctx, options);
}

/**
 * Loads a route module together with the exam and language configs its page reads, then starts the page.
 * @param {string} routeName
 * @param {string} initName
 * @param {{ loadCities?: boolean, initArgs?: unknown }} [options]
 */
async function initConfiguredRoute(routeName, initName, { loadCities = false, initArgs } = {}) {
  const [module] = await Promise.all([
    loadRouteModule(routeName),
    ensureExamConfig(),
    ensureLanguageConfig(),
    ...(loadCities ? [ensureCityDatabase()] : []),
  ]);
  return module[initName](initArgs);
}

/**
 * @param {RouteContext} [ctx]
 * @param {{ skipLoadingSkeleton?: boolean }} [options]
 */
export async function initRoutePage(ctx = currentRouteContext(), { skipLoadingSkeleton = false } = {}) {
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

  if (document.body.dataset.page === "error-404") return undefined;

  if (ctx.isUniversitiesPage || ctx.isComparePage || ctx.isUniversityPage || ctx.isProfilePage || ctx.isGuidePage) {
    // When the static snapshot serves public browsing, wake the backend quietly in the background
    // so UniFit and requirements checks are warm without showing a sleep banner over instant catalog pages.
    maybeWakeBackend({ silent: isStaticSnapshotReady() && !ctx.isProfilePage });
  }

  if (usesAdmissionsMembership) await ensureAdmissionsMembership();

  if (ctx.isComparePage) return initConfiguredRoute("compare", "initComparePage");
  if (ctx.isUniversitiesPage) return initConfiguredRoute("universities", "initUniversitiesPage", { loadCities: true });
  if (ctx.isUniversityPage) return initConfiguredRoute("university", "initUniversityPage", { initArgs: { skipLoadingSkeleton } });
  if (ctx.isGuidePage) return initConfiguredRoute("guide", "initGuidePage");
  if (ctx.isPrivacyPage || ctx.isTermsPage) {
    try {
      const module = await loadRouteModule(ctx.isPrivacyPage ? "privacy" : "terms");
      return module.initLegalPage();
    } catch (e) {
      console.warn("Legal page interactive module failed to load, keeping static markup:", e);
      return undefined;
    }
  }
  if (ctx.isProfilePage) return initConfiguredRoute("profile", "initProfilePage");
  return undefined;
}

/**
 * Sets up the route that client-side navigation just placed in the DOM.
 * @param {{ skipLoadingSkeleton?: boolean }} [options]
 */
export async function initializeCurrentRoute(options = {}) {
  syncBodyPageFromRoute();
  const ctx = currentRouteContext();
  hydrateRouteShell(ctx, options);

  const compareTray = document.getElementById("compareTray");
  if (compareTray && !ctx.isUniversitiesPage) {
    compareTray.hidden = true;
    compareTray.replaceChildren();
  }

  const mobileFilterToggle = document.getElementById("mobileFilterToggle");
  if (mobileFilterToggle && !ctx.isUniversitiesPage && !isNodeInParkedCatalog(mobileFilterToggle)) {
    mobileFilterToggle.hidden = true;
    mobileFilterToggle.remove();
  }

  await initRoutePage(ctx, options);
}
