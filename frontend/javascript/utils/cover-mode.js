// @ts-check

/** @typedef {"photo" | "map" | "video"} CoverMode */
/** @typedef {CoverMode | "empty"} ResolvedCoverMode */

/** @type {readonly CoverMode[]} */
export const DEFAULT_COVER_PRIORITY = Object.freeze(["photo", "map", "video"]);

/**
 * @param {unknown} value
 * @returns {value is CoverMode}
 */
export function isCoverMode(value) {
  return value === "photo" || value === "map" || value === "video";
}

/**
 * Completes a saved order or legacy single mode with the default order.
 * @param {unknown} raw
 * @returns {CoverMode[]}
 */
export function normalizeCoverPriority(raw) {
  const candidates = Array.isArray(raw) ? raw : [raw];
  /** @type {Set<CoverMode>} */
  const modes = new Set();
  for (const candidate of candidates) {
    const mode = String(candidate ?? "").trim();
    if (isCoverMode(mode)) modes.add(mode);
  }
  for (const mode of DEFAULT_COVER_PRIORITY) modes.add(mode);
  return [...modes];
}

/**
 * @param {{
 *   savedMode?: string | null,
 *   priority?: unknown,
 *   defaultMode?: string | null,
 *   coverAvailable?: boolean,
 *   hasCoordinates?: boolean,
 *   hasVideos?: boolean,
 * }} [options]
 * @returns {ResolvedCoverMode}
 */
export function resolveCoverMode({
  savedMode = null,
  priority = null,
  defaultMode = null,
  coverAvailable = true,
  hasCoordinates = false,
  hasVideos = false,
} = {}) {
  const available = { photo: coverAvailable, map: hasCoordinates, video: hasVideos };
  if (isCoverMode(savedMode) && available[savedMode]) return savedMode;
  return normalizeCoverPriority(priority ?? defaultMode).find((mode) => available[mode]) ?? "empty";
}

/**
 * @typedef {{
 *   hasPhoto?: boolean,
 *   hasCoordinates?: boolean,
 *   savedMode?: string | null,
 *   priority?: unknown,
 *   hasVideos?: boolean,
 *   videosLoaded?: boolean,
 * }} DetailCoverOptions
 */

/**
 * Video may still win while availability is unknown. Only photo and map can morph.
 * @param {DetailCoverOptions} options
 * @returns {"photo" | "map" | null}
 */
export function resolveExpectedDetailCoverMode({
  hasPhoto = false,
  hasCoordinates = true,
  savedMode,
  priority,
  hasVideos = false,
  videosLoaded = false,
}) {
  const mode = resolveCoverMode({
    savedMode,
    priority,
    coverAvailable: hasPhoto,
    hasCoordinates,
    hasVideos: !videosLoaded || hasVideos,
  });
  return mode === "photo" || mode === "map" ? mode : null;
}

/**
 * @param {Omit<DetailCoverOptions, "hasPhoto"> & {cardKind: "photo" | "map" | null | undefined}} options
 */
export function shouldMorphForwardCover({ cardKind, hasCoordinates = true, ...options }) {
  if (cardKind !== "photo" && cardKind !== "map") return false;
  return resolveExpectedDetailCoverMode({
    ...options,
    hasPhoto: cardKind === "photo",
    hasCoordinates: cardKind === "map" || hasCoordinates,
  }) === cardKind;
}
