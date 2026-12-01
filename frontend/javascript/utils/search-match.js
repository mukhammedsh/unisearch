// @ts-check
/* frontend/javascript/utils/search-match.js */

/** @type {Record<string, string>} */
const QWERTY_TO_JCUKEN = {
  q: "й", w: "ц", e: "у", r: "к", t: "е", y: "н", u: "г", i: "ш", o: "щ", p: "з",
  "[": "х", "]": "ъ", a: "ф", s: "ы", d: "в", f: "а", g: "п", h: "р", j: "о", k: "л",
  l: "д", ";": "ж", "'": "э", z: "я", x: "ч", c: "с", v: "м", b: "и", n: "т", m: "ь",
  ",": "б", ".": "ю", "`": "ё",
};
const JCUKEN_TO_QWERTY = Object.fromEntries(Object.entries(QWERTY_TO_JCUKEN).map(([k, v]) => [v, k]));

const STOP_WORDS = new Set([
  "in", "at", "the", "of", "for", "a", "an", "and", "or", "on", "by", "with", "to", "best", "top",
  "в", "во", "на", "и", "или", "с", "со", "из", "по", "для", "о", "об", "топ", "лучший", "лучшие", "топовые",
]);

/**
 * Normalize text for case-insensitive, punctuation-tolerant search matching (with ё -> е folding).
 * @param {unknown} value
 * @returns {string}
 */
export function normalizeSearchText(value) {
  return String(value || "")
    .toLowerCase()
    .replaceAll("ё", "е")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

/**
 * Convert characters between Latin QWERTY and Cyrillic ЙЦУКЕН keyboard layouts.
 * @param {unknown} text
 * @returns {string}
 */
export function flipKeyboardLayout(text) {
  let out = "";
  for (const ch of String(text || "").toLowerCase()) {
    out += QWERTY_TO_JCUKEN[ch] || JCUKEN_TO_QWERTY[ch] || ch;
  }
  return out;
}

/**
 * Split a search query into normalized tokens, optionally stripping stop words when meaningful tokens exist.
 * @param {unknown} raw
 * @param {{ stripStopWords?: boolean }} [options]
 * @returns {string[]}
 */
export function tokenizeSearchQuery(raw, { stripStopWords = true } = {}) {
  const normalized = normalizeSearchText(raw);
  if (!normalized) return [];
  const all = normalized.split(/\s+/).filter(Boolean);
  if (!stripStopWords) return all;
  const meaningful = all.filter((token) => !STOP_WORDS.has(token));
  return meaningful.length ? meaningful : all;
}

/**
 * Build candidate token lists for a query: the raw query plus a keyboard-layout-flipped variant when different.
 * @param {unknown} raw
 * @param {{ stripStopWords?: boolean }} [options]
 * @returns {string[][]}
 */
export function buildSearchTokenSets(raw, options = {}) {
  const trimmed = String(raw || "").trim();
  if (!trimmed) return [];
  const variants = [trimmed];
  const flipped = flipKeyboardLayout(trimmed);
  if (flipped && flipped !== trimmed.toLowerCase()) variants.push(flipped);
  return variants
    .map((candidate) => tokenizeSearchQuery(candidate, options))
    .filter((tokens) => tokens.length > 0);
}

const DEFAULT_SEARCH_MATCH_OPTIONS = Object.freeze({ stripStopWords: false });

/**
 * Check whether a searchable text haystack matches a user query, including ё/е folding and QWERTY/ЙЦУКЕН flips.
 * @param {unknown} haystack
 * @param {unknown} rawQuery
 * @param {{ stripStopWords?: boolean }} [options]
 * @returns {boolean}
 */
export function matchesSearchQuery(haystack, rawQuery, options = DEFAULT_SEARCH_MATCH_OPTIONS) {
  const tokenSets = buildSearchTokenSets(rawQuery, options);
  if (!tokenSets.length) return true;
  const normalizedHaystack = normalizeSearchText(haystack);
  if (!normalizedHaystack) return false;
  return tokenSets.some((tokens) => tokens.every((token) => normalizedHaystack.includes(token)));
}
