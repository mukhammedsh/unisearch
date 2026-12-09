// @ts-check

import { getPreferredCoverPriority, SETTING_PREFERRED_COVER } from "../../settings.js";
import { APP_EVENTS, onAppEvent } from "../../utils/app-events.js";
import { resolveCoverMode, resolveExpectedDetailCoverMode } from "../../utils/cover-mode.js";
import { getLoadedUniversityVideosMap, loadUniversityVideos } from "./cover-video-data.js";
import { readUniversityCoverMode, writeUniversityCoverMode } from "./cover-video-storage.js";

/** @typedef {import("../../utils/cover-mode.js").CoverMode} CoverMode */
/** @typedef {import("../../utils/cover-mode.js").ResolvedCoverMode} ResolvedCoverMode */
/** @typedef {import("./cover-video-data.js").NormalizedUniversityVideo} UniversityVideo */
/** @typedef {"user" | "late-video" | "setting"} ModeChangeReason */

/**
 * @param {{
 *   universityId: string,
 *   coverAvailable: boolean,
 *   hasCoordinates: boolean,
 *   signal: AbortSignal,
 *   onModeChange: (mode: ResolvedCoverMode, change: {reason: ModeChangeReason}) => void,
 *   onVideosAvailable: (videos: UniversityVideo[]) => void,
 *   loadVideos?: typeof loadUniversityVideos,
 *   getPriority?: () => unknown,
 *   readSavedMode?: typeof readUniversityCoverMode,
 *   writeSavedMode?: typeof writeUniversityCoverMode,
 * }} options
 */
export function createCoverModeController({
  universityId,
  coverAvailable,
  hasCoordinates,
  signal,
  onModeChange,
  onVideosAvailable,
  loadVideos = loadUniversityVideos,
  getPriority = getPreferredCoverPriority,
  readSavedMode = readUniversityCoverMode,
  writeSavedMode = writeUniversityCoverMode,
}) {
  const savedMode = readSavedMode(universityId);
  let userChangedMode = false;
  /** @type {UniversityVideo[]} */
  let videos = [];
  const hasVideos = () => videos.length > 0;

  /** @param {CoverMode | null} override */
  const resolve = (override) => resolveCoverMode({
    savedMode: override,
    priority: getPriority(),
    coverAvailable,
    hasCoordinates,
    hasVideos: hasVideos(),
  });
  let mode = resolve(savedMode);

  /**
   * @param {ResolvedCoverMode} nextMode
   * @param {ModeChangeReason} reason
   */
  function changeMode(nextMode, reason) {
    if (signal.aborted || mode === nextMode) return;
    mode = nextMode;
    onModeChange(mode, { reason });
  }

  onAppEvent(APP_EVENTS.settingsChanged, (event) => {
    const key = /** @type {CustomEvent<{key?: string} | null>} */ (event).detail?.key;
    if (key === SETTING_PREFERRED_COVER || key === "reset") changeMode(resolve(null), "setting");
  }, { signal });

  if (!signal.aborted) {
    loadVideos().then((map) => {
      if (signal.aborted) return;
      const entries = map?.[universityId];
      if (!Array.isArray(entries) || !entries.length) return;
      videos = entries;
      onVideosAvailable(videos);
      if (!userChangedMode && resolve(savedMode) === "video") changeMode("video", "late-video");
    }).catch((error) => console.warn("gallery_videos_render_failed", error));
  }

  return {
    getMode: () => mode,
    getVideos: () => videos,
    hasVideos,
    /** @param {CoverMode} nextMode */
    pickMode(nextMode) {
      if (signal.aborted || nextMode === mode) return;
      writeSavedMode(universityId, nextMode);
      userChangedMode = true;
      changeMode(nextMode, "user");
    },
  };
}

/**
 * Predicts the detail cover from the settings and the already-loaded manifest.
 * @param {{ universityId: string | null, hasPhoto: boolean, hasCoordinates: boolean }} options
 */
export function resolveExpectedTransitionCoverMode({ universityId, hasPhoto, hasCoordinates }) {
  const videosMap = getLoadedUniversityVideosMap();
  const videos = universityId ? videosMap?.[universityId] : null;
  return resolveExpectedDetailCoverMode({
    hasPhoto,
    hasCoordinates,
    savedMode: universityId ? readUniversityCoverMode(universityId) : null,
    priority: getPreferredCoverPriority(),
    hasVideos: Array.isArray(videos) && videos.length > 0,
    videosLoaded: videosMap !== null,
  });
}
