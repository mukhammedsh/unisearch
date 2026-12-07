/* map-restore.js - Gives a returning visitor the catalog map they left: camera, popup, rail position, and the stand-ins covering the swap */

import { waitForCoverTransition } from "../../components/cover-transition.js";
import { prefersReducedMotion } from "../../utils/runtime.js";
import { MAP_COVER_TRANSITION_ZOOM, MAP_FLY_DURATION_S, isMarkerPopupOpen } from "./map-camera.js";

/**
 * Tracks map tile and popup cover-transition stand-ins until Leaflet finishes loading tiles and
 * hydrating the restored popup (or the user interacts with the map).
 * @param {{ getMapContainer: () => Element | null | undefined, isDisposed: () => boolean }} deps
 */
function createMapStandInController({ getMapContainer, isDisposed }) {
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

const cleanId = (value) => String(value || "").trim();

/** @returns {boolean} Whether the saved camera differs enough from the cover-morph frame to be worth flying back to. */
function hasDistinctSavedCamera(saved) {
  if (!Array.isArray(saved?.center) || saved.center.length !== 2) return false;
  if (!Array.isArray(saved.morphCenter) || saved.morphCenter.length !== 2) return false;
  const zoomDiff = Math.abs(Number(saved.zoom) - Number(saved.morphZoom));
  const latDiff = Math.abs(Number(saved.center[0]) - Number(saved.morphCenter[0]));
  const lonDiff = Math.abs(Number(saved.center[1]) - Number(saved.morphCenter[1]));
  return zoomDiff >= 0.05 || latDiff >= 0.001 || lonDiff >= 0.001;
}

/**
 * Holds whatever the map still has to give back, both after a page load and after a Keep-Alive resume.
 * @param {{ el: Record<string, any>, initial: Record<string, any> | null, getMapInstance: () => any, getMarkersByUniId: () => Map<string, any>, selection: { set: (id: string) => void, select: (id: string) => void }, camera: { settleForFlight: () => void }, isDisposed: () => boolean }} deps
 */
export function createMapViewRestore({ el, initial, getMapInstance, getMarkersByUniId, selection, camera, isDisposed }) {
  let savedCamera = hasDistinctSavedCamera(initial) ? { center: initial.center, zoom: initial.zoom } : null;
  let popupId = initial?.popupOpen ? cleanId(initial.activeUniId) : "";
  let railScrollTop = Number.isFinite(initial?.railScrollTop) && initial.railScrollTop > 0 ? initial.railScrollTop : null;
  let cameraTimer = 0;
  const standIns = createMapStandInController({ getMapContainer: () => el.mapContainer, isDisposed });

  function scrollRail(top) {
    const list = el.mapResults?.querySelector?.(".u-map-results-list");
    if (!(list instanceof HTMLElement)) return false;
    list.scrollTop = top;
    return true;
  }

  function applyRailScroll() {
    if (railScrollTop !== null && scrollRail(railScrollTop)) railScrollTop = null;
  }

  function openPopup() {
    const marker = getMarkersByUniId().get(popupId);
    if (isDisposed() || !popupId || !marker) return;
    const restoredId = popupId;
    popupId = "";
    selection.select(restoredId);
    standIns.awaitRestoredPopup(restoredId);
    marker.setZIndexOffset?.(1200);
    marker.openPopup?.();
  }

  function cancel() {
    if (!cameraTimer) return;
    window.clearTimeout(cameraTimer);
    cameraTimer = 0;
  }

  /** Flies or snaps from the cover-morph frame back to the visitor's prior camera, then reopens the popup. */
  function flyToSavedCamera(isReady) {
    if (!savedCamera) return;
    void waitForCoverTransition().then(() => {
      const mapInstance = getMapInstance();
      if (!isReady() || !mapInstance || !savedCamera) return;
      const { center, zoom } = savedCamera;
      savedCamera = null;
      const finish = () => {
        cancel();
        openPopup();
      };
      if (prefersReducedMotion()) {
        mapInstance.setView(center, zoom, { animate: false });
        finish();
        return;
      }
      mapInstance.once("moveend", finish);
      cameraTimer = window.setTimeout(finish, Math.round(MAP_FLY_DURATION_S * 1000) + 250);
      mapInstance.flyTo(center, zoom, { animate: true, duration: MAP_FLY_DURATION_S });
    });
  }

  function resumeOnUniversity(center, parked, isReady) {
    camera.settleForFlight();
    getMapInstance().setView(center, MAP_COVER_TRANSITION_ZOOM, { animate: false });
    if (!parked) return;
    const activeId = cleanId(parked.activeUniId);
    const morphFrame = { morphCenter: center, morphZoom: MAP_COVER_TRANSITION_ZOOM };
    if (hasDistinctSavedCamera({ center: parked.center, zoom: parked.zoom, ...morphFrame })) {
      savedCamera = { center: parked.center, zoom: parked.zoom };
      selection.set(activeId);
      popupId = parked.popupOpen ? activeId : "";
      flyToSavedCamera(isReady);
    } else if (parked.popupOpen && parked.activeUniId) {
      selection.set(activeId);
      popupId = activeId;
      void waitForCoverTransition().then(() => {
        if (isReady()) openPopup();
      });
    }
  }

  function resumeInPlace(parked) {
    const activeId = cleanId(parked?.activeUniId);
    if (!activeId) return;
    selection.select(activeId);
    const marker = parked.popupOpen ? getMarkersByUniId().get(activeId) : null;
    if (marker && !isMarkerPopupOpen(marker)) {
      marker.setZIndexOffset?.(1200);
      marker.openPopup?.();
    }
  }

  /**
   * Wakes a parked map: on the university the visitor came back from when `snapToCoords` is known,
   * otherwise where it was left.
   */
  function resumeParked({ railScrollTop: parkedScrollTop = null, restoreCamera = null, snapToCoords = null }, isReady) {
    getMapInstance().invalidateSize({ pan: false, animate: false });
    if (Number.isFinite(parkedScrollTop) && parkedScrollTop > 0) scrollRail(parkedScrollTop);
    const lat = Number(snapToCoords?.lat);
    const lon = Number(snapToCoords?.lon);
    if (Number.isFinite(lat) && Number.isFinite(lon)) resumeOnUniversity([lat, lon], restoreCamera, isReady);
    else resumeInPlace(restoreCamera);
  }

  return {
    standIns,
    applyRailScroll,
    openPopupUnlessCameraPending: () => { if (!savedCamera) openPopup(); },
    flyToSavedCamera,
    resumeParked,
    cancel,
    dispose() {
      cancel();
      savedCamera = null;
      standIns.dispose();
    },
  };
}
