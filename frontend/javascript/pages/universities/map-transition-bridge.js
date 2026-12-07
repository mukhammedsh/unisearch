/* map-transition-bridge.js - What cover transitions may ask of the active catalog map */

import { isMarkerPopupOpen } from "./map-camera.js";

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
    const popupOpen = isMarkerPopupOpen(activeMarker);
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
