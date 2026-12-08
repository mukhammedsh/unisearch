import {
  API_BASE,
  debounce,
  loadProfileForApi,
  markMotionEnter,
} from "../../utils.js";
import { setHtml } from "../../utils/html.js";
import { getCurrentLanguage } from "../../i18n.js";
import { convert, getPreferredCurrency } from "../../currency.js";
import { SESSION_MAP_POINTS_CACHE_MAX } from "./api-client.js";
import { loadStaticCatalog } from "../../utils/static-snapshot.js";
import { profileRequiresServerCatalogCosts, queryStaticMapPoints } from "./snapshot-filter.js";
import { setTextWithFade } from "../../utils/motion-reveal.js";
import { clampMapPointsBounds, isPointInsideBounds } from "./map-camera.js";
import {
  buildMapResultsOrder,
  filterUniqueMapItems,
  refreshMapResultsFooterView,
  renderMapResultsLoadFailedHtml,
  renderMapResultsPanelView,
} from "./map-results-view.js";
import { passesClientFilters } from "./client-filters.js";

const MAP_RESULTS_PAGE_SIZE = 100;

const MAP_POINTS_IGNORED_PARAMS = [
  "fields", "page", "limit", "sort", "view",
  "practice_vs_science", "social_vs_hardcore", "budget_vs_prestige", "city_vs_campus",
];

/**
 * Prepares query params and clamped bounding rectangle for a map-points request.
 * @param {URLSearchParams} baseParams
 * @param {{ getWest: () => number, getSouth: () => number, getEast: () => number, getNorth: () => number }} bounds
 * @param {{ sort?: string }} [options]
 * @returns {{ params: URLSearchParams, rect: { west: number, south: number, east: number, north: number } }}
 */
export function buildMapPointsParams(baseParams, bounds, { sort = "" } = {}) {
  const params = new URLSearchParams(baseParams);
  MAP_POINTS_IGNORED_PARAMS.forEach((key) => params.delete(key));
  if (sort === "uni_ai") params.delete("major");
  const rect = clampMapPointsBounds(bounds);
  params.set("west", String(rect.west));
  params.set("south", String(rect.south));
  params.set("east", String(rect.east));
  params.set("north", String(rect.north));
  return { params, rect };
}

/**
 * Builds the POST payload for `/universities/profiled` when fetching map pins.
 * @param {Record<string, string>} paramsObj
 * @param {Record<string, any>} profile
 * @returns {Record<string, any>}
 */
export function buildProfiledMapPointsPayload(paramsObj, profile) {
  const payload = { ...paramsObj, profile, fields: "map", sort: "rank_asc", page: 1, limit: 2000 };
  delete payload.west;
  delete payload.south;
  delete payload.east;
  delete payload.north;
  return payload;
}

/**
 * Manages paginated results loading, client-side filtering, order lookup, and infinite-scroll observer for the map rail.
 * @param {Record<string, any>} deps
 */
export function createMapResultsLoader(deps) {
  const {
    el, state, savedUniversityIds,
    getActiveMapUniId, setActiveMapUniId, getFocusUniId,
    setLastRenderedItems, getLastRenderedItems,
    updateUnifitWarningBanner, renderCompareTray, syncCardActionState,
    renderRecentlyViewedBar, updateMobileFilterUi, scheduleSyncWorkspaceDepth,
    renderCard, buildParams, buildAiSortPayload,
    fetchUniversities, fetchUniversitiesAiSort,
    onOrderChanged, onInitialFrameReady, onPanelRendered, isDisposed,
  } = deps;

  let items = [];
  let order = new Map();
  let page = 0;
  let total = 0;
  let hasMore = false;
  let loadingMore = false;
  let loadFailed = false;
  let runSeq = 0;
  let observer = null;

  const getFooterState = () => ({ shown: items.length, total, hasMore, loadingMore, loadFailed });

  function syncOrder() {
    order = buildMapResultsOrder(items);
    onOrderChanged(order);
  }

  function disconnectObserver() {
    if (observer) {
      observer.disconnect();
      observer = null;
    }
  }

  function syncObserver() {
    disconnectObserver();
    if (isDisposed() || !hasMore || loadingMore || state.viewMode !== "map") return;
    const list = el.mapResults?.querySelector(".u-map-results-list");
    const loadMoreButton = list?.querySelector('[data-action="load-more-map-results"]');
    if (!list || !loadMoreButton || typeof IntersectionObserver === "undefined") return;
    observer = new IntersectionObserver((entries) => {
      if (!entries.some((entry) => entry.isIntersecting)) return;
      loadNext({ reset: false }).catch((error) => console.warn("Map results pagination failed", error));
    }, { root: list, rootMargin: "0px 0px 320px 0px", threshold: 0.01 });
    observer.observe(loadMoreButton);
  }

  function renderPanel(nextItems, options = {}) {
    const profile = loadProfileForApi();
    const result = renderMapResultsPanelView({
      container: el.mapResults,
      items: nextItems,
      allItems: items,
      append: options.append === true,
      activeMapUniId: getActiveMapUniId(),
      focusUniId: getFocusUniId(),
      footerState: getFooterState(),
      userBudget: Number.parseFloat(profile.budget),
      renderCard,
      isSavedView: Boolean(state.saved_view),
      savedCount: savedUniversityIds.size,
    });
    setActiveMapUniId(result.activeMapUniId);
    syncObserver();
    return result;
  }

  function refreshFooter() {
    if (refreshMapResultsFooterView(el.mapResults, getFooterState())) {
      syncObserver();
    }
  }

  async function fetchPage(targetPage) {
    const clientFiltered = Boolean(state.only_saved || state.only_reviewed);
    if (state.sort === "uni_ai") {
      const payload = buildAiSortPayload();
      payload.page = clientFiltered ? 1 : targetPage;
      payload.limit = clientFiltered ? 2000 : MAP_RESULTS_PAGE_SIZE;
      return fetchUniversitiesAiSort(payload);
    }
    const params = buildParams(true);
    params.set("page", String(clientFiltered ? 1 : targetPage));
    params.set("limit", String(clientFiltered ? 2000 : MAP_RESULTS_PAGE_SIZE));
    return fetchUniversities(params);
  }

  function applyLoadedPage({ data, reset, nextPage, animateResults }) {
    const rawItems = Array.isArray(data.items) ? data.items : [];
    const clientFiltered = Boolean(state.only_saved || state.only_reviewed);
    const uniqueItems = filterUniqueMapItems(rawItems, {
      existingItems: reset ? [] : items,
      onlySaved: Boolean(state.only_saved),
      onlyReviewed: Boolean(state.only_reviewed),
      savedUniversityIds,
    });

    items = reset ? uniqueItems : items.concat(uniqueItems);
    syncOrder();
    page = nextPage;
    total = clientFiltered ? items.length : Number(data.total || 0);
    hasMore = !clientFiltered && (nextPage * MAP_RESULTS_PAGE_SIZE) < total && rawItems.length > 0;
    setLastRenderedItems(items);
    state.lastCatalogTotal = total;
    setTextWithFade(el.total, String(total));
    updateUnifitWarningBanner();

    if (reset) onInitialFrameReady(items.length ? items : getLastRenderedItems());

    const panelResult = renderPanel(uniqueItems, { append: !reset });
    onPanelRendered?.();
    if (animateResults && panelResult?.changed !== false && uniqueItems.length) {
      const cards = Array.from(el.mapResults?.querySelectorAll(".u-map-results-list .uni-card") || []).slice(-uniqueItems.length);
      cards.forEach((card, index) => markMotionEnter(card, null, { limit: 1, staggerMs: Math.min(index * 12, 120) }));
    }
    renderCompareTray();
    syncCardActionState();
    renderRecentlyViewedBar();
    updateMobileFilterUi();
    scheduleSyncWorkspaceDepth();
  }

  async function loadNext({ reset = false, animateResults = true, preserveVisibleResults = false } = {}) {
    if (isDisposed() || loadingMore || (!reset && !hasMore)) return;
    const currentSeq = reset ? ++runSeq : runSeq;
    const nextPage = reset ? 1 : page + 1;
    const hasRenderedCards = items.length > 0 || Boolean(el.mapResults?.querySelector?.(".u-map-results-list .uni-card:not(.is-skeleton)"));
    const keepVisibleDuringFetch = reset && preserveVisibleResults && hasRenderedCards;
    if (reset && !keepVisibleDuringFetch) {
      items = [];
      page = 0;
      total = 0;
      hasMore = true;
      loadFailed = false;
      syncOrder();
    }
    loadingMore = true;
    loadFailed = false;
    if (!keepVisibleDuringFetch) refreshFooter();

    try {
      const data = await fetchPage(nextPage);
      if (isDisposed() || data?.__aborted || currentSeq !== runSeq || state.viewMode !== "map") return;
      applyLoadedPage({ data, reset, nextPage, animateResults });
    } catch (error) {
      if (isDisposed() || currentSeq !== runSeq || error?.name === "AbortError") return;
      loadFailed = true;
      hasMore = true;
      if (!items.length && el.mapResults) {
        if (el.mapResults.dataset) delete el.mapResults.dataset.mapResultsSig;
        setHtml(el.mapResults, renderMapResultsLoadFailedHtml(getFooterState()));
      }
      console.error(error);
    } finally {
      if (!isDisposed() && currentSeq === runSeq) {
        loadingMore = false;
        refreshFooter();
      }
    }
  }

  function resetEmpty() {
    items = [];
    syncOrder();
    page = 0;
    total = 0;
    hasMore = false;
    setLastRenderedItems([]);
    state.lastCatalogTotal = 0;
    if (el.total) el.total.textContent = "0";
    renderPanel([]);
  }

  return {
    loadNext,
    renderPanel,
    resetEmpty,
    disconnectObserver,
    findLoadedCard: (uniId) => items.find((item) => String(item?.id || "").trim() === uniId) || null,
    getItems: () => items,
    getOrder: () => order,
    getCount: () => items.length,
    dispose: disconnectObserver,
  };
}

/**
 * Fetches viewport map markers from static snapshots, profiled POST, or the map-points endpoint.
 * @param {Record<string, any>} deps
 */
export function createMapPointsLoader(deps) {
  const {
    state, apiState, savedUniversityIds,
    buildParams, getMapInstance, onPointsLoaded, isDisposed,
  } = deps;

  let runSeq = 0;
  let lastBounds = null;
  let fetchController = null;

  async function fetchFromApi(params, paramsObj, profile, rect, signal) {
    let response;
    let profiled = Date.now() >= apiState.profiledEndpointUnavailableUntil;
    if (profiled) {
      response = await fetch(`${API_BASE}/universities/profiled`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(buildProfiledMapPointsPayload(paramsObj, profile)),
        signal,
      });
      if (response.status === 404 || response.status === 405) {
        apiState.profiledEndpointUnavailableUntil = Date.now() + apiState.cacheTtlMs;
        profiled = false;
      }
    }
    if (!profiled) response = await fetch(`${API_BASE}/universities/map-points?${params.toString()}`, { signal });
    if (!response.ok) throw new Error("Map points API error");
    const data = await response.json();
    const rows = Array.isArray(data.items) ? data.items : [];
    return rows.filter((item) => (
      passesClientFilters(item, { onlySaved: state.only_saved, onlyReviewed: state.only_reviewed, savedIds: savedUniversityIds })
      && (!profiled || isPointInsideBounds(item, rect))
    ));
  }

  async function refresh({ force = false } = {}) {
    const mapInstance = getMapInstance();
    if (isDisposed() || !mapInstance || state.viewMode !== "map") return;
    const visibleBounds = mapInstance.getBounds();
    if (!force && lastBounds && lastBounds.contains(visibleBounds)) return;

    const requestBounds = visibleBounds.pad(0.35);
    const { params, rect } = buildMapPointsParams(buildParams(true), requestBounds, { sort: state.sort });
    const paramsObj = Object.fromEntries(params);
    const profile = loadProfileForApi();
    const pointsCache = apiState?.mapPointsCache instanceof Map ? apiState.mapPointsCache : null;
    const cacheKeyObj = { ...paramsObj };
    delete cacheKeyObj.west;
    delete cacheKeyObj.south;
    delete cacheKeyObj.east;
    delete cacheKeyObj.north;
    const pointsCacheKey = pointsCache
      ? JSON.stringify({
        params: cacheKeyObj,
        lang: getCurrentLanguage() || "eng",
        currency: getPreferredCurrency() || "USD",
        onlySaved: Boolean(state.only_saved),
        onlyReviewed: Boolean(state.only_reviewed),
        profile,
      })
      : "";
    const ttlMs = Number(apiState?.cacheTtlMs) || 30000;
    const cachedPoints = pointsCache && pointsCacheKey ? pointsCache.get(pointsCacheKey) : null;
    if (
      cachedPoints
      && (Date.now() - Number(cachedPoints.timestamp || 0)) < ttlMs
      && cachedPoints.bounds?.contains?.(visibleBounds)
    ) {
      lastBounds = cachedPoints.bounds;
      onPointsLoaded(cachedPoints.points);
      return;
    }

    const requestSeq = ++runSeq;
    fetchController?.abort();
    const controller = new AbortController();
    fetchController = controller;

    const savePointsCache = (points) => {
      if (!pointsCache || !pointsCacheKey) return;
      if (pointsCache.has(pointsCacheKey)) pointsCache.delete(pointsCacheKey);
      pointsCache.set(pointsCacheKey, { points, bounds: requestBounds, timestamp: Date.now() });
      while (pointsCache.size > SESSION_MAP_POINTS_CACHE_MAX) {
        const oldestKey = pointsCache.keys().next().value;
        if (oldestKey === undefined) break;
        pointsCache.delete(oldestKey);
      }
    };

    try {
      if (!profileRequiresServerCatalogCosts(profile, paramsObj)) {
        const staticCatalog = await loadStaticCatalog(paramsObj.lang || getCurrentLanguage() || "eng", { signal: controller.signal });
        if (staticCatalog) {
          if (isDisposed() || requestSeq !== runSeq || state.viewMode !== "map") return;
          const staticData = queryStaticMapPoints(staticCatalog, paramsObj, rect, {
            convertToUsd: (amount, currency) => convert(amount, currency, "USD"),
          });
          const points = filterUniqueMapItems(staticData.items, {
            onlySaved: Boolean(state.only_saved),
            onlyReviewed: Boolean(state.only_reviewed),
            savedUniversityIds,
          });
          lastBounds = requestBounds;
          savePointsCache(points);
          onPointsLoaded(points);
          return;
        }
      }

      const points = await fetchFromApi(params, paramsObj, profile, rect, controller.signal);
      if (isDisposed() || requestSeq !== runSeq || state.viewMode !== "map") return;
      lastBounds = requestBounds;
      savePointsCache(points);
      onPointsLoaded(points);
    } catch (error) {
      if (error?.name !== "AbortError") throw error;
    } finally {
      if (fetchController === controller) fetchController = null;
    }
  }

  const scheduleRefresh = debounce(() => {
    const mapInstance = getMapInstance();
    if (isDisposed() || state.viewMode !== "map" || !mapInstance) return;
    const visibleBounds = mapInstance.getBounds();
    if (lastBounds && lastBounds.contains(visibleBounds)) return;
    refresh().catch((error) => console.warn("Map points refresh failed", error));
  }, 250);

  return {
    refresh,
    scheduleRefresh,
    clearBoundsCache: () => { lastBounds = null; },
    dispose: () => {
      fetchController?.abort();
      fetchController = null;
      lastBounds = null;
    },
  };
}
