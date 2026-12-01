import { getPreferredCurrency } from "./currency.js";
import { stabilizeNumericRanges } from "./utils/text.js";
import { safeSessionStorage } from "./utils/safe-storage.js";
import { escapeHtml, escapeHtmlAttr } from "./utils/format.js";
import {
  normalizeUiLanguageForApi,
  resolveUiLanguage,
  writeStoredUiLanguage,
} from "./utils/locale.js";
import { aiName, registerRuntimeTranslator } from "./utils/runtime.js";

// Fingerprint of all JSON localization namespaces (first 8 hex chars of their SHA-256 with LF line endings).
// It names the tab's cached namespace packs, so a changed file is fetched again even when the app version is unchanged.
// tests/unit/i18n-pack-revision.test.mjs fails with the expected value whenever a localization file changes.
const I18N_PACK_REVISION = "f8109364";

const LANG_ENG = "eng";
const LANG_RUS = "rus";
const LANG_KAZ = "kaz";

export const I18N_NAMESPACES = Object.freeze([
  "common",
  "catalog",
  "university",
  "compare",
  "profile",
  "guide",
  "legal",
]);
const VALID_NAMESPACES = new Set(I18N_NAMESPACES);

const LANG_DIR_BY_CODE = {
  [LANG_ENG]: "Localization/eng",
  [LANG_RUS]: "Localization/rus",
  [LANG_KAZ]: "Localization/kaz",
};

const PAGE_NAMESPACES = {
  universities: ["common", "catalog"],
  home: ["common", "catalog"],
  university: ["common", "university"],
  compare: ["common", "compare", "university"],
  profile: ["common", "profile"],
  guide: ["common", "guide"],
  about: ["common", "legal"],
  privacy: ["common", "legal"],
  terms: ["common", "legal"],
  "error-404": ["common", "legal"],
};

const I18N_PACK_FETCH_TIMEOUT_MS = 4000;

const HTML_LANG_MAP = {
  [LANG_ENG]: "en",
  [LANG_RUS]: "ru",
  [LANG_KAZ]: "kk",
};

/** @type {Record<string, Map<string, string | Record<string, string>>>} */
const DICT = {
  [LANG_ENG]: new Map(),
  [LANG_RUS]: new Map(),
  [LANG_KAZ]: new Map(),
};

let currentLang = LANG_ENG;
/** @type {Map<string, Record<string, string | Record<string, string>>>} */
const __namespaceCache = new Map();
/** @type {Map<string, Promise<boolean>>} */
const __namespaceLoadPromises = new Map();
/** @type {Set<string>} */
const __activeNamespaces = new Set(["common"]);
/** @type {Map<string, Intl.PluralRules>} */
const __pluralRulesCache = new Map();
let __i18nInitialized = false;

function getSessionCachePrefix() {
  const version = typeof window !== "undefined" && window.APP_VERSION ? window.APP_VERSION : "dev";
  return `unisearch_i18n_ns_v${I18N_PACK_REVISION}_${version}_`;
}

function normalizeLang(value) {
  return normalizeUiLanguageForApi(value);
}

function setHtmlLang(lang) {
  if (typeof document === "undefined" || !document.documentElement) return;
  const htmlLang = HTML_LANG_MAP[lang] || "en";
  document.documentElement.setAttribute("lang", htmlLang);
}

/**
 * Returns the localization namespaces required for a given route page name.
 * @param {string} pageName
 * @returns {string[]}
 */
export function namespacesForPage(pageName) {
  const normalized = String(pageName || "").trim().toLowerCase();
  const list = PAGE_NAMESPACES[normalized] || ["common"];
  return [...list];
}

/**
 * Returns the list of namespaces active in the current session.
 * @returns {string[]}
 */
export function getActiveNamespaces() {
  return [...__activeNamespaces];
}

function normalizeNamespacesList(namespaces, { includeCommon = true } = {}) {
  const result = new Set();
  if (includeCommon) result.add("common");
  const list = Array.isArray(namespaces) ? namespaces : [namespaces];
  for (const raw of list) {
    const ns = String(raw || "").trim().toLowerCase();
    if (VALID_NAMESPACES.has(ns)) result.add(ns);
  }
  return [...result];
}

function isPlainObject(value) {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

function mergeNamespaceEntries(lang, ns, parsed) {
  const dict = DICT[lang];
  if (!dict || !isPlainObject(parsed)) return false;
  const entries = Object.entries(parsed);
  if (entries.length === 0) return false;

  for (const [key, value] of entries) {
    if (!key) continue;
    if (typeof value === "string" || isPlainObject(value)) {
      dict.set(key, value);
    }
  }

  if (ns === "common") {
    const code = String(parsed["meta.code"] || "").trim();
    const navKey = `nav.lang.${lang}`;
    if (code && !String(dict.get(navKey) || "").trim()) {
      dict.set(navKey, code.toUpperCase());
    }
  }

  __namespaceCache.set(`${lang}:${ns}`, parsed);
  return true;
}

function _hydrateNamespaceFromSession(lang, ns) {
  const cacheKey = `${lang}:${ns}`;
  if (__namespaceCache.has(cacheKey)) return true;
  try {
    const cached = safeSessionStorage.get(`${getSessionCachePrefix()}${lang}_${ns}`, "");
    if (!cached) return false;
    const parsed = JSON.parse(cached);
    return mergeNamespaceEntries(lang, ns, parsed);
  } catch (error) {
    console.warn(`Failed to hydrate cached localization namespace "${lang}/${ns}":`, error);
    return false;
  }
}

async function _fetchLocalizationJson(file, timeoutMs) {
  const hasSignalTimeout = typeof AbortSignal === "function" && typeof AbortSignal.timeout === "function";
  const controller = !hasSignalTimeout && typeof AbortController === "function" ? new AbortController() : null;
  let timeoutId = 0;

  const signal = hasSignalTimeout ? AbortSignal.timeout(timeoutMs) : controller?.signal;
  const fetchPromise = fetch(file, {
    cache: "no-cache",
    ...(signal ? { signal } : {}),
  })
    .then(async (res) => {
      if (!res || !res.ok) return null;
      if (typeof res.text === "function") {
        const raw = await res.text();
        if (!raw) return null;
        return { raw, parsed: JSON.parse(raw) };
      }
      if (typeof res.json === "function") {
        const parsed = await res.json();
        return { raw: JSON.stringify(parsed), parsed };
      }
      return null;
    })
    .catch(() => null);

  if (hasSignalTimeout) {
    return fetchPromise;
  }

  const timeoutPromise = new Promise((resolve) => {
    timeoutId = setTimeout(() => {
      if (controller && !controller.signal.aborted) controller.abort();
      resolve(null);
    }, timeoutMs);
  });

  try {
    return await Promise.race([fetchPromise, timeoutPromise]);
  } finally {
    clearTimeout(timeoutId);
  }
}

function _loadNamespace(lang, ns) {
  const cacheKey = `${lang}:${ns}`;
  if (__namespaceCache.has(cacheKey)) return Promise.resolve(true);
  if (_hydrateNamespaceFromSession(lang, ns)) return Promise.resolve(true);
  if (__namespaceLoadPromises.has(cacheKey)) return __namespaceLoadPromises.get(cacheKey);

  const dir = LANG_DIR_BY_CODE[lang];
  if (!dir || !VALID_NAMESPACES.has(ns)) return Promise.resolve(false);

  const appVersion = typeof window !== "undefined" && window.APP_VERSION ? window.APP_VERSION : "dev";
  const url = `${dir}/${ns}.json?v=${encodeURIComponent(appVersion)}&r=${I18N_PACK_REVISION}`;

  const promise = (async () => {
    try {
      const payload = await _fetchLocalizationJson(url, I18N_PACK_FETCH_TIMEOUT_MS);
      if (!payload || !isPlainObject(payload.parsed)) return false;
      const merged = mergeNamespaceEntries(lang, ns, payload.parsed);
      if (!merged) return false;
      safeSessionStorage.set(`${getSessionCachePrefix()}${lang}_${ns}`, payload.raw);
      return true;
    } catch (error) {
      console.warn(`Failed to load localization namespace "${lang}/${ns}":`, error);
      return false;
    }
  })();

  __namespaceLoadPromises.set(cacheKey, promise);
  return promise.finally(() => {
    if (__namespaceLoadPromises.get(cacheKey) === promise) {
      __namespaceLoadPromises.delete(cacheKey);
    }
  });
}

/**
 * Ensures the given localization namespaces are loaded for `lang` (defaulting to the active language).
 * Loaded namespaces are cached in memory and `sessionStorage` keyed by pack revision and app version.
 * @param {string | string[]} namespaces
 * @param {string} [lang]
 * @param {{ includeCommon?: boolean, trackActive?: boolean }} [options]
 * @returns {Promise<boolean>}
 */
export async function ensureNamespaces(namespaces, lang = currentLang, options = {}) {
  const targetLang = normalizeLang(lang) || currentLang;
  const list = normalizeNamespacesList(namespaces, {
    includeCommon: options.includeCommon !== false,
  });
  if (options.trackActive !== false) {
    for (const ns of list) __activeNamespaces.add(ns);
  }
  const results = await Promise.all(list.map((ns) => _loadNamespace(targetLang, ns)));
  const failed = list.filter((_, index) => !results[index]);
  if (failed.length > 0 && targetLang !== LANG_ENG) {
    // Keep the English fallback that `t()` relies on when a localized namespace cannot be loaded.
    await Promise.all(failed.map((ns) => _loadNamespace(LANG_ENG, ns)));
  }
  return failed.length === 0;
}

function getPluralRules(lang) {
  const htmlLang = HTML_LANG_MAP[lang] || "en";
  let rules = __pluralRulesCache.get(htmlLang);
  if (!rules) {
    rules = new Intl.PluralRules(htmlLang);
    __pluralRulesCache.set(htmlLang, rules);
  }
  return rules;
}

function selectPluralTemplate(entry, count, lang, fallback = "") {
  if (typeof entry === "string") return entry;
  if (!isPlainObject(entry)) return String(fallback || "");
  let category = "other";
  try {
    category = getPluralRules(lang).select(count);
  } catch {
    category = count === 1 ? "one" : "other";
  }
  const resolved = entry[category] ?? entry.other ?? entry.many ?? entry.one;
  return resolved !== undefined && resolved !== null ? String(resolved) : String(fallback || "");
}

function resolveEntry(key, language = currentLang) {
  const targetLang = normalizeLang(language) || currentLang;
  const active = DICT[targetLang];
  if (active && active.has(key)) {
    return { value: active.get(key), lang: targetLang };
  }
  const en = DICT[LANG_ENG];
  if (en && en.has(key)) {
    return { value: en.get(key), lang: LANG_ENG };
  }
  return { value: undefined, lang: targetLang };
}

export function getCurrentLanguage() {
  return currentLang;
}

export function t(key, fallback = "", language = currentLang) {
  const k = String(key || "").trim();
  if (!k) return stabilizeNumericRanges(String(fallback || ""));
  const { value, lang } = resolveEntry(k, language);
  if (typeof value === "string") return stabilizeNumericRanges(value);
  if (isPlainObject(value)) {
    return stabilizeNumericRanges(selectPluralTemplate(value, 0, lang, fallback));
  }
  return stabilizeNumericRanges(String(fallback || ""));
}

registerRuntimeTranslator(t);

export function tFormat(key, params = {}, fallback = "", language = currentLang) {
  let out = t(key, fallback, language);
  const map = isPlainObject(params) ? params : {};
  Object.keys(map).forEach((paramKey) => {
    out = out.replaceAll(`{${paramKey}}`, String(map[paramKey]));
  });
  return stabilizeNumericRanges(out);
}

/**
 * Resolves a pluralized translation using native `Intl.PluralRules` and interpolates `{count}` and `params`.
 * @param {string} key
 * @param {number | string} count
 * @param {Record<string, unknown>} [params]
 * @param {string} [fallback]
 * @param {string} [language]
 * @returns {string}
 */
export function tPlural(key, count, params = {}, fallback = "", language = currentLang) {
  const k = String(key || "").trim();
  const numericCount = Number(count);
  const safeCount = Number.isFinite(numericCount) ? numericCount : 0;
  const { value, lang } = k ? resolveEntry(k, language) : { value: undefined, lang: normalizeLang(language) || currentLang };
  let out = value !== undefined && value !== null
    ? selectPluralTemplate(value, safeCount, lang, fallback)
    : String(fallback || "");

  const map = isPlainObject(params) ? params : {};
  const hasExplicitCount = Object.hasOwn(map, "count") && map.count !== undefined && map.count !== null;
  if (!hasExplicitCount) {
    out = out.replaceAll("{count}", String(safeCount));
  }
  Object.keys(map).forEach((paramKey) => {
    out = out.replaceAll(`{${paramKey}}`, String(map[paramKey]));
  });
  return stabilizeNumericRanges(out);
}

export function applyTokenSubstitutions(text) {
  let out = String(text || "");
  const fit = escapeHtml(String(aiName("fit")));
  const chance = escapeHtml(String(aiName("chance")));
  out = out.replaceAll("{fit}", fit);
  out = out.replaceAll("{chance}", chance);
  const rawCurrency = typeof getPreferredCurrency === "function" ? getPreferredCurrency() : "USD";
  const currency = escapeHtml(String(rawCurrency || "").trim().slice(0, 5));
  out = out.replaceAll("{currency}", currency);
  return stabilizeNumericRanges(out);
}

const ALLOWED_I18N_TAGS = new Set(["b", "strong", "em", "i", "br", "a", "span", "code"]);
const BLOCKED_I18N_TAGS = ["script", "style", "iframe", "object", "embed", "svg", "math", "template", "noscript"];

function isSafeI18nHref(rawUrl) {
  if (typeof rawUrl !== "string") return false;
  const decoded = rawUrl
    .replace(/&#x([0-9a-fA-F]+);?/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/&#([0-9]+);?/g, (_, dec) => String.fromCharCode(parseInt(dec, 10)))
    .replace(/&colon;/gi, ":")
    .replace(/&tab;/gi, "\t")
    .replace(/&newline;/gi, "\n");
  // oxlint-disable-next-line no-control-regex -- intentionally strips ASCII control characters when sanitizing URLs
  const trimmed = decoded.trim().replace(/[\x00-\x1f\x7f]/g, "");
  if (!trimmed || trimmed.startsWith("//")) return false;

  const colonIndex = trimmed.indexOf(":");
  if (colonIndex !== -1) {
    const firstSlash = trimmed.indexOf("/");
    const firstQuestion = trimmed.indexOf("?");
    const firstHash = trimmed.indexOf("#");
    const delimiters = [firstSlash, firstQuestion, firstHash].filter((idx) => idx !== -1);
    const firstDelimiter = delimiters.length ? Math.min(...delimiters) : Infinity;
    if (colonIndex < firstDelimiter || firstDelimiter === Infinity) {
      const scheme = trimmed.slice(0, colonIndex).trim().toLowerCase();
      if (scheme !== "http" && scheme !== "https" && scheme !== "mailto") {
        return false;
      }
    }
  }

  return true;
}

export function sanitizeI18nHtml(rawHtml) {
  if (!rawHtml || typeof rawHtml !== "string") return "";

  let clean = rawHtml;

  while (clean.indexOf("<!--") !== -1) {
    const start = clean.indexOf("<!--");
    const end = clean.indexOf("-->", start + 4);
    if (end === -1) {
      clean = clean.slice(0, start);
      break;
    }
    clean = clean.slice(0, start) + clean.slice(end + 3);
  }

  for (const tag of BLOCKED_I18N_TAGS) {
    const openPattern = "<" + tag;
    const closeTag = "</" + tag + ">";
    while (clean.toLowerCase().indexOf(openPattern) !== -1) {
      const lower = clean.toLowerCase();
      const start = lower.indexOf(openPattern);
      const openTagEnd = clean.indexOf(">", start);
      if (openTagEnd === -1) {
        clean = clean.slice(0, start);
        break;
      }
      if (clean[openTagEnd - 1] === "/") {
        clean = clean.slice(0, start) + clean.slice(openTagEnd + 1);
        continue;
      }
      const closeStart = lower.indexOf(closeTag, openTagEnd);
      if (closeStart !== -1) {
        clean = clean.slice(0, start) + clean.slice(closeStart + closeTag.length);
      } else {
        clean = clean.slice(0, start);
      }
    }
  }

  let openAllowedLinks = 0;
  clean = clean.replace(/<(\/)?([a-zA-Z0-9]+)([^>]*)>/g, (_match, isClosing, rawTagName, attrs) => {
    const tag = rawTagName.toLowerCase();
    if (!ALLOWED_I18N_TAGS.has(tag)) return "";
    if (tag === "br") return "<br>";
    if (tag === "a") {
      if (isClosing) {
        if (openAllowedLinks > 0) {
          openAllowedLinks--;
          return "</a>";
        }
        return "";
      }
      const hrefMatch = attrs.match(/\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i);
      const rawHref = hrefMatch ? (hrefMatch[1] ?? hrefMatch[2] ?? hrefMatch[3] ?? "") : "";
      if (!isSafeI18nHref(rawHref)) return "";
      openAllowedLinks++;
      const isBlank = /\btarget\s*=\s*(?:"_blank"|'_blank'|_blank)/i.test(attrs);
      const targetAttr = isBlank ? ' target="_blank" rel="noopener noreferrer"' : "";
      return `<a href="${escapeHtmlAttr(rawHref.trim())}"${targetAttr}>`;
    }
    if (isClosing) return `</${tag}>`;
    return `<${tag}>`;
  });

  return clean;
}

export { sanitizeI18nHtml as sanitizeHtml };

export function applyTranslations(root = document) {
  const scope = root && typeof root.querySelectorAll === "function" ? root : document;

  scope.querySelectorAll("[data-i18n]").forEach((el) => {
    const key = el.getAttribute("data-i18n");
    const translated = applyTokenSubstitutions(t(key, el.textContent || ""));
    el.textContent = translated;
  });

  scope.querySelectorAll("[data-i18n-html]").forEach((el) => {
    const key = el.getAttribute("data-i18n-html");
    if (!key) return;
    const raw = t(key, "");
    if (!raw) return;
    const translated = applyTokenSubstitutions(raw);
    el.innerHTML = sanitizeI18nHtml(translated);
  });

  scope.querySelectorAll("[data-i18n-placeholder]").forEach((el) => {
    const key = el.getAttribute("data-i18n-placeholder");
    const translated = applyTokenSubstitutions(t(key, el.getAttribute("placeholder") || ""));
    el.setAttribute("placeholder", translated);
  });

  scope.querySelectorAll("[data-i18n-title]").forEach((el) => {
    const key = el.getAttribute("data-i18n-title");
    const translated = applyTokenSubstitutions(t(key, el.getAttribute("title") || ""));
    el.setAttribute("title", translated);
  });

  scope.querySelectorAll("[data-i18n-aria-label]").forEach((el) => {
    const key = el.getAttribute("data-i18n-aria-label");
    const translated = applyTokenSubstitutions(t(key, el.getAttribute("aria-label") || ""));
    el.setAttribute("aria-label", translated);
  });

  scope.querySelectorAll("[data-i18n-label]").forEach((el) => {
    const key = el.getAttribute("data-i18n-label");
    const translated = applyTokenSubstitutions(t(key, el.getAttribute("label") || ""));
    el.setAttribute("label", translated);
  });
}

function hasAllActiveNamespacesLoaded(lang) {
  for (const ns of __activeNamespaces) {
    if (!__namespaceCache.has(`${lang}:${ns}`)) return false;
  }
  return true;
}

export function setLanguage(lang, options = {}) {
  const next = normalizeLang(lang) || LANG_ENG;
  const persist = options.persist !== false;
  const emit = options.emit !== false;
  const changed = next !== currentLang;
  currentLang = next;
  setHtmlLang(next);
  if (persist) writeStoredUiLanguage(next);
  if (__i18nInitialized && !hasAllActiveNamespacesLoaded(next)) {
    void ensureNamespaces(getActiveNamespaces(), next).then((loaded) => {
      if (loaded && currentLang === next) applyTranslations();
    });
  }
  if (changed && emit) {
    window.dispatchEvent(new CustomEvent("languageChanged", { detail: { language: next } }));
  }
  return next;
}

/**
 * Initializes i18n by resolving the user's language and loading only the namespaces needed for the active page.
 * @param {{ page?: string, namespaces?: string[] }} [options]
 * @returns {Promise<string>}
 */
export async function initI18n(options = {}) {
  const { language, source } = resolveUiLanguage();
  setLanguage(language, { persist: source === "url", emit: false });

  const pageFromDom = typeof document !== "undefined" ? document.body?.dataset?.page : "";
  const initialNamespaces = Array.isArray(options?.namespaces)
    ? normalizeNamespacesList(options.namespaces)
    : namespacesForPage(options?.page || pageFromDom || "");

  await ensureNamespaces(initialNamespaces, currentLang);
  __i18nInitialized = true;
  return currentLang;
}

if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
  window.addEventListener("currencyChanged", () => {
    try {
      applyTranslations();
    } catch (error) {
      console.warn("Failed to reapply translations after currency change:", error);
    }
  });
}
