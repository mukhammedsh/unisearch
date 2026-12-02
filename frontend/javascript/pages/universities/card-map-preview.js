// @ts-check
/* card-map-preview.js - Zero-Leaflet static OpenStreetMap tile preview for catalog cards without campus photos */

import { buildMapTileGrid, hasValidMapCoordinates } from "../../components/cover-transition-map.js";
import { heroIcon } from "../../icons.js";
import { t } from "../../i18n.js";
import { escapeHtml, escapeHtmlAttr } from "../../utils.js";

const CARD_MAP_ZOOM = 15;

export { buildMapTileGrid };

/**
 * Returns `true` when `coordinates` contains valid finite Web Mercator coordinates.
 * @param {{ lat?: unknown, lon?: unknown } | null | undefined} coordinates
 * @returns {boolean}
 */
export function hasCardMapCoordinates(coordinates) {
  return hasValidMapCoordinates(coordinates);
}

/**
 * Computes a 3x2 OpenStreetMap Slippy Map tile grid centered on `(lat, lon)` with pixel-exact offsets.
 * Covers any card media container up to 512x256px without loading Leaflet in the catalog grid.
 * @param {{ lat?: unknown, lon?: unknown } | null | undefined} coordinates
 * @param {number} [zoom]
 * @returns {{ tiles: string[], offsetX: number, offsetY: number } | null}
 */
export function buildCardMapPreviewData(coordinates, zoom = CARD_MAP_ZOOM) {
  const grid = buildMapTileGrid(coordinates, { cols: 3, rows: 2, zoom });
  if (!grid) return null;
  return {
    tiles: grid.tiles,
    offsetX: grid.offsetX,
    offsetY: grid.offsetY,
  };
}

/**
 * Renders a lightweight non-interactive map preview with campus pin and OSM attribution for `.uni-media`.
 * Returns an empty string when coordinates are unavailable.
 * @param {{ lat?: unknown, lon?: unknown } | null | undefined} coordinates
 * @returns {string}
 */
export function renderCardMapPreviewHtml(coordinates) {
  const preview = buildMapTileGrid(coordinates, { cols: 3, rows: 2, zoom: CARD_MAP_ZOOM });
  if (!preview) return "";
  const credit = escapeHtml(t("universities.map_controls.osm_short", "OpenStreetMap"));
  const tilesHtml = preview.tiles
    .map((src) => `<img class="uni-media-map-tile" src="${escapeHtmlAttr(src)}" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer-when-downgrade" data-remove-on-error="1">`)
    .join("");
  return `<div class="uni-media-map" data-map-lat="${preview.lat}" data-map-lon="${preview.lon}" aria-hidden="true">
    <div class="uni-media-map-tiles" data-map-offset-x="${preview.offsetX.toFixed(1)}" data-map-offset-y="${preview.offsetY.toFixed(1)}">${tilesHtml}</div>
    <span class="uni-media-map-pin">${heroIcon("academic-cap", "ui-icon ui-icon--14")}</span>
    <span class="uni-media-map-credit">&copy; ${credit}</span>
  </div>`;
}

/**
 * Applies the computed sub-tile positioning custom properties to rendered card map previews.
 * @param {ParentNode | null | undefined} root
 */
export function hydrateCardMapPreviews(root) {
  if (!root || typeof root.querySelectorAll !== "function") return;
  for (const node of root.querySelectorAll(".uni-media-map-tiles[data-map-offset-x][data-map-offset-y]")) {
    if (!(node instanceof HTMLElement)) continue;
    const x = Number(node.dataset.mapOffsetX);
    const y = Number(node.dataset.mapOffsetY);
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    node.style.setProperty("--card-map-x", `${x}px`);
    node.style.setProperty("--card-map-y", `${y}px`);
  }
}
