/* map-lifecycle.js - Leaflet bridge and Keep-Alive camera/popup resume helpers for catalog map mode */

import { hasDistinctSavedCamera, scheduleSavedCameraRestore } from "./map-camera.js";

/**
 * Builds the transition bridge exposed to cover-transition handoffs while the catalog map is active.
 */
export function buildCatalogMapTransitionBridge({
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
 * Restores map rail scroll, camera frame, and open popup state when waking a Keep-Alive catalog map.
 */
export function restoreParkedMapState({
  el,
  mapInstance,
  markersByUniId,
  camera,
  railScrollTop,
  restoreCamera,
  snapToCoords,
  isReady,
  setPendingSavedCamera,
  consumeSavedCamera,
  setActiveMapUniId,
  setPendingRestoredPopupId,
  updateMapResultsSelection,
  openPendingRestoredPopup,
  waitForCoverTransition,
  setCameraRestoreTimer,
  clearCameraRestoreTimer,
}) {
  mapInstance.invalidateSize({ pan: false, animate: false });
  if (Number.isFinite(railScrollTop) && railScrollTop > 0) {
    const railList = el.mapResults?.querySelector?.(".u-map-results-list");
    if (railList instanceof HTMLElement) railList.scrollTop = railScrollTop;
  }

  const snapLat = Number(snapToCoords?.lat);
  const snapLon = Number(snapToCoords?.lon);
  const hasSnapCoords = Number.isFinite(snapLat) && Number.isFinite(snapLon);
  if (hasSnapCoords) {
    camera.settleForFlight();
    mapInstance.setView([snapLat, snapLon], 15, { animate: false });
    const needsCameraRestore = Boolean(
      restoreCamera
      && hasDistinctSavedCamera({
        center: restoreCamera.center,
        zoom: restoreCamera.zoom,
        morphCenter: [snapLat, snapLon],
        morphZoom: 15,
      }),
    );
    if (needsCameraRestore) {
      setPendingSavedCamera({ center: restoreCamera.center, zoom: restoreCamera.zoom });
      const activeId = String(restoreCamera.activeUniId || "").trim();
      setActiveMapUniId(activeId);
      setPendingRestoredPopupId(restoreCamera.popupOpen ? activeId : "");
      scheduleSavedCameraRestore({
        getMapInstance: () => mapInstance,
        isReady,
        consumeSavedCamera,
        waitForCoverTransition,
        onDone: openPendingRestoredPopup,
        setTimer: setCameraRestoreTimer,
        clearTimer: clearCameraRestoreTimer,
      });
    } else if (restoreCamera?.popupOpen && restoreCamera?.activeUniId) {
      const activeId = String(restoreCamera.activeUniId || "").trim();
      setActiveMapUniId(activeId);
      setPendingRestoredPopupId(activeId);
      void waitForCoverTransition().then(() => {
        if (isReady()) openPendingRestoredPopup();
      });
    }
    return;
  }

  if (restoreCamera) {
    const activeId = String(restoreCamera.activeUniId || "").trim();
    if (activeId) updateMapResultsSelection(activeId);
    if (restoreCamera.popupOpen && activeId) {
      const marker = markersByUniId.get(activeId);
      let isOpen = false;
      try { isOpen = Boolean(marker?.getPopup?.()?.isOpen?.()); } catch { isOpen = false; }
      if (marker && !isOpen) {
        marker.setZIndexOffset?.(1200);
        marker.openPopup?.();
      }
    }
  }
}
