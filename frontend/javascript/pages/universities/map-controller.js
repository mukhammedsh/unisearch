import { saveFilters } from "../../utils.js";
import { t } from "../../i18n.js";
import { routeUniversityDetail } from "../../routes.js";
import {
  consumePendingCatalogMapState,
  rememberMapCoverSource,
  waitForCoverTransition,
} from "../../components/cover-transition.js";
import { rememberUniversitySeed } from "../university/seed-preview.js";
import { registerCatalogMapTransitionBridge } from "../../components/cover-transition-map.js";
import { ensureMapLibraries } from "./map-assets.js";
import { fadeIn } from "../../utils/motion-reveal.js";
import {
  LEAFLET_MAP_OPTIONS,
  MAP_CLUSTER_BASE_OPTIONS,
  MAP_FLY_DURATION_S,
  MAP_MIN_ZOOM,
  MAP_OVERVIEW_CENTER,
  createMapCameraController,
  createMapStandInController,
} from "./map-camera.js";
import {
  bindMapPopupSeedClicks,
  bindMapResultsPanelClicks,
  buildMapPopupOptions,
  buildUniversityMarker,
  enhanceMapPopupCloseButton,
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
  const initialCenter = Array.isArray(hooks.initialCenter) && hooks.initialCenter.length === 2
    ? hooks.initialCenter
    : MAP_OVERVIEW_CENTER;
  const initialZoom = Number.isFinite(hooks.initialZoom) ? hooks.initialZoom : MAP_MIN_ZOOM;
  const mapInstance = L.map("mapContainer", LEAFLET_MAP_OPTIONS).setView(initialCenter, initialZoom);

  const tileLayer = L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
    noWrap: false,
    attribution: renderMapAttributionHtml().toString(),
  });
  if (typeof hooks.onTilesReady === "function") {
    tileLayer.once("load", hooks.onTilesReady);
  }
  tileLayer.addTo(mapInstance);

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
  if (typeof hooks.onUserInteract === "function") {
    mapInstance.on("dragstart zoomstart click", hooks.onUserInteract);
  }
  mapInstance.addLayer(markersLayer);
  return { mapInstance, markersLayer };
}

function hasDistinctSavedCamera(restore) {
  if (!restore || !Array.isArray(restore.morphCenter) || !Array.isArray(restore.center)) return false;
  const zoomDiff = Math.abs((restore.zoom ?? MAP_MIN_ZOOM) - (restore.morphZoom ?? 15));
  const latDiff = Math.abs(restore.center[0] - restore.morphCenter[0]);
  const lonDiff = Math.abs(restore.center[1] - restore.morphCenter[1]);
  return zoomDiff >= 0.05 || latDiff >= 0.001 || lonDiff >= 0.001;
}

function scheduleSavedCameraRestore({
  getMapInstance,
  isReady,
  consumeSavedCamera,
  onDone,
  setTimer,
  clearTimer,
}) {
  void waitForCoverTransition().then(() => {
    const mapInstance = getMapInstance();
    if (!isReady() || !mapInstance) return;
    const savedCamera = consumeSavedCamera();
    if (!savedCamera) return;
    const finishRestore = () => {
      clearTimer();
      onDone();
    };
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) {
      mapInstance.setView(savedCamera.center, savedCamera.zoom, { animate: false });
      finishRestore();
      return;
    }
    mapInstance.once("moveend", finishRestore);
    setTimer(window.setTimeout(finishRestore, Math.round(MAP_FLY_DURATION_S * 1000) + 250));
    mapInstance.flyTo(savedCamera.center, savedCamera.zoom, {
      animate: true,
      duration: MAP_FLY_DURATION_S,
    });
  });
}

function buildCatalogMapTransitionBridge({
  el,
  state,
  isDisposed,
  getMapInstance,
  getMarkersByUniId,
  getActiveMapUniId,
  findLoadedCard,
  camera,
  setSuppressPointsRefresh,
}) {
  const getOpenPopupCard = (uniId) => {
    const cleanId = String(uniId || "").trim();
    if (!cleanId) return null;
    const popup = getMarkersByUniId().get(cleanId)?.getPopup?.();
    if (!popup?.isOpen?.()) return null;
    const card = popup.getElement?.()?.querySelector?.(".map-card-wrapper .uni-card");
    return card instanceof HTMLElement ? card : null;
  };
  const getUniversityCoordinates = (uniId) => {
    const cleanId = String(uniId || "").trim();
    if (!cleanId) return null;
    const marker = getMarkersByUniId().get(cleanId);
    const latLng = marker?.getLatLng?.();
    if (Number.isFinite(latLng?.lat) && Number.isFinite(latLng?.lng)) return { lat: latLng.lat, lon: latLng.lng };
    const item = findLoadedCard(cleanId);
    const lat = Number(item?.coordinates?.lat);
    const lon = Number(item?.coordinates?.lon);
    return Number.isFinite(lat) && Number.isFinite(lon) ? { lat, lon } : null;
  };
  const getUniversityHasPhoto = (uniId) => {
    const cleanId = String(uniId || "").trim();
    if (!cleanId) return false;
    const popupCard = getOpenPopupCard(cleanId);
    if (popupCard) {
      if (popupCard.querySelector("img.uni-media-img")) return true;
      if (popupCard.classList.contains("uni-card--no-media")) return false;
    }
    const item = findLoadedCard(cleanId);
    if (item && typeof item === "object") return item.cover_available !== false;
    const marker = getMarkersByUniId().get(cleanId);
    return typeof marker?.options?.coverAvailable === "boolean" ? marker.options.coverAvailable : true;
  };
  const captureViewState = () => {
    const mapInstance = getMapInstance();
    if (isDisposed() || state.viewMode !== "map" || !mapInstance) return null;
    const center = mapInstance.getCenter?.();
    const zoom = mapInstance.getZoom?.();
    if (!center || !Number.isFinite(center.lat) || !Number.isFinite(center.lng) || !Number.isFinite(zoom)) return null;
    const activeUniId = getActiveMapUniId();
    const activeMarker = activeUniId ? getMarkersByUniId().get(activeUniId) : null;
    let popupOpen = false;
    try { popupOpen = Boolean(activeMarker?.getPopup?.()?.isOpen?.()); } catch { popupOpen = false; }
    const railList = el.mapResults?.querySelector?.(".u-map-results-list");
    const railScrollTop = railList instanceof HTMLElement ? Math.max(0, Math.round(railList.scrollTop || 0)) : 0;
    return { center: [center.lat, center.lng], zoom, activeUniId, popupOpen, railScrollTop };
  };
  return {
    getMapContainer: () => (state.viewMode === "map" && el.mapContainer instanceof HTMLElement ? el.mapContainer : null),
    getUniversityCoordinates,
    getUniversityHasPhoto,
    getOpenPopupCard,
    captureViewState,
    async prepareForCoverTransition(coordinates, options) {
      setSuppressPointsRefresh(true);
      try {
        const ready = await camera.prepareForCoverTransition(coordinates, options);
        if (!ready) setSuppressPointsRefresh(false);
        return ready;
      } catch {
        setSuppressPointsRefresh(false);
        return false;
      }
    },
  };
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
    setViewModesReady, syncViewModeControls, syncSectionUrl,
    scheduleSyncWorkspaceDepth, updateUnifitWarningBanner,
    renderCompareTray, syncCardActionState,
    renderRecentlyViewedBar, updateMobileFilterUi,
    isCompareSelectionMode, toggleCompareUniversity,
    openUniversityDetail, universityLinkAttrs, renderCard,
    buildParams, buildAiSortPayload,
    fetchUniversities, fetchUniversitiesAiSort, fetchAndRender,
  } = ctx;

  const initialMapRestore = consumePendingCatalogMapState();
  let pendingSavedCameraRestore = hasDistinctSavedCamera(initialMapRestore)
    ? { center: initialMapRestore.center, zoom: initialMapRestore.zoom }
    : null;
  let disposed = false;
  let mapInstance = null;
  let markersLayer = null;
  let markersByUniId = new Map();
  let lastMarkersSignature = "";
  const mapPopupLoads = new Map();
  let activeMapUniId = String(initialMapRestore?.activeUniId || "").trim();
  let pendingRestoredPopupId = initialMapRestore?.popupOpen ? activeMapUniId : "";
  let pendingRestoredRailScrollTop = Number.isFinite(initialMapRestore?.railScrollTop) && initialMapRestore.railScrollTop > 0
    ? initialMapRestore.railScrollTop
    : null;
  let mapPopupOpenCount = 0;
  let suppressMapCloseClear = false;
  let suppressPointsRefresh = false;
  let mapInitPromise = null;
  let mapWarmupScheduled = false;
  let pendingMapFocusId = "";
  let mapResizeTimer = 0;
  let postSwitchInvalidateTimer = 0;
  let cameraRestoreTimer = 0;
  let warmupHandle = 0;
  let warmupUsesIdle = false;
  let needsInitialMapFrame = !initialMapRestore;
  const popupCloseTimers = new Set();
  const domAbortController = new AbortController();
  const standIns = createMapStandInController({
    getMapContainer: () => el.mapContainer,
    isDisposed: () => disposed,
    waitForCoverTransition,
  });

  function openPendingRestoredPopup() {
    if (disposed || !pendingRestoredPopupId || !markersByUniId.has(pendingRestoredPopupId)) return;
    const restoredId = pendingRestoredPopupId;
    pendingRestoredPopupId = "";
    const restoredMarker = markersByUniId.get(restoredId);
    updateMapResultsSelection(restoredId);
    standIns.awaitRestoredPopup(restoredId);
    restoredMarker?.setZIndexOffset?.(1200);
    restoredMarker?.openPopup?.();
  }

  function applyPendingRailScroll() {
    if (pendingRestoredRailScrollTop === null) return;
    const railList = el.mapResults?.querySelector?.(".u-map-results-list");
    if (!(railList instanceof HTMLElement)) return;
    railList.scrollTop = pendingRestoredRailScrollTop;
    pendingRestoredRailScrollTop = null;
  }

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
    onPanelRendered: applyPendingRailScroll,
    onInitialFrameReady: (sourceItems) => {
      const keepActiveSelection = Boolean(
        activeMapUniId
        && Array.isArray(sourceItems)
        && sourceItems.some((item) => String(item?.id || "").trim() === activeMapUniId)
      );
      if (!keepActiveSelection && !getFocusUniId() && state.viewMode === "map" && mapInstance) {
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

  const findSeedUniversity = (uniId) => resultsLoader.findLoadedCard(uniId)
    || getLastRenderedItems?.().find((item) => String(item?.id || "").trim() === uniId)
    || null;

  bindMapPopupSeedClicks(el.mapContainer, domAbortController.signal, findSeedUniversity);

  bindMapResultsPanelClicks(el.mapResults, domAbortController.signal, {
    onLoadMore: () => { resultsLoader.loadNext().catch((error) => console.warn("Map results pagination failed", error)); },
    isCompareSelectionMode,
    toggleCompareUniversity,
    getActiveMapUniId: () => activeMapUniId,
    openUniversityDetail: (uniId, options = {}) => {
      const href = routeUniversityDetail(uniId);
      rememberMapCoverSource(uniId, href, options.triggerEl || null);
      rememberUniversitySeed(findSeedUniversity(String(uniId || "").trim()), href);
      openUniversityDetail(uniId);
    },
    focusUniversity: (uniId) => camera.focusUniversity(uniId, { openPopup: true, fly: true, zoom: 14 }),
  });

  registerCatalogMapTransitionBridge(buildCatalogMapTransitionBridge({
    el,
    state,
    isDisposed: () => disposed,
    getMapInstance: () => mapInstance,
    getMarkersByUniId: () => markersByUniId,
    getActiveMapUniId: () => activeMapUniId,
    findLoadedCard: resultsLoader.findLoadedCard,
    camera,
    setSuppressPointsRefresh: (val) => { suppressPointsRefresh = val; },
  }));

  function updateMapMarkers(items, options = {}) {
    if (disposed || !mapInstance || !markersLayer || !window.L) return;
    if (options.renderResults !== false) {
      resultsLoader.renderPanel(items);
      applyPendingRailScroll();
    }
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
          onHydrated: standIns.handlePopupHydrated,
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
    if (!pendingSavedCameraRestore) openPendingRestoredPopup();
    camera.applyPostUpdateFocus({
      pendingFocusId: pendingMapFocusId,
      clearPendingFocus: () => { pendingMapFocusId = ""; },
      focusUniId: getFocusUniId(),
      isFocusDone: isFocusUniDone,
      setFocusDone: setFocusUniDone,
    });
  }

  const onClusterClick = (a) => { mapInstance?.flyToBounds(a.layer.getBounds(), { padding: [80, 80], duration: MAP_FLY_DURATION_S }); };
  const onMapPopupOpen = (e) => {
    mapPopupOpenCount += 1;
    enhanceMapPopupCloseButton(e?.popup);
  };
  const onMapMoveEnd = () => {
    if (suppressPointsRefresh) return;
    pointsLoader.scheduleRefresh();
  };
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
        initialCenter: initialMapRestore?.morphCenter || initialMapRestore?.center,
        initialZoom: initialMapRestore?.morphZoom ?? initialMapRestore?.zoom,
        onTilesReady: standIns.clearTiles,
        onUserInteract: standIns.clearPopup,
        getOrder: resultsLoader.getOrder,
        onClusterClick,
        onPopupOpen: onMapPopupOpen,
        onPopupClose: onMapPopupClose,
        onMoveEnd: onMapMoveEnd,
      });
      mapInstance = mounted.mapInstance;
      markersLayer = mounted.markersLayer;
      standIns.armFallbackTimers();
      if (pendingSavedCameraRestore) {
        scheduleSavedCameraRestore({
          getMapInstance: () => mapInstance,
          isReady: () => !disposed && state.viewMode === "map",
          consumeSavedCamera: () => {
            const saved = pendingSavedCameraRestore;
            pendingSavedCameraRestore = null;
            return saved;
          },
          onDone: openPendingRestoredPopup,
          setTimer: (id) => { cameraRestoreTimer = id; },
          clearTimer: () => {
            if (cameraRestoreTimer) {
              window.clearTimeout(cameraRestoreTimer);
              cameraRestoreTimer = 0;
            }
          },
        });
      }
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
    if (changed) syncSectionUrl?.();
    syncViewModeControls();

    const lastRenderedItems = getLastRenderedItems();
    if (mode === "map" && Array.isArray(lastRenderedItems) && lastRenderedItems.length > 0) {
      resultsLoader.renderPanel(lastRenderedItems);
      applyPendingRailScroll();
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
    registerCatalogMapTransitionBridge(null);
    domAbortController.abort();
    camera.dispose();
    resultsLoader.dispose();
    pointsLoader.dispose();
    if (mapResizeTimer) { window.clearTimeout(mapResizeTimer); mapResizeTimer = 0; }
    if (postSwitchInvalidateTimer) { window.clearTimeout(postSwitchInvalidateTimer); postSwitchInvalidateTimer = 0; }
    if (cameraRestoreTimer) { window.clearTimeout(cameraRestoreTimer); cameraRestoreTimer = 0; }
    pendingSavedCameraRestore = null;
    standIns.dispose();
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
      mapInstance.off("moveend", onMapMoveEnd);
      mapInstance.off("dragstart zoomstart click", standIns.clearPopup);
      try { mapInstance.remove(); } catch { /* Ignore teardown errors if DOM node was already detached. */ }
      mapInstance = null;
    }
    markersLayer = null;
    markersByUniId = new Map();
    lastMarkersSignature = "";
    mapInitPromise = null;
  }

  function hasFocusedUniversity(uniId) {
    const id = String(uniId || "").trim();
    if (!id) return false;
    return markersByUniId.has(id) || Boolean(resultsLoader.findLoadedCard(id));
  }

  function frameFallbackResults() {
    if (disposed || state.viewMode !== "map" || !mapInstance || !needsInitialMapFrame) return;
    const sourceItems = resultsLoader.getCount() ? resultsLoader.getItems() : getLastRenderedItems();
    camera.frameToVisibleResults(sourceItems);
    needsInitialMapFrame = false;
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
    hasFocusedUniversity,
    frameFallbackResults,
    invalidateSize: (options) => { mapInstance?.invalidateSize(options); },
    getMapResultsCount: resultsLoader.getCount,
    dispose,
  };
}
