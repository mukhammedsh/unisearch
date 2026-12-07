/* map-surface.js - Owns the Leaflet instance: mounting, listeners, size refreshes, and removal */

import { t } from "../../i18n.js";
import { heroIcon } from "../../icons.js";
import { ensureMapLibraries } from "./map-assets.js";
import { LEAFLET_MAP_OPTIONS, MAP_CLUSTER_BASE_OPTIONS, MAP_MIN_ZOOM, MAP_OVERVIEW_CENTER } from "./map-camera.js";
import { renderMapAttributionHtml, renderMapClusterIconHtml, resolveMapClusterLabel } from "./map-results-view.js";

/** @typedef {{ onTilesReady: Function, onUserInteract: Function, getOrder: () => Map<string, number>, onClusterClick: Function, onPopupOpen: Function, onPopupClose: Function, onMoveEnd: Function, onMounted: (markersLayer: any) => void }} MapSurfaceHooks */

function createTileLayer(L, onTilesReady) {
  const tileLayer = L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
    noWrap: false,
    attribution: renderMapAttributionHtml().toString(),
  });
  tileLayer.once("load", onTilesReady);
  return tileLayer;
}

function createZoomControl(L) {
  return L.control.zoom({
    position: "topleft",
    zoomInText: heroIcon("plus", "ui-icon ui-icon--16"),
    zoomOutText: heroIcon("minus", "ui-icon ui-icon--16"),
    zoomInTitle: t("universities.map_controls.zoom_in", "Zoom in"),
    zoomOutTitle: t("universities.map_controls.zoom_out", "Zoom out"),
  });
}

function createClusterLayer(L, getOrder) {
  return L.markerClusterGroup({
    ...MAP_CLUSTER_BASE_OPTIONS,
    iconCreateFunction(cluster) {
      const label = resolveMapClusterLabel(cluster.getAllChildMarkers(), getOrder());
      return L.divIcon({
        html: renderMapClusterIconHtml(label, cluster.getChildCount()).toString(),
        className: "cluster-icon-container",
        iconSize: null,
      });
    },
  });
}

/**
 * @param {{ initial: Record<string, any> | null, hooks: MapSurfaceHooks, isDisposed: () => boolean }} deps
 */
export function createMapSurface({ initial, hooks, isDisposed }) {
  let mapInstance = null;
  let markersLayer = null;
  let initPromise = null;
  const sizeTimers = new Map();

  function mount(L) {
    const center = initial?.morphCenter || initial?.center;
    const zoom = initial?.morphZoom ?? initial?.zoom;
    mapInstance = L.map("mapContainer", LEAFLET_MAP_OPTIONS).setView(
      Array.isArray(center) && center.length === 2 ? center : MAP_OVERVIEW_CENTER,
      Number.isFinite(zoom) ? zoom : MAP_MIN_ZOOM,
    );
    createTileLayer(L, hooks.onTilesReady).addTo(mapInstance);
    createZoomControl(L).addTo(mapInstance);

    markersLayer = createClusterLayer(L, hooks.getOrder);
    markersLayer.on("clusterclick", hooks.onClusterClick);
    mapInstance.on("popupopen", hooks.onPopupOpen);
    mapInstance.on("popupclose", hooks.onPopupClose);
    mapInstance.on("moveend", hooks.onMoveEnd);
    mapInstance.on("dragstart zoomstart click", hooks.onUserInteract);
    mapInstance.addLayer(markersLayer);
    hooks.onMounted(markersLayer);
  }

  async function init() {
    if (isDisposed()) return null;
    if (mapInstance) return mapInstance;
    if (initPromise) return initPromise;
    initPromise = (async () => {
      const L = await ensureMapLibraries();
      if (isDisposed() || mapInstance) return mapInstance;
      if (!document.getElementById("mapContainer")) return null;
      mount(L);
      return mapInstance;
    })().catch((error) => {
      initPromise = null;
      throw error;
    });
    return initPromise;
  }

  /** Re-measures after a layout change; a newer request under the same key replaces the pending one. */
  function invalidateSizeSoon(key, delayMs, options) {
    window.clearTimeout(sizeTimers.get(key));
    sizeTimers.set(key, window.setTimeout(() => {
      sizeTimers.delete(key);
      if (!isDisposed()) mapInstance?.invalidateSize(options);
    }, delayMs));
  }

  function cancelTimers() {
    for (const timerId of sizeTimers.values()) window.clearTimeout(timerId);
    sizeTimers.clear();
  }

  function destroy() {
    cancelTimers();
    markersLayer?.off("clusterclick", hooks.onClusterClick);
    if (mapInstance) {
      mapInstance.off("popupopen", hooks.onPopupOpen);
      mapInstance.off("popupclose", hooks.onPopupClose);
      mapInstance.off("moveend", hooks.onMoveEnd);
      mapInstance.off("dragstart zoomstart click", hooks.onUserInteract);
      try {
        mapInstance.remove();
      } catch (error) {
        // Leaflet throws when its container was already detached; the page is leaving, so only report it.
        console.warn("Catalog map teardown failed:", error);
      }
    }
    mapInstance = null;
    markersLayer = null;
    initPromise = null;
  }

  return { get: () => mapInstance, init, invalidateSizeSoon, cancelTimers, destroy };
}
