/* cover-transition-snapshot.js - Catalog snapshot capture/hydration and one-shot return restore state */

import { getPreferredCurrency } from "../currency.js";
import { getCurrentLanguage } from "../i18n.js";
import { extractUniversityIdFromLocation, isUniversitiesListPath, isUniversityDetailPath } from "../routes.js";
import { getCatalogMapTransitionBridge, isVisibleInViewport } from "./cover-transition-map.js";

export const COVER_NAME_CLASS = "vt-uni-cover";
export const COVER_HIDDEN_CLASS = "vt-uni-cover-hidden";
export const COVER_MORPH_TARGET_CLASS = "has-cover-morph";

/** @type {{ scrollY: number | null, mapState: import("./cover-transition-map.js").CatalogMapViewState | null }} */
let pendingCatalogRestore = { scrollY: null, mapState: null };

/**
 * @typedef {{
 *   popupNode: HTMLElement,
 *   mapWidth: number,
 *   mapHeight: number,
 * }} CapturedMapPopupSnapshot
 */

/**
 * @typedef {{
 *   mode: "list" | "map",
 *   urlHref: string,
 *   pathSearch: string,
 *   universityId: string,
 *   lang: string,
 *   currency: string,
 *   scrollY: number,
 *   onlySaved: boolean,
 *   listChildren: Element[],
 *   mapResultsChildren: Element[],
 *   mapResultsSig: string,
 *   mapState: import("./cover-transition-map.js").CatalogMapViewState | null,
 *   mapPopup: CapturedMapPopupSnapshot | null,
 *   totalText: string,
 *   paginationHtml: string,
 *   listStateHtml: string,
 *   recentHidden: boolean,
 *   recentHtml: string,
 *   contextBarHidden: boolean,
 *   bannerTitleText: string,
 *   tooltipProfileHidden: boolean,
 *   tooltipProfileText: string,
 *   bannerEditHidden: boolean,
 *   bannerEditText: string,
 *   bannerEditHref: string,
 * }} CatalogReturnSnapshot
 */

/** @type {CatalogReturnSnapshot | null} */
let catalogReturnSnapshot = null;

/**
 * Stores one-shot scroll and/or map camera state to restore on the next catalog mount (back/return).
 * @param {{ scrollY?: number | null, mapState?: import("./cover-transition-map.js").CatalogMapViewState | null } | null} next
 */
export function setPendingCatalogRestore(next) {
  if (!next) {
    pendingCatalogRestore = { scrollY: null, mapState: null };
    return;
  }
  const scrollY = typeof next.scrollY === "number" && Number.isFinite(next.scrollY)
    ? Math.max(0, Math.round(next.scrollY))
    : null;
  pendingCatalogRestore = {
    scrollY,
    mapState: next.mapState ? { ...next.mapState } : null,
  };
}

/** Clears any pending catalog scroll/map restore state (used on fresh forward navigations or filter changes). */
export function clearPendingCatalogRestore() {
  pendingCatalogRestore = { scrollY: null, mapState: null };
}

/**
 * Consumes and returns the pending catalog list scroll offset, or `null` when none is queued.
 * @returns {number | null}
 */
export function consumePendingCatalogScrollY() {
  const value = pendingCatalogRestore.scrollY;
  pendingCatalogRestore.scrollY = null;
  return value;
}

/** Clears only the pending catalog list scroll offset. */
export function clearPendingCatalogScrollY() {
  pendingCatalogRestore.scrollY = null;
}

/**
 * Consumes and returns the pending catalog map camera/selection state, or `null` when none is queued.
 * @returns {import("./cover-transition-map.js").CatalogMapViewState | null}
 */
export function consumePendingCatalogMapState() {
  const value = pendingCatalogRestore.mapState;
  pendingCatalogRestore.mapState = null;
  return value;
}

function cloneStrippedChildren(container, clearAnimationDelay = false) {
  if (!container) return [];
  const clone = /** @type {HTMLElement} */ (container.cloneNode(true));
  const selector = `.${COVER_NAME_CLASS}, .${COVER_HIDDEN_CLASS}, .${COVER_MORPH_TARGET_CLASS}, .motion-list-item-enter`;
  clone.querySelectorAll(selector).forEach((node) => {
    node.classList.remove(COVER_NAME_CLASS, COVER_HIDDEN_CLASS, COVER_MORPH_TARGET_CLASS, "motion-list-item-enter");
    if (clearAnimationDelay && node instanceof HTMLElement && node.style.animationDelay) {
      node.style.animationDelay = "";
    }
  });
  return Array.from(clone.children);
}

function readSharedCatalogChrome(currentUrl, universityId) {
  const recentEl = document.getElementById("recentlyViewedBar");
  const contextBarEl = document.getElementById("unifitContextBar");
  const bannerTitleEl = document.getElementById("unifitBannerTitle");
  const tooltipProfileEl = document.getElementById("unifitTooltipProfile");
  const bannerEditEl = document.getElementById("unifitBannerEdit");
  const favBtn = document.querySelector('[data-saved-filter="favorites"]');

  return {
    urlHref: currentUrl.href,
    pathSearch: `${currentUrl.pathname}${currentUrl.search}`,
    universityId,
    lang: getCurrentLanguage(),
    currency: getPreferredCurrency(),
    scrollY: Math.max(0, Math.round(window.scrollY || window.pageYOffset || 0)),
    onlySaved: Boolean(favBtn?.classList.contains("is-active")),
    totalText: document.getElementById("totalCount")?.textContent ?? "",
    paginationHtml: document.getElementById("pagination")?.innerHTML ?? "",
    listStateHtml: document.getElementById("listState")?.innerHTML ?? "",
    recentHidden: Boolean(recentEl ? recentEl.hidden : true),
    recentHtml: recentEl ? recentEl.innerHTML : "",
    contextBarHidden: Boolean(contextBarEl ? contextBarEl.hidden : true),
    bannerTitleText: bannerTitleEl ? bannerTitleEl.textContent ?? "" : "",
    tooltipProfileHidden: Boolean(tooltipProfileEl ? tooltipProfileEl.hidden : true),
    tooltipProfileText: tooltipProfileEl ? tooltipProfileEl.textContent ?? "" : "",
    bannerEditHidden: Boolean(bannerEditEl ? bannerEditEl.hidden : true),
    bannerEditText: bannerEditEl ? bannerEditEl.textContent ?? "" : "",
    bannerEditHref: bannerEditEl ? bannerEditEl.getAttribute("href") ?? "" : "",
  };
}

function isCatalogMapCurrentlyActive() {
  const mapStage = document.getElementById("mapStage");
  const mapBtn = document.getElementById("viewMapBtn");
  if (mapBtn?.classList.contains("active")) return true;
  return Boolean(mapStage && mapStage.style.display !== "none" && mapStage.offsetParent !== null);
}

/**
 * Captures the open map popup DOM and its pixel offset inside `#mapContainer` when the popup shows
 * a decoded, visible university photo, so returning with a photo cover can morph straight into it.
 * @param {string} universityId
 * @returns {CapturedMapPopupSnapshot | null}
 */
function captureOpenMapPopupSnapshot(universityId) {
  const bridge = getCatalogMapTransitionBridge();
  const mapContainer = bridge?.getMapContainer?.();
  const popupCard = bridge?.getOpenPopupCard?.(universityId);
  const popupEl = popupCard instanceof HTMLElement ? popupCard.closest(".leaflet-popup") : null;
  const img = popupCard instanceof HTMLElement ? popupCard.querySelector("img.uni-media-img") : null;
  if (
    !(mapContainer instanceof HTMLElement)
    || !(popupEl instanceof HTMLElement)
    || !(img instanceof HTMLImageElement)
    || !img.complete
    || img.naturalWidth <= 0
    || !isVisibleInViewport(img)
  ) {
    return null;
  }

  const mapRect = mapContainer.getBoundingClientRect();
  const popupRect = popupEl.getBoundingClientRect();
  if (mapRect.width <= 0 || mapRect.height <= 0 || popupRect.width <= 0 || popupRect.height <= 0) {
    return null;
  }

  const popupNode = /** @type {HTMLElement} */ (popupEl.cloneNode(true));
  const stripSelector = `.${COVER_NAME_CLASS}, .${COVER_HIDDEN_CLASS}, .${COVER_MORPH_TARGET_CLASS}, .motion-list-item-enter`;
  popupNode.classList.remove(COVER_NAME_CLASS, COVER_HIDDEN_CLASS, COVER_MORPH_TARGET_CLASS, "motion-list-item-enter");
  popupNode.querySelectorAll(stripSelector).forEach((node) => {
    node.classList.remove(COVER_NAME_CLASS, COVER_HIDDEN_CLASS, COVER_MORPH_TARGET_CLASS, "motion-list-item-enter");
  });
  popupNode.style.left = `${popupRect.left - mapRect.left}px`;
  popupNode.style.top = `${popupRect.top - mapRect.top}px`;
  popupNode.style.bottom = "auto";
  popupNode.style.right = "auto";
  popupNode.style.margin = "0";
  popupNode.style.transform = "none";
  popupNode.style.opacity = "1";
  popupNode.style.width = `${popupRect.width}px`;

  return {
    popupNode,
    mapWidth: mapRect.width,
    mapHeight: mapRect.height,
  };
}

/**
 * Captures the active catalog view (list or map) before navigating into a university page so
 * returning can restore scroll/map camera state and morph the cover back into the catalog.
 * @param {URL} currentUrl
 * @param {URL} targetUrl
 */
export function captureCatalogReturnSnapshot(currentUrl, targetUrl) {
  catalogReturnSnapshot = null;
  if (!(currentUrl instanceof URL) || !(targetUrl instanceof URL)) return;
  if (!isUniversitiesListPath(currentUrl.pathname) || !isUniversityDetailPath(targetUrl.pathname)) return;
  const universityId = extractUniversityIdFromLocation(targetUrl);
  if (!universityId) return;

  const shared = readSharedCatalogChrome(currentUrl, universityId);
  if (isCatalogMapCurrentlyActive()) {
    const mapState = getCatalogMapTransitionBridge()?.captureViewState?.() || null;
    const mapResults = document.getElementById("mapResultsPanel");
    catalogReturnSnapshot = {
      ...shared,
      mode: "map",
      listChildren: [],
      mapResultsChildren: cloneStrippedChildren(mapResults),
      mapResultsSig: mapResults?.dataset?.mapResultsSig || "",
      mapState,
      mapPopup: captureOpenMapPopupSnapshot(universityId),
    };
    return;
  }

  const listEl = document.getElementById("universitiesList");
  if (!listEl || listEl.style.display === "none" || listEl.style.visibility === "hidden") return;
  if (!listEl.querySelector(".uni-card:not(.is-skeleton)")) return;

  catalogReturnSnapshot = {
    ...shared,
    mode: "list",
    listChildren: cloneStrippedChildren(listEl, true),
    mapResultsChildren: [],
    mapResultsSig: "",
    mapState: null,
    mapPopup: null,
  };
}

/**
 * Returns the exact catalog URL (including search/filter/page params) for `#detailBackBtn`
 * when the current university page was opened from the catalog during this session.
 * @param {string} currentHref
 * @returns {string | null}
 */
export function getCatalogReturnHref(currentHref) {
  const snap = catalogReturnSnapshot;
  if (!snap) return null;
  if (snap.lang !== getCurrentLanguage() || snap.currency !== getPreferredCurrency()) return null;
  try {
    const currentUrl = new URL(currentHref, window.location.href);
    if (!isUniversityDetailPath(currentUrl.pathname)) return null;
    if (extractUniversityIdFromLocation(currentUrl) !== snap.universityId) return null;
    return snap.urlHref;
  } catch {
    return null;
  }
}

/** Clears any stored catalog return snapshot so it cannot apply to a later unrelated route. */
export function clearCatalogReturnSnapshot() {
  catalogReturnSnapshot = null;
}

/**
 * Consumes and returns the stored catalog return snapshot.
 * @returns {CatalogReturnSnapshot | null}
 */
export function takeCatalogReturnSnapshot() {
  const snap = catalogReturnSnapshot;
  catalogReturnSnapshot = null;
  return snap;
}

function hydrateCatalogSharedChromeFromSnapshot(snap) {
  const totalEl = document.getElementById("totalCount");
  if (totalEl) totalEl.textContent = snap.totalText;

  const recentEl = document.getElementById("recentlyViewedBar");
  if (recentEl) {
    recentEl.hidden = snap.recentHidden;
    if (!snap.recentHidden && snap.recentHtml) {
      recentEl.innerHTML = snap.recentHtml;
    }
  }

  const contextBarEl = document.getElementById("unifitContextBar");
  if (contextBarEl) {
    contextBarEl.hidden = snap.contextBarHidden;
    const titleEl = document.getElementById("unifitBannerTitle");
    if (titleEl) titleEl.textContent = snap.bannerTitleText;
    const tooltipProfileEl = document.getElementById("unifitTooltipProfile");
    if (tooltipProfileEl) {
      tooltipProfileEl.hidden = snap.tooltipProfileHidden;
      tooltipProfileEl.textContent = snap.tooltipProfileText;
    }
    const editEl = document.getElementById("unifitBannerEdit");
    if (editEl) {
      editEl.hidden = snap.bannerEditHidden;
      editEl.textContent = snap.bannerEditText;
      if (snap.bannerEditHref) editEl.setAttribute("href", snap.bannerEditHref);
    }
  }
}

/**
 * @param {CatalogReturnSnapshot} snap
 * @returns {HTMLElement | null}
 */
export function hydrateCatalogFromSnapshot(snap) {
  const listEl = document.getElementById("universitiesList");
  if (!listEl) return null;

  listEl.replaceChildren(...snap.listChildren);
  listEl.dataset.hydratedFromSnapshot = "1";
  listEl.style.display = "grid";
  listEl.style.visibility = "visible";

  const skeletonEl = document.getElementById("universitiesSkeleton");
  if (skeletonEl) {
    skeletonEl.style.display = "none";
    skeletonEl.setAttribute("aria-hidden", "true");
    skeletonEl.classList.remove("is-fading-out");
  }

  const paginationEl = document.getElementById("pagination");
  if (paginationEl) {
    paginationEl.innerHTML = snap.paginationHtml;
    paginationEl.style.visibility = "visible";
  }

  const listStateEl = document.getElementById("listState");
  if (listStateEl) listStateEl.innerHTML = snap.listStateHtml;

  hydrateCatalogSharedChromeFromSnapshot(snap);
  return listEl;
}

/**
 * Reveals the catalog map stage shell before a map-to-map View Transition snapshot is captured.
 * @param {{ markHydrated?: boolean }} [options]
 * @returns {HTMLElement | null}
 */
export function prepareCatalogMapStageForTransition({ markHydrated = false } = {}) {
  const listEl = document.getElementById("universitiesList");
  const skeletonEl = document.getElementById("universitiesSkeleton");
  const paginationEl = document.getElementById("pagination");
  const mapStage = document.getElementById("mapStage");
  const mapContainer = document.getElementById("mapContainer");
  if (!mapStage || !mapContainer) return null;

  if (listEl) {
    listEl.style.display = "none";
    if (markHydrated) listEl.dataset.hydratedFromSnapshot = "1";
  }
  if (skeletonEl) {
    skeletonEl.style.display = "none";
    skeletonEl.setAttribute("aria-hidden", "true");
  }
  if (paginationEl) paginationEl.style.display = "none";
  mapStage.style.display = "grid";

  const listBtn = document.getElementById("viewListBtn");
  const mapBtn = document.getElementById("viewMapBtn");
  listBtn?.classList.remove("active");
  listBtn?.setAttribute("aria-pressed", "false");
  mapBtn?.classList.add("active");
  mapBtn?.setAttribute("aria-pressed", "true");
  return mapContainer;
}

/**
 * Queues the pending catalog map restore state for a reverse map-to-map transition, preserving
 * the visitor's prior camera (`center`/`zoom`) while starting Leaflet at the zoom-15 morph frame.
 * @param {{ snap: CatalogReturnSnapshot | null, mapCoords: { lat: number, lon: number }, universityId: string }} params
 */
export function queueReverseMapTransitionRestore({ snap, mapCoords, universityId }) {
  if (snap) {
    setPendingCatalogRestore({
      scrollY: snap.scrollY,
      mapState: {
        center: snap.mapState?.center || [mapCoords.lat, mapCoords.lon],
        zoom: snap.mapState?.zoom ?? 15,
        morphCenter: [mapCoords.lat, mapCoords.lon],
        morphZoom: 15,
        activeUniId: snap.mapState?.activeUniId || universityId,
        popupOpen: Boolean(snap.mapState?.popupOpen),
        railScrollTop: snap.mapState?.railScrollTop || 0,
      },
    });
    return;
  }
  setPendingCatalogRestore({
    scrollY: 0,
    mapState: {
      center: [mapCoords.lat, mapCoords.lon],
      zoom: 15,
      activeUniId: universityId,
      popupOpen: false,
      railScrollTop: 0,
    },
  });
}

/**
 * Hydrates the catalog map stage and right-hand results rail from a captured map return snapshot.
 * @param {CatalogReturnSnapshot} snap
 * @returns {HTMLElement | null}
 */
export function hydrateCatalogMapFromSnapshot(snap) {
  const mapContainer = prepareCatalogMapStageForTransition({ markHydrated: true });
  if (!mapContainer) return null;
  const mapResults = document.getElementById("mapResultsPanel");
  if (mapResults && snap.mapResultsChildren.length > 0) {
    mapResults.replaceChildren(...snap.mapResultsChildren);
    if (snap.mapResultsSig && mapResults.dataset) {
      mapResults.dataset.mapResultsSig = snap.mapResultsSig;
    }
    const railList = mapResults.querySelector(".u-map-results-list");
    if (railList instanceof HTMLElement && snap.mapState?.railScrollTop) {
      railList.scrollTop = snap.mapState.railScrollTop;
    }
  }

  hydrateCatalogSharedChromeFromSnapshot(snap);
  return mapContainer;
}

/**
 * Mounts a captured open map popup stand-in inside `#mapContainer` when the container dimensions
 * still match the snapshot, returning the stand-in host and its target photo element.
 * @param {HTMLElement | null} mapContainer
 * @param {CapturedMapPopupSnapshot | null | undefined} mapPopup
 * @param {string} handoffClass
 * @returns {{ host: HTMLDivElement, targetImg: HTMLImageElement } | null}
 */
export function mountMapPopupStandIn(mapContainer, mapPopup, handoffClass) {
  if (!(mapContainer instanceof HTMLElement) || !(mapPopup?.popupNode instanceof HTMLElement)) return null;
  const currentRect = mapContainer.getBoundingClientRect();
  if (
    currentRect.width <= 0
    || currentRect.height <= 0
    || Math.abs(currentRect.width - mapPopup.mapWidth) > 2
    || Math.abs(currentRect.height - mapPopup.mapHeight) > 2
  ) {
    return null;
  }
  const host = document.createElement("div");
  host.className = `${handoffClass} d-cover-handoff--map-popup leaflet-container`;
  host.setAttribute("aria-hidden", "true");
  host.append(mapPopup.popupNode);
  mapContainer.append(host);

  const targetImg = host.querySelector("img.uni-media-img");
  if (!(targetImg instanceof HTMLImageElement)) {
    host.remove();
    return null;
  }
  return { host, targetImg };
}
