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
  animationDuration: 1000,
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
      if (Date.now() - flightStartedAt > 2500) {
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
      }, 400);
    };

    activeArrivalCleanup = detach;
    mapInstance.on("moveend", awaitArrival);
    settleForFlight();
    mapInstance.flyTo(latLng, zoom, {
      animate: true,
      duration: 1.0,
      easeLinearity: 0.2,
    });
    // A settled or no-op flight may not dispatch moveend, so verify arrival once after its normal duration.
    scheduleTimer(awaitArrival, 1250);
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
      mapInstance.flyTo([lat, lon], zoom, {
        animate: true,
        duration: 1.0,
        easeLinearity: 0.2,
      });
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
        mapInstance.flyTo(target.getLatLng(), 14, { animate: true, duration: 1.2 });
      }
    }
    const activeId = deps.getActiveMapUniId();
    if (!isFocusDone() && activeId) deps.updateSelection(activeId);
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
    dispose,
  };
}
