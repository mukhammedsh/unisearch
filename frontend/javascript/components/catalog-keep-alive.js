// @ts-check
/* catalog-keep-alive.js - LRU(1) Keep-Alive parking for the live catalog view across university visits */

import { APP_EVENTS, onAppEvent } from "../utils/app-events.js";
import { getPreferredCurrency } from "../currency.js";
import { getCurrentLanguage } from "../i18n.js";
import { extractUniversityIdFromLocation, isUniversitiesListPath, isUniversityDetailPath } from "../routes.js";

export const PARKED_VIEW_CLASS = "spa-view-parked";

/**
 * @typedef {{
 *   mainEl: HTMLElement,
 *   originalId: string,
 *   footerEl: HTMLElement | null,
 *   title: string,
 *   urlHref: string,
 *   pathSearch: string,
 *   universityId: string,
 *   lang: string,
 *   currency: string,
 *   scrollY: number,
 *   mode: "list" | "map",
 *   onlySaved: boolean,
 *   mapState: import("./cover-transition-map.js").CatalogMapViewState | null,
 *   pause: () => void,
 *   resume: (options?: Record<string, any>) => void,
 *   dispose: () => void,
 * }} ParkedCatalogRecord
 */

/** @type {{ pause: () => void, resume: (options?: Record<string, any>) => void, dispose: () => void } | null} */
let activeLifecycleHooks = null;

/** @type {ParkedCatalogRecord | null} */
let parkedCatalog = null;

let invalidationListenersBound = false;

function bindInvalidationListeners() {
  if (invalidationListenersBound || typeof window === "undefined" || typeof window.addEventListener !== "function") {
    return;
  }
  invalidationListenersBound = true;
  onAppEvent([
    APP_EVENTS.languageChanged,
    APP_EVENTS.currencyChanged,
    APP_EVENTS.profileUpdated,
    APP_EVENTS.dataImported,
    APP_EVENTS.dataCleared,
  ], evictParkedCatalog);
}
bindInvalidationListeners();

/**
 * Registers pause/resume/dispose lifecycle hooks for the currently mounted catalog page.
 * @param {{ pause: () => void, resume: (options?: Record<string, any>) => void, dispose: () => void } | null} hooks
 */
export function registerCatalogLifecycle(hooks) {
  activeLifecycleHooks = hooks || null;
}

/**
 * Clears lifecycle hooks if they match the currently registered catalog instance.
 * @param {{ pause: () => void, resume: (options?: Record<string, any>) => void, dispose: () => void } | null | undefined} hooks
 */
export function unregisterCatalogLifecycle(hooks) {
  if (!hooks || activeLifecycleHooks === hooks) {
    activeLifecycleHooks = null;
  }
}

/**
 * Returns `true` when `node` lives inside the currently parked catalog `<main>`.
 * @param {Node | null | undefined} node
 * @returns {boolean}
 */
export function isNodeInParkedCatalog(node) {
  if (!parkedCatalog?.mainEl || !node) return false;
  return parkedCatalog.mainEl === node || parkedCatalog.mainEl.contains(node);
}

/**
 * Tears down and removes any currently parked catalog view (LRU cap = 1).
 */
export function evictParkedCatalog() {
  const current = parkedCatalog;
  if (!current) return;
  parkedCatalog = null;
  try {
    current.dispose();
  } finally {
    if (current.mainEl.isConnected) {
      current.mainEl.remove();
    }
  }
}

/**
 * Parks the active catalog `<main>` and its live Leaflet/DOM state so returning from a university
 * detail page restores the exact DOM tree without re-fetching or rebuilding.
 * @param {{
 *   currentUrl: URL,
 *   targetUrl: URL,
 *   scrollY?: number,
 *   mapState?: import("./cover-transition-map.js").CatalogMapViewState | null,
 *   mode?: "list" | "map",
 *   onlySaved?: boolean,
 * }} options
 * @returns {boolean}
 */
export function parkCurrentCatalog({
  currentUrl,
  targetUrl,
  scrollY = 0,
  mapState = null,
  mode = "list",
  onlySaved = false,
}) {
  if (typeof document === "undefined") return false;
  if (!(currentUrl instanceof URL) || !(targetUrl instanceof URL)) return false;
  if (!isUniversitiesListPath(currentUrl.pathname) || !isUniversityDetailPath(targetUrl.pathname)) return false;

  const universityId = extractUniversityIdFromLocation(targetUrl);
  const hooks = activeLifecycleHooks;
  const mainEl = document.querySelector(`main:not(.${PARKED_VIEW_CLASS})`);
  if (!universityId || !hooks || !(mainEl instanceof HTMLElement)) return false;
  if (!mainEl.querySelector("#universitiesList")) return false;

  evictParkedCatalog();

  const footerNode = document.querySelector("footer.site-footer");
  const footerEl = footerNode instanceof HTMLElement ? footerNode : null;
  const title = document.title;

  hooks.pause();
  activeLifecycleHooks = null;

  const originalId = mainEl.id;
  if (mainEl.id === "mainContent") mainEl.removeAttribute("id");
  mainEl.classList.add(PARKED_VIEW_CLASS);
  mainEl.setAttribute("aria-hidden", "true");
  mainEl.inert = true;

  if (footerEl && footerEl.isConnected) {
    footerEl.remove();
  }

  document.body.append(mainEl);

  parkedCatalog = {
    mainEl,
    originalId,
    footerEl,
    title,
    urlHref: currentUrl.href,
    pathSearch: `${currentUrl.pathname}${currentUrl.search}`,
    universityId,
    lang: getCurrentLanguage(),
    currency: getPreferredCurrency(),
    scrollY: Math.max(0, Math.round(Number(scrollY) || 0)),
    mode: mode === "map" ? "map" : "list",
    onlySaved: Boolean(onlySaved),
    mapState: mapState ? { ...mapState } : null,
    pause: hooks.pause,
    resume: hooks.resume,
    dispose: hooks.dispose,
  };
  return true;
}

/**
 * Returns `true` when the parked catalog matches `targetUrl` and the active language/currency.
 * @param {URL | null | undefined} targetUrl
 * @returns {boolean}
 */
export function hasMatchingParkedCatalog(targetUrl) {
  if (!parkedCatalog || !(targetUrl instanceof URL)) return false;
  if (!isUniversitiesListPath(targetUrl.pathname)) return false;
  if (!parkedCatalog.mainEl.isConnected) {
    evictParkedCatalog();
    return false;
  }
  return (
    parkedCatalog.lang === getCurrentLanguage()
    && parkedCatalog.currency === getPreferredCurrency()
    && parkedCatalog.pathSearch === `${targetUrl.pathname}${targetUrl.search}`
  );
}

/**
 * Returns the exact catalog URL (preserving search/filter/page params) for `#detailBackBtn`
 * when returning to the parked catalog session.
 * @param {string} currentHref
 * @returns {string | null}
 */
export function getParkedCatalogReturnHref(currentHref) {
  if (!parkedCatalog) return null;
  if (parkedCatalog.lang !== getCurrentLanguage() || parkedCatalog.currency !== getPreferredCurrency()) {
    return null;
  }
  try {
    const currentUrl = new URL(currentHref, window.location.href);
    if (!isUniversityDetailPath(currentUrl.pathname)) return null;
    if (extractUniversityIdFromLocation(currentUrl) !== parkedCatalog.universityId) return null;
    return parkedCatalog.urlHref;
  } catch {
    return null;
  }
}

/**
 * Returns a read-only metadata view of the currently parked catalog record, or `null`.
 */
export function getParkedCatalogRecord() {
  if (!parkedCatalog) return null;
  if (!parkedCatalog.mainEl.isConnected) {
    evictParkedCatalog();
    return null;
  }
  return {
    mainEl: parkedCatalog.mainEl,
    scrollY: parkedCatalog.scrollY,
    mode: parkedCatalog.mode,
    onlySaved: parkedCatalog.onlySaved,
    mapState: parkedCatalog.mapState,
    universityId: parkedCatalog.universityId,
    pathSearch: parkedCatalog.pathSearch,
  };
}

/**
 * Restores the parked catalog `<main>` and `<footer>` into the live document and resumes its
 * observers, Leaflet map, saved-state sync, and scroll position.
 * @param {{
 *   restoreScroll?: boolean,
 *   targetUniversityId?: string,
 *   snapToCoords?: { lat: number, lon: number } | null,
 * }} [options]
 * @returns {{ scrollY: number, mode: "list" | "map", mapState: import("./cover-transition-map.js").CatalogMapViewState | null } | null}
 */
export function resumeParkedCatalog({
  restoreScroll = true,
  targetUniversityId = "",
  snapToCoords = null,
} = {}) {
  const record = parkedCatalog;
  if (!record) return null;
  parkedCatalog = null;

  const activeMain = document.querySelector(`main:not(.${PARKED_VIEW_CLASS})`);
  const activeFooter = document.querySelector("footer.site-footer");

  record.mainEl.classList.remove(PARKED_VIEW_CLASS);
  record.mainEl.removeAttribute("aria-hidden");
  record.mainEl.inert = false;
  if (record.originalId) record.mainEl.id = record.originalId;

  if (activeMain) {
    activeMain.replaceWith(record.mainEl);
  } else {
    document.body.prepend(record.mainEl);
  }

  if (record.footerEl) {
    if (activeFooter) activeFooter.replaceWith(record.footerEl);
    else document.body.append(record.footerEl);
  } else if (activeFooter) {
    activeFooter.remove();
  }

  document.body.dataset.page = "universities";
  if (record.title) document.title = record.title;

  activeLifecycleHooks = {
    pause: record.pause,
    resume: record.resume,
    dispose: record.dispose,
  };

  record.resume({
    restoreScroll,
    scrollY: record.scrollY,
    mapState: record.mapState,
    targetUniversityId,
    snapToCoords,
  });

  return {
    scrollY: record.scrollY,
    mode: record.mode,
    mapState: record.mapState,
  };
}
