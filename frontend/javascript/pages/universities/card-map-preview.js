// @ts-check
/* card-map-preview.js - Zero-Leaflet static OpenStreetMap tile preview for catalog cards without campus photos */

import { heroIcon } from "../../icons.js";
import { t } from "../../i18n.js";
import { escapeHtml, escapeHtmlAttr } from "../../utils.js";

const CARD_MAP_ZOOM = 15;
const TILE_SIZE_PX = 256;
const MAX_MERCATOR_LAT = 85.0511;

/**
 * Extracts finite `[lat, lon]` coordinates usable for Web Mercator tile projection.
 * @param {{ lat?: unknown, lon?: unknown } | null | undefined} coordinates
 * @returns {[number, number] | null}
 */
function parseCoordinates(coordinates) {
  const rawLat = coordinates?.lat;
  const rawLon = coordinates?.lon;
  if (rawLat == null || rawLat === "" || rawLon == null || rawLon === "") return null;
  const lat = Number(rawLat);
  const lon = Number(rawLon);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  if (lat < -MAX_MERCATOR_LAT || lat > MAX_MERCATOR_LAT || lon < -180 || lon > 180) return null;
  return [lat, lon];
}

/**
 * Computes a 3x2 OpenStreetMap Slippy Map tile grid centered on `(lat, lon)` with pixel-exact offsets.
 * Covers any card media container up to 512x256px without loading Leaflet in the catalog grid.
 * @param {{ lat?: unknown, lon?: unknown } | null | undefined} coordinates
 * @param {number} [zoom]
 * @returns {{ tiles: string[], offsetX: number, offsetY: number } | null}
 */
export function buildCardMapPreviewData(coordinates, zoom = CARD_MAP_ZOOM) {
  const parsed = parseCoordinates(coordinates);
  if (!parsed) return null;
  const [lat, lon] = parsed;
  const n = 2 ** zoom;
  const xFloat = ((lon + 180) / 360) * n;
  const latRad = (lat * Math.PI) / 180;
  const yFloat = ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n;
  const tx = Math.floor(xFloat);
  const ty = Math.floor(yFloat);
  const fracX = xFloat - tx;
  const fracY = yFloat - ty;
  const startX = tx - 1;
  const startY = fracY < 0.5 ? ty - 1 : ty;

  /** @type {string[]} */
  const tiles = [];
  for (let row = 0; row < 2; row += 1) {
    const tileY = Math.min(Math.max(startY + row, 0), n - 1);
    for (let col = 0; col < 3; col += 1) {
      const tileX = (((startX + col) % n) + n) % n;
      tiles.push(`https://tile.openstreetmap.org/${zoom}/${tileX}/${tileY}.png`);
    }
  }

  return {
    tiles,
    offsetX: -((1 + fracX) * TILE_SIZE_PX),
    offsetY: -((ty - startY + fracY) * TILE_SIZE_PX),
  };
}

/**
 * Renders a lightweight non-interactive map preview with campus pin and OSM attribution for `.uni-media`.
 * Returns an empty string when coordinates are unavailable.
 * @param {{ lat?: unknown, lon?: unknown } | null | undefined} coordinates
 * @returns {string}
 */
export function renderCardMapPreviewHtml(coordinates) {
  const preview = buildCardMapPreviewData(coordinates);
  if (!preview) return "";
  const credit = escapeHtml(t("universities.map_controls.osm_short", "OpenStreetMap"));
  const tilesHtml = preview.tiles
    .map((src) => `<img class="uni-media-map-tile" src="${escapeHtmlAttr(src)}" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer-when-downgrade" data-remove-on-error="1">`)
    .join("");
  return `<div class="uni-media-map" aria-hidden="true">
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
