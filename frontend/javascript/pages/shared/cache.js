import { isReviewedAdmissionsId, rememberAdmissionsMembership } from "../../utils/admissions-membership.js";
import { API_BASE, createSafeStorage } from "../../utils.js";
import { getCurrentLanguage } from "../../i18n.js";
import { shouldOpenUniversitiesInNewTab, shouldStoreRecentUniversities } from "../../settings.js";
import { hasLoadedAdmissionsTranslations, hasLoadedUniversityTranslations } from "../../university-translations.js";
import {
  getCachedStaticUniversityDetail,
  hasCachedStaticAdmissionsTranslations,
  hasCachedStaticUniversityDetail,
  loadStaticUniversityDetail,
} from "../../utils/static-snapshot.js";

const safeLocalStorage = createSafeStorage("local");
const safeSessionStorage = createSafeStorage("session");

const DETAIL_CACHE_KEY = "unisearch_detail_cache_v4";
safeLocalStorage.remove("unisearch_detail_cache_v3");
export const DETAIL_CACHE_TTL_MS = 5 * 60 * 1000;
export const DETAIL_CACHE_MAX_ITEMS = 24;
const DETAIL_FETCH_RETRY_DELAY_MS = 120;
const UNIVERSITIES_TOUR_SEEN_KEY = "unisearch_universities_tour_seen_v1";
// One-shot hand-off from Guide or Settings on another page: open the interactive tour once the catalog mounts.
const UNIVERSITIES_TOUR_OPEN_REQUEST_KEY = "unisearch_universities_tour_open_v1";
export const SAVED_UNIVERSITIES_KEY = "unisearch_saved_university_ids_v1";
export const COMPARE_UNIVERSITIES_KEY = "unisearch_compare_university_ids_v1";
export const COMPARE_ADMISSION_CHOICES_KEY = "unisearch_compare_admission_choices_v1";
export const RECENT_UNIVERSITIES_KEY = "unisearch_recent_university_ids_v1";
export const MAX_COMPARE_UNIVERSITIES = 2;
export const MAX_RECENT_UNIVERSITIES = 300;
/** Fired on `window` after `writeIdListStorage`; `event.detail.key` names the changed list. */
export const ID_LIST_CHANGE_EVENT = "unisearch:id-list-change";

let __guideExternalUpdateHandler = null;
let __guideHashChangeHandler = null;

export { shouldOpenUniversitiesInNewTab };

export function bindGuideExternalUpdates(handler) {
  if (__guideExternalUpdateHandler) {
    window.removeEventListener("languageChanged", __guideExternalUpdateHandler);
    window.removeEventListener("examConfigLoaded", __guideExternalUpdateHandler);
    window.removeEventListener("languageConfigLoaded", __guideExternalUpdateHandler);
    __guideExternalUpdateHandler = null;
  }
  if (typeof handler !== "function") return () => {};
  __guideExternalUpdateHandler = handler;
  window.addEventListener("languageChanged", __guideExternalUpdateHandler);
  window.addEventListener("examConfigLoaded", __guideExternalUpdateHandler);
  window.addEventListener("languageConfigLoaded", __guideExternalUpdateHandler);
  return () => {
    if (__guideExternalUpdateHandler !== handler) return;
    window.removeEventListener("languageChanged", handler);
    window.removeEventListener("examConfigLoaded", handler);
    window.removeEventListener("languageConfigLoaded", handler);
    __guideExternalUpdateHandler = null;
  };
}

export function bindGuideHashChange(handler) {
  if (__guideHashChangeHandler) {
    window.removeEventListener("hashchange", __guideHashChangeHandler);
    __guideHashChangeHandler = null;
  }
  if (typeof handler !== "function") return () => {};
  __guideHashChangeHandler = handler;
  window.addEventListener("hashchange", __guideHashChangeHandler);
  return () => {
    if (__guideHashChangeHandler !== handler) return;
    window.removeEventListener("hashchange", handler);
    __guideHashChangeHandler = null;
  };
}

export function hasSeenUniversitiesTour() {
  return safeLocalStorage.get(UNIVERSITIES_TOUR_SEEN_KEY) === "1";
}

export function markUniversitiesTourSeen() {
  safeLocalStorage.set(UNIVERSITIES_TOUR_SEEN_KEY, "1");
}

export function requestUniversitiesTourOpen() {
  safeSessionStorage.set(UNIVERSITIES_TOUR_OPEN_REQUEST_KEY, "1");
}

export function consumeUniversitiesTourOpenRequest() {
  const requested = safeSessionStorage.get(UNIVERSITIES_TOUR_OPEN_REQUEST_KEY, null) === "1";
  safeSessionStorage.remove(UNIVERSITIES_TOUR_OPEN_REQUEST_KEY);
  return requested;
}

/**
 * Read a deduplicated string ID list from local storage.
 * Accepts both plain ID strings and `{ id }` history entries.
 * @param {string} key
 * @returns {string[]}
 */
export function readIdListStorage(key) {
  if (key === RECENT_UNIVERSITIES_KEY) {
    return readRecentUniversities().map((entry) => entry.id);
  }
  const parsed = safeLocalStorage.getJson(key, []);
  if (!Array.isArray(parsed)) return [];
  const seen = new Set();
  /** @type {string[]} */
  const out = [];
  for (const item of parsed) {
    const id = typeof item === "string"
      ? item.trim()
      : (item && typeof item === "object" && typeof item.id === "string" ? item.id.trim() : "");
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
}

/**
 * Persist a deduplicated list of non-empty IDs to local storage.
 * @param {string} key
 * @param {Array<unknown>} ids
 */
export function writeIdListStorage(key, ids) {
  const normalized = Array.from(new Set(
    (Array.isArray(ids) ? ids : [])
      .map((id) => String(id || "").trim())
      .filter(Boolean),
  ));
  safeLocalStorage.setJson(key, normalized);
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(ID_LIST_CHANGE_EVENT, { detail: { key } }));
  }
}

/**
 * @param {unknown} raw
 * @returns {number | null}
 */
function normalizeRecentTimestamp(raw) {
  if (typeof raw === "number") {
    return Number.isFinite(raw) && raw > 0 ? Math.trunc(raw) : null;
  }
  if (typeof raw === "string" && raw.trim()) {
    const asNumber = Number(raw);
    if (Number.isFinite(asNumber) && asNumber > 0) return Math.trunc(asNumber);
    const parsed = Date.parse(raw);
    return Number.isFinite(parsed) && parsed > 0 ? Math.trunc(parsed) : null;
  }
  return null;
}

/**
 * Normalize, deduplicate, and sort recent university entries newest-first.
 * Accepts legacy ID strings and `{ id, visitedAt }` objects.
 * @param {unknown} rawList
 * @param {number} [limit]
 * @returns {Array<{ id: string, visitedAt: number | null }>}
 */
export function normalizeRecentUniversityEntries(rawList, limit = MAX_RECENT_UNIVERSITIES) {
  if (!Array.isArray(rawList)) return [];
  /** @type {Map<string, { id: string, visitedAt: number | null, order: number }>} */
  const byId = new Map();
  let order = 0;

  for (const item of rawList) {
    let id = "";
    /** @type {number | null} */
    let visitedAt = null;
    if (typeof item === "string") {
      id = item.trim();
    } else if (item && typeof item === "object" && !Array.isArray(item) && typeof item.id === "string") {
      id = item.id.trim();
      visitedAt = normalizeRecentTimestamp(item.visitedAt);
    }
    if (!id) continue;

    const existing = byId.get(id);
    if (!existing) {
      byId.set(id, { id, visitedAt, order: order++ });
      continue;
    }
    if (visitedAt !== null && (existing.visitedAt === null || visitedAt > existing.visitedAt)) {
      existing.visitedAt = visitedAt;
      existing.order = order++;
    }
  }

  return Array.from(byId.values())
    .sort((a, b) => {
      if (a.visitedAt !== null && b.visitedAt !== null) {
        return b.visitedAt - a.visitedAt || a.order - b.order;
      }
      if (a.visitedAt !== null) return -1;
      if (b.visitedAt !== null) return 1;
      return a.order - b.order;
    })
    .slice(0, Math.max(0, limit))
    .map(({ id, visitedAt }) => ({ id, visitedAt }));
}

/**
 * Serialize recent entries for storage or backup while preserving legacy string items without timestamps.
 * @param {Array<{ id: string, visitedAt: number | null }>} entries
 * @returns {Array<string | { id: string, visitedAt: number }>}
 */
export function serializeRecentUniversityEntries(entries) {
  return (Array.isArray(entries) ? entries : []).map((entry) => (
    entry.visitedAt !== null ? { id: entry.id, visitedAt: entry.visitedAt } : entry.id
  ));
}

/**
 * Read normalized, newest-first recently viewed university entries from local storage.
 * @returns {Array<{ id: string, visitedAt: number | null }>}
 */
export function readRecentUniversities() {
  const parsed = safeLocalStorage.getJson(RECENT_UNIVERSITIES_KEY, []);
  return normalizeRecentUniversityEntries(parsed, MAX_RECENT_UNIVERSITIES);
}

/**
 * Persist normalized recently viewed university entries and notify listeners.
 * @param {unknown} entries
 */
export function writeRecentUniversities(entries) {
  const normalized = normalizeRecentUniversityEntries(entries, MAX_RECENT_UNIVERSITIES);
  safeLocalStorage.setJson(RECENT_UNIVERSITIES_KEY, serializeRecentUniversityEntries(normalized));
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(ID_LIST_CHANGE_EVENT, { detail: { key: RECENT_UNIVERSITIES_KEY } }));
  }
}

/**
 * Record a visit to a university page at `visitedAt` (defaults to now), keeping newest-first order.
 * @param {string} id
 * @param {number} [visitedAt]
 */
export function rememberRecentUniversity(id, visitedAt = Date.now()) {
  if (!shouldStoreRecentUniversities()) return;
  const cleanId = String(id || "").trim();
  if (!cleanId) return;
  const ts = normalizeRecentTimestamp(visitedAt) ?? Date.now();
  const existing = readRecentUniversities().filter((entry) => entry.id !== cleanId);
  writeRecentUniversities([{ id: cleanId, visitedAt: ts }, ...existing]);
}

/**
 * Remove one university from recently viewed history and return the remaining entries.
 * @param {string} id
 * @returns {Array<{ id: string, visitedAt: number | null }>}
 */
export function removeRecentUniversity(id) {
  const cleanId = String(id || "").trim();
  const next = cleanId
    ? readRecentUniversities().filter((entry) => entry.id !== cleanId)
    : readRecentUniversities();
  writeRecentUniversities(next);
  return next;
}

/**
 * Clear all recently viewed university history.
 */
export function clearRecentUniversities() {
  writeRecentUniversities([]);
}

export function readDetailCache() {
  const parsed = safeLocalStorage.getJson(DETAIL_CACHE_KEY, {});
  return parsed && typeof parsed === "object" ? parsed : {};
}

export function writeDetailCache(cache) {
  safeLocalStorage.setJson(DETAIL_CACHE_KEY, cache || {});
}

/**
 * Look up a valid cached university detail entry by ID and UI language.
 * @param {string} universityId
 * @param {string} [lang]
 * @returns {{ key: string, data: Record<string, any>, etag: string, ts: number } | null}
 */
export function getDetailCacheEntry(universityId, lang = getCurrentLanguage()) {
  const key = String(universityId || "").trim();
  const normalizedLang = String(lang || "eng").trim().toLowerCase() || "eng";
  if (!key) return null;
  const cacheKey = `${key}::${normalizedLang}`;
  const entry = readDetailCache()[cacheKey];
  if (!entry || typeof entry !== "object" || !entry.data || typeof entry.data !== "object") return null;
  const availability = entry.data.admissions_catalog?.availability;
  if (availability !== "reviewed" && availability !== "legacy_unreviewed") return null;
  return {
    key: cacheKey,
    data: entry.data,
    etag: String(entry.etag || ""),
    ts: Number(entry.ts) || 0,
  };
}

/**
 * Synchronously return an already-cached university payload from in-memory snapshot caches or localStorage.
 * @param {string} universityId
 * @param {string} [lang]
 * @returns {Record<string, any> | null}
 */
export function getCachedUniversityDetailSync(universityId, lang = getCurrentLanguage()) {
  const key = String(universityId || "").trim();
  if (!key) return null;
  const normalizedLang = String(lang || "eng").trim().toLowerCase() || "eng";
  const staticMatch = getCachedStaticUniversityDetail(key, normalizedLang);
  if (staticMatch) return staticMatch;

  const preferred = getDetailCacheEntry(key, normalizedLang);
  if (preferred?.data) return preferred.data;

  const prefix = `${key}::`;
  for (const [cacheKey, entry] of Object.entries(readDetailCache())) {
    if (cacheKey.startsWith(prefix) && entry && typeof entry === "object" && entry.data && typeof entry.data === "object") {
      return entry.data;
    }
  }
  return null;
}

/**
 * Store a university detail response and optional ETag in bounded local storage cache.
 * @param {string} universityId
 * @param {Record<string, any>} data
 * @param {string} [etag=""]
 * @param {string} [lang]
 */
export function setDetailCacheEntry(universityId, data, etag = "", lang = getCurrentLanguage()) {
  const key = String(universityId || "").trim();
  const normalizedLang = String(lang || "eng").trim().toLowerCase() || "eng";
  if (!key || !data || typeof data !== "object") return;
  const cacheKey = `${key}::${normalizedLang}`;

  const cache = readDetailCache();
  cache[cacheKey] = { data, etag: String(etag || ""), ts: Date.now() };

  const keys = Object.keys(cache);
  if (keys.length > DETAIL_CACHE_MAX_ITEMS) {
    keys
      .sort((left, right) => (Number(cache[left]?.ts) || 0) - (Number(cache[right]?.ts) || 0))
      .slice(0, keys.length - DETAIL_CACHE_MAX_ITEMS)
      .forEach((oldKey) => delete cache[oldKey]);
  }

  writeDetailCache(cache);
}

export function touchDetailCacheEntry(universityId, lang = getCurrentLanguage()) {
  const key = String(universityId || "").trim();
  const normalizedLang = String(lang || "eng").trim().toLowerCase() || "eng";
  if (!key) return;
  const cacheKey = `${key}::${normalizedLang}`;
  const cache = readDetailCache();
  if (!cache[cacheKey] || typeof cache[cacheKey] !== "object") return;
  cache[cacheKey].ts = Date.now();
  writeDetailCache(cache);
}

/**
 * Synchronous check: true when both the translation pack and a fresh non-reviewed detail payload
 * (or resolved static snapshot detail) are already in memory/local cache so the page can mount
 * directly inside a View Transition without flashing a skeleton.
 * @param {string} universityId
 * @param {string} [lang]
 * @returns {boolean}
 */
export function hasInstantUniversityDetail(universityId, lang = getCurrentLanguage()) {
  const key = String(universityId || "").trim();
  const normalizedLang = String(lang || "eng").trim().toLowerCase() || "eng";
  if (!key || !hasLoadedUniversityTranslations(normalizedLang)) return false;
  if (hasCachedStaticUniversityDetail(key, normalizedLang)) {
    if (!isReviewedAdmissionsId(key)) return true;
    return hasLoadedAdmissionsTranslations(key, normalizedLang)
      || hasCachedStaticAdmissionsTranslations(key, normalizedLang);
  }

  const cached = getDetailCacheEntry(key, normalizedLang);
  if (!cached) return false;
  if (isReviewedAdmissionsId(key) || cached.data.admissions_catalog.availability === "reviewed") return false;
  return (Date.now() - cached.ts) < DETAIL_CACHE_TTL_MS;
}

/**
 * Fetch a university detail payload with ETag revalidation, TTL caching, and single retry.
 * @param {string} universityId
 * @param {{ requireReviewedCatalog?: boolean }} [options]
 * @returns {Promise<Record<string, any>>}
 */
export async function fetchUniversityDetailCached(universityId, { requireReviewedCatalog = isReviewedAdmissionsId(universityId) } = {}) {
  const key = String(universityId || "").trim();
  const lang = String(getCurrentLanguage() || "eng").trim().toLowerCase() || "eng";
  if (!key) throw new Error("University ID is required");

  const staticDetail = await loadStaticUniversityDetail(key, lang);
  if (staticDetail) {
    if (!requireReviewedCatalog || staticDetail?.admissions_catalog?.availability === "reviewed") {
      rememberAdmissionsMembership(staticDetail);
      return staticDetail;
    }
  }

  const cached = getDetailCacheEntry(key, lang);
  const reviewed = cached?.data?.admissions_catalog?.availability === "reviewed";
  const age = cached ? Date.now() - cached.ts : Number.POSITIVE_INFINITY;
  if (cached && !requireReviewedCatalog && !reviewed && age < DETAIL_CACHE_TTL_MS) return cached.data;

  const headers = {};
  if (cached?.etag && (!requireReviewedCatalog || reviewed)) headers["If-None-Match"] = cached.etag;

  const waitForRetry = () => new Promise((resolve) => globalThis.setTimeout(resolve, DETAIL_FETCH_RETRY_DELAY_MS));

  try {
    const qs = new URLSearchParams({ lang }).toString();
    const url = `${API_BASE}/universities/${encodeURIComponent(key)}?${qs}`;
    let lastError = null;

    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        // Sequential retry loop: the second request only runs if attempt 0 fails before backoff.
        // oxlint-disable-next-line no-await-in-loop
        const response = await fetch(url, { headers });
        if (response.status === 304 && cached?.data && (!requireReviewedCatalog || reviewed)) {
          touchDetailCacheEntry(key, lang);
          rememberAdmissionsMembership(cached.data);
          return cached.data;
        }
        if (response.ok) {
          // oxlint-disable-next-line no-await-in-loop
          const data = await response.json();
          if (requireReviewedCatalog && data?.admissions_catalog?.availability !== "reviewed") {
            throw new Error("Reviewed university catalog contract is unavailable");
          }
          rememberAdmissionsMembership(data);
          setDetailCacheEntry(key, data, response.headers.get("ETag") || "", lang);
          return data;
        }
        lastError = new Error("Backend error");
      } catch (error) {
        lastError = error;
      }
      // oxlint-disable-next-line no-await-in-loop
      if (attempt === 0) await waitForRetry();
    }

    throw lastError || new Error("Backend error");
  } catch (error) {
    if (cached?.data && !reviewed && !requireReviewedCatalog) return cached.data;
    throw error;
  }
}
