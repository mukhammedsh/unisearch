/* cover-transition-reverse.js - Reverse cover morph handoffs from university detail back to catalog */

import { getPreferredCurrency } from "../currency.js";
import { getCurrentLanguage } from "../i18n.js";
import { readIdListStorage, SAVED_UNIVERSITIES_KEY } from "../pages/shared/cache.js";
import { extractUniversityIdFromLocation, isUniversitiesListPath } from "../routes.js";
import {
  captureSnapshotMetrics,
  createMapCoverStandIn,
  getCoverMapTransitionBridge,
  isVisibleInViewport,
  readMorphTargetState,
} from "./cover-transition-map.js";
import {
  clearCatalogReturnSnapshot,
  COVER_HIDDEN_CLASS as HIDDEN_CLASS,
  COVER_MORPH_TARGET_CLASS as MORPH_TARGET_CLASS,
  hydrateCatalogFromSnapshot,
  hydrateCatalogMapFromSnapshot,
  mountMapPopupStandIn,
  prepareCatalogMapStageForTransition,
  queueReverseMapTransitionRestore,
  setPendingCatalogRestore,
  takeCatalogReturnSnapshot,
} from "./cover-transition-snapshot.js";
import {
  getParkedCatalogRecord,
  hasMatchingParkedCatalog,
  resumeParkedCatalog,
} from "./catalog-keep-alive.js";

const HANDOFF_CLASS = "d-cover-handoff";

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

/** @param {HTMLImageElement} targetImg */
async function decodeTargetImageBriefly(targetImg) {
  targetImg.loading = "eager";
  targetImg.decoding = "sync";
  if (typeof targetImg.decode === "function") {
    await Promise.race([
      targetImg.decode().catch(() => {}),
      new Promise((resolve) => window.setTimeout(resolve, 80)),
    ]);
  }
}

function createReverseMapPhotoMorphHandoff({ sourceImg, snap, runtime }) {
  /** @type {ReturnType<typeof captureSnapshotMetrics>} */
  let fromState = null;

  return {
    preserveScroll: true,
    markSource() {
      runtime.clearAllCoverTransitionNames();
      const cover = document.getElementById("detailCover");
      fromState = captureSnapshotMetrics(sourceImg, cover);
      if (fromState) {
        sourceImg.classList.add(HIDDEN_CLASS);
        cover?.classList.add(MORPH_TARGET_CLASS);
      }
    },
    async inject() {
      const mapContainer = hydrateCatalogMapFromSnapshot(snap);
      window.scrollTo({ top: snap.scrollY, left: 0, behavior: "instant" });
      if (!mapContainer) return;

      const center = snap.mapState?.center;
      if (Array.isArray(center) && center.length === 2) {
        const tileStandIn = createMapCoverStandIn(
          { lat: center[0], lon: center[1] },
          {
            width: mapContainer.clientWidth || 900,
            height: mapContainer.clientHeight || 560,
            zoom: snap.mapState?.zoom,
            showPin: false,
          },
          HANDOFF_CLASS,
        );
        if (tileStandIn) mapContainer.prepend(tileStandIn);
      }

      if (!fromState) return;
      const mountedPopup = mountMapPopupStandIn(mapContainer, snap.mapPopup, HANDOFF_CLASS);
      if (!mountedPopup) return;
      const { host, targetImg } = mountedPopup;
      if (!isVisibleInViewport(targetImg)) {
        host.remove();
        return;
      }

      await decodeTargetImageBriefly(targetImg);
      targetImg.classList.add(HIDDEN_CLASS);
      const targetMedia = targetImg.closest(".uni-media") || targetImg;
      const toState = readMorphTargetState(targetMedia, getComputedStyle(targetImg).objectPosition || "50% 60%");
      if (!toState) {
        targetImg.classList.remove(HIDDEN_CLASS);
        host.remove();
        return;
      }
      runtime.mountCoverMorph(fromState, toState, "reverse");
    },
    startOnReady: runtime.startOnReady,
    settle: runtime.clearAllCoverTransitionNames,
  };
}

function createReverseMapMorphHandoff({ sourceMap, mapCoords, universityId, snap, runtime }) {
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
      runtime.clearAllCoverTransitionNames();
      if (isVisibleInViewport(sourceMap.cover)) {
        fromState = readMorphTargetState(sourceMap.cover);
        if (fromState) {
          sourceMap.stage.classList.add(HIDDEN_CLASS);
          sourceMap.cover.classList.add(MORPH_TARGET_CLASS);
        }
      }
    },
    async inject() {
      const mapContainer = snap
        ? hydrateCatalogMapFromSnapshot(snap)
        : prepareCatalogMapStageForTransition();
      window.scrollTo({ top: snap ? snap.scrollY : 0, left: 0, behavior: "instant" });
      queueReverseMapTransitionRestore({ snap, mapCoords, universityId });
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
      runtime.mountActiveMapMorph(fromState, toState, mapCoords, "reverse", { fromPinScale: 1, toPinScale: 1 });
    },
    startOnReady: runtime.startOnReady,
    settle: runtime.clearAllCoverTransitionNames,
  };
}

function buildKeepAliveReverseHandoff({ universityId, parked, runtime }) {
  if (parked.onlySaved && !readIdListStorage(SAVED_UNIVERSITIES_KEY).includes(universityId)) {
    return null;
  }

  if (parked.mode === "map") {
    const sourceMap = findVisibleUniversityCoverMap();
    const mapCoords = sourceMap?.coordinates || null;
    if (sourceMap && mapCoords) {
      /** @type {ReturnType<typeof readMorphTargetState>} */
      let fromState = null;
      let sourceSkipped = false;
      return {
        usesKeepAlive: true,
        preserveScroll: true,
        async prepareSource(signal) {
          if (!sourceMap.bridge || sourceMap.bridge.isCenteredOnCampus()) return;
          const centered = await sourceMap.bridge.recenterBeforeTransition({ signal });
          if (!centered) sourceSkipped = true;
        },
        markSource() {
          if (sourceSkipped) return;
          runtime.clearAllCoverTransitionNames();
          if (isVisibleInViewport(sourceMap.cover)) {
            fromState = readMorphTargetState(sourceMap.cover);
            if (fromState) {
              sourceMap.stage.classList.add(HIDDEN_CLASS);
              sourceMap.cover.classList.add(MORPH_TARGET_CLASS);
            }
          }
        },
        async inject() {
          resumeParkedCatalog({
            restoreScroll: true,
            targetUniversityId: universityId,
            snapToCoords: mapCoords,
          });
          const mapContainer = document.getElementById("mapContainer");
          if (!(mapContainer instanceof HTMLElement) || !fromState || !isVisibleInViewport(mapContainer)) return;
          mapContainer.classList.add(HIDDEN_CLASS);
          const toState = readMorphTargetState(mapContainer);
          if (!toState) {
            mapContainer.classList.remove(HIDDEN_CLASS);
            return;
          }
          runtime.mountActiveMapMorph(fromState, toState, mapCoords, "reverse", { fromPinScale: 1, toPinScale: 1 });
        },
        startOnReady: runtime.startOnReady,
        settle: runtime.clearAllCoverTransitionNames,
      };
    }

    const sourceImg = parked.mapState?.popupOpen && parked.mapState?.activeUniId === universityId
      ? findVisibleUniversityCoverImage()
      : null;
    const popupCards = Array.from(parked.mainEl.querySelectorAll(".leaflet-popup .uni-card[data-uni-id]"));
    const popupCard = popupCards.find((node) => node instanceof HTMLElement && node.dataset.uniId === universityId);
    const livePopupImg = popupCard?.querySelector("img.uni-media-img");
    if (
      sourceImg
      && livePopupImg instanceof HTMLImageElement
      && livePopupImg.complete
      && livePopupImg.naturalWidth > 0
    ) {
      /** @type {ReturnType<typeof captureSnapshotMetrics>} */
      let fromState = null;
      return {
        usesKeepAlive: true,
        preserveScroll: true,
        markSource() {
          runtime.clearAllCoverTransitionNames();
          const cover = document.getElementById("detailCover");
          fromState = captureSnapshotMetrics(sourceImg, cover);
          if (fromState) {
            sourceImg.classList.add(HIDDEN_CLASS);
            cover?.classList.add(MORPH_TARGET_CLASS);
          }
        },
        async inject() {
          resumeParkedCatalog({ restoreScroll: true, targetUniversityId: universityId });
          if (!fromState || !livePopupImg.isConnected || !isVisibleInViewport(livePopupImg)) return;
          livePopupImg.classList.add(HIDDEN_CLASS);
          const targetMedia = livePopupImg.closest(".uni-media") || livePopupImg;
          const toState = readMorphTargetState(targetMedia, getComputedStyle(livePopupImg).objectPosition || "50% 60%");
          if (!toState) {
            livePopupImg.classList.remove(HIDDEN_CLASS);
            return;
          }
          runtime.mountCoverMorph(fromState, toState, "reverse");
        },
        startOnReady: runtime.startOnReady,
        settle: runtime.clearAllCoverTransitionNames,
      };
    }

    return null;
  }

  const liveCard = Array.from(parked.mainEl.querySelectorAll(".uni-card[data-uni-id]"))
    .find((node) => node instanceof HTMLElement && node.dataset.uniId === universityId);
  const targetImg = liveCard?.querySelector("img.uni-media-img");
  const targetMap = liveCard?.querySelector(".uni-media-map");
  const hasCardPhoto = targetImg instanceof HTMLImageElement && targetImg.complete && targetImg.naturalWidth > 0;
  const hasCardMap = Boolean(!hasCardPhoto && targetMap instanceof HTMLElement && targetMap.querySelector(".uni-media-map-tile"));

  const sourceImg = hasCardPhoto ? findVisibleUniversityCoverImage() : null;
  const sourceMap = !sourceImg && hasCardMap ? findVisibleUniversityCoverMap() : null;
  if (!sourceImg && !sourceMap) return null;

  const mapCoords = sourceMap
    ? sourceMap.coordinates || (() => {
      const lat = Number(targetMap?.getAttribute("data-map-lat"));
      const lon = Number(targetMap?.getAttribute("data-map-lon"));
      return Number.isFinite(lat) && Number.isFinite(lon) ? { lat, lon } : null;
    })()
    : null;
  if (sourceMap && !mapCoords) return null;

  /** @type {ReturnType<typeof captureSnapshotMetrics> | ReturnType<typeof readMorphTargetState>} */
  let fromState = null;
  let sourceSkipped = false;

  return {
    usesKeepAlive: true,
    preserveScroll: true,
    async prepareSource(signal) {
      if (!sourceMap?.bridge || sourceMap.bridge.isCenteredOnCampus()) return;
      const centered = await sourceMap.bridge.recenterBeforeTransition({ signal });
      if (!centered) sourceSkipped = true;
    },
    markSource() {
      if (sourceSkipped) return;
      runtime.clearAllCoverTransitionNames();
      if (sourceImg) {
        const cover = document.getElementById("detailCover");
        fromState = captureSnapshotMetrics(sourceImg, cover);
        if (fromState) {
          sourceImg.classList.add(HIDDEN_CLASS);
          cover?.classList.add(MORPH_TARGET_CLASS);
        }
        return;
      }
      if (sourceMap && isVisibleInViewport(sourceMap.cover)) {
        fromState = readMorphTargetState(sourceMap.cover);
        if (fromState) {
          sourceMap.stage.classList.add(HIDDEN_CLASS);
          sourceMap.cover.classList.add(MORPH_TARGET_CLASS);
        }
      }
    },
    async inject() {
      resumeParkedCatalog({ restoreScroll: true, targetUniversityId: universityId });
      if (!fromState) return;
      if (sourceMap) {
        if (!(targetMap instanceof HTMLElement) || !targetMap.isConnected || !isVisibleInViewport(targetMap)) return;
        targetMap.classList.add(HIDDEN_CLASS);
        const toState = readMorphTargetState(targetMap.closest(".uni-media") || targetMap);
        if (!toState) {
          targetMap.classList.remove(HIDDEN_CLASS);
          return;
        }
        runtime.mountActiveMapMorph(fromState, toState, mapCoords, "reverse");
        return;
      }
      if (!(targetImg instanceof HTMLImageElement) || !targetImg.isConnected || !isVisibleInViewport(targetImg)) return;
      targetImg.classList.add(HIDDEN_CLASS);
      const targetMedia = targetImg.closest(".uni-media") || targetImg;
      const toState = readMorphTargetState(targetMedia, getComputedStyle(targetImg).objectPosition || "50% 60%");
      if (!toState) {
        targetImg.classList.remove(HIDDEN_CLASS);
        return;
      }
      runtime.mountCoverMorph(fromState, toState, "reverse");
    },
    startOnReady: runtime.startOnReady,
    settle: runtime.clearAllCoverTransitionNames,
  };
}

function buildSnapshotReverseHandoff({ universityId, snap, runtime }) {
  // Always queue scroll and map camera restoration for the returning catalog view even if morph is skipped.
  setPendingCatalogRestore({ scrollY: snap.scrollY, mapState: snap.mapState });

  if (snap.mode === "map") {
    const sourceMap = findVisibleUniversityCoverMap();
    const mapCoords = sourceMap?.coordinates || null;
    if (sourceMap && mapCoords) {
      return createReverseMapMorphHandoff({ sourceMap, mapCoords, universityId, snap, runtime });
    }
    const sourceImg = snap.mapPopup ? findVisibleUniversityCoverImage() : null;
    if (sourceImg) {
      return createReverseMapPhotoMorphHandoff({ sourceImg, snap, runtime });
    }
    return null;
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
      runtime.clearAllCoverTransitionNames();
      if (sourceImg) {
        const cover = document.getElementById("detailCover");
        fromState = captureSnapshotMetrics(sourceImg, cover);
        if (fromState) {
          sourceImg.classList.add(HIDDEN_CLASS);
          cover?.classList.add(MORPH_TARGET_CLASS);
        }
        return;
      }
      if (sourceMap && isVisibleInViewport(sourceMap.cover)) {
        fromState = readMorphTargetState(sourceMap.cover);
        if (fromState) {
          sourceMap.stage.classList.add(HIDDEN_CLASS);
          sourceMap.cover.classList.add(MORPH_TARGET_CLASS);
        }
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
        runtime.mountActiveMapMorph(fromState, toState, mapCoords, "reverse");
        return;
      }

      const targetImg = targetCard?.querySelector("img.uni-media-img");
      if (!(targetImg instanceof HTMLImageElement) || !isVisibleInViewport(targetImg)) return;

      await decodeTargetImageBriefly(targetImg);
      targetImg.classList.add(HIDDEN_CLASS);

      const targetMedia = targetImg.closest(".uni-media") || targetImg;
      const toState = readMorphTargetState(targetMedia, getComputedStyle(targetImg).objectPosition || "50% 60%");
      if (!toState) {
        targetImg.classList.remove(HIDDEN_CLASS);
        return;
      }
      runtime.mountCoverMorph(fromState, toState, "reverse");
    },
    startOnReady: runtime.startOnReady,
    settle: runtime.clearAllCoverTransitionNames,
  };
}

/**
 * Builds a reverse handoff from the university page cover back to the catalog (list card, map
 * popup photo, or map stage) when returning to the same catalog view.
 * @param {URL} currentUrl
 * @param {URL} targetUrl
 * @param {{
 *   clearAllCoverTransitionNames: () => void,
 *   mountCoverMorph: (fromState: any, toState: any, direction?: "forward" | "reverse") => any,
 *   mountActiveMapMorph: (fromState: any, toState: any, coordinates: any, direction: "forward" | "reverse", options?: any) => any,
 *   startOnReady: (readyPromise: Promise<void>) => void,
 * }} runtime
 */
export function buildReverseCoverHandoff(currentUrl, targetUrl, runtime) {
  if (!(currentUrl instanceof URL) || !(targetUrl instanceof URL)) return null;
  if (document.body.dataset.page !== "university" || !isUniversitiesListPath(targetUrl.pathname)) return null;
  const universityId = extractUniversityIdFromLocation(currentUrl);
  if (!universityId) return null;

  if (hasMatchingParkedCatalog(targetUrl)) {
    const parked = getParkedCatalogRecord();
    if (parked) {
      clearCatalogReturnSnapshot();
      return buildKeepAliveReverseHandoff({ universityId, parked, runtime });
    }
  }

  const snap = takeCatalogReturnSnapshot();

  const matchesSnapshot = Boolean(
    snap
    && snap.lang === getCurrentLanguage()
    && snap.currency === getPreferredCurrency()
    && snap.pathSearch === `${targetUrl.pathname}${targetUrl.search}`
    && (!snap.onlySaved || readIdListStorage(SAVED_UNIVERSITIES_KEY).includes(universityId))
  );

  if (!matchesSnapshot) {
    // Direct "Show on map" navigation from a university cover map morphs into the catalog map.
    if (targetUrl.searchParams.get("view") === "map") {
      const focusId = String(targetUrl.searchParams.get("focus_uni") || "").trim();
      if (!focusId || focusId === universityId) {
        const sourceMap = findVisibleUniversityCoverMap();
        const mapCoords = sourceMap?.coordinates || null;
        if (sourceMap && mapCoords) {
          return createReverseMapMorphHandoff({ sourceMap, mapCoords, universityId, snap: null, runtime });
        }
      }
    }
    return null;
  }

  return buildSnapshotReverseHandoff({ universityId, snap, runtime });
}
