import { API_BASE, loadProfileForApi, showToast } from "../../utils.js";
import { t } from "../../i18n.js";
import { convert } from "../../currency.js";
import { isStaticSnapshotEnabled, loadStaticCatalog } from "../../utils/static-snapshot.js";
import { profileRequiresServerCatalogCosts, queryStaticCatalog } from "./snapshot-filter.js";
import { readStaleCatalogList, saveStaleCatalogList } from "./stale-list-cache.js";

const DEFAULT_CACHE_TTL_MS = 30000;
const SESSION_LIST_CACHE_MAX = 24;
const SESSION_MAP_POINTS_CACHE_MAX = 16;
// A catalog request slower than this is a sleeping backend, not a normal round trip.
export const STALE_LIST_AFTER_MS = 1500;

const sessionUniversitiesFetchCache = new Map();
const sessionMapPointsCache = new Map();
const sessionAiCache = { key: "", payload: null, timestamp: 0 };
let sessionCacheInvalidationBound = false;

/** Clears the shared session catalog, AI-sort, and map-points caches. */
export function clearUniversitiesSessionCache() {
  sessionUniversitiesFetchCache.clear();
  sessionMapPointsCache.clear();
  sessionAiCache.key = "";
  sessionAiCache.payload = null;
  sessionAiCache.timestamp = 0;
}

function bindSessionCacheInvalidation() {
  if (sessionCacheInvalidationBound || typeof window === "undefined" || typeof window.addEventListener !== "function") {
    return;
  }
  sessionCacheInvalidationBound = true;
  for (const eventName of [
    "profileUpdated",
    "languageChanged",
    "currencyChanged",
    "unisearch:data-imported",
    "unisearch:data-cleared",
  ]) {
    window.addEventListener(eventName, clearUniversitiesSessionCache);
  }
}
bindSessionCacheInvalidation();

/**
 * Hands the last saved result for this request to `onStale` when the request is still pending after
 * STALE_LIST_AFTER_MS. Returns the timer so the caller can cancel it when the request settles.
 * @param {string} key
 * @param {AbortController} controller
 * @param {((payload: { items: Array<Record<string, any>>, total: number }) => void) | undefined} onStale
 * @returns {ReturnType<typeof setTimeout> | 0}
 */
function scheduleStaleResult(key, controller, onStale) {
  const stale = typeof onStale === "function" ? readStaleCatalogList(key) : null;
  if (!stale) return 0;
  return setTimeout(() => {
    if (!controller.signal.aborted) onStale(stale);
  }, STALE_LIST_AFTER_MS);
}

export function initTranslationDebugLogger() {
  const isTranslationDebugEnabled = (() => {
    const raw = window.APP_DEBUG;
    if (typeof raw === "boolean") return raw;
    const text = String(raw ?? "").trim().toLowerCase();
    return ["1", "true", "yes", "on"].includes(text);
  })();
  const logTranslationDebug = (stage, details = {}) => {
    if (!isTranslationDebugEnabled) return;
    try {
      // oxlint-disable no-console -- guarded by APP_DEBUG runtime flag
      console.groupCollapsed(`[UniSearch Translation Debug] ${stage}`);
      Object.entries(details || {}).forEach(([k, v]) => console.log(`${k}:`, v));
      console.groupEnd();
      // oxlint-enable no-console
    } catch {
      // ignore logging errors
    }
  };
  logTranslationDebug("debug mode enabled", {
    enabled: true,
    note: "ML + translation debug is enabled by APP_DEBUG runtime flag.",
  });
  return logTranslationDebug;
}

/**
 * Mutable request-lifecycle and in-memory response cache state for catalog fetches.
 * @typedef {{
 *   cacheTtlMs: number,
 *   universitiesFetchCache: Map<string, { payload: { items: Array<Record<string, any>>, total: number }, timestamp: number }>,
 *   mapPointsCache?: Map<string, { points: Array<Record<string, any>>, bounds: any, timestamp: number }>,
 *   profiledEndpointUnavailableUntil: number,
 *   legacyPricesWarningShown: boolean,
 *   lastAiFetchKey: string,
 *   lastAiFetchPayload: { items: Array<Record<string, any>>, total: number, warnings: string[] } | null,
 *   lastAiFetchAt: number,
 *   aiCache?: { key: string, payload: { items: Array<Record<string, any>>, total: number, warnings: string[] } | null, timestamp: number } | null,
 *   listFetchController: AbortController | null,
 *   aiFetchController: AbortController | null,
 * }} UniversitiesApiState
 */

/**
 * Create a fresh catalog API state container with in-memory TTL caching.
 * @param {{ cacheTtlMs?: number, useSessionCache?: boolean }} [options]
 * @returns {UniversitiesApiState}
 */
export function createUniversitiesApiState({ cacheTtlMs = DEFAULT_CACHE_TTL_MS, useSessionCache = false } = {}) {
  return {
    cacheTtlMs,
    universitiesFetchCache: useSessionCache ? sessionUniversitiesFetchCache : new Map(),
    mapPointsCache: useSessionCache ? sessionMapPointsCache : new Map(),
    profiledEndpointUnavailableUntil: 0,
    legacyPricesWarningShown: false,
    lastAiFetchKey: "",
    lastAiFetchPayload: null,
    lastAiFetchAt: 0,
    aiCache: useSessionCache ? sessionAiCache : null,
    listFetchController: null,
    aiFetchController: null,
  };
}

export { SESSION_MAP_POINTS_CACHE_MAX };

/**
 * Abort any in-flight catalog list or AI-sort network requests.
 * @param {UniversitiesApiState | null | undefined} apiState
 */
export function abortUniversitiesApiRequests(apiState) {
  if (!apiState) return;
  apiState.listFetchController?.abort();
  apiState.listFetchController = null;
  apiState.aiFetchController?.abort();
  apiState.aiFetchController = null;
}

/**
 * Fetch a filtered page of universities using POST /universities/profiled with fallback to GET /universities.
 * @param {URLSearchParams} apiParams
 * When the request is slow and this browser holds the last result for the same request, `onStale` receives it
 * so the page can show something while the backend wakes; the fresh result is still returned afterwards.
 * @param {{ apiState?: UniversitiesApiState, logTranslationDebug?: (stage: string, details?: Record<string, unknown>) => void, onStale?: (payload: { items: Array<Record<string, any>>, total: number }) => void }} [options]
 * @returns {Promise<{ items: Array<Record<string, any>>, total: number, __aborted?: boolean }>}
 */
export async function fetchUniversitiesList(apiParams, { apiState, logTranslationDebug = () => {}, onStale } = {}) {
  const state = apiState || createUniversitiesApiState();
  const profile = loadProfileForApi();
  const requestPayload = { ...Object.fromEntries(apiParams), profile };
  const key = JSON.stringify(requestPayload);
  const now = Date.now();
  logTranslationDebug("non-ai request start", {
    query: apiParams.toString(),
    reason: "sort is not uni_ai or AI fallback path",
  });
  const cached = state.universitiesFetchCache.get(key);
  if (cached && (now - cached.timestamp) < state.cacheTtlMs) {
    logTranslationDebug("non-ai request cache hit (frontend memory)", {
      ageMs: now - cached.timestamp,
    });
    return cached.payload;
  }

  if (state.listFetchController) {
    state.listFetchController.abort();
  }
  const controller = new AbortController();
  state.listFetchController = controller;

  const staleTimer = scheduleStaleResult(key, controller, onStale);

  let snapshotPayload = null;
  if (isStaticSnapshotEnabled()) {
    const paramsObj = Object.fromEntries(apiParams);
    const needsServerCosts = profileRequiresServerCatalogCosts(profile, paramsObj);
    try {
      const staticCatalog = await loadStaticCatalog(paramsObj.lang || "eng", { signal: controller.signal });
      if (staticCatalog) {
        const result = queryStaticCatalog(staticCatalog, paramsObj, {
          convertToUsd: (amount, currency) => convert(amount, currency, "USD"),
        });
        snapshotPayload = { items: result.items, total: result.total };
        if (!needsServerCosts) {
          clearTimeout(staleTimer);
          if (state.listFetchController === controller) state.listFetchController = null;
          if (state.universitiesFetchCache.size >= SESSION_LIST_CACHE_MAX) {
            const oldestKey = state.universitiesFetchCache.keys().next().value;
            if (oldestKey !== undefined) state.universitiesFetchCache.delete(oldestKey);
          }
          state.universitiesFetchCache.set(key, { payload: snapshotPayload, timestamp: now });
          return snapshotPayload;
        }
        if (typeof onStale === "function" && !controller.signal.aborted) {
          onStale(snapshotPayload);
        }
      }
    } catch (err) {
      if (err?.name === "AbortError") {
        clearTimeout(staleTimer);
        if (state.listFetchController === controller) state.listFetchController = null;
        return { items: [], total: 0, __aborted: true };
      }
    }
  }

  let res;
  try {
    if (Date.now() < state.profiledEndpointUnavailableUntil) {
      res = await fetch(`${API_BASE}/universities?${apiParams}`, { signal: controller.signal });
    } else {
      res = await fetch(`${API_BASE}/universities/profiled`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: key,
        signal: controller.signal,
      });
      if (res.status === 404 || res.status === 405) {
        state.profiledEndpointUnavailableUntil = Date.now() + state.cacheTtlMs;
        if (!state.legacyPricesWarningShown) {
          state.legacyPricesWarningShown = true;
          showToast(t("universities.cost.legacy_server_warning"), "warning");
        }
        res = await fetch(`${API_BASE}/universities?${apiParams}`, { signal: controller.signal });
      }
    }
  } catch (err) {
    if (err?.name === "AbortError") {
      return { items: [], total: 0, __aborted: true };
    }
    if (snapshotPayload) return { ...snapshotPayload, __staleFallback: true };
    throw err;
  } finally {
    clearTimeout(staleTimer);
    if (state.listFetchController === controller) {
      state.listFetchController = null;
    }
  }

  if (!res.ok) {
    if (snapshotPayload) return { ...snapshotPayload, __staleFallback: true };
    throw new Error("API Error");
  }
  const data = await res.json();
  const payload = {
    items: data.items || [],
    total: data.total || 0,
  };
  saveStaleCatalogList(key, payload);
  logTranslationDebug("non-ai response received", {
    httpStatus: res.status,
    apiItems: payload.items.length,
    total: payload.total,
  });
  if (state.universitiesFetchCache.size >= SESSION_LIST_CACHE_MAX) {
    const oldestKey = state.universitiesFetchCache.keys().next().value;
    if (oldestKey !== undefined) state.universitiesFetchCache.delete(oldestKey);
  }
  state.universitiesFetchCache.set(key, { payload, timestamp: now });
  return payload;
}

/**
 * Fetch UniFit AI-sorted universities from POST /universities/ai-sort with TTL caching.
 * Like `fetchUniversitiesList`, a slow request hands this browser's last result for the same request to `onStale`.
 * @param {Record<string, any>} payload
 * @param {{ apiState?: UniversitiesApiState, logTranslationDebug?: (stage: string, details?: Record<string, unknown>) => void, onStale?: (payload: { items: Array<Record<string, any>>, total: number }) => void }} [options]
 * @returns {Promise<{ items: Array<Record<string, any>>, total: number, warnings?: string[], __aborted?: boolean }>}
 */
export async function fetchUniversitiesAiSort(payload, { apiState, logTranslationDebug = () => {}, onStale } = {}) {
  const state = apiState || createUniversitiesApiState();
  const key = JSON.stringify(payload);
  const now = Date.now();
  const payloadInterests = String(payload?.profile?.interests || "").trim();
  logTranslationDebug("request start", {
    cacheCandidateKeyLength: key.length,
    interestsRawLength: payloadInterests.length,
  });
  const aiKey = state.aiCache ? state.aiCache.key : state.lastAiFetchKey;
  const aiPayload = state.aiCache ? state.aiCache.payload : state.lastAiFetchPayload;
  const aiAt = state.aiCache ? state.aiCache.timestamp : state.lastAiFetchAt;
  if (aiKey === key && aiPayload && (now - aiAt) < state.cacheTtlMs) {
    logTranslationDebug("request cache hit (frontend memory)", {
      ageMs: now - aiAt,
    });
    return aiPayload;
  }

  if (state.aiFetchController) {
    state.aiFetchController.abort();
  }
  const controller = new AbortController();
  state.aiFetchController = controller;
  const staleTimer = scheduleStaleResult(key, controller, onStale);

  let res;
  try {
    res = await fetch(`${API_BASE}/universities/ai-sort`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
  } catch (err) {
    if (err?.name === "AbortError") {
      return { items: [], total: 0, __aborted: true };
    }
    throw err;
  } finally {
    clearTimeout(staleTimer);
    if (state.aiFetchController === controller) {
      state.aiFetchController = null;
    }
  }

  if (!res.ok) throw new Error("AI sort API Error");
  const data = await res.json();
  const parsed = {
    items: data.items || [],
    total: data.total || 0,
    warnings: Array.isArray(data.warnings) ? data.warnings : [],
  };
  // Warnings describe a moment (for example, ML unavailable), so only the ranked list is kept.
  saveStaleCatalogList(key, { items: parsed.items, total: parsed.total });
  const probe = parsed.items[0] || {};
  const match = (probe && typeof probe === "object") ? (probe.matchData || {}) : {};
  logTranslationDebug("response received", {
    httpStatus: res.status,
    apiItems: parsed.items.length,
    apiWarnings: parsed.warnings,
    mlApplied: Boolean(match.mlApplied),
    mlAvailable: Boolean(match.mlAvailable),
    mlUnavailable: Boolean(match.mlUnavailable),
    mlWarning: String(match.mlWarning || ""),
  });
  if (state.aiCache) {
    state.aiCache.key = key;
    state.aiCache.payload = parsed;
    state.aiCache.timestamp = now;
  } else {
    state.lastAiFetchKey = key;
    state.lastAiFetchPayload = parsed;
    state.lastAiFetchAt = now;
  }
  return parsed;
}

/**
 * Renders the UniFit-sorted catalog, falling back to the plain list when the AI request fails. On a fast first paint
 * the fallback is also shown when the AI answer is slower than `fastFallbackMs`; a late AI answer then replaces it.
 * @param {{
 *   canUseFastFallback: boolean,
 *   fastFallbackMs: number,
 *   fetchAi: () => Promise<any>,
 *   fetchFallback: () => Promise<any>,
 *   isCurrentRun: () => boolean,
 *   renderData: (data: any) => unknown,
 *   onAiError: (error: unknown, mode: "direct" | "fast-fallback") => void,
 * }} options
 */
export async function resolveAiSortResult({ canUseFastFallback, fastFallbackMs, fetchAi, fetchFallback, isCurrentRun, renderData, onAiError }) {
  if (!canUseFastFallback) {
    try {
      const aiData = await fetchAi();
      if (!aiData?.__aborted && isCurrentRun()) renderData(aiData);
      return;
    } catch (error) {
      if (error?.name === "AbortError") return;
      onAiError(error, "direct");
    }
    const fallbackData = await fetchFallback();
    if (!fallbackData?.__aborted && isCurrentRun()) renderData(fallbackData);
    return;
  }

  let aiResolved = false;
  let aiDataResult = null;
  const aiPromise = (async () => {
    try {
      aiDataResult = await fetchAi();
      return aiDataResult;
    } catch (error) {
      if (error?.name !== "AbortError") onAiError(error, "fast-fallback");
      return null;
    } finally {
      aiResolved = true;
    }
  })();
  const renderAiIfCurrent = (data) => {
    if (data && !data.__aborted && isCurrentRun()) renderData(data);
  };

  await Promise.race([aiPromise, new Promise((resolve) => { window.setTimeout(resolve, fastFallbackMs); })]);
  // The AI answer arrived within the window (or exactly as it closed): no fallback is needed.
  if (aiResolved) {
    renderAiIfCurrent(aiDataResult);
    return;
  }

  const fallbackData = await fetchFallback();
  // A fallback that arrives after the AI answer is never shown over it.
  if (!aiResolved && fallbackData && !fallbackData.__aborted && isCurrentRun()) renderData(fallbackData);
  renderAiIfCurrent(await aiPromise);
}
