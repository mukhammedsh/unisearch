import { saveFilters } from "../../utils.js";
import { routeUniversityDetail } from "../../routes.js";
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

/** Wires the delegated clicks of the map popups and the results rail. */
function bindMapClicks(ctx, { signal, selection, camera, resultsLoader }) {
  const findSeedUniversity = (uniId) => resultsLoader.findLoadedCard(uniId)
    || ctx.getLastRenderedItems().find((item) => String(item?.id || "").trim() === uniId)
    || null;

  bindMapPopupSeedClicks(ctx.el.mapContainer, signal, findSeedUniversity);
  bindMapResultsPanelClicks(ctx.el.mapResults, signal, {
    onLoadMore: () => { resultsLoader.loadNext().catch((error) => console.warn("Map results pagination failed", error)); },
    isCompareSelectionMode: ctx.isCompareSelectionMode,
    toggleCompareUniversity: ctx.toggleCompareUniversity,
    getActiveMapUniId: selection.get,
    openUniversityDetail: (uniId, options = {}) => {
      const href = routeUniversityDetail(uniId);
      rememberMapCoverSource(uniId, href, options.triggerEl || null);
      rememberUniversitySeed(findSeedUniversity(String(uniId || "").trim()), href);
      ctx.openUniversityDetail(uniId);
    },
    focusUniversity: (uniId) => camera.focusUniversity(uniId, { openPopup: true, fly: true, zoom: 14 }),
  });
}

/**
 * Coordinates the Leaflet catalog map: view switching, Keep-Alive pause and resume, and teardown.
 * Markers, saved view state, camera moves, and data loading each have their own owner.
 * @param {Record<string, any>} ctx
 */
export function createUniversitiesMapController(ctx) {
  const { el, state, getFocusUniId, isFocusUniDone, getLastRenderedItems, syncViewModeControls } = ctx;

  const initialMapRestore = consumePendingCatalogMapState();
  let disposed = false;
  let paused = false;
  let suppressPointsRefresh = false;
  let needsInitialMapFrame = !initialMapRestore;
  const domAbortController = new AbortController();
  const isDisposed = () => disposed;
  const getMapInstance = () => surface.get();
  const selection = createMapSelection(el, initialMapRestore?.activeUniId);

  const camera = createMapCameraController({
    getMapInstance,
    getMapContainer: () => el.mapContainer,
    getMarkersByUniId: () => markers.getByUniId(),
    getMapResultsItems: () => resultsLoader.getItems(),
    getActiveMapUniId: selection.get,
    updateSelection: selection.select,
    isMapMode: () => state.viewMode === "map",
    isDisposed,
    setSuppressCloseClear: (value) => markers.setSuppressCloseClear(value),
  });

  const restore = createMapViewRestore({
    el,
    initial: initialMapRestore,
    getMapInstance,
    getMarkersByUniId: () => markers.getByUniId(),
    selection,
    camera,
    isDisposed,
  });

  const resultsLoader = createMapResultsLoader({
    ...ctx,
    getActiveMapUniId: selection.get,
    setActiveMapUniId: selection.set,
    onOrderChanged: () => markers.refreshClusters(),
    onPanelRendered: restore.applyRailScroll,
    onInitialFrameReady: (sourceItems) => {
      const activeId = selection.get();
      const keepActiveSelection = Boolean(
        activeId
        && Array.isArray(sourceItems)
        && sourceItems.some((item) => String(item?.id || "").trim() === activeId)
      );
      if (!keepActiveSelection && !getFocusUniId() && state.viewMode === "map" && getMapInstance()) {
        camera.frameToVisibleResults(sourceItems);
        needsInitialMapFrame = false;
      }
    },
    isDisposed,
  });

  const markers = createMapMarkers({
    selection,
    camera,
    getMapInstance,
    findLoadedCard: resultsLoader.findLoadedCard,
    renderCard: ctx.renderCard,
    universityLinkAttrs: ctx.universityLinkAttrs,
    syncCardActionState: ctx.syncCardActionState,
    onPopupHydrated: restore.standIns.handlePopupHydrated,
    isDisposed,
  });

  const pointsLoader = createMapPointsLoader({
    ...ctx,
    getMapInstance,
    onPointsLoaded: (points) => updateMapMarkers(points, { renderResults: false }),
    isDisposed,
  });

  const surface = createMapSurface({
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
        restore.flyToSavedCamera(() => !disposed && state.viewMode === "map");
      },
    },
  });

  const warmup = createMapLibrariesWarmup(() => {
    ctx.setViewModesReady(true);
    syncViewModeControls();
  });

  bindMapClicks(ctx, { signal: domAbortController.signal, selection, camera, resultsLoader });

  const mapTransitionBridge = buildCatalogMapTransitionBridge({
    el,
    state,
    isDisposed: () => disposed || paused,
    getMapInstance,
    getMarkersByUniId: markers.getByUniId,
    getActiveMapUniId: selection.get,
    findLoadedCard: resultsLoader.findLoadedCard,
    camera,
    setSuppressPointsRefresh: (val) => { suppressPointsRefresh = val; },
  });
  registerCatalogMapTransitionBridge(mapTransitionBridge);

  function applyPostUpdateFocus() {
    camera.applyPostUpdateFocus({
      focusUniId: getFocusUniId(),
      isFocusDone: isFocusUniDone,
      setFocusDone: ctx.setFocusUniDone,
    });
  }

  function updateMapMarkers(items, options = {}) {
    if (disposed || !getMapInstance() || !markers.isAttached() || !window.L) return;
    if (options.renderResults !== false) {
      resultsLoader.renderPanel(items);
      restore.applyRailScroll();
    }
    if (markers.render(items)) {
      restore.openPopupUnlessCameraPending();
      applyPostUpdateFocus();
    } else if (camera.hasPendingFocus() || (getFocusUniId() && !isFocusUniDone())) {
      applyPostUpdateFocus();
    }
  }

  function warmMapMode() {
    if (!disposed && !getMapInstance()) warmup.schedule();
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
    if (disposed || state.viewMode !== "map" || !mapInstance) return;
    mapInstance.invalidateSize({ pan: false, animate: false });
    const latestItems = getLastRenderedItems();
    if (latestItems.length > 0 && !initialMapRestore) updateMapMarkers(latestItems, { renderResults: false });
    if (needsInitialMapFrame && !getFocusUniId()) {
      camera.frameToVisibleResults(resultsLoader.getCount() ? resultsLoader.getItems() : latestItems);
      needsInitialMapFrame = false;
    }
    pointsLoader.refresh({ force: !initialMapRestore || shouldFetch }).catch((error) => console.warn("Map points refresh failed", error));
    surface.invalidateSizeSoon("view-switch", 100, { pan: false, animate: false });
  }

  async function switchView(mode, shouldFetch = false, { animate = false } = {}) {
    const changed = state.viewMode !== mode;
    state.viewMode = mode;
    saveFilters(state);
    if (changed) ctx.syncSectionUrl();
    syncViewModeControls();

    const lastRenderedItems = getLastRenderedItems();
    if (mode === "map" && Array.isArray(lastRenderedItems) && lastRenderedItems.length > 0) {
      resultsLoader.renderPanel(lastRenderedItems);
      restore.applyRailScroll();
    }
    applyViewVisibility(mode, { animate: animate && changed });
    ctx.scheduleSyncWorkspaceDepth();

    if (mode === "map") await showMap(shouldFetch);
    if (shouldFetch) ctx.fetchAndRender({ preserveVisibleResults: true, animateResults: false });
  }

  function resetForEmptySaved() {
    resultsLoader.resetEmpty();
    updateMapMarkers([], { renderResults: false });
  }

  function scheduleInvalidateSize(delayMs = 150) {
    if (disposed || state.viewMode !== "map" || !getMapInstance()) return;
    surface.invalidateSizeSoon("resize", delayMs);
  }

  function clearPendingTimers() {
    surface.cancelTimers();
    restore.cancel();
    markers.cancelTimers();
  }

  function pause() {
    if (disposed || paused) return;
    paused = true;
    suppressPointsRefresh = true;
    registerCatalogMapTransitionBridge(null);
    clearPendingTimers();
  }

  function resume({ railScrollTop = null, restoreCamera = null, snapToCoords = null } = {}) {
    if (disposed) return;
    paused = false;
    registerCatalogMapTransitionBridge(mapTransitionBridge);
    suppressPointsRefresh = false;

    if (state.viewMode !== "map" || !getMapInstance()) return;

    restore.resumeParked(
      { railScrollTop, restoreCamera, snapToCoords },
      () => !disposed && !paused && state.viewMode === "map",
    );
  }

  function dispose() {
    disposed = true;
    registerCatalogMapTransitionBridge(null);
    domAbortController.abort();
    camera.dispose();
    resultsLoader.dispose();
    pointsLoader.dispose();
    clearPendingTimers();
    restore.dispose();
    warmup.cancel();
    surface.destroy();
    markers.dispose();
  }

  function hasFocusedUniversity(uniId) {
    const id = String(uniId || "").trim();
    if (!id) return false;
    return markers.getByUniId().has(id) || Boolean(resultsLoader.findLoadedCard(id));
  }

  function frameFallbackResults() {
    if (disposed || state.viewMode !== "map" || !getMapInstance() || !needsInitialMapFrame) return;
    const sourceItems = resultsLoader.getCount() ? resultsLoader.getItems() : getLastRenderedItems();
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
    dispose,
  };
}
