// Carries a catalog card photo into the university page cover (and back to the catalog card on
// return) during the router View Transition. The forward stand-in reuses the thumbnail the browser
// already decoded; the reverse handoff restores the last catalog list before the snapshot so the
// return morph only runs when both ends of the photo are visible in the viewport.

import { getPreferredCurrency } from "../currency.js";
import { getCurrentLanguage } from "../i18n.js";
import { readIdListStorage, SAVED_UNIVERSITIES_KEY } from "../pages/shared/cache.js";
import { getLoadedUniversityVideosMap, readUniversityCoverMode } from "../pages/university/cover-video-storage.js";
import { extractUniversityIdFromLocation, isUniversitiesListPath } from "../routes.js";
import { getPreferredCoverPriority } from "../settings.js";
import {
  captureSnapshotMetrics,
  clipInsetValue,
  computeCoveredImageBox,
  createMapCoverStandIn,
  getCatalogMapTransitionBridge,
  getCoverMapTransitionBridge,
  mountMapCoverMorph,
  mountPhotoCoverMorph,
  readCoverMotionTiming,
  readMorphTargetState,
  resolveExpectedDetailCoverMode,
  shouldMorphForwardCover,
} from "./cover-transition-map.js";
import {
  captureCatalogReturnSnapshot,
  clearCatalogReturnSnapshot,
  clearPendingCatalogRestore,
  clearPendingCatalogScrollY,
  consumePendingCatalogMapState,
  consumePendingCatalogScrollY,
  COVER_HIDDEN_CLASS as HIDDEN_CLASS,
  COVER_MORPH_TARGET_CLASS as MORPH_TARGET_CLASS,
  COVER_NAME_CLASS as NAME_CLASS,
  getCatalogReturnHref,
  hydrateCatalogFromSnapshot,
  hydrateCatalogMapFromSnapshot,
  setPendingCatalogRestore,
  takeCatalogReturnSnapshot,
} from "./cover-transition-snapshot.js";

export {
  captureCatalogReturnSnapshot,
  clearCatalogReturnSnapshot,
  clearPendingCatalogRestore,
  clearPendingCatalogScrollY,
  computeCoveredImageBox,
  consumePendingCatalogMapState,
  consumePendingCatalogScrollY,
  getCatalogReturnHref,
  setPendingCatalogRestore,
};

const HANDOFF_CLASS = "d-cover-handoff";
const STAGE_CLASS = "vt-uni-cover-stage";
const CLIP_CLASS = "vt-uni-cover-clip";
const IMG_CLASS = "vt-uni-cover-img";
const MIN_VISIBLE_PX = 24;

/**
 * @type {
 *   | { kind: "photo" | "map", element: HTMLElement, src: string, href: string, hasCoordinates: boolean, coordinates: { lat: number, lon: number } | null }
 *   | { kind: "catalog-map-choice", href: string, hasPhoto: boolean, hasCoordinates: boolean, coordinates: { lat: number, lon: number } | null, photoElement: HTMLImageElement | null, photoSrc: string, mapContainer: HTMLElement | null, catalogMapBridge: NonNullable<ReturnType<typeof getCatalogMapTransitionBridge>> }
 *   | null
 * }
 */
let pendingSource = null;

/** @type {Promise<void> | null} */
let activeCoverTransitionPromise = null;

/** @type {{ stage: HTMLElement, animations: Animation[], play: () => void, dispose: () => void } | null} */
let activeMorph = null;

const ACTIVE_TRANSITION_TIMEOUT_MS = 500;

/**
 * Registers an in-flight cover View Transition so async route hydration and photo swaps wait
 * before mutating the live DOM elements participating in the morph.
 * @param {Promise<unknown> | null | undefined} finishedPromise
 */
export function registerActiveCoverTransition(finishedPromise) {
  if (finishedPromise == null) return;
  let timer = 0;
  const guarded = Promise.race([
    Promise.resolve(finishedPromise).catch(() => {}),
    new Promise((resolve) => {
      timer = window.setTimeout(resolve, ACTIVE_TRANSITION_TIMEOUT_MS);
    }),
  ]).finally(() => {
    if (timer) window.clearTimeout(timer);
    if (activeCoverTransitionPromise === guarded) {
      activeCoverTransitionPromise = null;
    }
  });
  activeCoverTransitionPromise = guarded;
}

/** @returns {boolean} */
export function isCoverTransitionActive() {
  return Boolean(activeCoverTransitionPromise);
}

/** @returns {Promise<void>} */
export function waitForCoverTransition() {
  return activeCoverTransitionPromise ?? Promise.resolve();
}

/**
 * @param {Element | null} element
 * @returns {boolean}
 */
function isVisibleInViewport(element) {
  if (!(element instanceof Element) || !element.isConnected) return false;
  const rect = element.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return false;
  const vw = window.innerWidth || document.documentElement.clientWidth || 0;
  const vh = window.innerHeight || document.documentElement.clientHeight || 0;
  if (vw <= 0 || vh <= 0) return false;
  const visibleWidth = Math.min(rect.right, vw) - Math.max(rect.left, 0);
  const visibleHeight = Math.min(rect.bottom, vh) - Math.max(rect.top, 0);
  return visibleWidth >= MIN_VISIBLE_PX && visibleHeight >= MIN_VISIBLE_PX;
}

function disposeActiveMorph() {
  if (!activeMorph) return;
  activeMorph.dispose();
  activeMorph = null;
}

function readViewportSize() {
  const cw = document.documentElement.clientWidth || window.innerWidth || 0;
  const ch = document.documentElement.clientHeight || window.innerHeight || 0;
  return cw > 0 && ch > 0 ? { cw, ch } : null;
}

function mountCoverMorph(fromState, toState) {
  disposeActiveMorph();
  const viewport = readViewportSize();
  if (!fromState || !toState || !viewport) return null;
  const { duration, easing } = readCoverMotionTiming();
  activeMorph = mountPhotoCoverMorph({
    fromState,
    toState,
    cw: viewport.cw,
    ch: viewport.ch,
    duration,
    easing,
    stageClass: STAGE_CLASS,
    nameClass: NAME_CLASS,
    clipClass: CLIP_CLASS,
    imgClass: IMG_CLASS,
  });
  return activeMorph;
}

function mountActiveMapMorph(fromState, toState, coordinates, direction, options = {}) {
  disposeActiveMorph();
  const viewport = readViewportSize();
  if (!fromState || !toState || !coordinates || !viewport) return null;
  const { duration, easing } = readCoverMotionTiming();
  activeMorph = mountMapCoverMorph({
    fromRect: fromState.rect,
    fromRadius: fromState.radius,
    toRect: toState.rect,
    toRadius: toState.radius,
    coordinates,
    direction,
    fromPinScale: options.fromPinScale,
    toPinScale: options.toPinScale,
    cw: viewport.cw,
    ch: viewport.ch,
    duration,
    easing,
    stageClass: STAGE_CLASS,
    nameClass: NAME_CLASS,
    clipClass: CLIP_CLASS,
    clipInsetValue,
  });
  return activeMorph;
}

function clearAllCoverTransitionNames() {
  disposeActiveMorph();
  document.querySelectorAll(`.${STAGE_CLASS}`).forEach((node) => {
    node.remove();
  });
  document.querySelectorAll(`.${NAME_CLASS}`).forEach((node) => {
    node.classList.remove(NAME_CLASS);
  });
  document.querySelectorAll(`.${HIDDEN_CLASS}`).forEach((node) => {
    node.classList.remove(HIDDEN_CLASS);
  });
  document.querySelectorAll(`.${MORPH_TARGET_CLASS}`).forEach((node) => {
    node.classList.remove(MORPH_TARGET_CLASS);
  });
}

function clearLoadingHandoffState() {
  const loading = document.getElementById("detailLoading");
  loading?.classList.remove("has-cover-handoff");
  loading?.querySelector(".d-loading-cover")?.classList.remove("has-cover-handoff");
}

/**
 * Returns the currently visible campus cover image on a university page, or null when missing,
 * switched to map mode, or scrolled outside the viewport.
 * @returns {HTMLImageElement | null}
 */
function findVisibleUniversityCoverImage() {
  const cover = document.getElementById("detailCover");
  if (!cover || cover.classList.contains("is-photo-missing")) return null;
  const preview = cover.querySelector(".d-gallery-preview");
  if (!(preview instanceof HTMLElement) || preview.hidden) return null;
  const img = preview.querySelector(".d-gallery-preview-media > img:not([hidden])")
    || cover.querySelector(`img.${HANDOFF_CLASS}`);
  if (!(img instanceof HTMLImageElement) || !img.complete || img.naturalWidth === 0) return null;
  if ((img.currentSrc || img.src).includes("/gallery/")) return null;
  return isVisibleInViewport(img) ? img : null;
}

/**
 * Remembers the active catalog map and open popup photo (if any) when navigating from catalog map mode.
 * @param {string} uniId
 * @param {string} href
 * @param {Element | null} [triggerEl]
 */
export function rememberMapCoverSource(uniId, href, triggerEl = null) {
  pendingSource = null;
  const cleanId = String(uniId || "").trim();
  if (!cleanId || !href) return;
  const bridge = getCatalogMapTransitionBridge();
  if (!bridge) return;

  const popupCard = triggerEl?.closest?.(".map-card-wrapper")?.querySelector?.(".uni-card")
    || bridge.getOpenPopupCard(cleanId);
  const popupImg = popupCard instanceof HTMLElement ? popupCard.querySelector("img.uni-media-img") : null;
  const readyImg = popupImg instanceof HTMLImageElement && popupImg.complete && popupImg.naturalWidth > 0
    ? popupImg
    : null;
  const coordinates = bridge.getUniversityCoordinates(cleanId);
  const mapContainer = bridge.getMapContainer();
  const hasPhoto = Boolean(readyImg) || bridge.getUniversityHasPhoto(cleanId);

  if (!readyImg && (!coordinates || !(mapContainer instanceof HTMLElement))) return;

  pendingSource = {
    kind: "catalog-map-choice",
    href: new URL(href, window.location.href).href,
    hasPhoto,
    hasCoordinates: Boolean(coordinates),
    coordinates,
    photoElement: readyImg,
    photoSrc: readyImg ? (readyImg.currentSrc || readyImg.src) : "",
    mapContainer: mapContainer instanceof HTMLElement ? mapContainer : null,
    catalogMapBridge: bridge,
  };
}

/**
 * Remembers the photo or campus map preview of the catalog card a navigation link belongs to.
 * @param {HTMLAnchorElement | null} link
 */
export function rememberCoverSource(link) {
  pendingSource = null;
  if (!(link instanceof HTMLAnchorElement)) return;
  if (link.closest("#mapStage, .custom-map-popup")) {
    const card = link.closest("[data-uni-id]");
    const uniId = String(card?.getAttribute("data-uni-id") || "").trim()
      || extractUniversityIdFromLocation(new URL(link.href, window.location.href));
    if (uniId) rememberMapCoverSource(uniId, link.href, link);
    return;
  }
  const card = link.closest(".uni-card");
  if (!(card instanceof HTMLElement)) return;
  const image = card.querySelector("img.uni-media-img");
  if (image instanceof HTMLImageElement && image.complete && image.naturalWidth > 0) {
    pendingSource = {
      kind: "photo",
      element: image,
      src: image.currentSrc || image.src,
      href: link.href,
      hasCoordinates: card.dataset.hasCoords === "1",
      coordinates: null,
    };
    return;
  }
  const mapEl = card.querySelector(".uni-media-map");
  if (!(mapEl instanceof HTMLElement) || !mapEl.querySelector(".uni-media-map-tile")) return;
  const lat = Number(mapEl.dataset.mapLat);
  const lon = Number(mapEl.dataset.mapLon);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return;
  pendingSource = {
    kind: "map",
    element: mapEl,
    src: "",
    href: link.href,
    hasCoordinates: true,
    coordinates: { lat, lon },
  };
}

/**
 * Returns the forward handoff for this navigation when it starts from a remembered card photo or
 * campus map that matches the expected university page cover mode, and forgets the source either way.
 * @param {URL} url
 * @returns {{ markSource: () => void, inject: (options?: { useLoadingCover?: boolean }) => void, ensureMountedTarget: () => void, startOnReady: (readyPromise: Promise<void>) => void, settle: () => void } | null}
 */
export function takeCoverHandoff(url) {
  const rawSource = pendingSource;
  pendingSource = null;
  if (!rawSource || rawSource.href !== url.href) return null;

  const universityId = extractUniversityIdFromLocation(url);
  const videosMap = getLoadedUniversityVideosMap();
  const hasVideos = Boolean(
    videosMap && universityId && Array.isArray(videosMap[universityId]) && videosMap[universityId].length > 0,
  );
  const savedMode = universityId ? readUniversityCoverMode(universityId) : null;
  const priority = getPreferredCoverPriority();

  /** @type {{ kind: "photo" | "map", element: HTMLElement, src: string, coordinates: { lat: number, lon: number } | null, fromCatalogMap?: boolean, catalogMapBridge?: NonNullable<ReturnType<typeof getCatalogMapTransitionBridge>> } | null} */
  let source = null;

  if (rawSource.kind === "catalog-map-choice") {
    const expectedMode = resolveExpectedDetailCoverMode({
      hasPhoto: rawSource.hasPhoto,
      hasCoordinates: rawSource.hasCoordinates,
      savedMode,
      priority,
      hasVideos,
      videosLoaded: videosMap !== null,
    });
    if (expectedMode === "photo") {
      if (rawSource.photoElement && rawSource.photoElement.isConnected && isVisibleInViewport(rawSource.photoElement)) {
        source = {
          kind: "photo",
          element: rawSource.photoElement,
          src: rawSource.photoSrc,
          coordinates: null,
        };
      }
    } else if (expectedMode === "map") {
      if (rawSource.mapContainer && rawSource.mapContainer.isConnected && isVisibleInViewport(rawSource.mapContainer) && rawSource.coordinates) {
        source = {
          kind: "map",
          element: rawSource.mapContainer,
          src: "",
          coordinates: rawSource.coordinates,
          fromCatalogMap: true,
          catalogMapBridge: rawSource.catalogMapBridge,
        };
      }
    }
    if (!source) return null;
  } else {
    if (!rawSource.element.isConnected) return null;
    if (!shouldMorphForwardCover({
      cardKind: rawSource.kind,
      savedMode,
      priority,
      hasCoordinates: rawSource.hasCoordinates,
      hasVideos,
      videosLoaded: videosMap !== null,
    })) {
      return null;
    }
    source = {
      kind: rawSource.kind,
      element: rawSource.element,
      src: rawSource.src,
      coordinates: rawSource.coordinates,
    };
  }

  /** @type {HTMLElement | null} */
  let standIn = null;
  /** @type {ReturnType<typeof captureSnapshotMetrics> | ReturnType<typeof readMorphTargetState>} */
  let fromState = null;
  let sourceSkipped = false;
  const mapMorphOptions = source.fromCatalogMap ? { fromPinScale: 1 } : undefined;

  return {
    async prepareSource(signal) {
      if (!source.fromCatalogMap || !source.catalogMapBridge || !source.coordinates) return;
      const ready = await source.catalogMapBridge.prepareForCoverTransition(source.coordinates, { signal });
      if (!ready) sourceSkipped = true;
    },
    /** Captures source geometry and hides the card media or catalog map before the outgoing snapshot. */
    markSource() {
      if (sourceSkipped) return;
      clearAllCoverTransitionNames();
      const mediaBox = source.fromCatalogMap
        ? source.element
        : (source.element.closest(".uni-media") || source.element);
      fromState = source.kind === "photo"
        ? captureSnapshotMetrics(source.element, mediaBox)
        : readMorphTargetState(mediaBox);
      if (fromState) source.element.classList.add(HIDDEN_CLASS);
    },
    /**
     * Runs inside the transition callback, after the new page DOM is in place.
     * @param {{ useLoadingCover?: boolean }} [options]
     */
    inject({ useLoadingCover = true } = {}) {
      if (sourceSkipped) return;
      const loading = document.getElementById("detailLoading");
      const cover = useLoadingCover
        ? loading?.querySelector(".d-loading-cover")
        : document.getElementById("detailCover");
      if (!cover) return;
      if (useLoadingCover && loading) {
        loading.classList.add("is-visible", "has-cover-handoff");
        cover.classList.add("has-cover-handoff");
      } else if (!useLoadingCover) {
        document.getElementById("detailCard")?.classList.add("has-cover-handoff");
      }
      if (source.kind === "photo") {
        const img = document.createElement("img");
        img.className = HANDOFF_CLASS;
        img.alt = "";
        img.decoding = "sync";
        img.src = source.src;
        standIn = img;
      } else if (source.coordinates) {
        standIn = createMapCoverStandIn(
          source.coordinates,
          { width: cover.clientWidth || 1132, height: cover.clientHeight || 382 },
          HANDOFF_CLASS,
        );
      }
      if (standIn) cover.prepend(standIn);

      if (useLoadingCover && fromState) {
        cover.classList.add(MORPH_TARGET_CLASS);
        if (source.kind === "photo") {
          const toState = readMorphTargetState(cover, standIn ? getComputedStyle(standIn).objectPosition : "50% 50%");
          mountCoverMorph(fromState, toState);
        } else {
          mountActiveMapMorph(fromState, readMorphTargetState(cover), source.coordinates, "forward", mapMorphOptions);
        }
      }
    },
    /**
     * When a cached university mounts directly inside the transition callback, mounts the live
     * morph into `#detailCover` (or clears the handoff when the cover mode no longer matches).
     */
    ensureMountedTarget() {
      if (sourceSkipped) return;
      clearLoadingHandoffState();
      document.getElementById("detailCard")?.classList.add("has-cover-handoff");
      const cover = document.getElementById("detailCover");
      if (!cover) {
        clearAllCoverTransitionNames();
        return;
      }
      if (source.kind === "map") {
        const mapStage = cover.querySelector(".d-cover-map");
        if (!cover.classList.contains("is-cover-map") || !(mapStage instanceof HTMLElement) || mapStage.hidden) {
          clearAllCoverTransitionNames();
          return;
        }
        cover.classList.add(MORPH_TARGET_CLASS);
        if (fromState) {
          mountActiveMapMorph(fromState, readMorphTargetState(cover), source.coordinates, "forward", mapMorphOptions);
        }
        return;
      }
      if (cover.classList.contains("is-photo-missing")) {
        clearAllCoverTransitionNames();
        return;
      }
      const preview = cover.querySelector(".d-gallery-preview");
      if (!(preview instanceof HTMLElement) || preview.hidden) {
        clearAllCoverTransitionNames();
        return;
      }
      cover.classList.add(MORPH_TARGET_CLASS);
      const coverImg = preview.querySelector(".d-gallery-preview-media > img:not([hidden])");
      const targetPos = coverImg instanceof HTMLImageElement
        ? getComputedStyle(coverImg).objectPosition
        : standIn?.isConnected
          ? getComputedStyle(standIn).objectPosition
          : "50% 50%";
      if (fromState) {
        mountCoverMorph(fromState, readMorphTargetState(cover, targetPos));
      }
    },
    /** Plays the paused WAAPI morph once `transition.ready` exposes the View Transition pseudo-tree. */
    startOnReady(readyPromise) {
      void Promise.resolve(readyPromise).then(() => activeMorph?.play(), () => {});
    },
    /** Cleans up morph stage and reveals the real cover once the View Transition finishes. */
    settle() {
      clearAllCoverTransitionNames();
      clearLoadingHandoffState();
      document.getElementById("detailCard")?.classList.remove("has-cover-handoff");
    },
  };
}

/**
 * Returns the visible campus cover map element and coordinates on a university page, or null.
 * @returns {{ cover: HTMLElement, stage: HTMLElement, bridge: ReturnType<typeof getCoverMapTransitionBridge>, coordinates: { lat: number, lon: number } | null } | null}
 */
function findVisibleUniversityCoverMap() {
  const cover = document.getElementById("detailCover");
  if (!(cover instanceof HTMLElement) || !cover.classList.contains("is-cover-map")) return null;
  const stage = cover.querySelector(".d-cover-map");
  if (!(stage instanceof HTMLElement) || stage.hidden || !isVisibleInViewport(cover)) return null;
  const bridge = getCoverMapTransitionBridge(cover);
  return { cover, stage, bridge, coordinates: bridge?.getCoordinates() || null };
}

/**
 * Returns a reverse handoff from the university page cover back to the catalog (list card or
 * map stage) when returning to the same catalog view and both ends share the same cover type.
 * Also queues the snapshot's scroll/map restore state even when the cover morph is skipped.
 * @param {URL} currentUrl
 * @param {URL} targetUrl
 * @returns {{ prepareSource?: (signal?: AbortSignal) => Promise<void>, markSource: () => void, inject: () => Promise<void>, startOnReady: (readyPromise: Promise<void>) => void, settle: () => void, preserveScroll: true } | null}
 */
export function takeReverseCoverHandoff(currentUrl, targetUrl) {
  const snap = takeCatalogReturnSnapshot();
  if (!snap || !(currentUrl instanceof URL) || !(targetUrl instanceof URL)) return null;
  if (document.body.dataset.page !== "university" || !isUniversitiesListPath(targetUrl.pathname)) return null;
  if (snap.lang !== getCurrentLanguage() || snap.currency !== getPreferredCurrency()) return null;
  if (snap.pathSearch !== `${targetUrl.pathname}${targetUrl.search}`) return null;

  const universityId = extractUniversityIdFromLocation(currentUrl);
  if (!universityId) return null;
  if (snap.onlySaved && !readIdListStorage(SAVED_UNIVERSITIES_KEY).includes(universityId)) return null;

  // Always queue scroll and map camera restoration for the returning catalog view even if morph is skipped.
  setPendingCatalogRestore({ scrollY: snap.scrollY, mapState: snap.mapState });

  if (snap.mode === "map") {
    const sourceMap = findVisibleUniversityCoverMap();
    const mapCoords = sourceMap?.coordinates || null;
    if (!sourceMap || !mapCoords) return null;

    /** @type {ReturnType<typeof readMorphTargetState>} */
    let fromState = null;
    let sourceSkipped = false;

    return {
      preserveScroll: true,
      async prepareSource(signal) {
        if (!sourceMap.bridge || sourceMap.bridge.isCenteredOnCampus()) return;
        const centered = await sourceMap.bridge.recenterBeforeTransition({ signal });
        if (!centered) sourceSkipped = true;
      },
      markSource() {
        if (sourceSkipped) return;
        clearAllCoverTransitionNames();
        if (isVisibleInViewport(sourceMap.cover)) {
          fromState = readMorphTargetState(sourceMap.cover);
          if (fromState) sourceMap.stage.classList.add(HIDDEN_CLASS);
        }
      },
      async inject() {
        const mapContainer = hydrateCatalogMapFromSnapshot(snap);
        window.scrollTo({ top: snap.scrollY, left: 0, behavior: "instant" });
        // Align restored Leaflet view to the zoom-15 campus frame used by the reverse morph.
        setPendingCatalogRestore({
          scrollY: snap.scrollY,
          mapState: {
            center: [mapCoords.lat, mapCoords.lon],
            zoom: 15,
            activeUniId: snap.mapState?.activeUniId || universityId,
            popupOpen: Boolean(snap.mapState?.popupOpen),
            railScrollTop: snap.mapState?.railScrollTop || 0,
          },
        });
        if (!mapContainer || !fromState || !isVisibleInViewport(mapContainer)) return;

        const standIn = createMapCoverStandIn(
          mapCoords,
          { width: mapContainer.clientWidth || 900, height: mapContainer.clientHeight || 560 },
          HANDOFF_CLASS,
        );
        if (standIn) mapContainer.prepend(standIn);
        mapContainer.classList.add(HIDDEN_CLASS);
        const toState = readMorphTargetState(mapContainer);
        if (!toState) {
          mapContainer.classList.remove(HIDDEN_CLASS);
          return;
        }
        mountActiveMapMorph(fromState, toState, mapCoords, "reverse", { fromPinScale: 1, toPinScale: 1 });
      },
      startOnReady(readyPromise) {
        void Promise.resolve(readyPromise).then(() => activeMorph?.play(), () => {});
      },
      settle() {
        clearAllCoverTransitionNames();
      },
    };
  }

  const snapCard = snap.listChildren.find(
    (node) => node instanceof HTMLElement && node.dataset.uniId === universityId,
  );
  const snapHasPhoto = Boolean(snapCard?.querySelector("img.uni-media-img"));
  const snapMapEl = snapCard?.querySelector(".uni-media-map");
  const snapHasMap = Boolean(!snapHasPhoto && snapMapEl instanceof HTMLElement && snapMapEl.querySelector(".uni-media-map-tile"));

  const sourceImg = snapHasPhoto ? findVisibleUniversityCoverImage() : null;
  const sourceMap = !sourceImg && snapHasMap ? findVisibleUniversityCoverMap() : null;
  if (!sourceImg && !sourceMap) return null;

  const mapCoords = sourceMap
    ? sourceMap.coordinates || (() => {
      const lat = Number(snapMapEl?.getAttribute("data-map-lat"));
      const lon = Number(snapMapEl?.getAttribute("data-map-lon"));
      return Number.isFinite(lat) && Number.isFinite(lon) ? { lat, lon } : null;
    })()
    : null;
  if (sourceMap && !mapCoords) return null;

  /** @type {ReturnType<typeof captureSnapshotMetrics> | ReturnType<typeof readMorphTargetState>} */
  let fromState = null;
  let sourceSkipped = false;

  return {
    preserveScroll: true,
    async prepareSource(signal) {
      if (!sourceMap?.bridge || sourceMap.bridge.isCenteredOnCampus()) return;
      const centered = await sourceMap.bridge.recenterBeforeTransition({ signal });
      if (!centered) sourceSkipped = true;
    },
    markSource() {
      if (sourceSkipped) return;
      clearAllCoverTransitionNames();
      if (sourceImg) {
        fromState = captureSnapshotMetrics(sourceImg, document.getElementById("detailCover"));
        if (fromState) sourceImg.classList.add(HIDDEN_CLASS);
        return;
      }
      if (sourceMap && isVisibleInViewport(sourceMap.cover)) {
        fromState = readMorphTargetState(sourceMap.cover);
        if (fromState) sourceMap.stage.classList.add(HIDDEN_CLASS);
      }
    },
    async inject() {
      const listEl = hydrateCatalogFromSnapshot(snap);
      window.scrollTo({ top: snap.scrollY, left: 0, behavior: "instant" });
      if (!listEl || !fromState) return;

      const targetCard = Array.from(listEl.querySelectorAll(".uni-card[data-uni-id]"))
        .find((card) => card instanceof HTMLElement && card.dataset.uniId === universityId);
      if (sourceMap) {
        const targetMap = targetCard?.querySelector(".uni-media-map");
        if (!(targetMap instanceof HTMLElement) || !isVisibleInViewport(targetMap)) return;
        targetMap.classList.add(HIDDEN_CLASS);
        const toState = readMorphTargetState(targetMap.closest(".uni-media") || targetMap);
        if (!toState) {
          targetMap.classList.remove(HIDDEN_CLASS);
          return;
        }
        mountActiveMapMorph(fromState, toState, mapCoords, "reverse");
        return;
      }

      const targetImg = targetCard?.querySelector("img.uni-media-img");
      if (!(targetImg instanceof HTMLImageElement) || !isVisibleInViewport(targetImg)) return;

      targetImg.loading = "eager";
      targetImg.decoding = "sync";
      if (typeof targetImg.decode === "function") {
        await Promise.race([
          targetImg.decode().catch(() => {}),
          new Promise((resolve) => window.setTimeout(resolve, 80)),
        ]);
      }
      targetImg.classList.add(HIDDEN_CLASS);

      const targetMedia = targetImg.closest(".uni-media") || targetImg;
      const toState = readMorphTargetState(targetMedia, getComputedStyle(targetImg).objectPosition || "50% 60%");
      if (!toState) {
        targetImg.classList.remove(HIDDEN_CLASS);
        return;
      }
      mountCoverMorph(fromState, toState);
    },
    startOnReady(readyPromise) {
      void Promise.resolve(readyPromise).then(() => activeMorph?.play(), () => {});
    },
    settle() {
      clearAllCoverTransitionNames();
    },
  };
}

/**
 * Moves a stand-in photo from the loading skeleton into the mounted cover, under the gallery content.
 * @param {HTMLElement | null} cover
 */
export function adoptCoverHandoff(cover) {
  const standIn = document.querySelector(`.${HANDOFF_CLASS}`);
  if (!cover || !standIn || cover.contains(standIn)) return;
  const previousHost = standIn.closest(`.${MORPH_TARGET_CLASS}`);
  if (previousHost && previousHost !== cover) {
    previousHost.classList.remove(MORPH_TARGET_CLASS);
    cover.classList.add(MORPH_TARGET_CLASS);
  }
  standIn.closest(".has-cover-handoff")?.classList.remove("has-cover-handoff");
  cover.prepend(standIn);
}

/**
 * Removes the stand-in photo (the real cover photo has loaded or is unavailable).
 * @param {HTMLElement | null} cover
 */
export function removeCoverHandoff(cover) {
  if (!cover) return;
  if (isCoverTransitionActive()) {
    void waitForCoverTransition().then(() => removeCoverHandoff(cover));
    return;
  }
  cover.querySelectorAll(`.${HANDOFF_CLASS}`).forEach((node) => {
    node.remove();
  });
}
