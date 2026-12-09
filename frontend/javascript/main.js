import { APP_EVENTS, emitAppEvent } from "./utils/app-events.js";
import { loadGlobalLayout, renderErrorScreen } from "./components.js";
import { classifyError, initNetworkStatusMonitor } from "./components/network-status.js";
import { isSettingsHistoryNavigation } from "./components/settings-navigation.js";
import { API_BASE, bindImageFallbacks, initTheme, initGlobalApiLoadingIndicator, frontendStaticAsset, prefersReducedMotion } from "./utils.js";
import { applyTranslations, ensureNamespaces, initI18n, namespacesForPage } from "./i18n.js";
import { hydrateHeroIcons } from "./icons.js";
import { extractUniversityIdFromLocation, isProfilePath, isUniversitiesListPath, isUniversityDetailPath, routeGuide } from "./routes.js";
import {
  focusRouteDestination,
  getActiveMain,
  replaceRouteDom,
  syncDocumentBase,
  syncDocumentHeadFromRoute,
} from "./components/app-router-dom.js";
import { collectRouteDisposers, getRequestedRouteModule, loadRouteModule } from "./route-modules.js";
import { fetchRouteHtml, prefetchRoute, shouldPrefetchLink } from "./route-prefetch.js";
import {
  applyAINameConfig,
  currentRouteContext,
  hydrateRouteShell,
  initializeCurrentRoute,
  initRoutePage,
  isAppRouteUrl,
  isFrontendRootPath,
  routePageFromPath,
  syncBodyPageFromRoute,
  syncRouteChrome,
} from "./route-shell.js";
import { safeParseUrl } from "./utils/runtime.js";
import { safeSessionStorage } from "./utils/safe-storage.js";
import { startRatesLoading } from "./currency.js";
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
import {
  evictParkedCatalog,
  getParkedCatalogReturnHref,
  hasMatchingParkedCatalog,
  parkCurrentCatalog,
  resumeParkedCatalog,
} from "./components/catalog-keep-alive.js";
import { hasInstantUniversityDetail } from "./pages/shared/cache.js";

const PROFILE_RETURN_URL_KEY = "unisearch_profile_return_url";
const GUIDE_SECTION_HASH_RE = /^#guide-[a-z0-9-]+$/i;

bindInfoTooltips();
/** @type {Map<number, { scrollY: number, mapState: ReturnType<NonNullable<ReturnType<typeof getCatalogMapTransitionBridge>>["captureViewState"]> }>} */
const historyEntryViewStates = new Map();
let lastLoadedAppRouteUrl = "";
let activeAppRouteHistoryIndex = 0;
let catalogBackHistoryIndex = null;
let appRouteNavigationSequence = 0;
/** @returns {Record<string, any> | null} */
function readHistoryState() {
  const { state } = window.history;
  return state && typeof state === "object" ? state : null;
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
  const state = readHistoryState();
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

let appRouteNavigationInFlight = null;
async function guardProfileRouteLeave(currentUrl, navigationSequence, options) {
  const profileModalOpen = document.getElementById("profileModal")?.classList.contains("is-open");
  if (document.body.dataset.page !== "profile" && !isProfilePath(currentUrl.pathname) && !profileModalOpen) {
    return true;
  }
  const profileModule = await loadRouteModule("profile");
  const canLeave = await profileModule.requestProfileNavigationClose();
  if (navigationSequence !== appRouteNavigationSequence) return false;
  if (canLeave !== false) return true;
  if (options.history === false) {
    const targetIndex = options.targetAppRouteHistoryIndex;
    const restoreIndex = options.restoreAppRouteHistoryIndex ?? activeAppRouteHistoryIndex;
    if (Number.isInteger(targetIndex) && Number.isInteger(restoreIndex)) {
      const delta = restoreIndex - targetIndex;
      if (delta) window.history.go(delta);
    } else if (lastLoadedAppRouteUrl) {
      const state = readHistoryState() || {};
      window.history.pushState({ ...state, appRoute: true, appRouteHistoryIndex: restoreIndex }, "", lastLoadedAppRouteUrl);
    }
  }
  return false;
}

function isCatalogMapCurrentlyActive() {
  const activeMain = getActiveMain();
  const mapStage = activeMain?.querySelector("#mapStage");
  const mapBtn = activeMain?.querySelector("#viewMapBtn");
  if (mapBtn?.classList.contains("active")) return true;
  return Boolean(mapStage instanceof HTMLElement && mapStage.style.display !== "none" && mapStage.offsetParent !== null);
}

function recordDepartedHistoryAndSnapshot(url, currentUrl, leavingUniversitiesPage, options) {
  const departedViewState = captureCurrentHistoryViewState();
  const favBtn = getActiveMain()?.querySelector('[data-saved-filter="favorites"]');
  const departedCatalogMeta = {
    scrollY: departedViewState.scrollY,
    mapState: departedViewState.mapState,
    mode: isCatalogMapCurrentlyActive() ? "map" : "list",
    onlySaved: Boolean(favBtn?.classList.contains("is-active")),
  };
  if (options.history !== false && !options.replace) {
    const prevState = readHistoryState() || {};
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
  return departedCatalogMeta;
}

function updateRouterHistoryState(url, options, { leavingUniversitiesPage, preserveScroll = false, savedHistoryViewState = null }) {
  if (options.history !== false) {
    const method = options.replace ? "replaceState" : "pushState";
    const nextHistoryIndex = options.replace ? activeAppRouteHistoryIndex : activeAppRouteHistoryIndex + 1;
    const state = readHistoryState() || {};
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

async function runCoverAwareViewTransition({ supportsViewTransition, animate, coverHandoff, signal, updateCallback }) {
  if (!supportsViewTransition) {
    await updateCallback();
    if (animate) getActiveMain()?.classList.add("route-enter");
    return;
  }
  if (coverHandoff?.prepareSource) {
    await coverHandoff.prepareSource(signal);
    signal.throwIfAborted();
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
    transition = document.startViewTransition(updateCallback);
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
}

async function resumeParkedCatalogRoute({ url, currentUrl, options, controller }) {
  const isReturningHistory = options.history === false;
  const isCatalogReturn = Boolean(options.preserveCatalogScroll || isReturningHistory);
  const savedHistoryViewState = resolveIncomingCatalogHistoryState(url, options);
  const disposeCallbacks = await collectRouteDisposers({
    currentPage: String(document.body.dataset.page || "").trim().toLowerCase(),
    currentPathPage: routePageFromPath(currentUrl.pathname),
    leavingUniversitiesPage: false,
  });
  const animate = !prefersReducedMotion();
  const supportsViewTransition = animate && typeof document.startViewTransition === "function";
  const reverseHandoff = takeReverseCoverHandoff(currentUrl, url);
  const activeReverseHandoff = supportsViewTransition ? reverseHandoff : null;
  clearPendingCatalogRestore();

  await runCoverAwareViewTransition({
    supportsViewTransition,
    animate,
    coverHandoff: activeReverseHandoff,
    signal: controller.signal,
    updateCallback: async () => {
      controller.signal.throwIfAborted();
      disposeCallbacks.forEach((dispose) => dispose());
      syncDocumentBase(url.pathname);
      updateRouterHistoryState(url, options, {
        leavingUniversitiesPage: false,
        preserveScroll: true,
        savedHistoryViewState,
      });
      if (activeReverseHandoff) {
        await activeReverseHandoff.inject();
      } else {
        resumeParkedCatalog({ restoreScroll: isCatalogReturn });
      }
      if (!isCatalogReturn) {
        window.scrollTo({ top: 0, left: 0, behavior: "auto" });
      }
    },
  });

  controller.signal.throwIfAborted();
  const ctx = currentRouteContext();
  syncRouteChrome(ctx);
  if (activeReverseHandoff) {
    await waitForCoverTransition();
  }
  window.requestAnimationFrame(() => {
    if (!controller.signal.aborted && lastLoadedAppRouteUrl === url.href) focusRouteDestination(url.hash);
  });
  return true;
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
    const state = readHistoryState() || {};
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

  appRouteNavigationInFlight?.abort();

  const controller = new AbortController();
  appRouteNavigationInFlight = controller;
  document.body.classList.add("route-loading");

  try {
    if (!leavingUniversitiesPage && hasMatchingParkedCatalog(url)) {
      return await resumeParkedCatalogRoute({ url, currentUrl, options, controller });
    }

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

    const departedCatalogMeta = recordDepartedHistoryAndSnapshot(url, currentUrl, leavingUniversitiesPage, options);
    const keepingAliveCatalog = leavingUniversitiesPage && isUniversityDetailPath(url.pathname);
    const disposeCallbacks = await collectRouteDisposers({
      currentPage: String(document.body.dataset.page || "").trim().toLowerCase(),
      currentPathPage: routePageFromPath(currentUrl.pathname),
      leavingUniversitiesPage: keepingAliveCatalog ? false : leavingUniversitiesPage,
    });

    await syncDocumentHeadFromRoute(nextDoc, url.href);
    controller.signal.throwIfAborted();

    const savedHistoryViewState = resolveIncomingCatalogHistoryState(url, options);

    const updateDomAndState = ({ preserveScroll = false } = {}) => {
      controller.signal.throwIfAborted();
      disposeCallbacks.forEach((dispose) => dispose());
      if (keepingAliveCatalog) {
        if (parkCurrentCatalog({ currentUrl, targetUrl: url, ...departedCatalogMeta })) {
          clearCatalogReturnSnapshot();
        } else {
          void getRequestedRouteModule("universities")?.then((m) => m.disposeUniversitiesPage()).catch((error) => console.warn("Catalog disposal failed:", error));
        }
      } else if (!isUniversityDetailPath(url.pathname)) {
        evictParkedCatalog();
      }
      replaceRouteDom(nextDoc);
      updateRouterHistoryState(url, options, {
        leavingUniversitiesPage,
        preserveScroll,
        savedHistoryViewState,
      });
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
      && getRequestedRouteModule("university")
      && hasInstantUniversityDetail(targetUniversityId),
    );
    const seedPreviewMod = forwardHandoff && targetUniversityId
      ? await import("./pages/university/seed-preview.js").catch(() => null)
      : null;
    controller.signal.throwIfAborted();
    const seedUniversity = forwardHandoff && targetUniversityId && !canRenderUniversityInTransition
      ? (seedPreviewMod?.peekUniversitySeed(targetUniversityId, url.href) || null)
      : null;
    seedPreviewMod?.clearUniversitySeed();
    const useSeededShellInTransition = Boolean(seedUniversity);

    let routeInitialized = false;
    await runCoverAwareViewTransition({
      supportsViewTransition,
      animate,
      coverHandoff,
      signal: controller.signal,
      updateCallback: async () => {
        updateDomAndState({ preserveScroll: Boolean(activeReverseHandoff?.preserveScroll) });
        if (!supportsViewTransition) return;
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
          seedPreviewMod?.mountUniversitySeedShell(seedUniversity);
          forwardHandoff.ensureMountedTarget();
        }
      },
    });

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

  const initialState = readHistoryState() || {};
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
      const preloadCover = Boolean(link.closest(".uni-card")?.querySelector("img.uni-media-img"));
      prefetchRoute(link.href, { preloadCover });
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
      const returnHref = getParkedCatalogReturnHref(window.location.href) || getCatalogReturnHref(window.location.href);
      const histState = readHistoryState();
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
      if (window.location.href === lastLoadedAppRouteUrl || isSettingsHistoryNavigation(event.state)) return;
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
    emitAppEvent(APP_EVENTS.languageChanged);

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
