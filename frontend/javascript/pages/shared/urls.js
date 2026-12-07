/* frontend/javascript/pages/shared/urls.js */

import { API_BASE } from "../../utils.js";
import { staticSnapshotAssetUrl } from "../../utils/static-snapshot.js";

const SAFE_PROTOCOLS = new Set(["http:", "https:"]);

export function normalizeUrl(raw, { allowImplicitHttps = true } = {}) {
  const s = String(raw || "").trim();
  if (!s) return "";
  if (/^https?:\/\//i.test(s)) return s;
  if (allowImplicitHttps) {
    if (s.startsWith("//")) return `https:${s}`;
    if (/^www\./i.test(s)) return `https://${s}`;
  }
  return "";
}

export function safeUrl(raw, options) {
  const candidate = normalizeUrl(raw, options);
  if (!candidate) return "";
  try {
    const url = new URL(candidate);
    if (SAFE_PROTOCOLS.has(url.protocol) && !url.username && !url.password) return url.href;
  } catch {
    return "";
  }
  return "";
}

export function safePathSegment(raw) {
  return encodeURIComponent(String(raw || "").trim());
}

export function buildApiUrl(path) {
  let base = String(API_BASE || "").trim();
  while (base.endsWith("/")) {
    base = base.slice(0, -1);
  }
  const suffix = String(path || "").replace(/^\/+/, "");
  return `${base}/${suffix}`;
}

export function uniThumbnailSrc(universityId, opts = {}) {
  const safeId = safePathSegment(universityId);
  const size = String(opts.size || "").trim().toLowerCase();
  const format = String(opts.format || "webp").trim().toLowerCase() === "jpg" ? "jpg" : "webp";
  const forceFull = !!opts.forceFull || size === "full" || size === "large";
  const folder = forceFull
    ? "thumbnails"
    : size === "medium"
      ? "thumbnails-medium"
      : "thumbnails-small";
  const relPath = `${folder}/${safeId}.${format}`;
  return staticSnapshotAssetUrl(relPath) || buildApiUrl(`universities/assets/${relPath}`);
}
