export const MAP_OVERVIEW_CENTER = [30, 15];
export const MAP_MIN_ZOOM = 2;
export const MAP_SOUTH_LATITUDE = -58;
export const MAP_NORTH_LATITUDE = 83;
// Give worldCopyJump enough horizontal room to normalize a wrapped view,
// while keeping Antarctica out of the viewport and bounding Web Mercator pan.
const MAP_WORLD_WRAP_BOUNDS = [
  [MAP_SOUTH_LATITUDE, -540],
  [MAP_NORTH_LATITUDE, 540],
];
const MAP_MAX_ZOOM = 18;
export const MAP_FLY_DURATION_S = 0.55;
const MAP_COVER_TRANSITION_ZOOM = 15;
const MAP_COVER_TRANSITION_DURATION_S = 0.45;
const MAP_COVER_TRANSITION_TIMEOUT_MS = 750;
const MAP_COVER_CENTER_TOLERANCE_PX = 12;

function nearestWrappedLng(targetLng, centerLng) {
  return centerLng + ((((targetLng - centerLng + 180) % 360) + 360) % 360 - 180);
}

function prefersReducedMapMotion() {
  return Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)").matches);
}

export const LEAFLET_MAP_OPTIONS = Object.freeze({
  worldCopyJump: true,
  maxBounds: MAP_WORLD_WRAP_BOUNDS,
  maxBoundsViscosity: 1.0,
  minZoom: MAP_MIN_ZOOM,
  maxZoom: MAP_MAX_ZOOM,
  zoomControl: false,
  zoomAnimation: true,
  zoomAnimationThreshold: 4,
  fadeAnimation: true,
  markerZoomAnimation: true,
  zoomSnap: 1,
  zoomDelta: 1,
  wheelDebounceTime: 30,
  wheelPxPerZoomLevel: 60,
  keyboard: true,
});

export const MAP_CLUSTER_BASE_OPTIONS = Object.freeze({
  showCoverageOnHover: false,
  zoomToBoundsOnClick: false,
  spiderfyOnMaxZoom: true,
  animate: true,
  animationDuration: 500,
  maxClusterRadius: 100,
  chunkedLoading: true,
  chunkInterval: 30,
  chunkDelay: 30,
});

/**
 * Extracts finite coordinates from university items and clamps latitude to the framed map band.
 * @param {Array<{ coordinates?: { lat?: number | string, lon?: number | string } }>} items
 * @returns {Array<[number, number]>}
 */
export function extractClampedMapCoordinates(items) {
  const coords = [];
  for (const item of Array.isArray(items) ? items : []) {
    const rawLat = item?.coordinates?.lat;
    const rawLon = item?.coordinates?.lon;
    if (rawLat == null || rawLat === "" || rawLon == null || rawLon === "") continue;
    const lat = Number(rawLat);
    const lon = Number(rawLon);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    coords.push([Math.max(-55, Math.min(70, lat)), lon]);
  }
  return coords;
}

/**
 * Decides how the map camera should frame a list of visible coordinates.
 * @param {Array<[number, number]>} coords
 * @returns {
 *   | { type: "none" }
 *   | { type: "single", center: [number, number], zoom: number }
 *   | { type: "bounds", coords: Array<[number, number]>, padding: [number, number], maxZoom: number }
 *   | { type: "overview", center: [number, number], zoom: number }
 * }
 */
export function computeMapFrameAction(coords) {
  if (!Array.isArray(coords) || coords.length === 0) return { type: "none" };
  if (coords.length === 1) {
    return { type: "single", center: coords[0], zoom: 11 };
  }
  let minLon = Infinity;
  let maxLon = -Infinity;
  for (const [, lon] of coords) {
    if (lon < minLon) minLon = lon;
    if (lon > maxLon) maxLon = lon;
  }
  if (coords.length <= 12 || (maxLon - minLon) < 95) {
    return { type: "bounds", coords, padding: [48, 48], maxZoom: 10 };
  }
  return { type: "overview", center: MAP_OVERVIEW_CENTER, zoom: MAP_MIN_ZOOM };
}

/**
 * Computes the pixel pan delta needed to bring an open popup inside the map viewport with padding.
 * @param {{ left: number, right: number, top: number, bottom: number }} popupRect
 * @param {{ left: number, right: number, top: number, bottom: number }} mapRect
 * @param {number} [pad]
 * @returns {[number, number]}
 */
export function computePopupPanOffset(popupRect, mapRect, pad = 20) {
  let dx = 0;
  let dy = 0;
  if (popupRect.left < mapRect.left + pad) dx = popupRect.left - (mapRect.left + pad);
  else if (popupRect.right > mapRect.right - pad) dx = popupRect.right - (mapRect.right - pad);
  if (popupRect.top < mapRect.top + pad) dy = popupRect.top - (mapRect.top + pad);
  else if (popupRect.bottom > mapRect.bottom - pad) dy = popupRect.bottom - (mapRect.bottom - pad);
  return [dx, dy];
}

/**
 * Clamps Leaflet viewport bounds to valid WGS84 longitude and framed latitude limits.
 * @param {{ getWest: () => number, getSouth: () => number, getEast: () => number, getNorth: () => number }} bounds
 * @returns {{ west: number, south: number, east: number, north: number }}
 */
export function clampMapPointsBounds(bounds) {
  return {
    west: Math.max(-180, bounds.getWest()),
    south: Math.max(MAP_SOUTH_LATITUDE, bounds.getSouth()),
    east: Math.min(180, bounds.getEast()),
    north: Math.min(MAP_NORTH_LATITUDE, bounds.getNorth()),
  };
}

/**
 * Tests whether a university item's coordinates fall inside a bounding box (supporting antimeridian wrap).
 * @param {{ coordinates?: { lat?: number | string, lon?: number | string } }} item
 * @param {{ west: number, south: number, east: number, north: number }} rect
 * @returns {boolean}
 */
export function isPointInsideBounds(item, rect) {
  const lat = Number(item?.coordinates?.lat);
  const lon = Number(item?.coordinates?.lon);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return false;
  const inLat = lat >= rect.south && lat <= rect.north;
  const inLon = rect.west <= rect.east
    ? lon >= rect.west && lon <= rect.east
    : lon >= rect.west || lon <= rect.east;
  return inLat && inLon;
}

/**
 * Manages map camera framing, programmatic flights, and popup viewport fitting with timer/listener cleanup.
 * @param {{
 *   getMapInstance: () => any,
 *   getMapContainer: () => Element | null | undefined,
 *   getMarkersByUniId: () => Map<string, any>,
 *   getMapResultsItems: () => Array<Record<string, any>>,
 *   getActiveMapUniId: () => string,
 *   updateSelection: (uniId: string) => void,
 *   setPendingFocusId: (uniId: string) => void,
 *   isMapMode: () => boolean,
 *   isDisposed: () => boolean,
 *   setSuppressCloseClear: (value: boolean) => void,
 * }} deps
 */
export function createMapCameraController(deps) {
  let mapFocusSeq = 0;
  let activeArrivalCleanup = null;
  const activeTimers = new Set();

  function scheduleTimer(callback, delayMs) {
    const id = window.setTimeout(() => {
      activeTimers.delete(id);
      callback();
    }, delayMs);
    activeTimers.add(id);
    return id;
  }

  function clearArrivalListener() {
    if (activeArrivalCleanup) {
      activeArrivalCleanup();
      activeArrivalCleanup = null;
    }
  }

  function stopPanAnimation(mapInstance) {
    try {
      if (mapInstance?._panAnim) mapInstance._panAnim.stop();
    } catch {
      // Pan-animation internals are version-specific; the flight still works without stopping.
    }
  }

  function isMarkerPopupOpen(marker) {
    try {
      return Boolean(marker && typeof marker.getPopup === "function" && marker.getPopup()?.isOpen());
    } catch {
      return false;
    }
  }

  function frameToVisibleResults(sourceItems) {
    const mapInstance = deps.getMapInstance();
    if (!mapInstance || !window.L) return;
    mapInstance.invalidateSize({ pan: false, animate: false });
    const action = computeMapFrameAction(extractClampedMapCoordinates(sourceItems));
    if (action.type === "single") {
      mapInstance.setView(action.center, action.zoom, { animate: false });
    } else if (action.type === "bounds") {
      mapInstance.fitBounds(window.L.latLngBounds(action.coords), {
        padding: action.padding,
        maxZoom: action.maxZoom,
        animate: false,
      });
    } else if (action.type === "overview") {
      mapInstance.setView(action.center, action.zoom, { animate: false });
    }
  }

  // Settles the map before a programmatic flight: closes any open card (its
  // autoPan/keepInView would fight the flight) and stops an in-progress pan animation.
  function settleForFlight() {
    const mapInstance = deps.getMapInstance();
    if (!mapInstance) return;
    deps.setSuppressCloseClear(true);
    try {
      mapInstance.closePopup();
    } finally {
      deps.setSuppressCloseClear(false);
    }
    stopPanAnimation(mapInstance);
  }

  function flyToUniversity(targetId, latLng, { openPopup = true, zoom = 14 } = {}) {
    const mapInstance = deps.getMapInstance();
    if (!mapInstance) return;
    deps.updateSelection(targetId);
    clearArrivalListener();
    const focusSeq = ++mapFocusSeq;
    const flightStartedAt = Date.now();
    let arrivalHandled = false;

    const detach = () => {
      const currentMap = deps.getMapInstance();
      if (currentMap) currentMap.off("moveend", awaitArrival);
      if (activeArrivalCleanup === detach) activeArrivalCleanup = null;
    };

    const awaitArrival = () => {
      const currentMap = deps.getMapInstance();
      if (arrivalHandled || deps.isDisposed() || !currentMap || focusSeq !== mapFocusSeq || !deps.isMapMode()) {
        detach();
        return;
      }
      if (Date.now() - flightStartedAt > 1500) {
        detach();
        return;
      }
      let arrived = false;
      try {
        arrived = currentMap.distance(currentMap.getCenter(), latLng) < 20;
      } catch {
        arrived = false;
      }
      if (!arrived) return;
      arrivalHandled = true;
      detach();
      const current = deps.getMarkersByUniId().get(targetId);
      if (current) {
        current.setZIndexOffset(1200);
        if (openPopup && !isMarkerPopupOpen(current)) {
          current.openPopup();
        }
      }
      scheduleTimer(() => {
        if (deps.isDisposed() || focusSeq !== mapFocusSeq || !deps.isMapMode()) return;
        stopPanAnimation(deps.getMapInstance());
      }, 250);
    };

    activeArrivalCleanup = detach;
    mapInstance.on("moveend", awaitArrival);
    settleForFlight();
    if (prefersReducedMapMotion()) {
      mapInstance.setView(latLng, zoom, { animate: false });
      awaitArrival();
      return;
    }
    mapInstance.flyTo(latLng, zoom, {
      animate: true,
      duration: MAP_FLY_DURATION_S,
    });
    // A settled or no-op flight may not dispatch moveend, so verify arrival once after its normal duration.
    scheduleTimer(awaitArrival, 750);
  }

  function focusUniversity(uniId, { openPopup = true, fly = true, zoom = 14 } = {}) {
    const targetId = String(uniId || "").trim();
    const mapInstance = deps.getMapInstance();
    if (!targetId || !mapInstance) return;
    const markersByUniId = deps.getMarkersByUniId();
    if (targetId === deps.getActiveMapUniId() && isMarkerPopupOpen(markersByUniId.get(targetId))) {
      return;
    }

    const marker = markersByUniId.get(targetId);
    if (!marker) {
      const item = deps.getMapResultsItems().find((row) => String(row?.id || "") === targetId);
      const lat = Number(item?.coordinates?.lat);
      const lon = Number(item?.coordinates?.lon);
      if (!Number.isFinite(lat) || !Number.isFinite(lon)) return;
      deps.setPendingFocusId(targetId);
      deps.updateSelection(targetId);
      settleForFlight();
      if (prefersReducedMapMotion()) {
        mapInstance.setView([lat, lon], zoom, { animate: false });
      } else {
        mapInstance.flyTo([lat, lon], zoom, {
          animate: true,
          duration: MAP_FLY_DURATION_S,
        });
      }
      return;
    }

    const latLng = marker.getLatLng();
    if (fly) {
      flyToUniversity(targetId, latLng, { openPopup, zoom });
      return;
    }

    deps.updateSelection(targetId);
    mapInstance.panTo(latLng);
    const current = markersByUniId.get(targetId);
    if (!current) return;
    current.setZIndexOffset(1200);
    if (openPopup) current.openPopup();
  }

  function ensurePopupFitsInMap(marker) {
    const popupEl = marker?.getPopup()?.getElement?.();
    const mapContainer = deps.getMapContainer();
    const mapInstance = deps.getMapInstance();
    if (!popupEl || !mapContainer || !mapInstance) return;
    const [dx, dy] = computePopupPanOffset(
      popupEl.getBoundingClientRect(),
      mapContainer.getBoundingClientRect(),
      20
    );
    if (dx !== 0 || dy !== 0) mapInstance.panBy([dx, dy], { animate: false });
  }

  function applyPostUpdateFocus({ pendingFocusId, clearPendingFocus, focusUniId, isFocusDone, setFocusDone }) {
    const markersByUniId = deps.getMarkersByUniId();
    const mapInstance = deps.getMapInstance();
    if (pendingFocusId && markersByUniId.has(pendingFocusId)) {
      clearPendingFocus();
      const pendingMarker = markersByUniId.get(pendingFocusId);
      deps.updateSelection(pendingFocusId);
      pendingMarker.setZIndexOffset(1200);
      pendingMarker.openPopup();
    }
    if (deps.isMapMode() && focusUniId && !isFocusDone() && mapInstance) {
      const target = markersByUniId.get(focusUniId);
      if (target) {
        deps.updateSelection(focusUniId);
        setFocusDone(true);
        mapInstance.once("moveend", () => {
          if (deps.isDisposed()) return;
          target.setZIndexOffset(1200);
          target.openPopup();
        });
        if (prefersReducedMapMotion()) {
          mapInstance.setView(target.getLatLng(), 14, { animate: false });
        } else {
          mapInstance.flyTo(target.getLatLng(), 14, { animate: true, duration: MAP_FLY_DURATION_S });
        }
      }
    }
    const activeId = deps.getActiveMapUniId();
    if (!isFocusDone() && activeId) deps.updateSelection(activeId);
  }

  /**
   * Hides any open popup/tooltip and zooms the catalog map onto `(lat, lon)` at zoom 15 so the
   * subsequent cover morph aligns 1:1 with the university detail cover map.
   * @param {{ lat: number, lon: number }} coordinates
   * @param {{ signal?: AbortSignal }} [options]
   * @returns {Promise<boolean>}
   */
  function prepareForCoverTransition(coordinates, { signal } = {}) {
    const mapInstance = deps.getMapInstance();
    if (deps.isDisposed() || !deps.isMapMode() || !mapInstance || signal?.aborted) {
      return Promise.resolve(false);
    }
    const lat = Number(coordinates?.lat);
    const lon = Number(coordinates?.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return Promise.resolve(false);

    clearArrivalListener();
    settleForFlight();
    for (const marker of deps.getMarkersByUniId().values()) {
      marker?.closeTooltip?.();
    }

    const center = mapInstance.getCenter();
    const wrappedLng = nearestWrappedLng(lon, center.lng);
    const target = [lat, wrappedLng];
    const zoomMatches = typeof mapInstance.getZoom === "function"
      && Math.abs(mapInstance.getZoom() - MAP_COVER_TRANSITION_ZOOM) < 0.01;
    let isCentered = false;
    if (zoomMatches && typeof mapInstance.getSize === "function" && typeof mapInstance.latLngToContainerPoint === "function") {
      const size = mapInstance.getSize();
      const point = mapInstance.latLngToContainerPoint(target);
      isCentered = Math.hypot(point.x - size.x * 0.5, point.y - size.y * 0.5) <= MAP_COVER_CENTER_TOLERANCE_PX;
    }

    const waitNextFrame = () => new Promise((resolve) => {
      window.requestAnimationFrame(() => resolve(!deps.isDisposed() && deps.isMapMode() && !signal?.aborted));
    });

    if (isCentered) return waitNextFrame();
    if (prefersReducedMapMotion()) {
      mapInstance.setView(target, MAP_COVER_TRANSITION_ZOOM, { animate: false });
      return waitNextFrame();
    }

    return new Promise((resolve) => {
      let settled = false;
      let timer = 0;
      const finish = (ok) => {
        if (settled) return;
        settled = true;
        if (timer) window.clearTimeout(timer);
        mapInstance.off("moveend", onMoveEnd);
        signal?.removeEventListener("abort", onAbort);
        if (!ok) {
          resolve(false);
          return;
        }
        window.requestAnimationFrame(() => resolve(!deps.isDisposed() && deps.isMapMode() && !signal?.aborted));
      };
      const onMoveEnd = () => finish(true);
      const onAbort = () => {
        mapInstance.stop?.();
        finish(false);
      };
      timer = window.setTimeout(() => finish(true), MAP_COVER_TRANSITION_TIMEOUT_MS);
      mapInstance.once("moveend", onMoveEnd);
      signal?.addEventListener("abort", onAbort, { once: true });
      mapInstance.flyTo(target, MAP_COVER_TRANSITION_ZOOM, {
        animate: true,
        duration: MAP_COVER_TRANSITION_DURATION_S,
      });
    });
  }

  function dispose() {
    clearArrivalListener();
    for (const timerId of activeTimers) {
      window.clearTimeout(timerId);
    }
    activeTimers.clear();
  }

  return {
    frameToVisibleResults,
    settleForFlight,
    flyToUniversity,
    focusUniversity,
    ensurePopupFitsInMap,
    applyPostUpdateFocus,
    prepareForCoverTransition,
    dispose,
  };
}

/**
 * Tracks map tile and popup cover-transition stand-ins until Leaflet finishes loading tiles and
 * hydrating the restored popup (or the user interacts with the map).
 * @param {{ getMapContainer: () => Element | null | undefined, isDisposed: () => boolean, waitForCoverTransition: () => Promise<void> }} deps
 */
export function createMapStandInController({ getMapContainer, isDisposed, waitForCoverTransition }) {
  let tileTimer = 0;
  let popupTimer = 0;
  let awaitingPopupUniId = "";

  function removeTileStandIns() {
    if (tileTimer) {
      window.clearTimeout(tileTimer);
      tileTimer = 0;
    }
    getMapContainer()?.querySelectorAll?.(".d-cover-handoff--map").forEach((node) => node.remove());
  }

  function clearTiles() {
    if (!getMapContainer()?.querySelector?.(".d-cover-handoff--map")) return;
    void waitForCoverTransition().then(() => {
      if (isDisposed()) return;
      if (typeof window.requestAnimationFrame === "function") {
        window.requestAnimationFrame(() => {
          if (!isDisposed()) removeTileStandIns();
        });
      } else {
        removeTileStandIns();
      }
    });
  }

  function clearPopup() {
    awaitingPopupUniId = "";
    if (popupTimer) {
      window.clearTimeout(popupTimer);
      popupTimer = 0;
    }
    getMapContainer()?.querySelectorAll?.(".d-cover-handoff--map-popup").forEach((node) => node.remove());
  }

  function armFallbackTimers() {
    const container = getMapContainer();
    if (container?.querySelector?.(".d-cover-handoff--map")) {
      tileTimer = window.setTimeout(removeTileStandIns, 1500);
    }
    if (container?.querySelector?.(".d-cover-handoff--map-popup")) {
      popupTimer = window.setTimeout(clearPopup, 2500);
    }
  }

  function awaitRestoredPopup(uniId) {
    if (!getMapContainer()?.querySelector?.(".d-cover-handoff--map-popup")) return;
    awaitingPopupUniId = String(uniId || "").trim();
  }

  function handlePopupHydrated(uniId) {
    if (!awaitingPopupUniId || awaitingPopupUniId !== String(uniId || "").trim()) return;
    awaitingPopupUniId = "";
    void waitForCoverTransition().then(() => {
      if (isDisposed()) return;
      window.requestAnimationFrame(() => {
        if (!isDisposed()) clearPopup();
      });
    });
  }

  function dispose() {
    removeTileStandIns();
    clearPopup();
  }

  return { clearTiles, clearPopup, armFallbackTimers, awaitRestoredPopup, handlePopupHydrated, dispose };
}

/**
 * Checks whether a restored catalog map camera differs meaningfully from the zoom-15 morph frame.
 * @param {{ center?: number[], zoom?: number, morphCenter?: number[] | null, morphZoom?: number | null } | null} restore
 * @returns {boolean}
 */
export function hasDistinctSavedCamera(restore) {
  if (!restore || !Array.isArray(restore.morphCenter) || !Array.isArray(restore.center)) return false;
  const zoomDiff = Math.abs((restore.zoom ?? MAP_MIN_ZOOM) - (restore.morphZoom ?? 15));
  const latDiff = Math.abs(restore.center[0] - restore.morphCenter[0]);
  const lonDiff = Math.abs(restore.center[1] - restore.morphCenter[1]);
  return zoomDiff >= 0.05 || latDiff >= 0.001 || lonDiff >= 0.001;
}

/**
 * Flies or snaps the restored Leaflet map from the zoom-15 morph frame back to the visitor's prior camera.
 */
export function scheduleSavedCameraRestore({
  getMapInstance,
  isReady,
  consumeSavedCamera,
  waitForCoverTransition,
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
    if (prefersReducedMapMotion()) {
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
