// @ts-check
/* frontend/javascript/utils/static-snapshot.js */

import { frontendStaticAsset } from "./runtime.js";

const SNAPSHOT_PREFIX = "snapshot";
const SUPPORTED_LANGS = new Set(["eng", "rus", "kaz"]);
// Matches SNAPSHOT_SCHEMA_VERSION in backend/scripts/build_static_snapshot.py; 1.1 added US-dollar price ranges.
const SNAPSHOT_SCHEMA_VERSION = "static-snapshot-1.1";

/**
 * @typedef {Record<string, unknown>} SnapshotPayload
 * @typedef {{ schema_version: string, assets_included?: boolean, reviewed_ids?: string[], [key: string]: unknown }} StaticSnapshotManifest
 */

let manifestState = "idle"; // "idle" | "loading" | "ready" | "absent"
/** @type {StaticSnapshotManifest | null} */
let manifestData = null;
/** @type {Promise<StaticSnapshotManifest | null> | null} */
let manifestPromise = null;

/** @type {Map<string, SnapshotPayload | Promise<SnapshotPayload | null>>} */
const catalogByLang = new Map();
/** @type {Map<string, SnapshotPayload | Promise<SnapshotPayload | null>>} */
const detailByKey = new Map();
/** @type {Map<string, SnapshotPayload | Promise<SnapshotPayload | null>>} */
const translationsByLang = new Map();
/** @type {Map<string, SnapshotPayload | Promise<SnapshotPayload | null>>} */
const admissionsTranslationsByKey = new Map();
/** @type {Map<string, SnapshotPayload | Promise<SnapshotPayload | null>>} */
const studyOptionsById = new Map();
/** @type {Map<string, SnapshotPayload | Promise<SnapshotPayload | null>>} */
const configByName = new Map();

/**
 * Normalize a UI/API language identifier to one of the static snapshot language packs.
 * @param {string} [language]
 * @returns {"eng"|"rus"|"kaz"}
 */
function normalizeSnapshotLang(language) {
  const raw = String(language || "").trim().toLowerCase();
  if (raw.startsWith("ru") || raw === "rus") return "rus";
  if (raw.startsWith("kk") || raw.startsWith("kaz")) return "kaz";
  return "eng";
}

/**
 * @param {string} relPath
 * @returns {string}
 */
function snapshotUrl(relPath) {
  const clean = String(relPath || "").replace(/^\/+/, "");
  return frontendStaticAsset(`${SNAPSHOT_PREFIX}/${clean}`);
}

/**
 * @param {string} relPath
 * @param {{ signal?: AbortSignal }} [options]
 * @returns {Promise<SnapshotPayload | null>}
 */
async function fetchSnapshotJson(relPath, { signal } = {}) {
  const response = await fetch(snapshotUrl(relPath), {
    credentials: "same-origin",
    headers: { Accept: "application/json" },
    signal,
  });
  if (!response.ok) return null;
  const contentType = String(response.headers?.get?.("Content-Type") || "").toLowerCase();
  if (contentType.includes("text/html")) return null;
  return /** @type {Promise<SnapshotPayload | null>} */ (response.json());
}

/**
 * Wait for a shared snapshot request on behalf of one caller.
 * Aborting the caller's signal rejects only that caller; the shared request keeps loading for others.
 * @template T
 * @param {Promise<T>} request
 * @param {AbortSignal | undefined} signal
 * @returns {Promise<T>}
 */
function awaitSharedRequest(request, signal) {
  if (!signal) return request;
  const abortError = () => new DOMException("Aborted", "AbortError");
  if (signal.aborted) return Promise.reject(abortError());
  return new Promise((resolve, reject) => {
    const onAbort = () => reject(abortError());
    signal.addEventListener("abort", onAbort, { once: true });
    request.then(resolve, reject).finally(() => signal.removeEventListener("abort", onAbort));
  });
}

/**
 * Check whether the runtime environment enables static snapshot delivery.
 * @returns {boolean}
 */
export function isStaticSnapshotEnabled() {
  const raw = typeof window !== "undefined" ? window.APP_STATIC_SNAPSHOT : "";
  if (typeof raw === "boolean") return raw;
  return ["1", "true", "yes", "on"].includes(String(raw ?? "").trim().toLowerCase());
}

/**
 * Load the static snapshot manifest once per page session.
 * Returns null cleanly when static snapshots are disabled or absent (for example in local dev).
 * @returns {Promise<StaticSnapshotManifest | null>}
 */
export async function loadStaticSnapshotManifest() {
  if (!isStaticSnapshotEnabled()) return null;
  if (manifestState === "ready") return manifestData;
  if (manifestState === "absent") return null;
  if (manifestPromise !== null) return manifestPromise;

  manifestState = "loading";
  manifestPromise = fetchSnapshotJson("manifest.json")
    .then((data) => {
      if (data && typeof data === "object" && data.schema_version === SNAPSHOT_SCHEMA_VERSION) {
        manifestData = /** @type {StaticSnapshotManifest} */ (data);
        manifestState = "ready";
        return manifestData;
      }
      manifestData = null;
      manifestState = "absent";
      return null;
    })
    .catch(() => {
      manifestData = null;
      manifestState = "absent";
      return null;
    })
    .finally(() => {
      manifestPromise = null;
    });

  return manifestPromise;
}

/** @param {string} universityId */
export function hasStaticReviewedAdmissions(universityId) {
  const reviewedIds = manifestData?.reviewed_ids;
  return Array.isArray(reviewedIds) && reviewedIds.includes(universityId);
}

/**
 * Synchronous check: true once the static snapshot manifest has loaded cleanly.
 * @returns {boolean}
 */
export function isStaticSnapshotReady() {
  return manifestState === "ready" && Boolean(manifestData);
}

/**
 * @param {SnapshotPayload | Promise<SnapshotPayload | null> | undefined} value
 * @returns {value is SnapshotPayload}
 */
function isResolvedSnapshotPayload(value) {
  return Boolean(value && typeof value === "object" && !(value instanceof Promise) && !("then" in value && typeof value.then === "function"));
}

/**
 * Synchronously return an already-resolved university detail or catalog card from in-memory snapshot caches.
 * @param {string} universityId
 * @param {string} [language="eng"]
 * @returns {SnapshotPayload | null}
 */
export function getCachedStaticUniversityDetail(universityId, language = "eng") {
  if (!isStaticSnapshotReady()) return null;
  const id = String(universityId || "").trim();
  if (!id || id.includes("/") || id.includes("\\") || id.includes("..")) return null;
  const preferredLang = normalizeSnapshotLang(language);
  const langs = [preferredLang, ...Array.from(SUPPORTED_LANGS).filter((code) => code !== preferredLang)];

  for (const lang of langs) {
    const entry = detailByKey.get(`${lang}:${id}`);
    if (isResolvedSnapshotPayload(entry)) return entry;
  }
  for (const lang of langs) {
    const catalog = catalogByLang.get(lang);
    if (!isResolvedSnapshotPayload(catalog)) continue;
    const items = Array.isArray(catalog.items) ? catalog.items : [];
    for (const row of items) {
      if (!row || typeof row !== "object") continue;
      const card = /** @type {{ id?: unknown }} */ (/** @type {{ card?: unknown }} */ (row).card);
      if (card && typeof card === "object" && String(card.id || "").trim() === id) {
        return /** @type {SnapshotPayload} */ (card);
      }
    }
  }
  return null;
}

/**
 * Synchronous check: true when a university detail payload has already resolved in the snapshot cache.
 * @param {string} universityId
 * @param {string} [language="eng"]
 * @returns {boolean}
 */
export function hasCachedStaticUniversityDetail(universityId, language = "eng") {
  if (!isStaticSnapshotReady()) return false;
  const id = String(universityId || "").trim();
  if (!id || id.includes("/") || id.includes("\\") || id.includes("..")) return false;
  const lang = normalizeSnapshotLang(language);
  const entry = detailByKey.get(`${lang}:${id}`);
  return isResolvedSnapshotPayload(entry);
}

/**
 * Synchronous check: true when a reviewed admissions translation pack has already resolved in the snapshot cache.
 * @param {string} universityId
 * @param {string} [language="eng"]
 * @returns {boolean}
 */
export function hasCachedStaticAdmissionsTranslations(universityId, language = "eng") {
  if (!isStaticSnapshotReady()) return false;
  const id = String(universityId || "").trim();
  if (!id || id.includes("/") || id.includes("\\") || id.includes("..")) return false;
  const lang = normalizeSnapshotLang(language);
  return isResolvedSnapshotPayload(admissionsTranslationsByKey.get(`${lang}:${id}`));
}

/**
 * Synchronous check: true when the active static snapshot also hosts campus images and credits.
 * @returns {boolean}
 */
export function hasStaticSnapshotAssets() {
  return isStaticSnapshotReady() && manifestData?.assets_included === true;
}

/**
 * Resolve a path under snapshot/assets/ when static snapshot assets are enabled, otherwise "".
 * @param {string} relPath
 * @returns {string}
 */
export function staticSnapshotAssetUrl(relPath) {
  if (!hasStaticSnapshotAssets()) return "";
  const clean = String(relPath || "").replace(/^\/+/, "");
  return clean ? snapshotUrl(`assets/${clean}`) : "";
}

/**
 * Load the static catalog bundle for the requested language.
 * @param {string} [language="eng"]
 * @param {{ signal?: AbortSignal }} [options]
 * @returns {Promise<SnapshotPayload | null>}
 */
export async function loadStaticCatalog(language = "eng", { signal } = {}) {
  const manifest = await loadStaticSnapshotManifest();
  if (!manifest) return null;
  const lang = normalizeSnapshotLang(language);
  if (!SUPPORTED_LANGS.has(lang)) return null;
  if (catalogByLang.has(lang)) {
    const cached = catalogByLang.get(lang) ?? null;
    return awaitSharedRequest(Promise.resolve(cached), signal);
  }

  const inFlight = fetchSnapshotJson(`catalog/${lang}.json`)
    .then((data) => {
      // A catalog cached from an earlier deployment lacks the price ranges this filter reads, so it is skipped.
      if (data && Array.isArray(data.items) && data.schema_version === SNAPSHOT_SCHEMA_VERSION) {
        catalogByLang.set(lang, data);
        return data;
      }
      catalogByLang.delete(lang);
      return null;
    })
    .catch(() => {
      catalogByLang.delete(lang);
      return null;
    });

  catalogByLang.set(lang, inFlight);
  return awaitSharedRequest(inFlight, signal);
}

/**
 * Load a single university's full detail payload from the static snapshot.
 * @param {string} universityId
 * @param {string} [language="eng"]
 * @returns {Promise<SnapshotPayload | null>}
 */
export async function loadStaticUniversityDetail(universityId, language = "eng") {
  const manifest = await loadStaticSnapshotManifest();
  if (!manifest) return null;
  const id = String(universityId || "").trim();
  if (!id || id.includes("/") || id.includes("\\") || id.includes("..")) return null;
  const lang = normalizeSnapshotLang(language);
  const key = `${lang}:${id}`;
  if (detailByKey.has(key)) return detailByKey.get(key) ?? null;

  const request = fetchSnapshotJson(`universities/${lang}/${encodeURIComponent(id)}.json`)
    .then((data) => {
      if (data && typeof data === "object" && data.id) {
        detailByKey.set(key, data);
        return data;
      }
      detailByKey.delete(key);
      return null;
    })
    .catch(() => {
      detailByKey.delete(key);
      return null;
    });

  detailByKey.set(key, request);
  return request;
}

/**
 * Load the static university translation bundle for a language.
 * @param {string} [language="eng"]
 * @returns {Promise<SnapshotPayload | null>}
 */
export async function loadStaticTranslations(language = "eng") {
  const manifest = await loadStaticSnapshotManifest();
  if (!manifest) return null;
  const lang = normalizeSnapshotLang(language);
  if (translationsByLang.has(lang)) return translationsByLang.get(lang) ?? null;

  const request = fetchSnapshotJson(`translations/${lang}.json`)
    .then((data) => {
      if (data && typeof data === "object" && data.data && typeof data.data === "object") {
        translationsByLang.set(lang, data);
        return data;
      }
      translationsByLang.delete(lang);
      return null;
    })
    .catch(() => {
      translationsByLang.delete(lang);
      return null;
    });

  translationsByLang.set(lang, request);
  return request;
}

/**
 * Load the static reviewed admissions translation pack for one institution and language.
 * @param {string} universityId
 * @param {string} [language="eng"]
 * @returns {Promise<SnapshotPayload | null>}
 */
export async function loadStaticAdmissionsTranslations(universityId, language = "eng") {
  const manifest = await loadStaticSnapshotManifest();
  if (!manifest) return null;
  const id = String(universityId || "").trim();
  const reviewed = Array.isArray(manifest.reviewed_ids) ? manifest.reviewed_ids : [];
  if (!id || !reviewed.includes(id)) return null;
  const lang = normalizeSnapshotLang(language);
  const key = `${lang}:${id}`;
  if (admissionsTranslationsByKey.has(key)) return admissionsTranslationsByKey.get(key) ?? null;

  const request = fetchSnapshotJson(`admissions/${encodeURIComponent(id)}/translations/${lang}.json`)
    .then((data) => {
      if (data && typeof data === "object" && data.data && typeof data.data === "object") {
        admissionsTranslationsByKey.set(key, data);
        return data;
      }
      admissionsTranslationsByKey.delete(key);
      return null;
    })
    .catch(() => {
      admissionsTranslationsByKey.delete(key);
      return null;
    });

  admissionsTranslationsByKey.set(key, request);
  return request;
}

/**
 * Load the static study-options catalog for a reviewed institution.
 * @param {string} universityId
 * @param {{ signal?: AbortSignal }} [options]
 * @returns {Promise<SnapshotPayload | null>}
 */
export async function loadStaticStudyOptions(universityId, { signal } = {}) {
  const manifest = await loadStaticSnapshotManifest();
  if (!manifest) return null;
  const id = String(universityId || "").trim();
  const reviewed = Array.isArray(manifest.reviewed_ids) ? manifest.reviewed_ids : [];
  if (!id || !reviewed.includes(id)) return null;
  if (studyOptionsById.has(id)) {
    const cached = studyOptionsById.get(id) ?? null;
    return awaitSharedRequest(Promise.resolve(cached), signal);
  }

  const request = fetchSnapshotJson(`admissions/${encodeURIComponent(id)}/study-options.json`)
    .then((data) => {
      if (data && Array.isArray(data.items)) {
        studyOptionsById.set(id, data);
        return data;
      }
      studyOptionsById.delete(id);
      return null;
    })
    .catch(() => {
      studyOptionsById.delete(id);
      return null;
    });

  studyOptionsById.set(id, request);
  return awaitSharedRequest(request, signal);
}

/**
 * Load one of the static reference config files ("locations", "exams-config", "languages-config").
 * @param {"locations"|"exams-config"|"languages-config"} name
 * @returns {Promise<SnapshotPayload | null>}
 */
export async function loadStaticConfig(name) {
  const manifest = await loadStaticSnapshotManifest();
  if (!manifest) return null;
  if (configByName.has(name)) return configByName.get(name) ?? null;

  const request = fetchSnapshotJson(`${name}.json`)
    .then((data) => {
      if (data && typeof data === "object") {
        configByName.set(name, data);
        return data;
      }
      configByName.delete(name);
      return null;
    })
    .catch(() => {
      configByName.delete(name);
      return null;
    });

  configByName.set(name, request);
  return request;
}

/**
 * Clear in-memory snapshot caches (intended for unit tests).
 */
export function resetStaticSnapshotCache() {
  manifestState = "idle";
  manifestData = null;
  manifestPromise = null;
  catalogByLang.clear();
  detailByKey.clear();
  translationsByLang.clear();
  admissionsTranslationsByKey.clear();
  studyOptionsById.clear();
  configByName.clear();
}
