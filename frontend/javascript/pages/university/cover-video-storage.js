// @ts-check
/* cover-video-storage.js - Bounded localStorage persistence for per-university cover mode, video state, and timecodes */

import { safeLocalStorage } from "../../utils/safe-storage.js";

/**
 * @typedef {"photo" | "map" | "video"} CoverMode
 * @typedef {{
 *   coverMode?: CoverMode,
 *   language?: string,
 *   category?: string,
 *   videoId?: string,
 *   updatedAt?: number,
 * }} UniversityCoverPrefs
 * @typedef {{ time: number, updatedAt: number }} VideoProgressEntry
 */

const COVER_PREFS_KEY = "unisearch_uni_cover_prefs_v1";
const VIDEO_PROGRESS_KEY = "unisearch_uni_video_progress_v1";
const MAX_STORED_UNIVERSITIES = 50;
const MAX_STORED_VIDEOS = 60;
const MIN_RESUME_SECONDS = 3;

const VALID_MODES = new Set(["photo", "map", "video"]);

/**
 * Trims a timestamped map to the most recently updated `limit` entries.
 * @template {{ updatedAt?: number }} T
 * @param {Record<string, T>} map
 * @param {number} limit
 * @returns {Record<string, T>}
 */
function pruneByUpdatedAt(map, limit) {
  const entries = Object.entries(map);
  if (entries.length <= limit) return map;
  entries.sort((a, b) => Number(b[1]?.updatedAt || 0) - Number(a[1]?.updatedAt || 0));
  /** @type {Record<string, T>} */
  const trimmed = {};
  for (const [key, value] of entries.slice(0, limit)) {
    trimmed[key] = value;
  }
  return trimmed;
}

/**
 * @returns {Record<string, UniversityCoverPrefs>}
 */
function readCoverPrefsMap() {
  const raw = safeLocalStorage.getJson(COVER_PREFS_KEY, null);
  return raw && typeof raw === "object" && !Array.isArray(raw)
    ? /** @type {Record<string, UniversityCoverPrefs>} */ ({ ...raw })
    : {};
}

/**
 * @param {string} universityId
 * @param {Partial<UniversityCoverPrefs>} patch
 */
function updateUniversityCoverPrefs(universityId, patch) {
  const uid = String(universityId || "").trim();
  if (!uid) return;
  const map = readCoverPrefsMap();
  const prev = map[uid] && typeof map[uid] === "object" ? map[uid] : {};
  map[uid] = { ...prev, ...patch, updatedAt: Date.now() };
  safeLocalStorage.setJson(COVER_PREFS_KEY, pruneByUpdatedAt(map, MAX_STORED_UNIVERSITIES));
}

/**
 * Resolves the university cover mode from per-university memory, the global Settings default,
 * and which media sources exist for the university.
 * @param {{
 *   savedMode?: string | null,
 *   defaultMode?: string | null,
 *   coverAvailable?: boolean,
 *   hasCoordinates?: boolean,
 *   hasVideos?: boolean,
 * }} [options]
 * @returns {CoverMode | "empty"}
 */
export function resolveInitialCoverMode({
  savedMode = null,
  defaultMode = "photo",
  coverAvailable = true,
  hasCoordinates = false,
  hasVideos = false,
} = {}) {
  /** @param {string} mode */
  const canUse = (mode) => (
    (mode === "photo" && coverAvailable)
    || (mode === "map" && hasCoordinates)
    || (mode === "video" && hasVideos)
  );
  if (savedMode && canUse(savedMode)) return /** @type {CoverMode} */ (savedMode);
  if (defaultMode && canUse(defaultMode)) return /** @type {CoverMode} */ (defaultMode);
  if (coverAvailable) return "photo";
  if (hasCoordinates) return "map";
  if (hasVideos) return "video";
  return "empty";
}

/**
 * Reads the last cover mode (`"photo" | "map" | "video"`) saved for a university.
 * @param {string} universityId
 * @returns {CoverMode | null}
 */
export function readUniversityCoverMode(universityId) {
  const uid = String(universityId || "").trim();
  if (!uid) return null;
  const mode = readCoverPrefsMap()[uid]?.coverMode;
  return typeof mode === "string" && VALID_MODES.has(mode) ? /** @type {CoverMode} */ (mode) : null;
}

/**
 * Saves the user's chosen cover mode for a specific university.
 * @param {string} universityId
 * @param {CoverMode} mode
 */
export function writeUniversityCoverMode(universityId, mode) {
  if (!VALID_MODES.has(mode)) return;
  updateUniversityCoverPrefs(universityId, { coverMode: mode });
}

/**
 * Reads saved in-video selection (`language`, `category`, `videoId`) for a university.
 * @param {string} universityId
 * @returns {{ language: string, category: string, videoId: string }}
 */
export function readUniversityVideoState(universityId) {
  const uid = String(universityId || "").trim();
  const entry = uid ? readCoverPrefsMap()[uid] : null;
  return {
    language: typeof entry?.language === "string" ? entry.language : "",
    category: typeof entry?.category === "string" ? entry.category : "",
    videoId: typeof entry?.videoId === "string" ? entry.videoId : "",
  };
}

/**
 * Persists the user's selected video language, category, and active video ID for a university.
 * @param {string} universityId
 * @param {{ language?: string, category?: string, videoId?: string }} state
 */
export function writeUniversityVideoState(universityId, state) {
  /** @type {Partial<UniversityCoverPrefs>} */
  const patch = {};
  if (typeof state.language === "string") patch.language = state.language;
  if (typeof state.category === "string") patch.category = state.category;
  if (typeof state.videoId === "string") patch.videoId = state.videoId;
  updateUniversityCoverPrefs(universityId, patch);
}

/**
 * @returns {Record<string, VideoProgressEntry>}
 */
function readProgressMap() {
  const raw = safeLocalStorage.getJson(VIDEO_PROGRESS_KEY, null);
  return raw && typeof raw === "object" && !Array.isArray(raw)
    ? /** @type {Record<string, VideoProgressEntry>} */ ({ ...raw })
    : {};
}

/**
 * Reads the saved playback timecode (in whole seconds) for a YouTube video ID.
 * Returns `0` when no meaningful progress is stored.
 * @param {string} videoId
 * @returns {number}
 */
export function readVideoProgress(videoId) {
  const id = String(videoId || "").trim();
  if (!id) return 0;
  const seconds = Math.floor(Number(readProgressMap()[id]?.time || 0));
  return Number.isFinite(seconds) && seconds >= MIN_RESUME_SECONDS ? seconds : 0;
}

/**
 * Saves the playback timecode (in whole seconds) for a YouTube video ID.
 * Clears progress if below `MIN_RESUME_SECONDS`.
 * @param {string} videoId
 * @param {number} seconds
 */
export function writeVideoProgress(videoId, seconds) {
  const id = String(videoId || "").trim();
  if (!id || !Number.isFinite(seconds)) return;
  const whole = Math.floor(seconds);
  if (whole < MIN_RESUME_SECONDS) {
    clearVideoProgress(id);
    return;
  }
  const map = readProgressMap();
  map[id] = { time: whole, updatedAt: Date.now() };
  safeLocalStorage.setJson(VIDEO_PROGRESS_KEY, pruneByUpdatedAt(map, MAX_STORED_VIDEOS));
}

/**
 * Clears saved playback progress for a finished or reset YouTube video.
 * @param {string} videoId
 */
export function clearVideoProgress(videoId) {
  const id = String(videoId || "").trim();
  if (!id) return;
  const map = readProgressMap();
  if (!(id in map)) return;
  delete map[id];
  safeLocalStorage.setJson(VIDEO_PROGRESS_KEY, map);
}

/**
 * Formats seconds into a compact human-readable video timecode (`1:05`, `1:02:09`).
 * @param {number} totalSeconds
 * @returns {string}
 */
export function formatTimecode(totalSeconds) {
  const safe = Math.max(0, Math.floor(Number(totalSeconds) || 0));
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const seconds = safe % 60;
  const secStr = String(seconds).padStart(2, "0");
  if (hours > 0) {
    return `${hours}:${String(minutes).padStart(2, "0")}:${secStr}`;
  }
  return `${minutes}:${secStr}`;
}
