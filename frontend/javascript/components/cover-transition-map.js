// @ts-check
/* cover-transition-map.js - Cover mode matching and tile-grid morph helpers for map ↔ map transitions */

import { heroIcon } from "../icons.js";

const MAP_TILE_ZOOM = 15;
const MAX_MERCATOR_LAT = 85.0511;
const TILE_SIZE_PX = 256;
const CARD_PIN_SIZE_PX = 30;
const COVER_PIN_SIZE_PX = 36;
const DEFAULT_COVER_DURATION_MS = 240;
const DEFAULT_COVER_EASING = "cubic-bezier(0.2, 0, 0, 1)";
/** @type {readonly ("photo" | "map" | "video")[]} */
const DEFAULT_PRIORITY = Object.freeze(["photo", "map", "video"]);

/**
 * @typedef {{
 *   getCoordinates: () => { lat: number, lon: number },
 *   isCenteredOnCampus: () => boolean,
 *   recenterBeforeTransition: (options?: { signal?: AbortSignal }) => Promise<boolean>,
 * }} CoverMapTransitionBridge
 */

/** @type {WeakMap<HTMLElement, CoverMapTransitionBridge>} */
const coverMapBridges = new WeakMap();

/**
 * Registers or clears the active cover map transition bridge for a university cover container.
 * @param {HTMLElement | null} cover
 * @param {CoverMapTransitionBridge | null} bridge
 */
export function registerCoverMapTransitionBridge(cover, bridge) {
  if (!(cover instanceof HTMLElement)) return;
  if (bridge) coverMapBridges.set(cover, bridge);
  else coverMapBridges.delete(cover);
}

/**
 * Returns the active cover map transition bridge registered for `cover`, if any.
 * @param {HTMLElement | null} cover
 * @returns {CoverMapTransitionBridge | null}
 */
export function getCoverMapTransitionBridge(cover) {
  return cover instanceof HTMLElement ? coverMapBridges.get(cover) || null : null;
}

/**
 * Extracts finite `[lat, lon]` coordinates usable for Web Mercator tile projection.
 * @param {{ lat?: unknown, lon?: unknown } | null | undefined} coordinates
 * @returns {[number, number] | null}
 */
function parseMercatorCoordinates(coordinates) {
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
 * Returns `true` when `coordinates` contains valid finite Web Mercator coordinates.
 * @param {{ lat?: unknown, lon?: unknown } | null | undefined} coordinates
 * @returns {boolean}
 */
export function hasValidMapCoordinates(coordinates) {
  return Boolean(parseMercatorCoordinates(coordinates));
}

/**
 * Computes a `cols x rows` OpenStreetMap Slippy Map tile grid centered on `(lat, lon)` with pixel-exact offsets.
 * @param {{ lat?: unknown, lon?: unknown } | null | undefined} coordinates
 * @param {{ cols?: number, rows?: number, zoom?: number }} [options]
 * @returns {{ tiles: string[], cols: number, rows: number, width: number, height: number, offsetX: number, offsetY: number, lat: number, lon: number, zoom: number } | null}
 */
export function buildMapTileGrid(coordinates, { cols = 3, rows = 2, zoom = MAP_TILE_ZOOM } = {}) {
  const parsed = parseMercatorCoordinates(coordinates);
  if (!parsed) return null;
  const [lat, lon] = parsed;
  const safeCols = Math.max(1, Math.round(cols));
  const safeRows = Math.max(1, Math.round(rows));
  const n = 2 ** zoom;
  const xFloat = ((lon + 180) / 360) * n;
  const latRad = (lat * Math.PI) / 180;
  const yFloat = ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n;
  const tx = Math.floor(xFloat);
  const ty = Math.floor(yFloat);
  const fracX = xFloat - tx;
  const fracY = yFloat - ty;
  const startX = tx - Math.floor((safeCols - 1) / 2);
  const startY = safeRows % 2 === 0
    ? (fracY < 0.5 ? ty - Math.floor(safeRows / 2) : ty - Math.floor(safeRows / 2) + 1)
    : ty - Math.floor(safeRows / 2);

  /** @type {string[]} */
  const tiles = [];
  for (let row = 0; row < safeRows; row += 1) {
    const tileY = Math.min(Math.max(startY + row, 0), n - 1);
    for (let col = 0; col < safeCols; col += 1) {
      const tileX = (((startX + col) % n) + n) % n;
      tiles.push(`https://tile.openstreetmap.org/${zoom}/${tileX}/${tileY}.png`);
    }
  }

  return {
    tiles,
    cols: safeCols,
    rows: safeRows,
    width: safeCols * TILE_SIZE_PX,
    height: safeRows * TILE_SIZE_PX,
    offsetX: -((tx - startX + fracX) * TILE_SIZE_PX),
    offsetY: -((ty - startY + fracY) * TILE_SIZE_PX),
    lat,
    lon,
    zoom,
  };
}

/**
 * @param {string} token
 * @param {number} boxSize
 * @param {number} imgSize
 * @returns {number}
 */
function parsePositionOffset(token, boxSize, imgSize) {
  const raw = String(token || "").trim().toLowerCase();
  if (!raw || raw === "center") return (boxSize - imgSize) * 0.5;
  if (raw === "left" || raw === "top") return 0;
  if (raw === "right" || raw === "bottom") return boxSize - imgSize;
  if (raw.endsWith("%")) {
    const pct = Number.parseFloat(raw);
    return Number.isFinite(pct) ? (boxSize - imgSize) * (pct / 100) : (boxSize - imgSize) * 0.5;
  }
  const px = Number.parseFloat(raw);
  return Number.isFinite(px) ? px : (boxSize - imgSize) * 0.5;
}

/**
 * Computes the rendered image box under `object-fit: cover` and `object-position` in the
 * coordinate space of `rect`.
 * @param {{ left: number, top: number, width: number, height: number }} rect
 * @param {number} natW
 * @param {number} natH
 * @param {string} [objectPositionCss]
 * @returns {{ left: number, top: number, width: number, height: number }}
 */
export function computeCoveredImageBox(rect, natW, natH, objectPositionCss = "50% 50%") {
  const scale = Math.max(rect.width / natW, rect.height / natH);
  const width = natW * scale;
  const height = natH * scale;
  const tokens = String(objectPositionCss || "50% 50%").trim().split(/\s+/);
  const offsetX = parsePositionOffset(tokens[0] || "50%", rect.width, width);
  const offsetY = parsePositionOffset(tokens[1] || "50%", rect.height, height);
  return { left: rect.left + offsetX, top: rect.top + offsetY, width, height };
}

/** @param {Element | null} element */
function readCornerRadii(element) {
  if (!(element instanceof Element)) return "0px 0px 0px 0px";
  const style = getComputedStyle(element);
  return [
    style.borderTopLeftRadius,
    style.borderTopRightRadius,
    style.borderBottomRightRadius,
    style.borderBottomLeftRadius,
  ].map((val) => `${Number.parseFloat(val) || 0}px`).join(" ");
}

/** @returns {{ duration: number, easing: string }} */
export function readCoverMotionTiming() {
  const rootStyle = getComputedStyle(document.documentElement);
  const rawDuration = rootStyle.getPropertyValue("--motion-medium").trim();
  let duration = DEFAULT_COVER_DURATION_MS;
  if (rawDuration.endsWith("ms")) {
    const parsed = Number.parseFloat(rawDuration);
    if (Number.isFinite(parsed) && parsed > 0) duration = parsed;
  } else if (rawDuration.endsWith("s")) {
    const parsed = Number.parseFloat(rawDuration) * 1000;
    if (Number.isFinite(parsed) && parsed > 0) duration = parsed;
  }
  const easing = rootStyle.getPropertyValue("--motion-ease-standard").trim() || DEFAULT_COVER_EASING;
  return { duration, easing };
}

/**
 * Reads an element's visible viewport rect as a plain geometry object, or null when collapsed.
 * @param {Element} element
 * @returns {{ left: number, top: number, right: number, bottom: number, width: number, height: number } | null}
 */
function readVisibleRect(element) {
  const rect = element.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return null;
  return { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom, width: rect.width, height: rect.height };
}

/**
 * Builds a morph target geometry state for a cover or card container, or null when collapsed.
 * @param {Element} element
 * @param {string} [objectPosition]
 * @returns {{ rect: { left: number, top: number, right: number, bottom: number, width: number, height: number }, objectPosition: string, radius: string } | null}
 */
export function readMorphTargetState(element, objectPosition = "50% 50%") {
  const rect = readVisibleRect(element);
  if (!rect) return null;
  return { rect, objectPosition: objectPosition || "50% 50%", radius: readCornerRadii(element) };
}

/**
 * @param {Element | null} img
 * @param {Element | null} clipContainer
 */
export function captureSnapshotMetrics(img, clipContainer) {
  if (!(img instanceof HTMLImageElement) || !img.complete || img.naturalWidth <= 0 || img.naturalHeight <= 0) {
    return null;
  }
  const targetBox = clipContainer instanceof Element ? clipContainer : img;
  const rect = readVisibleRect(targetBox);
  if (!rect) return null;
  return {
    rect,
    natW: img.naturalWidth,
    natH: img.naturalHeight,
    objectPosition: getComputedStyle(img).objectPosition || "50% 50%",
    radius: readCornerRadii(clipContainer || img),
    src: img.currentSrc || img.src,
  };
}

/**
 * @param {{ left: number, top: number, right: number, bottom: number }} rect
 * @param {number} cw
 * @param {number} ch
 * @param {string} radius
 */
export function clipInsetValue(rect, cw, ch, radius) {
  return `inset(${rect.top}px ${cw - rect.right}px ${ch - rect.bottom}px ${rect.left}px round ${radius})`;
}

/**
 * Normalizes a cover priority setting (array or legacy single string) into a 3-mode order.
 * @param {unknown} rawPriority
 * @returns {("photo" | "map" | "video")[]}
 */
function normalizePriority(rawPriority) {
  /** @type {("photo" | "map" | "video")[]} */
  const out = [];
  const source = Array.isArray(rawPriority) ? rawPriority : typeof rawPriority === "string" ? [rawPriority] : [];
  for (const item of source) {
    if ((item === "photo" || item === "map" || item === "video") && !out.includes(item)) {
      out.push(item);
    }
  }
  for (const fallback of DEFAULT_PRIORITY) {
    if (!out.includes(fallback)) out.push(fallback);
  }
  return out;
}

/**
 * Decides whether a catalog card cover (`"photo"` or `"map"`) matches the initial cover mode
 * expected on the university detail page, so mismatched transitions skip the cover morph.
 * @param {{
 *   cardKind: "photo" | "map" | null | undefined,
 *   savedMode?: "photo" | "map" | "video" | null,
 *   priority?: unknown,
 *   hasCoordinates?: boolean,
 *   hasVideos?: boolean,
 *   videosLoaded?: boolean,
 * }} options
 * @returns {boolean}
 */
export function shouldMorphForwardCover({
  cardKind,
  savedMode = null,
  priority = DEFAULT_PRIORITY,
  hasCoordinates = true,
  hasVideos = false,
  videosLoaded = false,
}) {
  if (cardKind !== "photo" && cardKind !== "map") return false;
  const coverAvailable = cardKind === "photo";
  const coordsAvailable = cardKind === "map" || Boolean(hasCoordinates);

  if (savedMode === "video") {
    if (!videosLoaded || hasVideos) return false;
  } else if (savedMode === "map" && coordsAvailable) {
    return cardKind === "map";
  } else if (savedMode === "photo" && coverAvailable) {
    return cardKind === "photo";
  }

  for (const mode of normalizePriority(priority)) {
    if (mode === "photo") {
      if (coverAvailable) return cardKind === "photo";
      continue;
    }
    if (mode === "map") {
      if (coordsAvailable) return cardKind === "map";
      continue;
    }
    if (mode === "video") {
      if (!videosLoaded || hasVideos) return false;
    }
  }
  return false;
}

/**
 * Computes an odd-column tile grid size large enough to cover the given viewport dimensions.
 * @param {number} maxWidth
 * @param {number} maxHeight
 * @returns {{ cols: number, rows: number }}
 */
export function computeMapMorphGridSize(maxWidth, maxHeight) {
  const rawCols = Math.min(7, Math.max(3, Math.ceil((Number(maxWidth) || 0) / TILE_SIZE_PX) + 2));
  const rawRows = Math.min(5, Math.max(2, Math.ceil((Number(maxHeight) || 0) / TILE_SIZE_PX) + 2));
  return {
    cols: rawCols % 2 === 0 ? Math.min(7, rawCols + 1) : rawCols,
    rows: rawRows >= 3 && rawRows % 2 === 0 ? Math.min(5, rawRows + 1) : rawRows,
  };
}

/**
 * Builds the DOM tile grid element for a map stand-in or morph stage.
 * @param {{ tiles: string[], cols: number, rows: number, offsetX: number, offsetY: number }} grid
 * @param {string} className
 * @returns {HTMLDivElement}
 */
function createTileGridElement(grid, className) {
  const tilesEl = document.createElement("div");
  tilesEl.className = className;
  tilesEl.style.setProperty("--vt-map-cols", String(grid.cols));
  tilesEl.style.setProperty("--vt-map-rows", String(grid.rows));
  tilesEl.style.setProperty("--vt-map-x", `${grid.offsetX}px`);
  tilesEl.style.setProperty("--vt-map-y", `${grid.offsetY}px`);
  for (const src of grid.tiles) {
    const img = document.createElement("img");
    img.className = "vt-uni-cover-map-tile";
    img.alt = "";
    img.decoding = "sync";
    img.referrerPolicy = "no-referrer-when-downgrade";
    img.src = src;
    tilesEl.append(img);
  }
  return tilesEl;
}

/**
 * Creates a map stand-in element (`.d-cover-handoff.d-cover-handoff--map`) placed over the cover
 * until Leaflet finishes loading its tiles.
 * @param {{ lat: number, lon: number }} coordinates
 * @param {{ width: number, height: number }} size
 * @param {string} handoffClass
 * @returns {HTMLDivElement | null}
 */
export function createMapCoverStandIn(coordinates, { width, height }, handoffClass) {
  const { cols, rows } = computeMapMorphGridSize(width, height);
  const grid = buildMapTileGrid(coordinates, { cols, rows });
  if (!grid) return null;

  const wrapper = document.createElement("div");
  wrapper.className = `${handoffClass} d-cover-handoff--map`;
  wrapper.setAttribute("aria-hidden", "true");
  const tilesEl = createTileGridElement(grid, "vt-uni-cover-map-tiles vt-uni-cover-map-tiles--centered");
  const pinEl = document.createElement("span");
  pinEl.className = "vt-uni-cover-map-pin vt-uni-cover-map-pin--centered";
  pinEl.innerHTML = heroIcon("academic-cap", "ui-icon ui-icon--16");
  wrapper.append(tilesEl, pinEl);
  return wrapper;
}

/**
 * Mounts a WAAPI viewport-level map ↔ map morph stage interpolating clip-path, 1:1 map center,
 * and campus pin size between the catalog card and university detail cover.
 * @param {{
 *   fromRect: { left: number, top: number, right: number, bottom: number, width: number, height: number },
 *   fromRadius: string,
 *   toRect: { left: number, top: number, right: number, bottom: number, width: number, height: number },
 *   toRadius: string,
 *   coordinates: { lat: number, lon: number },
 *   direction: "forward" | "reverse",
 *   cw: number,
 *   ch: number,
 *   duration: number,
 *   easing: string,
 *   stageClass: string,
 *   nameClass: string,
 *   clipClass: string,
 *   clipInsetValue: (rect: { left: number, top: number, right: number, bottom: number }, cw: number, ch: number, radius: string) => string,
 * }} params
 * @returns {{ stage: HTMLElement, animations: Animation[], play: () => void, dispose: () => void } | null}
 */
export function mountMapCoverMorph({
  fromRect,
  fromRadius,
  toRect,
  toRadius,
  coordinates,
  direction,
  cw,
  ch,
  duration,
  easing,
  stageClass,
  nameClass,
  clipClass,
  clipInsetValue,
}) {
  const maxW = Math.max(fromRect.width, toRect.width);
  const maxH = Math.max(fromRect.height, toRect.height);
  const { cols, rows } = computeMapMorphGridSize(maxW, maxH);
  const grid = buildMapTileGrid(coordinates, { cols, rows });
  if (!grid) return null;

  const stage = document.createElement("div");
  stage.className = `${stageClass} ${nameClass}`;
  const clip = document.createElement("div");
  clip.className = `${clipClass} vt-uni-cover-clip--map`;
  const tilesEl = createTileGridElement(grid, "vt-uni-cover-map-tiles");
  const pinEl = document.createElement("span");
  pinEl.className = "vt-uni-cover-map-pin";
  pinEl.innerHTML = heroIcon("academic-cap", "ui-icon ui-icon--16");
  clip.append(tilesEl, pinEl);
  stage.append(clip);
  document.body.append(stage);

  const fromCenterX = fromRect.left + fromRect.width * 0.5;
  const fromCenterY = fromRect.top + fromRect.height * 0.5;
  const toCenterX = toRect.left + toRect.width * 0.5;
  const toCenterY = toRect.top + toRect.height * 0.5;
  const halfPin = COVER_PIN_SIZE_PX * 0.5;
  const fromPinScale = direction === "forward" ? CARD_PIN_SIZE_PX / COVER_PIN_SIZE_PX : 1;
  const toPinScale = direction === "forward" ? 1 : CARD_PIN_SIZE_PX / COVER_PIN_SIZE_PX;

  const clipAnim = clip.animate([
    { clipPath: clipInsetValue(fromRect, cw, ch, fromRadius) },
    { clipPath: clipInsetValue(toRect, cw, ch, toRadius) },
  ], { duration, easing, fill: "both" });
  clipAnim.pause();

  const tilesAnim = tilesEl.animate([
    { transform: `translate3d(${fromCenterX + grid.offsetX}px, ${fromCenterY + grid.offsetY}px, 0)` },
    { transform: `translate3d(${toCenterX + grid.offsetX}px, ${toCenterY + grid.offsetY}px, 0)` },
  ], { duration, easing, fill: "both" });
  tilesAnim.pause();

  const pinAnim = pinEl.animate([
    { transform: `translate3d(${fromCenterX - halfPin}px, ${fromCenterY - halfPin}px, 0) scale(${fromPinScale})` },
    { transform: `translate3d(${toCenterX - halfPin}px, ${toCenterY - halfPin}px, 0) scale(${toPinScale})` },
  ], { duration, easing, fill: "both" });
  pinAnim.pause();

  return {
    stage,
    animations: [clipAnim, tilesAnim, pinAnim],
    play() {
      clipAnim.play();
      tilesAnim.play();
      pinAnim.play();
    },
    dispose() {
      clipAnim.cancel();
      tilesAnim.cancel();
      pinAnim.cancel();
      stage.remove();
    },
  };
}
