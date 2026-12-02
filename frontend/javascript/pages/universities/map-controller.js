import { saveFilters } from "../../utils.js";
import { t } from "../../i18n.js";
import { ensureMapLibraries } from "./map-assets.js";
import { fadeIn } from "../../utils/motion-reveal.js";
import {
  LEAFLET_MAP_OPTIONS,
  MAP_CLUSTER_BASE_OPTIONS,
  MAP_MIN_ZOOM,
  MAP_OVERVIEW_CENTER,
  createMapCameraController,
} from "./map-camera.js";
import {
  bindMapResultsPanelClicks,
  buildMapPopupOptions,
  buildUniversityMarker,
  hydrateMapMarkerPopup,
  renderMapAttributionHtml,
  renderMapClusterIconHtml,
  resolveMapClusterLabel,
  updateMapResultsSelectionDom,
} from "./map-results-view.js";
import {
  createMapPointsLoader,
  createMapResultsLoader,
} from "./map-data-loader.js";

/**
 * Instantiates the Leaflet map, tile layer, zoom control, and cluster layer.
 * @param {any} L
 * @param {{ getOrder: () => Map<string, number>, onClusterClick: Function, onPopupOpen: Function, onPopupClose: Function, onMoveEnd: Function }} hooks
 */
function mountLeafletMap(L, hooks) {
  const mapInstance = L.map("mapContainer", LEAFLET_MAP_OPTIONS).setView(MAP_OVERVIEW_CENTER, MAP_MIN_ZOOM);

  L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
    noWrap: false,
    attribution: renderMapAttributionHtml().toString(),
  }).addTo(mapInstance);

  L.control.zoom({
    position: "topleft",
    zoomInTitle: t("universities.map_controls.zoom_in", "Zoom in"),
    zoomOutTitle: t("universities.map_controls.zoom_out", "Zoom out"),
  }).addTo(mapInstance);

  const markersLayer = L.markerClusterGroup({
    ...MAP_CLUSTER_BASE_OPTIONS,
    iconCreateFunction(cluster) {
      const label = resolveMapClusterLabel(cluster.getAllChildMarkers(), hooks.getOrder());
      return L.divIcon({
        html: renderMapClusterIconHtml(label, cluster.getChildCount()).toString(),
        className: "cluster-icon-container",
        iconSize: null,
      });
    },
  });

  markersLayer.on("clusterclick", hooks.onClusterClick);
  mapInstance.on("popupopen", hooks.onPopupOpen);
  mapInstance.on("popupclose", hooks.onPopupClose);
  mapInstance.on("moveend", hooks.onMoveEnd);
  mapInstance.addLayer(markersLayer);
  return { mapInstance, markersLayer };
}

/**
 * Coordinates the Leaflet catalog map, marker clusters, popups, and lifecycle cleanup.
 * @param {Record<string, any>} ctx
 */
export function createUniversitiesMapController(ctx) {
  const {
    el, state, apiState, savedUniversityIds,
    getFocusUniId, isFocusUniDone, setFocusUniDone,
    setLastRenderedItems, getLastRenderedItems,
    setViewModesReady, syncViewModeControls,
    scheduleSyncWorkspaceDepth, updateUnifitWarningBanner,
    renderCompareTray, syncCardActionState,
    renderRecentlyViewedBar, updateMobileFilterUi,
    isCompareSelectionMode, toggleCompareUniversity,
    openUniversityDetail, universityLinkAttrs, renderCard,
    buildParams, buildAiSortPayload,
    fetchUniversities, fetchUniversitiesAiSort, fetchAndRender,
  } = ctx;

  let disposed = false;
  let mapInstance = null;
  let markersLayer = null;
  let markersByUniId = new Map();
  let lastMarkersSignature = "";
  const mapPopupLoads = new Map();
  let activeMapUniId = "";
  let mapPopupOpenCount = 0;
  let suppressMapCloseClear = false;
  let mapInitPromise = null;
  let mapWarmupScheduled = false;
  let pendingMapFocusId = "";
  let mapResizeTimer = 0;
  let postSwitchInvalidateTimer = 0;
  let warmupHandle = 0;
  let warmupUsesIdle = false;
  let needsInitialMapFrame = true;
  const popupCloseTimers = new Set();
  const domAbortController = new AbortController();

  function updateMapResultsSelection(uniId) {
    activeMapUniId = String(uniId || "").trim();
    updateMapResultsSelectionDom(el.mapResults, activeMapUniId);
  }

  const resultsLoader = createMapResultsLoader({
    el, state, savedUniversityIds,
    getActiveMapUniId: () => activeMapUniId,
    setActiveMapUniId: (id) => { activeMapUniId = id; },
    getFocusUniId, setLastRenderedItems, getLastRenderedItems,
    updateUnifitWarningBanner, renderCompareTray, syncCardActionState,
    renderRecentlyViewedBar, updateMobileFilterUi, scheduleSyncWorkspaceDepth,
    renderCard, buildParams, buildAiSortPayload,
    fetchUniversities, fetchUniversitiesAiSort,
    onOrderChanged: () => {
      if (markersLayer && typeof markersLayer.refreshClusters === "function") markersLayer.refreshClusters();
    },
    onInitialFrameReady: (sourceItems) => {
      if (!activeMapUniId && !getFocusUniId() && state.viewMode === "map" && mapInstance) {
        camera.frameToVisibleResults(sourceItems);
        needsInitialMapFrame = false;
      }
    },
    isDisposed: () => disposed,
  });

  const camera = createMapCameraController({
    getMapInstance: () => mapInstance,
    getMapContainer: () => el.mapContainer,
    getMarkersByUniId: () => markersByUniId,
    getMapResultsItems: () => resultsLoader.getItems(),
    getActiveMapUniId: () => activeMapUniId,
    updateSelection: updateMapResultsSelection,
    setPendingFocusId: (id) => { pendingMapFocusId = id; },
    isMapMode: () => state.viewMode === "map",
    isDisposed: () => disposed,
    setSuppressCloseClear: (value) => { suppressMapCloseClear = value; },
  });

  const pointsLoader = createMapPointsLoader({
    state, apiState, savedUniversityIds, buildParams,
    getMapInstance: () => mapInstance,
    onPointsLoaded: (points) => updateMapMarkers(points, { renderResults: false }),
    isDisposed: () => disposed,
  });

  bindMapResultsPanelClicks(el.mapResults, domAbortController.signal, {
    onLoadMore: () => { resultsLoader.loadNext().catch((error) => console.warn("Map results pagination failed", error)); },
    isCompareSelectionMode,
    toggleCompareUniversity,
    openUniversityDetail,
    focusUniversity: (uniId) => camera.focusUniversity(uniId, { openPopup: true, fly: true, zoom: 14 }),
  });

  function updateMapMarkers(items, options = {}) {
    if (disposed || !mapInstance || !markersLayer || !window.L) return;
    if (options.renderResults !== false) resultsLoader.renderPanel(items);
    const nextSignature = items
      .map((u) => `${u?.id ?? ""}:${u?.coordinates?.lat ?? ""}:${u?.coordinates?.lon ?? ""}:${u?.map_label ?? ""}:${u?.name ?? ""}`)
      .join("|");
    if (nextSignature === lastMarkersSignature && (items.length === 0 || markersByUniId.size > 0)) {
      if (pendingMapFocusId || (getFocusUniId() && !isFocusUniDone())) {
        camera.applyPostUpdateFocus({
          pendingFocusId: pendingMapFocusId,
          clearPendingFocus: () => { pendingMapFocusId = ""; },
          focusUniId: getFocusUniId(),
          isFocusDone: isFocusUniDone,
          setFocusDone: setFocusUniDone,
        });
      }
      return;
    }

    const L = window.L;
    markersLayer.clearLayers();
    markersByUniId = new Map();
    lastMarkersSignature = nextSignature;

    const popupOptions = buildMapPopupOptions(L, window.matchMedia("(max-width: 768px)").matches);
    const markerDeps = {
      popupOptions,
      findLoadedCard: resultsLoader.findLoadedCard,
      renderCard,
      universityLinkAttrs,
      getActiveMapUniId: () => activeMapUniId,
      onPopupOpen: (marker, point) => {
        hydrateMapMarkerPopup(marker, point, {
          isDisposed: () => disposed,
          isCurrentMarker: (id, target) => markersByUniId.get(id) === target,
          findLoadedCard: resultsLoader.findLoadedCard,
          popupLoads: mapPopupLoads,
          renderCard,
          universityLinkAttrs,
          ensurePopupFitsInMap: camera.ensurePopupFitsInMap,
          syncCardActionState,
        }).catch((error) => console.warn("Map university card failed to load", error));
      },
      onFlyToMarker: (uniId, latLng) => camera.flyToUniversity(uniId, latLng, { openPopup: true, zoom: 16 }),
    };

    const newMarkers = [];
    items.forEach((u, index) => {
      const created = buildUniversityMarker(L, u, index, markerDeps);
      if (!created) return;
      newMarkers.push(created.marker);
      markersByUniId.set(created.uniId, created.marker);
    });
    markersLayer.addLayers(newMarkers);
    camera.applyPostUpdateFocus({
      pendingFocusId: pendingMapFocusId,
      clearPendingFocus: () => { pendingMapFocusId = ""; },
      focusUniId: getFocusUniId(),
      isFocusDone: isFocusUniDone,
      setFocusDone: setFocusUniDone,
    });
  }

  const onClusterClick = (a) => { mapInstance?.flyToBounds(a.layer.getBounds(), { padding: [80, 80], duration: 1.0 }); };
  const onMapPopupOpen = () => { mapPopupOpenCount += 1; };
  const onMapPopupClose = (e) => {
    if (suppressMapCloseClear || markersByUniId.size === 0) return;
    const source = e.popup && typeof e.popup.getSource === "function" ? e.popup.getSource() : e.popup?._source;
    const closedUniId = source?.options?.uniId;
    if (!closedUniId || closedUniId !== activeMapUniId) return;
    const closeCount = mapPopupOpenCount;
    const timerId = window.setTimeout(() => {
      popupCloseTimers.delete(timerId);
      if (disposed || mapPopupOpenCount !== closeCount) return;
      if (closedUniId === activeMapUniId) updateMapResultsSelection("");
    }, 0);
    popupCloseTimers.add(timerId);
  };

  async function initMap() {
    if (disposed) return null;
    if (mapInstance) return mapInstance;
    if (mapInitPromise) return mapInitPromise;
    mapInitPromise = (async () => {
      const L = await ensureMapLibraries();
      if (disposed || mapInstance) return mapInstance;
      if (!document.getElementById("mapContainer")) return null;
      const mounted = mountLeafletMap(L, {
        getOrder: resultsLoader.getOrder,
        onClusterClick,
        onPopupOpen: onMapPopupOpen,
        onPopupClose: onMapPopupClose,
        onMoveEnd: pointsLoader.scheduleRefresh,
      });
      mapInstance = mounted.mapInstance;
      markersLayer = mounted.markersLayer;
      return mapInstance;
    })().catch((error) => {
      mapInitPromise = null;
      throw error;
    });
    return mapInitPromise;
  }

  function warmMapMode() {
    if (disposed || mapInstance || mapWarmupScheduled) return;
    mapWarmupScheduled = true;
    const startWarmup = () => {
      warmupHandle = 0;
      if (disposed) return;
      ensureMapLibraries()
        .then(() => {
          if (disposed) return;
          setViewModesReady(true);
          syncViewModeControls();
        })
        .catch((error) => console.warn("Map warmup failed", error));
    };
    if (typeof window.requestIdleCallback === "function") {
      warmupUsesIdle = true;
      warmupHandle = window.requestIdleCallback(startWarmup, { timeout: 1000 });
    } else {
      warmupUsesIdle = false;
      warmupHandle = window.setTimeout(startWarmup, 0);
    }
  }

  function applyViewVisibility(mode, { animate = false } = {}) {
    if (el.list) el.list.style.display = mode === "list" ? "grid" : "none";
    if (el.pagination) el.pagination.style.display = mode === "list" ? "flex" : "none";
    if (el.mapStage) el.mapStage.style.display = mode === "map" ? "grid" : "none";
    if (animate) fadeIn(mode === "map" ? el.mapStage : el.list);
    if (mode !== "map") resultsLoader.disconnectObserver();
  }

  async function switchView(mode, shouldFetch = false, { animate = false } = {}) {
    const changed = state.viewMode !== mode;
    state.viewMode = mode;
    saveFilters(state);
    syncViewModeControls();

    const lastRenderedItems = getLastRenderedItems();
    if (mode === "map" && Array.isArray(lastRenderedItems) && lastRenderedItems.length > 0) {
      resultsLoader.renderPanel(lastRenderedItems);
    }
    applyViewVisibility(mode, { animate: animate && changed });
    scheduleSyncWorkspaceDepth();

    if (mode === "map") {
      await initMap();
      if (disposed || state.viewMode !== "map" || !mapInstance) return;
      mapInstance.invalidateSize({ pan: false, animate: false });
      const latestItems = getLastRenderedItems();
      if (latestItems.length > 0) updateMapMarkers(latestItems, { renderResults: false });
      if (needsInitialMapFrame && !getFocusUniId()) {
        camera.frameToVisibleResults(resultsLoader.getCount() ? resultsLoader.getItems() : latestItems);
        needsInitialMapFrame = false;
      }
      pointsLoader.refresh({ force: true }).catch((error) => console.warn("Map points refresh failed", error));
      if (postSwitchInvalidateTimer) window.clearTimeout(postSwitchInvalidateTimer);
      postSwitchInvalidateTimer = window.setTimeout(() => {
        postSwitchInvalidateTimer = 0;
        if (!disposed && mapInstance) mapInstance.invalidateSize({ pan: false, animate: false });
      }, 100);
    }
    if (shouldFetch) fetchAndRender({ preserveVisibleResults: true, animateResults: false });
  }

  function resetForEmptySaved() {
    resultsLoader.resetEmpty();
    updateMapMarkers([], { renderResults: false });
  }

  function scheduleInvalidateSize(delayMs = 150) {
    if (disposed || state.viewMode !== "map" || !mapInstance) return;
    if (mapResizeTimer) window.clearTimeout(mapResizeTimer);
    mapResizeTimer = window.setTimeout(() => {
      mapResizeTimer = 0;
      if (!disposed && mapInstance) mapInstance.invalidateSize();
    }, delayMs);
  }

  function dispose() {
    disposed = true;
    domAbortController.abort();
    camera.dispose();
    resultsLoader.dispose();
    pointsLoader.dispose();
    if (mapResizeTimer) { window.clearTimeout(mapResizeTimer); mapResizeTimer = 0; }
    if (postSwitchInvalidateTimer) { window.clearTimeout(postSwitchInvalidateTimer); postSwitchInvalidateTimer = 0; }
    if (warmupHandle) {
      if (warmupUsesIdle && typeof window.cancelIdleCallback === "function") window.cancelIdleCallback(warmupHandle);
      else window.clearTimeout(warmupHandle);
      warmupHandle = 0;
    }
    for (const timerId of popupCloseTimers) window.clearTimeout(timerId);
    popupCloseTimers.clear();
    markersLayer?.off("clusterclick", onClusterClick);
    if (mapInstance) {
      mapInstance.off("popupopen", onMapPopupOpen);
      mapInstance.off("popupclose", onMapPopupClose);
      mapInstance.off("moveend", pointsLoader.scheduleRefresh);
      try { mapInstance.remove(); } catch { /* Ignore teardown errors if DOM node was already detached. */ }
      mapInstance = null;
    }
    markersLayer = null;
    markersByUniId = new Map();
    lastMarkersSignature = "";
    mapInitPromise = null;
  }

  return {
    switchView,
    initMap,
    warmMapMode,
    loadNextMapResults: resultsLoader.loadNext,
    refreshMapPoints: pointsLoader.refresh,
    updateMapMarkers,
    resetForEmptySaved,
    scheduleInvalidateSize,
    clearBoundsCache: pointsLoader.clearBoundsCache,
    hasMapInstance: () => Boolean(mapInstance),
    invalidateSize: (options) => { mapInstance?.invalidateSize(options); },
    getMapResultsCount: resultsLoader.getCount,
    dispose,
  };
}
