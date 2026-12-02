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
 *   videosByScope?: Record<string, string>,
 *   updatedAt?: number,
 * }} UniversityCoverPrefs
 * @typedef {{ time: number, updatedAt: number }} VideoProgressEntry
 */

const COVER_PREFS_KEY = "unisearch_uni_cover_prefs_v1";
const VIDEO_PROGRESS_KEY = "unisearch_uni_video_progress_v1";
const MAX_STORED_UNIVERSITIES = 50;
const MAX_STORED_VIDEOS = 60;
const MAX_SCOPED_VIDEOS_PER_UNI = 16;
const MIN_RESUME_SECONDS = 3;
const UNIVERSITY_ID_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

const VALID_MODES = new Set(["photo", "map", "video"]);
const DEFAULT_COVER_ORDER = /** @type {const} */ (["photo", "map", "video"]);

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
  const trimmed = Object.create(null);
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
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return Object.create(null);
  return /** @type {Record<string, UniversityCoverPrefs>} */ (Object.assign(Object.create(null), raw));
}

/** @param {string} universityId */
function normalizeUniversityId(universityId) {
  const uid = String(universityId || "").trim();
  return UNIVERSITY_ID_RE.test(uid) ? uid : "";
}

/**
 * @param {string} universityId
 * @param {Partial<UniversityCoverPrefs>} patch
 */
function updateUniversityCoverPrefs(universityId, patch) {
  const uid = normalizeUniversityId(universityId);
  if (!uid) return;
  const map = readCoverPrefsMap();
  const prev = Object.hasOwn(map, uid) && map[uid] && typeof map[uid] === "object" ? map[uid] : {};
  map[uid] = { ...prev, ...patch, updatedAt: Date.now() };
  safeLocalStorage.setJson(COVER_PREFS_KEY, pruneByUpdatedAt(map, MAX_STORED_UNIVERSITIES));
}

/**
 * Normalizes a cover-priority order array (or legacy single cover mode string) into a full 3-item priority list.
 * @param {unknown} raw
 * @returns {CoverMode[]}
 */
function normalizePriorityList(raw) {
  /** @type {CoverMode[]} */
  const out = [];
  const seen = new Set();
  const candidates = Array.isArray(raw) ? raw : (typeof raw === "string" ? [raw] : []);
  for (const item of candidates) {
    const mode = String(item || "").trim();
    if (!VALID_MODES.has(mode) || seen.has(mode)) continue;
    seen.add(mode);
    out.push(/** @type {CoverMode} */ (mode));
  }
  for (const fallback of DEFAULT_COVER_ORDER) {
    if (!seen.has(fallback)) out.push(fallback);
  }
  return out;
}

/**
 * Resolves the university cover mode from per-university memory, the global Settings priority order,
 * and which media sources exist for the university.
 * @param {{
 *   savedMode?: string | null,
 *   priority?: readonly string[] | null,
 *   defaultMode?: string | null,
 *   coverAvailable?: boolean,
 *   hasCoordinates?: boolean,
 *   hasVideos?: boolean,
 * }} [options]
 * @returns {CoverMode | "empty"}
 */
export function resolveInitialCoverMode({
  savedMode = null,
  priority = null,
  defaultMode = null,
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
  const order = normalizePriorityList(priority ?? defaultMode);
  for (const mode of order) {
    if (canUse(mode)) return mode;
  }
  return "empty";
}

/**
 * Reads the last cover mode (`"photo" | "map" | "video"`) saved for a university.
 * @param {string} universityId
 * @returns {CoverMode | null}
 */
export function readUniversityCoverMode(universityId) {
  const uid = normalizeUniversityId(universityId);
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
 * Sanitizes a bounded map of `(language|category -> videoId)` selections.
 * @param {unknown} raw
 * @returns {Record<string, string>}
 */
function sanitizeScopedVideos(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const entries = Object.entries(/** @type {Record<string, unknown>} */ (raw))
    .filter(([key, value]) => typeof key === "string" && key.trim() && typeof value === "string" && value.trim())
    .slice(-MAX_SCOPED_VIDEOS_PER_UNI);
  /** @type {Record<string, string>} */
  const clean = {};
  for (const [key, value] of entries) {
    clean[key.trim()] = String(value).trim();
  }
  return clean;
}

/**
 * Updates a scoped video selection map in place for both `(language|category)` and `(language)`.
 * @param {Record<string, string>} map
 * @param {string} language
 * @param {string} category
 * @param {string} videoId
 * @returns {Record<string, string>}
 */
export function recordScopedVideoSelection(map, language, category, videoId) {
  const lang = String(language || "").trim();
  const id = String(videoId || "").trim();
  if (!lang || !id) return sanitizeScopedVideos(map);
  const cat = String(category || "all").trim() || "all";
  const next = sanitizeScopedVideos(map);
  const scopeKey = `${lang}|${cat}`;
  delete next[scopeKey];
  delete next[lang];
  next[scopeKey] = id;
  next[lang] = id;
  return sanitizeScopedVideos(next);
}

/**
 * Resolves the remembered index inside `videos` for a `(language, category)` scope,
 * preferring an explicit multi-audio match, then `(language|category)`, then `(language)`, else `0`.
 * @param {Array<{ id: string }>} videos
 * @param {{
 *   preferredVideoId?: string,
 *   videosByScope?: Record<string, string>,
 *   language?: string,
 *   category?: string,
 * }} [options]
 * @returns {number}
 */
export function resolveRememberedVideoIndex(
  videos,
  { preferredVideoId = "", videosByScope = {}, language = "", category = "all" } = {},
) {
  if (!Array.isArray(videos) || !videos.length) return 0;
  const lang = String(language || "").trim();
  const cat = String(category || "all").trim() || "all";
  const candidates = [
    String(preferredVideoId || "").trim(),
    lang ? String(videosByScope[`${lang}|${cat}`] || "").trim() : "",
    lang ? String(videosByScope[lang] || "").trim() : "",
  ].filter(Boolean);
  for (const targetId of candidates) {
    const idx = videos.findIndex((item) => item.id === targetId);
    if (idx >= 0) return idx;
  }
  return 0;
}

/**
 * Reads saved in-video selection (`language`, `category`, `videoId`, `videosByScope`) for a university.
 * @param {string} universityId
 * @returns {{ language: string, category: string, videoId: string, videosByScope: Record<string, string> }}
 */
export function readUniversityVideoState(universityId) {
  const uid = normalizeUniversityId(universityId);
  const entry = uid ? readCoverPrefsMap()[uid] : null;
  return {
    language: typeof entry?.language === "string" ? entry.language : "",
    category: typeof entry?.category === "string" ? entry.category : "",
    videoId: typeof entry?.videoId === "string" ? entry.videoId : "",
    videosByScope: sanitizeScopedVideos(entry?.videosByScope),
  };
}

/**
 * Persists the user's selected video language, category, active video ID, and per-scope video memory.
 * @param {string} universityId
 * @param {{ language?: string, category?: string, videoId?: string, videosByScope?: Record<string, string> }} state
 */
export function writeUniversityVideoState(universityId, state) {
  /** @type {Partial<UniversityCoverPrefs>} */
  const patch = {};
  if (typeof state.language === "string") patch.language = state.language;
  if (typeof state.category === "string") patch.category = state.category;
  if (typeof state.videoId === "string") patch.videoId = state.videoId;
  if (state.videosByScope && typeof state.videosByScope === "object") {
    patch.videosByScope = sanitizeScopedVideos(state.videosByScope);
  }
  updateUniversityCoverPrefs(universityId, patch);
}

/**
 * @returns {Record<string, VideoProgressEntry>}
 */
function readProgressMap() {
  const raw = safeLocalStorage.getJson(VIDEO_PROGRESS_KEY, null);
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return Object.create(null);
  return /** @type {Record<string, VideoProgressEntry>} */ (Object.assign(Object.create(null), raw));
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

/** @type {Record<string, unknown[]> | null} */
let loadedVideosMap = null;

/**
 * Records the loaded university videos map so route transitions can check video availability
 * without importing the async video data loader into the initial boot bundle.
 * @param {Record<string, unknown[]> | null} map
 */
export function setLoadedUniversityVideosMap(map) {
  loadedVideosMap = map;
}

/**
 * Returns the cached university videos map if already fetched in this session, or `null`.
 * @returns {Record<string, unknown[]> | null}
 */
export function getLoadedUniversityVideosMap() {
  return loadedVideosMap;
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
