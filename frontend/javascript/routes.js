// @ts-check
/**
 * @typedef {string | URLSearchParams | Record<string, string | number | boolean | null | undefined> | null | undefined} RouteQueryInput
 */

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);
const APP_ROUTE_TAIL_RE = /\/(?:universities\/[^/]+|(?:index|compare|guide|about|privacy|terms|profile|university)(?:\.html)?)\/?$/i;

/**
 * @param {string} [pathname]
 * @returns {string}
 */
function normalizePath(pathname = "/") {
  const raw = String(pathname || "").trim();
  if (!raw) return "/";
  const withSlash = raw.startsWith("/") ? raw : `/${raw}`;
  if (withSlash.length <= 1) return "/";
  let end = withSlash.length;
  while (end > 1 && withSlash.charCodeAt(end - 1) === 47 /* '/' */) {
    end--;
  }
  return withSlash.slice(0, end);
}

export function resolveAppBasePath(pathname = "/") {
  const raw = String(pathname || "").trim();
  if (!raw || raw === "/") return "/";
  const withSlash = raw.startsWith("/") ? raw : `/${raw}`;
  if (APP_ROUTE_TAIL_RE.test(withSlash)) {
    const stripped = withSlash.replace(APP_ROUTE_TAIL_RE, "");
    return stripped ? `${stripped}/` : "/";
  }
  if (/\/frontend\/?$/i.test(withSlash)) {
    return withSlash.endsWith("/") ? withSlash : `${withSlash}/`;
  }
  const lastSlash = withSlash.lastIndexOf("/");
  return lastSlash >= 0 ? withSlash.slice(0, lastSlash + 1) : "/";
}

/**
 * @param {string | URL | null | undefined} routeUrl
 * @returns {string}
 */
export function resolveAppBaseUrl(routeUrl) {
  const fallbackBase = typeof window !== "undefined" && window.location?.href
    ? window.location.href
    : "https://unisearch.local/";
  const url = routeUrl instanceof URL ? routeUrl : new URL(String(routeUrl || "/"), fallbackBase);
  if (!/^https?:$/i.test(url.protocol)) {
    return new URL("./", url.href).href;
  }
  return new URL(resolveAppBasePath(url.pathname), url.origin).href;
}

/**
 * @param {RouteQueryInput} value
 * @returns {string}
 */
function toQueryString(value) {
  if (!value) return "";
  if (typeof value === "string") return value.replace(/^\?+/, "").trim();
  if (value instanceof URLSearchParams) return value.toString();
  if (typeof value === "object") {
    const params = new URLSearchParams();
    Object.entries(value).forEach(([k, v]) => {
      if (v === null || v === undefined || v === "") return;
      params.set(String(k), String(v));
    });
    return params.toString();
  }
  return "";
}

/**
 * @param {string} pathname
 * @param {RouteQueryInput} [queryOrParams]
 * @returns {string}
 */
function withQuery(pathname, queryOrParams = "") {
  const q = toQueryString(queryOrParams);
  return q ? `${pathname}?${q}` : pathname;
}

export function usePrettyUrls() {
  if (typeof window === "undefined") return true;
  if (typeof window.APP_USE_PRETTY_URLS === "boolean") return window.APP_USE_PRETTY_URLS;
  // Fallback when config.js has not set the flag yet.
  if (typeof window.IS_LOCAL_DEV === "boolean") return !window.IS_LOCAL_DEV;
  const host = String(window.location?.hostname || "").toLowerCase();
  const port = String(window.location?.port || "").trim();
  const isLocal = LOCAL_HOSTS.has(host);
  const isDevStaticHost = !isLocal && ["5501", "5510"].includes(port) && !!host;
  return !(isLocal || isDevStaticHost);
}

/**
 * @param {RouteQueryInput} [queryOrParams]
 * @returns {string}
 */
export function routeUniversities(queryOrParams = "") {
  return withQuery(usePrettyUrls() ? "/" : "index.html", queryOrParams);
}

/** The catalog query parameter that opens the saved-universities view: `?saved=1`. */
export const SAVED_VIEW_PARAM = "saved";

/**
 * The saved-universities view of the catalog, which ignores the catalog filters.
 * @param {RouteQueryInput} [queryOrParams]
 * @returns {string}
 */
export function routeSavedUniversities(queryOrParams = "") {
  const params = new URLSearchParams(toQueryString(queryOrParams));
  params.set(SAVED_VIEW_PARAM, "1");
  return routeUniversities(params);
}

/**
 * Whether catalog query parameters ask for the saved-universities view.
 * `only_saved=1` is the address older versions wrote for the same list.
 * @param {URLSearchParams | null | undefined} params
 * @returns {boolean}
 */
export function isSavedViewParams(params) {
  return params?.get(SAVED_VIEW_PARAM) === "1" || params?.get("only_saved") === "1";
}

/**
 * @param {string[]} [ids]
 * @param {string[]} [choices]
 * @param {RouteQueryInput} [queryOrParams]
 * @returns {string}
 */
export function routeCompare(ids = [], choices = [], queryOrParams = "") {
  const params = new URLSearchParams(toQueryString(queryOrParams));
  if (Array.isArray(ids) && ids.length) params.set("ids", ids.join(","));
  if (Array.isArray(choices) && choices.length) params.set("choices", choices.join(","));
  return withQuery(usePrettyUrls() ? "/compare" : "compare.html", params);
}

/**
 * @param {RouteQueryInput} [queryOrParams]
 * @returns {string}
 */
export function routeCompareSelection(queryOrParams = "") {
  const params = new URLSearchParams(toQueryString(queryOrParams));
  params.set("tab", "compare");
  return routeUniversities(params);
}

/**
 * @param {string[]} [ids]
 * @param {string[]} [choices]
 * @param {RouteQueryInput} [queryOrParams]
 * @returns {string}
 */
export function routeCompareResults(ids = [], choices = [], queryOrParams = "") {
  return routeCompare(ids, choices, queryOrParams);
}

/**
 * @param {string[]} [ids]
 * @param {string[]} [choices]
 * @param {RouteQueryInput} [queryOrParams]
 * @returns {string}
 */
export function routeCompareConfigure(ids = [], choices = [], queryOrParams = "") {
  const params = new URLSearchParams(toQueryString(queryOrParams));
  params.set("stage", "configure");
  return routeCompare(ids, choices, params);
}

/**
 * @param {RouteQueryInput} [queryOrParams]
 * @returns {string}
 */
export function routeGuide(queryOrParams = "") {
  return withQuery(usePrettyUrls() ? "/guide" : "guide.html", queryOrParams);
}

/**
 * A Guide article or subsection, such as `guide-unichance` or `guide-unifit-budget`.
 * @param {string} sectionId
 * @returns {string}
 */
export function routeGuideSection(sectionId) {
  return `${routeGuide()}#${encodeURIComponent(String(sectionId || "").trim())}`;
}

/**
 * @param {RouteQueryInput} [queryOrParams]
 * @returns {string}
 */
export function routeAbout(queryOrParams = "") {
  return withQuery(usePrettyUrls() ? "/about" : "about.html", queryOrParams);
}

/**
 * @param {RouteQueryInput} [queryOrParams]
 * @returns {string}
 */
export function routePrivacy(queryOrParams = "") {
  return withQuery(usePrettyUrls() ? "/privacy" : "privacy.html", queryOrParams);
}

/**
 * @param {RouteQueryInput} [queryOrParams]
 * @returns {string}
 */
export function routeTerms(queryOrParams = "") {
  return withQuery(usePrettyUrls() ? "/terms" : "terms.html", queryOrParams);
}

/**
 * @param {RouteQueryInput} [queryOrParams]
 * @returns {string}
 */
export function routeProfile(queryOrParams = "") {
  return withQuery(usePrettyUrls() ? "/profile" : "profile.html", queryOrParams);
}

/**
 * @param {string} universityId
 * @param {RouteQueryInput} [queryOrParams]
 * @returns {string}
 */
export function routeUniversityDetail(universityId, queryOrParams = "") {
  const id = String(universityId || "").trim();
  if (!id) return routeUniversities(queryOrParams);

  if (usePrettyUrls()) {
    return withQuery(`/universities/${encodeURIComponent(id)}`, queryOrParams);
  }

  const params = new URLSearchParams(toQueryString(queryOrParams));
  params.set("id", id);
  return withQuery("university.html", params);
}

export function isUniversitiesListPath(pathname = "") {
  const path = normalizePath(pathname).toLowerCase();
  return path === "/" || /\/index(?:\.html)?$/.test(path);
}

export function isUniversityDetailPath(pathname = "") {
  const path = normalizePath(pathname).toLowerCase();
  return /\/university(?:\.html)?$/.test(path) || /\/universities\/[^/]+$/.test(path);
}

export function isComparePath(pathname = "") {
  const path = normalizePath(pathname).toLowerCase();
  return /\/compare(?:\.html)?$/.test(path);
}


export function isGuidePath(pathname = "") {
  const path = normalizePath(pathname).toLowerCase();
  return /\/guide(?:\.html)?$/.test(path);
}

export function isAboutPath(pathname = "") {
  const path = normalizePath(pathname).toLowerCase();
  return /\/about(?:\.html)?$/.test(path);
}

export function isPrivacyPath(pathname = "") {
  const path = normalizePath(pathname).toLowerCase();
  return /\/privacy(?:\.html)?$/.test(path);
}

export function isTermsPath(pathname = "") {
  const path = normalizePath(pathname).toLowerCase();
  return /\/terms(?:\.html)?$/.test(path);
}

export function isProfilePath(pathname = "") {
  const path = normalizePath(pathname).toLowerCase();
  return /\/profile(?:\.html)?$/.test(path);
}

export function getUniversityIdFromPath(pathname = "") {
  const path = normalizePath(pathname);
  const match = path.match(/\/universities\/([^/]+)$/i);
  if (!match) return "";
  try {
    return decodeURIComponent(match[1] || "").trim();
  } catch {
    return String(match[1] || "").trim();
  }
}

/**
 * @param {{ search?: string, pathname?: string } | null} [locationLike]
 * @returns {string}
 */
export function extractUniversityIdFromLocation(locationLike = null) {
  const loc = locationLike || (typeof window !== "undefined" ? window.location : null);
  if (!loc) return "";

  try {
    const search = String(loc.search || "");
    const params = new URLSearchParams(search);
    const queryId = String(params.get("id") || "").trim();
    if (queryId) return queryId;
  } catch {
    // continue with path parsing
  }

  return getUniversityIdFromPath(String(loc.pathname || ""));
}

/**
 * @param {ParentNode | null | undefined} [root]
 */
export function applyRouteLinks(root = document) {
  if (!root || typeof root.querySelectorAll !== "function") return;

  root.querySelectorAll("a[data-route]").forEach((node) => {
    const link = /** @type {HTMLAnchorElement} */ (node);
    const route = String(link.getAttribute("data-route") || "").trim().toLowerCase();
    if (!route) return;

    // Preserve existing query params from the link if any
    const params = new URLSearchParams(link.search || "");

    let href = "";
    if (route === "home") href = routeUniversities(params);
    if (route === "universities") href = routeUniversities(params);
    if (route === "compare") href = routeCompare([], [], params);
    if (route === "guide") href = routeGuide(params);
    if (route === "about") href = routeAbout(params);
    if (route === "privacy") href = routePrivacy(params);
    if (route === "terms") href = routeTerms(params);
    if (route === "profile") href = routeProfile(params);

    if (route === "university") {
      const rawId = String(link.getAttribute("data-route-id") || "").trim();
      if (rawId) href = routeUniversityDetail(rawId, params);
    }

    // Keep a link's fragment, such as a Guide article: `#guide-unifit`.
    if (href) link.setAttribute("href", `${href}${link.hash || ""}`);
  });
}

/**
 * @param {string} href
 * @param {{ replace?: boolean }} [options]
 * @returns {boolean}
 */
export function navigateToAppRoute(href, options = {}) {
  if (typeof window === "undefined") return false;
  const detail = {
    href: String(href || ""),
    replace: !!options.replace,
    handled: false,
  };
  window.dispatchEvent(new CustomEvent("app:navigate", { detail }));
  if (detail.handled) return true;
  if (detail.href) window.location.href = detail.href;
  return false;
}
