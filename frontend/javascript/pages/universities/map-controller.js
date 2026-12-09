import { routeUniversityDetail } from "../../routes.js";
import { createRouteScope } from "../../utils/app-events.js";
import {
  consumePendingCatalogMapState,
  rememberMapCoverSource,
} from "../../components/cover-transition.js";
import { rememberUniversitySeed } from "../university/seed-preview.js";
import { buildCatalogMapTransitionBridge } from "./map-transition-bridge.js";
import { createMapLibrariesWarmup } from "./map-assets.js";
import { fadeIn } from "../../utils/motion-reveal.js";
import { createMapCameraController } from "./map-camera.js";
import { registerCatalogMapTransitionBridge } from "../../components/cover-transition-map.js";
import { bindMapPopupSeedClicks, bindMapResultsPanelClicks } from "./map-results-view.js";
import {
  createMapPointsLoader,
  createMapResultsLoader,
} from "./map-data-loader.js";
import { createMapMarkers, createMapSelection } from "./map-markers.js";
import { createMapViewRestore } from "./map-restore.js";
import { createMapSurface } from "./map-surface.js";

/**
 * Coordinates the Leaflet catalog map: view switching, Keep-Alive pause and resume, and teardown.
 * Markers, saved view state, camera moves, and data loading each have their own owner.
 * @param {Record<string, any>} deps
 */
export function createUniversitiesMapController(deps) {
  const { el, query, focus, view, compare, dataFlow, layoutSync, renderCard } = deps;
  const { state } = query;

  const initialMapRestore = consumePendingCatalogMapState();
  const routeScope = createRouteScope();
  const isDisposed = routeScope.isDisposed;
  let paused = false;
  let suppressPointsRefresh = false;
  let needsInitialMapFrame = !initialMapRestore;

  const selection = createMapSelection(el, initialMapRestore?.activeUniId);
  // Single internal coordinator object so cross-part callbacks never rely on TDZ forward references.
  const parts = {
    camera: null,
    restore: null,
    resultsLoader: null,
    markers: null,
    pointsLoader: null,
    surface: null,
  };

  const emptyMarkers = new Map();
  const getMapInstance = () => parts.surface?.get() ?? null;
  const getMarkersByUniId = () => parts.markers?.getByUniId() ?? emptyMarkers;

  const camera = parts.camera = createMapCameraController({
    getMapInstance,
    getMapContainer: () => el.mapContainer,
    getMarkersByUniId,
    getMapResultsItems: () => parts.resultsLoader?.getItems() ?? [],
    getActiveMapUniId: selection.get,
    updateSelection: selection.select,
    isMapMode: () => state.viewMode === "map",
    isDisposed,
    setSuppressCloseClear: (value) => parts.markers?.setSuppressCloseClear(value),
  });

  const restore = parts.restore = createMapViewRestore({
    el,
    initial: initialMapRestore,
    getMapInstance,
    getMarkersByUniId,
    selection,
    camera,
    isDisposed,
  });

  const resultsLoader = parts.resultsLoader = createMapResultsLoader({
    ...deps,
    getActiveMapUniId: selection.get,
    setActiveMapUniId: selection.set,
    onOrderChanged: () => parts.markers?.refreshClusters(),
    onPanelRendered: restore.applyRailScroll,
    onInitialFrameReady: (sourceItems) => {
      const activeId = selection.get();
      const keepActiveSelection = Boolean(
        activeId
        && Array.isArray(sourceItems)
        && sourceItems.some((item) => String(item?.id || "").trim() === activeId)
      );
      if (!keepActiveSelection && !focus.getId() && state.viewMode === "map" && getMapInstance()) {
        camera.frameToVisibleResults(sourceItems);
        needsInitialMapFrame = false;
      }
    },
    isDisposed,
  });

  const markers = parts.markers = createMapMarkers({
    selection,
    camera,
    getMapInstance,
    findLoadedCard: resultsLoader.findLoadedCard,
    renderCard,
    universityLinkAttrs: compare.universityLinkAttrs,
    syncCardActionState: compare.syncCardActionState,
    onPopupHydrated: restore.standIns.handlePopupHydrated,
    isDisposed,
  });

  const pointsLoader = parts.pointsLoader = createMapPointsLoader({
    ...deps,
    getMapInstance,
    onPointsLoaded: (points) => updateMapMarkers(points, { renderResults: false }),
    isDisposed,
  });

  const surface = parts.surface = createMapSurface({
    initial: initialMapRestore,
    isDisposed,
    hooks: {
      onTilesReady: restore.standIns.clearTiles,
      onUserInteract: restore.standIns.clearPopup,
      getOrder: resultsLoader.getOrder,
      onClusterClick: markers.onClusterClick,
      onPopupOpen: markers.onPopupOpen,
      onPopupClose: markers.onPopupClose,
      onMoveEnd: () => {
        if (!paused && !suppressPointsRefresh) pointsLoader.scheduleRefresh();
      },
      onMounted: (markersLayer) => {
        markers.attach(markersLayer);
        restore.standIns.armFallbackTimers();
        restore.flyToSavedCamera(() => !isDisposed() && state.viewMode === "map");
      },
    },
  });

  const warmup = createMapLibrariesWarmup(() => {
    view.setViewModesReady(true);
    view.syncViewModeControls();
  });

  const findSeedUniversity = (uniId) => resultsLoader.findLoadedCard(uniId)
    || dataFlow.getLastRenderedItems().find((item) => String(item?.id || "").trim() === uniId)
    || null;
  bindMapPopupSeedClicks(el.mapContainer, routeScope.signal, findSeedUniversity);
  bindMapResultsPanelClicks(el.mapResults, routeScope.signal, {
    onLoadMore: () => { resultsLoader.loadNext().catch((error) => console.warn("Map results pagination failed", error)); },
    isCompareSelectionMode: compare.isCompareSelectionMode,
    toggleCompareUniversity: compare.toggleCompareUniversity,
    getActiveMapUniId: selection.get,
    openUniversityDetail: (uniId, options = {}) => {
      const href = routeUniversityDetail(uniId);
      rememberMapCoverSource(uniId, href, options.triggerEl || null);
      rememberUniversitySeed(findSeedUniversity(String(uniId || "").trim()), href);
      compare.openUniversityDetail(uniId);
    },
    focusUniversity: (uniId) => camera.focusUniversity(uniId, { openPopup: true, fly: true, zoom: 14 }),
  });

  const mapTransitionBridge = buildCatalogMapTransitionBridge({
    el,
    state,
    isDisposed: () => isDisposed() || paused,
    getMapInstance,
    getMarkersByUniId,
    getActiveMapUniId: selection.get,
    findLoadedCard: resultsLoader.findLoadedCard,
    camera,
    setSuppressPointsRefresh: (val) => { suppressPointsRefresh = val; },
  });
  registerCatalogMapTransitionBridge(mapTransitionBridge);

  function clearPendingTimers() {
    surface.cancelTimers();
    restore.cancel();
    markers.cancelTimers();
  }

  routeScope.addCleanup(() => {
    registerCatalogMapTransitionBridge(null);
    camera.dispose();
    resultsLoader.dispose();
    pointsLoader.dispose();
    clearPendingTimers();
    restore.dispose();
    warmup.cancel();
    surface.destroy();
    markers.dispose();
  });

  function applyPostUpdateFocus() {
    camera.applyPostUpdateFocus({
      focusUniId: focus.getId(),
      isFocusDone: focus.isDone,
      setFocusDone: focus.setDone,
    });
  }

  function updateMapMarkers(items, options = {}) {
    if (isDisposed() || !getMapInstance() || !markers.isAttached() || !window.L) return;
    if (options.renderResults !== false) {
      resultsLoader.renderPanel(items);
      restore.applyRailScroll();
    }
    if (markers.render(items)) {
      restore.openPopupUnlessCameraPending();
      applyPostUpdateFocus();
    } else if (camera.hasPendingFocus() || (focus.getId() && !focus.isDone())) {
      applyPostUpdateFocus();
    }
  }

  function warmMapMode() {
    if (!isDisposed() && !getMapInstance()) warmup.schedule();
  }

  function applyViewVisibility(mode, { animate = false } = {}) {
    if (el.list) el.list.style.display = mode === "list" ? "grid" : "none";
    if (el.pagination) el.pagination.style.display = mode === "list" ? "flex" : "none";
    if (el.mapStage) el.mapStage.style.display = mode === "map" ? "grid" : "none";
    if (animate) fadeIn(mode === "map" ? el.mapStage : el.list);
    if (mode !== "map") resultsLoader.disconnectObserver();
  }

  async function showMap(shouldFetch) {
    await surface.init();
    const mapInstance = getMapInstance();
    if (isDisposed() || state.viewMode !== "map" || !mapInstance) return;
    mapInstance.invalidateSize({ pan: false, animate: false });
    const latestItems = dataFlow.getLastRenderedItems();
    if (latestItems.length > 0 && !initialMapRestore) updateMapMarkers(latestItems, { renderResults: false });
    if (needsInitialMapFrame && !focus.getId()) {
      camera.frameToVisibleResults(resultsLoader.getCount() ? resultsLoader.getItems() : latestItems);
      needsInitialMapFrame = false;
    }
    pointsLoader.refresh({ force: !initialMapRestore || shouldFetch }).catch((error) => console.warn("Map points refresh failed", error));
    surface.invalidateSizeSoon("view-switch", 100, { pan: false, animate: false });
  }

  async function switchView(mode, shouldFetch = false, { animate = false } = {}) {
    const changed = state.viewMode !== mode;
    state.viewMode = mode;
    query.persist();
    if (changed) view.setSectionUrl(true);
    view.syncViewModeControls();

    const lastRenderedItems = dataFlow.getLastRenderedItems();
    if (mode === "map" && Array.isArray(lastRenderedItems) && lastRenderedItems.length > 0) {
      resultsLoader.renderPanel(lastRenderedItems);
      restore.applyRailScroll();
    }
    applyViewVisibility(mode, { animate: animate && changed });
    layoutSync.scheduleSyncWorkspaceDepth();

    if (mode === "map") await showMap(shouldFetch);
    if (shouldFetch) dataFlow.fetchAndRender({ preserveVisibleResults: true, animateResults: false });
  }

  function resetForEmptySaved() {
    resultsLoader.resetEmpty();
    updateMapMarkers([], { renderResults: false });
  }

  function scheduleInvalidateSize(delayMs = 150) {
    if (isDisposed() || state.viewMode !== "map" || !getMapInstance()) return;
    surface.invalidateSizeSoon("resize", delayMs);
  }

  function pause() {
    if (isDisposed() || paused) return;
    paused = true;
    suppressPointsRefresh = true;
    registerCatalogMapTransitionBridge(null);
    clearPendingTimers();
  }

  function resume({ railScrollTop = null, restoreCamera = null, snapToCoords = null } = {}) {
    if (isDisposed()) return;
    paused = false;
    registerCatalogMapTransitionBridge(mapTransitionBridge);
    suppressPointsRefresh = false;

    if (state.viewMode !== "map" || !getMapInstance()) return;

    restore.resumeParked(
      { railScrollTop, restoreCamera, snapToCoords },
      () => !isDisposed() && !paused && state.viewMode === "map",
    );
  }

  function hasFocusedUniversity(uniId) {
    const id = String(uniId || "").trim();
    if (!id) return false;
    return getMarkersByUniId().has(id) || Boolean(resultsLoader.findLoadedCard(id));
  }

  function frameFallbackResults() {
    if (isDisposed() || state.viewMode !== "map" || !getMapInstance() || !needsInitialMapFrame) return;
    const sourceItems = resultsLoader.getCount() ? resultsLoader.getItems() : dataFlow.getLastRenderedItems();
    camera.frameToVisibleResults(sourceItems);
    needsInitialMapFrame = false;
  }

  return {
    switchView,
    initMap: surface.init,
    warmMapMode,
    loadNextMapResults: resultsLoader.loadNext,
    refreshMapPoints: pointsLoader.refresh,
    updateMapMarkers,
    resetForEmptySaved,
    scheduleInvalidateSize,
    clearBoundsCache: pointsLoader.clearBoundsCache,
    hasMapInstance: () => Boolean(getMapInstance()),
    hasFocusedUniversity,
    frameFallbackResults,
    invalidateSize: (options) => { getMapInstance()?.invalidateSize(options); },
    getMapResultsCount: resultsLoader.getCount,
    pause,
    resume,
    dispose: routeScope.dispose,
  };
}
