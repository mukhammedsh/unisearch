/* map-markers.js - The catalog map's markers, their popups, and the selection they share with the results rail */

import { MAP_FLY_DURATION_S } from "./map-camera.js";
import {
  buildMapPopupOptions,
  buildUniversityMarker,
  enhanceMapPopupCloseButton,
  hydrateMapMarkerPopup,
  updateMapResultsSelectionDom,
} from "./map-results-view.js";

/**
 * Tracks the university highlighted on both the map and the results rail.
 * `set` only records the id (the rail is about to render it); `select` also repaints the rail.
 */
export function createMapSelection(el, initialId) {
  let activeId = String(initialId || "").trim();
  return {
    get: () => activeId,
    set: (id) => { activeId = id; },
    select: (id) => {
      activeId = String(id || "").trim();
      updateMapResultsSelectionDom(el.mapResults, activeId);
    },
  };
}

const markersSignature = (items) => items
  .map((u) => `${u?.id ?? ""}:${u?.coordinates?.lat ?? ""}:${u?.coordinates?.lon ?? ""}:${u?.map_label ?? ""}:${u?.name ?? ""}`)
  .join("|");

/**
 * Owns the cluster layer's markers and keeps the selection in step with their popups.
 * @param {Record<string, any>} deps
 */
export function createMapMarkers({
  selection,
  camera,
  getMapInstance,
  findLoadedCard,
  renderCard,
  universityLinkAttrs,
  syncCardActionState,
  onPopupHydrated,
  isDisposed,
}) {
  let layer = null;
  let byUniId = new Map();
  let signature = "";
  let popupOpenCount = 0;
  let suppressCloseClear = false;
  const popupLoads = new Map();
  const closeTimers = new Set();

  const onClusterClick = (event) => {
    getMapInstance()?.flyToBounds(event.layer.getBounds(), { padding: [80, 80], duration: MAP_FLY_DURATION_S });
  };

  const onPopupOpen = (event) => {
    popupOpenCount += 1;
    enhanceMapPopupCloseButton(event?.popup);
  };

  // Clearing waits a tick: opening another popup closes this one first and must keep its own selection.
  const onPopupClose = (event) => {
    if (suppressCloseClear || byUniId.size === 0) return;
    const source = event.popup && typeof event.popup.getSource === "function" ? event.popup.getSource() : event.popup?._source;
    const closedUniId = source?.options?.uniId;
    if (!closedUniId || closedUniId !== selection.get()) return;
    const closeCount = popupOpenCount;
    const timerId = window.setTimeout(() => {
      closeTimers.delete(timerId);
      if (isDisposed() || popupOpenCount !== closeCount) return;
      if (closedUniId === selection.get()) selection.select("");
    }, 0);
    closeTimers.add(timerId);
  };

  const hydratePopup = (marker, point) => {
    hydrateMapMarkerPopup(marker, point, {
      isDisposed,
      isCurrentMarker: (id, target) => byUniId.get(id) === target,
      findLoadedCard,
      popupLoads,
      renderCard,
      universityLinkAttrs,
      ensurePopupFitsInMap: camera.ensurePopupFitsInMap,
      syncCardActionState,
      onHydrated: onPopupHydrated,
    }).catch((error) => console.warn("Map university card failed to load", error));
  };

  /** @returns {boolean} Whether the markers were rebuilt; unchanged items keep their open popup. */
  function render(items) {
    const nextSignature = markersSignature(items);
    if (nextSignature === signature && (items.length === 0 || byUniId.size > 0)) return false;

    const L = window.L;
    layer.clearLayers();
    byUniId = new Map();
    signature = nextSignature;

    const markerDeps = {
      popupOptions: buildMapPopupOptions(L, window.matchMedia("(max-width: 768px)").matches),
      findLoadedCard,
      renderCard,
      universityLinkAttrs,
      getActiveMapUniId: selection.get,
      onPopupOpen: hydratePopup,
      onFlyToMarker: (uniId, latLng) => camera.flyToUniversity(uniId, latLng, { openPopup: true, zoom: 16 }),
    };
    const newMarkers = [];
    items.forEach((u, index) => {
      const created = buildUniversityMarker(L, u, index, markerDeps);
      if (!created) return;
      newMarkers.push(created.marker);
      byUniId.set(created.uniId, created.marker);
    });
    layer.addLayers(newMarkers);
    return true;
  }

  function cancelTimers() {
    for (const timerId of closeTimers) window.clearTimeout(timerId);
    closeTimers.clear();
  }

  return {
    attach: (nextLayer) => { layer = nextLayer; },
    isAttached: () => Boolean(layer),
    getByUniId: () => byUniId,
    render,
    refreshClusters: () => {
      if (layer && typeof layer.refreshClusters === "function") layer.refreshClusters();
    },
    setSuppressCloseClear: (value) => { suppressCloseClear = value; },
    onClusterClick,
    onPopupOpen,
    onPopupClose,
    cancelTimers,
    dispose() {
      cancelTimers();
      layer = null;
      byUniId = new Map();
      signature = "";
    },
  };
}
