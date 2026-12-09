// @ts-check
/* cover-video-data.js - Loading, normalization, language fallback, and YouTube URL helpers */

import { loadStaticSnapshotManifest, staticSnapshotAssetUrl } from "../../utils/static-snapshot.js";
import { buildApiUrl } from "../shared/urls.js";

/**
 * @typedef {{
 *   id: string,
 *   title: string | Record<string, string>,
 *   languages: string[],
 *   category: string,
 *   channel: string,
 * }} NormalizedUniversityVideo
 */

const YOUTUBE_ID_RE = /^[A-Za-z0-9_-]{11}$/;
const LANGUAGE_CODE_RE = /^[a-z]{2,3}(?:-[A-Z]{2})?$/;

/** @type {Record<string, string>} */
const UI_TO_ISO_MAP = {
  eng: "en",
  en: "en",
  rus: "ru",
  ru: "ru",
  kaz: "kk",
  kk: "kk",
  kz: "kk",
};

/** @type {Promise<Record<string, NormalizedUniversityVideo[]> | null> | null} */
let videosPromise = null;
/** @type {Record<string, NormalizedUniversityVideo[]> | null} */
let loadedVideosMap = null;

/** Returns the manifest if already loaded, without starting a fetch. */
export function getLoadedUniversityVideosMap() {
  return loadedVideosMap;
}

/**
 * Maps UniSearch UI language codes (`eng`/`rus`/`kaz`) or BCP-47 tags to ISO 639-1 codes.
 * @param {string | null | undefined} lang
 * @returns {string}
 */
export function uiLangToIso(lang) {
  const raw = String(lang || "").trim().toLowerCase();
  if (!raw) return "en";
  if (UI_TO_ISO_MAP[raw]) return UI_TO_ISO_MAP[raw];
  const base = raw.split(/[-_]/)[0];
  return UI_TO_ISO_MAP[base] || base || "en";
}

/**
 * Extracts and validates an 11-character YouTube video ID from an ID or URL.
 * @param {unknown} raw
 * @returns {string}
 */
export function extractYouTubeId(raw) {
  const value = String(raw || "").trim();
  if (!value) return "";
  if (YOUTUBE_ID_RE.test(value)) return value;
  try {
    const parsed = new URL(value);
    const host = parsed.hostname.replace(/^www\./, "").toLowerCase();
    if (host === "youtu.be") {
      const candidate = parsed.pathname.split("/").find(Boolean) || "";
      return YOUTUBE_ID_RE.test(candidate) ? candidate : "";
    }
    if (host === "youtube.com" || host === "m.youtube.com" || host === "youtube-nocookie.com") {
      const v = parsed.searchParams.get("v");
      if (v && YOUTUBE_ID_RE.test(v)) return v;
      const parts = parsed.pathname.split("/").filter(Boolean);
      if ((parts[0] === "embed" || parts[0] === "shorts" || parts[0] === "live") && YOUTUBE_ID_RE.test(parts[1] || "")) {
        return parts[1];
      }
    }
  } catch {
    return "";
  }
  return "";
}

/**
 * Normalizes a raw language tag list into unique, valid ISO codes.
 * @param {unknown} rawLanguages
 * @returns {string[]}
 */
function normalizeLanguages(rawLanguages) {
  if (!Array.isArray(rawLanguages)) return [];
  /** @type {string[]} */
  const out = [];
  const seen = new Set();
  for (const item of rawLanguages) {
    const raw = String(item || "").trim();
    if (!raw) continue;
    const normalized = raw.includes("-") ? raw : uiLangToIso(raw);
    if (!LANGUAGE_CODE_RE.test(normalized) || seen.has(normalized)) continue;
    seen.add(normalized);
    out.push(normalized);
  }
  return out;
}

/**
 * Normalizes a single video entry. Returns `null` when required fields are missing/invalid.
 * @param {unknown} rawEntry
 * @returns {NormalizedUniversityVideo | null}
 */
export function normalizeVideoEntry(rawEntry) {
  if (!rawEntry || typeof rawEntry !== "object") return null;
  const entry = /** @type {Record<string, unknown>} */ (rawEntry);
  const id = extractYouTubeId(entry.id);
  if (!id) return null;
  const languages = normalizeLanguages(entry.languages);
  if (!languages.length) return null;

  /** @type {string | Record<string, string>} */
  let title = "";
  if (typeof entry.title === "string") {
    title = entry.title.trim();
  } else if (entry.title && typeof entry.title === "object") {
    /** @type {Record<string, string>} */
    const localized = {};
    for (const [key, val] of Object.entries(/** @type {Record<string, unknown>} */ (entry.title))) {
      const text = typeof val === "string" ? val.trim() : "";
      if (text) localized[uiLangToIso(key)] = text;
    }
    title = localized;
  }

  const category = typeof entry.category === "string" ? entry.category.trim().toLowerCase() : "";
  const channel = typeof entry.channel === "string" ? entry.channel.trim() : "";
  return { id, title, languages, category, channel };
}

/**
 * Normalizes the parsed `videos.json` payload into a map of university ID to normalized video entries.
 * @param {unknown} payload
 * @returns {Record<string, NormalizedUniversityVideo[]>}
 */
export function normalizeUniversityVideosMap(payload) {
  if (!payload || typeof payload !== "object") return {};
  const root = /** @type {Record<string, unknown>} */ (payload);
  const videosObj = root.videos && typeof root.videos === "object"
    ? /** @type {Record<string, unknown>} */ (root.videos)
    : {};
  /** @type {Record<string, NormalizedUniversityVideo[]>} */
  const normalized = {};
  for (const [uid, rawList] of Object.entries(videosObj)) {
    if (!Array.isArray(rawList)) continue;
    /** @type {NormalizedUniversityVideo[]} */
    const items = [];
    const seenIds = new Set();
    for (const rawItem of rawList) {
      const entry = normalizeVideoEntry(rawItem);
      if (!entry || seenIds.has(entry.id)) continue;
      seenIds.add(entry.id);
      items.push(entry);
    }
    if (items.length) normalized[uid] = items;
  }
  return normalized;
}

/**
 * Loads the university videos manifest from static snapshot assets or the backend asset route.
 * @returns {Promise<Record<string, NormalizedUniversityVideo[]> | null>}
 */
export function loadUniversityVideos() {
  if (!videosPromise) {
    videosPromise = loadStaticSnapshotManifest()
      .then(() => {
        const snapshotUrl = staticSnapshotAssetUrl("videos.json");
        const url = snapshotUrl || buildApiUrl("universities/assets/videos.json");
        return fetch(url, {
          credentials: snapshotUrl ? "same-origin" : "omit",
          cache: snapshotUrl ? "default" : "no-cache",
        });
      })
      .then((response) => {
        if (!response.ok) throw new Error(`videos.json responded ${response.status}`);
        return response.json();
      })
      .then((payload) => {
        loadedVideosMap = normalizeUniversityVideosMap(payload);
        return loadedVideosMap;
      })
      .catch((error) => {
        console.warn("cover_videos_unavailable", error);
        videosPromise = null;
        return null;
      });
  }
  return videosPromise;
}

/**
 * Resolves the localized or plain title for a video entry.
 * @param {NormalizedUniversityVideo | null | undefined} video
 * @param {string} uiLang
 * @param {string} [selectedVideoLang]
 * @returns {string}
 */
export function resolveVideoTitle(video, uiLang, selectedVideoLang = "") {
  if (!video) return "";
  if (typeof video.title === "string") return video.title;
  const map = video.title;
  const uiIso = uiLangToIso(uiLang);
  const videoIso = selectedVideoLang ? uiLangToIso(selectedVideoLang) : "";
  return (
    map[uiIso]
    || (uiIso === "kk" ? map.ru : "")
    || (videoIso ? map[videoIso] : "")
    || map.en
    || Object.values(map).find(Boolean)
    || ""
  );
}

/**
 * Extracts unique available ISO language codes across a university's videos in appearance order.
 * @param {NormalizedUniversityVideo[]} videos
 * @returns {string[]}
 */
export function resolveAvailableLanguages(videos) {
  /** @type {string[]} */
  const languages = [];
  const seen = new Set();
  for (const video of videos || []) {
    for (const lang of video.languages || []) {
      if (seen.has(lang)) continue;
      seen.add(lang);
      languages.push(lang);
    }
  }
  return languages;
}

/**
 * Picks the default video gallery language for a user's UI language:
 * 1) current UI language
 * 2) for Kazakh (`kk`), fall back to Russian (`ru`)
 * 3) English (`en`)
 * 4) first available language
 * @param {string[]} availableLanguages
 * @param {string} uiLang
 * @returns {string | null}
 */
export function pickDefaultVideoLanguage(availableLanguages, uiLang) {
  if (!Array.isArray(availableLanguages) || !availableLanguages.length) return null;
  const uiIso = uiLangToIso(uiLang);
  if (availableLanguages.includes(uiIso)) return uiIso;
  if (uiIso === "kk" && availableLanguages.includes("ru")) return "ru";
  if (availableLanguages.includes("en")) return "en";
  return availableLanguages[0];
}

/**
 * Formats an ISO language code for display in the user's UI language using `Intl.DisplayNames`.
 * @param {string} langCode
 * @param {string} uiLang
 * @returns {string}
 */
export function formatVideoLanguageLabel(langCode, uiLang) {
  const code = String(langCode || "").trim();
  if (!code) return "";
  const uiIso = uiLangToIso(uiLang);
  try {
    if (typeof Intl !== "undefined" && typeof Intl.DisplayNames === "function") {
      const display = new Intl.DisplayNames([uiIso], { type: "language" });
      const label = display.of(code);
      if (label && label.toLowerCase() !== code.toLowerCase()) {
        return label.charAt(0).toUpperCase() + label.slice(1);
      }
    }
  } catch (error) {
    // Intl.DisplayNames rejects malformed tags; those show as the uppercased code.
    if (!(error instanceof RangeError)) throw error;
  }
  return code.toUpperCase();
}

/**
 * Returns distinct category slugs when a language's videos contain at least 2 categories.
 * Returns an empty array when category filtering is not needed (0 or 1 distinct category).
 * @param {NormalizedUniversityVideo[]} videosInLanguage
 * @returns {string[]}
 */
export function resolveAvailableCategories(videosInLanguage) {
  /** @type {string[]} */
  const categories = [];
  const seen = new Set();
  for (const video of videosInLanguage || []) {
    if (!video.category || seen.has(video.category)) continue;
    seen.add(video.category);
    categories.push(video.category);
  }
  return categories.length >= 2 ? categories : [];
}

/**
 * Filters university videos by selected language and optional category (`"all"` returns every video in the language).
 * @param {NormalizedUniversityVideo[]} videos
 * @param {{ language?: string | null, category?: string | null }} [filters]
 * @returns {NormalizedUniversityVideo[]}
 */
export function filterVideos(videos, { language = null, category = null } = {}) {
  return (videos || []).filter((video) => {
    if (language && !video.languages.includes(language)) return false;
    if (category && category !== "all" && video.category !== category) return false;
    return true;
  });
}

/**
 * Builds the YouTube poster thumbnail URL (`maxresdefault`, `hqdefault`, or lightweight 320x180 `mqdefault`).
 * @param {string} videoId
 * @param {{ highRes?: boolean, size?: "maxres" | "hq" | "mq" }} [options]
 * @returns {string}
 */
export function buildYouTubePosterUrl(videoId, { highRes = true, size } = {}) {
  const variant = size === "mq"
    ? "mqdefault"
    : size === "hq"
      ? "hqdefault"
      : size === "maxres"
        ? "maxresdefault"
        : (highRes ? "maxresdefault" : "hqdefault");
  return `https://i.ytimg.com/vi/${encodeURIComponent(videoId)}/${variant}.jpg`;
}

/**
 * Builds the ordered list of upcoming YouTube IDs after `currentIndex` (wrapping around) for YouTube's
 * native `playlist=` embed queue.
 * @param {NormalizedUniversityVideo[]} videos
 * @param {number} currentIndex
 * @param {number} [limit]
 * @returns {string[]}
 */
export function buildYouTubePlaylistIds(videos, currentIndex, limit = 25) {
  if (!Array.isArray(videos) || videos.length <= 1) return [];
  const total = videos.length;
  const safeIndex = currentIndex >= 0 && currentIndex < total ? currentIndex : 0;
  const activeId = videos[safeIndex]?.id || "";
  /** @type {string[]} */
  const out = [];
  const seen = new Set(activeId ? [activeId] : []);
  for (let offset = 1; offset < total && out.length < limit; offset += 1) {
    const candidate = videos[(safeIndex + offset) % total]?.id || "";
    if (!candidate || seen.has(candidate)) continue;
    seen.add(candidate);
    out.push(candidate);
  }
  return out;
}

/**
 * Builds the public YouTube watch URL for direct fallback navigation.
 * @param {string} videoId
 * @returns {string}
 */
export function buildYouTubeWatchUrl(videoId) {
  return `https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}`;
}

/**
 * Builds a privacy-enhanced `youtube-nocookie.com` embed URL configured for the user's locale,
 * optional resume timecode, and optional native YouTube playlist queue.
 * @param {string} videoId
 * @param {{ uiLang?: string, videoLanguages?: string[], origin?: string, start?: number, playlistIds?: string[] }} [options]
 * @returns {string}
 */
export function buildYouTubeEmbedUrl(videoId, { uiLang = "eng", videoLanguages = [], origin = "", start = 0, playlistIds = [] } = {}) {
  const uiIso = uiLangToIso(uiLang);
  const params = new URLSearchParams({
    autoplay: "1",
    rel: "0",
    playsinline: "1",
    enablejsapi: "1",
    hl: uiIso,
  });
  if (origin && /^https?:\/\//i.test(origin)) {
    params.set("origin", origin);
  }
  if (Array.isArray(videoLanguages) && videoLanguages.length && !videoLanguages.includes(uiIso)) {
    params.set("cc_lang_pref", uiIso);
    params.set("cc_load_policy", "1");
  }
  const startSeconds = Math.floor(Number(start) || 0);
  if (startSeconds > 0) {
    params.set("start", String(startSeconds));
  }
  const cleanQueue = Array.isArray(playlistIds)
    ? playlistIds.filter((id) => YOUTUBE_ID_RE.test(String(id || "")) && id !== videoId)
    : [];
  if (cleanQueue.length) {
    params.set("playlist", cleanQueue.join(","));
  }
  return `https://www.youtube-nocookie.com/embed/${encodeURIComponent(videoId)}?${params.toString()}`;
}
