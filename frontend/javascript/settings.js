import { CURRENCY_OPTIONS } from "./data/currency-options.js";
import { COUNTRY_CURRENCY, TIME_ZONE_COUNTRY } from "./data/region-currency.js";
import { APP_EVENTS, emitAppEvent } from "./utils/app-events.js";
import { safeLocalStorage } from "./utils/safe-storage.js";

export const SETTINGS_CACHE_KEY = "unisearch_settings_cache_v1";
export const SETTING_STORE_RECENT_UNIVERSITIES = "disable_recent_universities";
export const SETTING_OPEN_UNIVERSITIES_NEW_TAB = "open_universities_new_tab";
export const SETTING_PREFERRED_COVER = "preferred_university_cover";
export const SETTING_PREFERRED_CURRENCY = "preferred_currency";
export const SETTING_CURRENCY_DISPLAY = "currency_display_mode";
export const SETTING_REDUCED_MOTION = "reduced_motion";
export const SETTING_MORE_CONTRAST = "more_contrast";
export const SETTING_UNDERLINE_LINKS = "underline_links";
export const SETTING_GUIDE_TEXT_SIZE = "guide_text_size";
export const SETTING_GUIDE_ARTICLE_WIDTH = "guide_article_width";
export const GUIDE_READING_SETTING_KEYS = [SETTING_GUIDE_TEXT_SIZE, SETTING_GUIDE_ARTICLE_WIDTH];
const LEGACY_GUIDE_READING_KEYS = new Map([
  [SETTING_GUIDE_TEXT_SIZE, "unisearch_guide_textSize"],
  [SETTING_GUIDE_ARTICLE_WIDTH, "unisearch_guide_articleWidth"],
]);
export const ACCESSIBILITY_SETTING_KEYS = [
  SETTING_REDUCED_MOTION,
  SETTING_MORE_CONTRAST,
  SETTING_UNDERLINE_LINKS,
];
const DEFAULT_COVER_PRIORITY = Object.freeze(["photo", "map", "video"]);

export const SETTINGS_DEFINITIONS = [
  {
    key: SETTING_GUIDE_TEXT_SIZE,
    type: "select",
    defaultValue: "standard",
    options: ["small", "standard", "large"],
  },
  {
    key: SETTING_GUIDE_ARTICLE_WIDTH,
    type: "select",
    defaultValue: "standard",
    options: ["standard", "wide"],
  },
  {
    key: SETTING_REDUCED_MOTION,
    type: "select",
    defaultValue: "system",
    options: ["system", "normal", "reduce"],
  },
  {
    key: SETTING_MORE_CONTRAST,
    type: "select",
    defaultValue: "system",
    options: ["system", "normal", "more"],
  },
  {
    key: SETTING_UNDERLINE_LINKS,
    type: "bool",
    defaultValue: false,
  },
  {
    key: SETTING_STORE_RECENT_UNIVERSITIES,
    type: "bool",
    defaultValue: false,
    titleKey: "settings.option.store_recent.title",
    descriptionKey: "settings.option.store_recent.desc",
  },
  {
    key: SETTING_OPEN_UNIVERSITIES_NEW_TAB,
    type: "bool",
    defaultValue: false,
    titleKey: "settings.option.open_universities_new_tab.title",
    descriptionKey: "settings.option.open_universities_new_tab.desc",
  },
  {
    key: SETTING_PREFERRED_COVER,
    type: "order",
    get defaultValue() { return [...DEFAULT_COVER_PRIORITY]; },
    titleKey: "settings.option.preferred_cover.title",
    descriptionKey: "settings.option.preferred_cover.desc",
    items: [...DEFAULT_COVER_PRIORITY],
  },
  {
    key: SETTING_PREFERRED_CURRENCY,
    type: "select",
    // Until the reader chooses, prices follow the currency of the country this device is set to (see regionDefaultCurrency).
    get defaultValue() { return regionDefaultCurrency(); },
    titleKey: "settings.option.preferred_currency.title",
    descriptionKey: "settings.option.preferred_currency.desc",
    options: CURRENCY_OPTIONS,
  },
  {
    key: SETTING_CURRENCY_DISPLAY,
    type: "select",
    // Default to one clean preferred-currency price everywhere; card tooltips and university finance details keep the original currency accessible.
    defaultValue: "preferred",
    titleKey: "settings.option.currency_display.title",
    descriptionKey: "settings.option.currency_display.desc",
    options: [
      { value: "preferred", labelKey: "currency.display.preferred", label: "In preferred currency" },
      { value: "original", labelKey: "currency.display.original", label: "In original currency" },
      { value: "both", labelKey: "currency.display.both", label: "Both (preferred + original)" },
    ],
  },
];

const SETTINGS_DEFINITIONS_MAP = new Map(SETTINGS_DEFINITIONS.map((d) => [d.key, d]));

function normalizeSettingValue(definition, value) {
  if (definition?.type === "bool") return value === true;
  if (definition?.type === "order") {
    const allowed = Array.isArray(definition.items) ? definition.items : [];
    const allowedSet = new Set(allowed);
    const input = Array.isArray(value) ? value : (typeof value === "string" && value.trim() ? [value] : []);
    const out = [];
    const seen = new Set();
    for (const raw of input) {
      const key = String(raw ?? "").trim();
      if (!allowedSet.has(key) || seen.has(key)) continue;
      seen.add(key);
      out.push(key);
    }
    for (const fallback of allowed) {
      if (!seen.has(fallback)) out.push(fallback);
    }
    return out;
  }
  if (definition?.type === "select") {
    const val = String(value ?? "").trim();
    if (Array.isArray(definition.options)) {
      const match = definition.options.some((opt) => (typeof opt === "object" ? opt.value : opt) === val);
      if (match) return val;
    }
    return definition.defaultValue;
  }
  return value;
}

function getRawSettingsMap() {
  const parsed = safeLocalStorage.getJson(SETTINGS_CACHE_KEY, []);
  const rawRows = Array.isArray(parsed) ? parsed : [];
  const byKey = new Map();
  rawRows.forEach((row) => {
    const key = String(row?.key || "").trim();
    if (!key) return;
    byKey.set(key, row?.value);
  });
  for (const [key, legacyKey] of LEGACY_GUIDE_READING_KEYS) {
    if (byKey.has(key)) continue;
    const legacyValue = safeLocalStorage.get(legacyKey);
    if (legacyValue) byKey.set(key, legacyValue);
  }
  return byKey;
}

export function readSettingsArray() {
  const byKey = getRawSettingsMap();
  return SETTINGS_DEFINITIONS.map((definition) => ({
    key: definition.key,
    type: definition.type,
    value: byKey.has(definition.key)
      ? normalizeSettingValue(definition, byKey.get(definition.key))
      : definition.defaultValue,
  }));
}

export function writeSettingsArray(settings) {
  const input = Array.isArray(settings) ? settings : [];
  const byKey = new Map(input.map((row) => [String(row?.key || "").trim(), row?.value]));
  const normalized = SETTINGS_DEFINITIONS.map((definition) => ({
    key: definition.key,
    type: definition.type,
    value: byKey.has(definition.key)
      ? normalizeSettingValue(definition, byKey.get(definition.key))
      : definition.defaultValue,
  }));
  if (!safeLocalStorage.setJson(SETTINGS_CACHE_KEY, normalized)) return readSettingsArray();
  for (const legacyKey of LEGACY_GUIDE_READING_KEYS.values()) safeLocalStorage.remove(legacyKey);
  return normalized;
}

/**
 * The default currency for a device: the currency of the country its time zone belongs to, else the country in its
 * browser language (en-GB, ar-SA), else US dollars. Only currencies with an exchange rate are used. The time zone leads
 * because many browsers keep an "en-US" language wherever they are.
 * @param {{timeZone?: string, languages?: string[], supported?: Set<string>}} signals
 * @returns {string} An ISO 4217 code.
 */
export function detectRegionCurrency({ timeZone = "", languages = [], supported = new Set() } = {}) {
  const fromCountry = (country) => {
    const code = COUNTRY_CURRENCY[String(country || "").toUpperCase()];
    return code && supported.has(code) ? code : "";
  };
  const languageCountries = languages.map((tag) => {
    try {
      return new Intl.Locale(tag).region || "";
    } catch (error) {
      if (error instanceof RangeError) return "";
      throw error;
    }
  });
  for (const country of [TIME_ZONE_COUNTRY[timeZone], ...languageCountries]) {
    const code = fromCountry(country);
    if (code) return code;
  }
  return "USD";
}

let regionCurrency = "";
function regionDefaultCurrency() {
  if (regionCurrency) return regionCurrency;
  const definition = SETTINGS_DEFINITIONS.find((item) => item.key === SETTING_PREFERRED_CURRENCY);
  const supported = new Set(definition.options.map((option) => option.value));
  const timeZone = typeof Intl?.DateTimeFormat === "function" ? Intl.DateTimeFormat().resolvedOptions().timeZone || "" : "";
  const languages = typeof navigator === "object" ? [...(navigator.languages || []), navigator.language].filter(Boolean) : [];
  regionCurrency = detectRegionCurrency({ timeZone, languages, supported });
  return regionCurrency;
}

export function getSettingValue(key) {
  const definition = SETTINGS_DEFINITIONS_MAP.get(key);
  if (!definition) return undefined;
  const rawMap = getRawSettingsMap();
  if (rawMap.has(key)) {
    return normalizeSettingValue(definition, rawMap.get(key));
  }
  return definition.defaultValue;
}

export function setSettingValue(key, value) {
  const definition = SETTINGS_DEFINITIONS_MAP.get(key);
  const next = readSettingsArray().map((row) => (
    row.key === key
      ? { ...row, value: normalizeSettingValue(definition, value) }
      : row
  ));
  const saved = writeSettingsArray(next);
  emitAppEvent(APP_EVENTS.settingsChanged, { settings: saved, key, value });
  if (key === SETTING_PREFERRED_CURRENCY || key === SETTING_CURRENCY_DISPLAY) {
    emitCurrencySettingsChanged(key);
  }
  return saved;
}

export function shouldStoreRecentUniversities() {
  return getSettingValue(SETTING_STORE_RECENT_UNIVERSITIES) !== true;
}

export function resetAccessibilitySettings() {
  const settings = readSettingsArray().filter((row) => !ACCESSIBILITY_SETTING_KEYS.includes(row.key));
  const saved = writeSettingsArray(settings);
  emitAppEvent(APP_EVENTS.settingsChanged, { settings: saved, key: "accessibility_reset" });
}

export function shouldOpenUniversitiesInNewTab() {
  return getSettingValue(SETTING_OPEN_UNIVERSITIES_NEW_TAB) === true;
}

export function getPreferredCoverPriority() {
  const val = getSettingValue(SETTING_PREFERRED_COVER);
  return Array.isArray(val) && val.length ? [...val] : [...DEFAULT_COVER_PRIORITY];
}

export function getPreferredCoverSetting() {
  return getPreferredCoverPriority()[0] || "photo";
}

export function getPreferredCurrencySetting() {
  return getSettingValue(SETTING_PREFERRED_CURRENCY) || "USD";
}

export function getCurrencyDisplayModeSetting() {
  return getSettingValue(SETTING_CURRENCY_DISPLAY) || "preferred";
}

/** Announces the effective currency preferences after a settings write. */
export function emitCurrencySettingsChanged(key = SETTING_PREFERRED_CURRENCY) {
  const preferredCurrency = getPreferredCurrencySetting();
  const displayMode = getCurrencyDisplayModeSetting();
  emitAppEvent(APP_EVENTS.currencyChanged, {
    key,
    value: key === SETTING_CURRENCY_DISPLAY ? displayMode : preferredCurrency,
    currency: preferredCurrency,
    preferredCurrency,
    mode: displayMode,
    displayMode,
  });
}

export function resetSettingsToDefaults() {
  safeLocalStorage.remove(SETTINGS_CACHE_KEY);
  safeLocalStorage.remove("unisearch_preferred_currency");
  safeLocalStorage.remove("unisearch_guide_visited_v1");
  for (const legacyKey of LEGACY_GUIDE_READING_KEYS.values()) safeLocalStorage.remove(legacyKey);
  const defaults = writeSettingsArray([]);
  emitAppEvent(APP_EVENTS.settingsChanged, { settings: defaults, key: "reset", value: defaults });
  emitCurrencySettingsChanged();
  return defaults;
}
