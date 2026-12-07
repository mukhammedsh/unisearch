// Warms the route HTML, page module, and university assets before the visitor follows a link.
import { getCurrentLanguage } from "./i18n.js";
import { loadRouteModule } from "./route-modules.js";
import { isAppRouteUrl } from "./route-shell.js";
import { extractUniversityIdFromLocation, isUniversityDetailPath } from "./routes.js";
import { safeParseUrl } from "./utils/runtime.js";
import {
  hasStaticReviewedAdmissions,
  hasStaticSnapshotAssets,
  isStaticSnapshotReady,
  loadStaticAdmissionsTranslations,
  loadStaticStudyOptions,
  loadStaticUniversityDetail,
} from "./utils/static-snapshot.js";

const ROUTE_CACHE_MAX_SIZE = 20;
const ROUTE_CACHE_TTL_MS = 30000;
const PRELOADED_COVER_MAX_SIZE = 64;
const routeHtmlCache = new Map();
const preloadedCoverImages = new Set();
let coverVideosWarmed = false;

function warmUniversityCoverVideos() {
  if (coverVideosWarmed) return;
  coverVideosWarmed = true;
  import("./pages/university/cover-video-data.js")
    .then((mod) => mod.loadUniversityVideos())
    .catch(() => { coverVideosWarmed = false; });
}

function getCachedRouteHtml(urlHref) {
  const entry = routeHtmlCache.get(urlHref);
  if (!entry) return null;
  if (Date.now() - entry.savedAt > ROUTE_CACHE_TTL_MS) {
    routeHtmlCache.delete(urlHref);
    return null;
  }
  return entry.html;
}

function setCachedRouteHtml(urlHref, html) {
  if (routeHtmlCache.size >= ROUTE_CACHE_MAX_SIZE) {
    const oldestKey = routeHtmlCache.keys().next().value;
    if (oldestKey) routeHtmlCache.delete(oldestKey);
  }
  routeHtmlCache.set(urlHref, { html, savedAt: Date.now() });
}

export async function fetchRouteHtml(urlHref, signal) {
  const cached = getCachedRouteHtml(urlHref);
  if (cached) return cached;
  const response = await fetch(urlHref, {
    credentials: "same-origin",
    headers: { Accept: "text/html" },
    signal,
  });
  if (!response.ok) throw new Error(`Route load failed: ${response.status}`);
  const html = await response.text();
  setCachedRouteHtml(urlHref, html);
  return html;
}

export function prefetchRoute(href, { preloadCover = false } = {}) {
  if (typeof window === "undefined") return;
  const url = safeParseUrl(href, window.location.href);
  if (!url || !isAppRouteUrl(url)) return;
  if (isUniversityDetailPath(url.pathname)) {
    loadRouteModule("university").catch(() => {});
    warmUniversityCoverVideos();
    if (hasStaticSnapshotAssets()) {
      import("./pages/university/cover-credit.js").then((mod) => mod.loadPhotoCredits()).catch(() => {});
    }
    const uniId = extractUniversityIdFromLocation(url);
    if (uniId && preloadCover && !preloadedCoverImages.has(uniId)) {
      if (preloadedCoverImages.size >= PRELOADED_COVER_MAX_SIZE) {
        const oldest = preloadedCoverImages.values().next().value;
        if (oldest !== undefined) preloadedCoverImages.delete(oldest);
      }
      preloadedCoverImages.add(uniId);
      void import("./pages/shared/urls.js")
        .then(({ uniThumbnailSrc }) => {
          const preloadImg = new Image();
          preloadImg.decoding = "async";
          preloadImg.src = uniThumbnailSrc(uniId, { forceFull: true });
        })
        .catch(() => {
          preloadedCoverImages.delete(uniId);
        });
    }
    if (isStaticSnapshotReady() && uniId) {
      const lang = getCurrentLanguage();
      void loadStaticUniversityDetail(uniId, lang).catch(() => {});
      if (hasStaticReviewedAdmissions(uniId)) {
        void loadStaticAdmissionsTranslations(uniId, lang).catch(() => {});
        void loadStaticStudyOptions(uniId).catch(() => {});
      }
    }
  }
  if (getCachedRouteHtml(url.href)) return;
  fetchRouteHtml(url.href).catch(() => {});
}

export function shouldPrefetchLink(link) {
  if (!link) return false;
  if (link.hasAttribute("download")) return false;
  const target = String(link.getAttribute("target") || "").trim().toLowerCase();
  if (target && target !== "_self") return false;
  const rawHref = String(link.getAttribute("href") || "").trim();
  if (!rawHref || rawHref.startsWith("#")) return false;
  if (link.closest(".legal-nav, .guide-nav")) return false;
  const url = safeParseUrl(rawHref, window.location.href);
  return Boolean(url && isAppRouteUrl(url));
}
