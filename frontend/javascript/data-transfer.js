/**
 * Portable local user-data backup (export and import) for UniSearch.
 * Includes profile, saved universities, comparison selections, recent history,
 * per-university program filters, and app preferences. Excludes ephemeral caches.
 */

import { getCurrentLanguage, ensureNamespaces, getActiveNamespaces, applyTranslations, setLanguage } from "./i18n.js";
import {
  clearRecentUniversities,
  COMPARE_ADMISSION_CHOICES_KEY,
  COMPARE_UNIVERSITIES_KEY,
  MAX_COMPARE_UNIVERSITIES,
  MAX_RECENT_UNIVERSITIES,
  normalizeRecentUniversityEntries,
  readIdListStorage,
  readRecentUniversities,
  SAVED_UNIVERSITIES_KEY,
  serializeRecentUniversityEntries,
  writeIdListStorage,
  writeRecentUniversities,
} from "./pages/shared/cache.js";
import { normalizeProgramFilterLevel, normalizeProgramFilterMajor } from "./pages/university/program-filters.js";
import {
  ACCESSIBILITY_SETTING_KEYS,
  GUIDE_READING_SETTING_KEYS,
  SETTINGS_DEFINITIONS,
  SETTING_PREFERRED_CURRENCY,
  getCurrencyDisplayModeSetting,
  getPreferredCurrencySetting,
  readSettingsArray,
  resetSettingsToDefaults,
  writeSettingsArray,
} from "./settings.js";
import { loadProfile, saveProfile, clearProfile, calculateProfileCompletion } from "./utils/persistence.js";
import { normalizeProfileData, isFutureProfile } from "./utils/profile-schema.js";
import { safeDispatchEvent } from "./utils/runtime.js";
import { safeLocalStorage } from "./utils/safe-storage.js";
import { applyTheme, getThemePreference, normalizeThemePreference } from "./utils/theme.js";

export const BACKUP_FORMAT = "unisearch-user-data";
export const BACKUP_VERSION = 1;
const MAX_BACKUP_BYTES = 2 * 1024 * 1024;
const MAX_SAVED_IDS = 300;
const PROGRAM_FILTERS_STORAGE_KEY = "unisearch_program_filters_v1";
const VALID_LANGUAGES = new Set(["eng", "rus", "kaz"]);
const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);

/**
 * @param {unknown} value
 * @returns {value is Record<string, unknown>}
 */
function isPlainObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

/**
 * @param {unknown} list
 * @param {number} limit
 * @returns {string[]}
 */
function sanitizeIdList(list, limit) {
  if (!Array.isArray(list)) return [];
  const seen = new Set();
  /** @type {string[]} */
  const out = [];
  for (const item of list) {
    if (typeof item !== "string") continue;
    const clean = item.trim();
    if (!clean || clean.length > 160 || seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
    if (out.length >= limit) break;
  }
  return out;
}

/**
 * @param {unknown} raw
 * @returns {Record<string, Record<string, string>>}
 */
function sanitizeCompareChoices(raw) {
  if (!isPlainObject(raw)) return {};
  /** @type {Record<string, Record<string, string>>} */
  const out = {};
  const allowedFields = ["studyOptionId", "applicationRouteId", "categoryId", "requirementProfileId", "fundingOptionId", "choiceKey"];
  for (const [id, entry] of Object.entries(raw)) {
    const cleanId = String(id || "").trim();
    if (!cleanId || FORBIDDEN_KEYS.has(cleanId) || !isPlainObject(entry)) continue;
    /** @type {Record<string, string>} */
    const cleanEntry = {};
    for (const field of allowedFields) {
      if (typeof entry[field] === "string" && entry[field].trim()) {
        cleanEntry[field] = entry[field].trim().slice(0, 200);
      }
    }
    if (Object.keys(cleanEntry).length) out[cleanId] = cleanEntry;
  }
  return out;
}

/**
 * @param {unknown} raw
 * @returns {Record<string, { major?: string, level?: string }>}
 */
function sanitizeProgramFilters(raw) {
  if (!isPlainObject(raw)) return {};
  /** @type {Record<string, { major?: string, level?: string }>} */
  const out = {};
  for (const [id, entry] of Object.entries(raw)) {
    const cleanId = String(id || "").trim();
    if (!cleanId || FORBIDDEN_KEYS.has(cleanId) || !isPlainObject(entry)) continue;
    /** @type {{ major?: string, level?: string }} */
    const clean = {};
    if (Object.hasOwn(entry, "major")) {
      const major = normalizeProgramFilterMajor(entry.major);
      if (major) clean.major = major;
    }
    if (Object.hasOwn(entry, "level")) {
      const level = normalizeProgramFilterLevel(entry.level);
      if (level) clean.level = level;
    }
    if (Object.keys(clean).length) out[cleanId] = clean;
  }
  return out;
}

/**
 * @param {unknown} rawSettings
 * @returns {Array<{ key: string, value: unknown }> | null}
 */
function normalizeBackupSettings(rawSettings) {
  if (Array.isArray(rawSettings)) {
    const validKeys = new Set(SETTINGS_DEFINITIONS.map((def) => def.key));
    return rawSettings
      .filter((row) => isPlainObject(row) && validKeys.has(String(row.key || "").trim()))
      .map((row) => ({ key: String(row.key).trim(), value: row.value }));
  }
  if (isPlainObject(rawSettings)) {
    const validKeys = new Set(SETTINGS_DEFINITIONS.map((def) => def.key));
    return Object.entries(rawSettings)
      .filter(([key]) => validKeys.has(key))
      .map(([key, value]) => ({ key, value }));
  }
  return null;
}

/**
 * @param {unknown} profile
 * @returns {boolean}
 */
function hasProfileContent(profile) {
  if (!isPlainObject(profile)) return false;
  const stats = calculateProfileCompletion(profile);
  if (stats && Number(stats.completed || 0) > 0) return true;
  if (isPlainObject(profile.selectedAdmissionChoices) && Object.keys(profile.selectedAdmissionChoices).length > 0) return true;
  if (Array.isArray(profile.languageEvidence) && profile.languageEvidence.length > 0) return true;
  if (Array.isArray(profile.institutionalEvidence) && profile.institutionalEvidence.length > 0) return true;
  return false;
}

/**
 * Capture current local user data as a versioned backup object.
 * @returns {{
 *   app: string,
 *   format: string,
 *   version: number,
 *   exportedAt: string,
 *   data: Record<string, unknown>,
 * }}
 */
export function buildUserDataBackup() {
  const profile = loadProfile();
  const savedUniversities = readIdListStorage(SAVED_UNIVERSITIES_KEY);
  const compareUniversities = readIdListStorage(COMPARE_UNIVERSITIES_KEY).slice(0, MAX_COMPARE_UNIVERSITIES);
  const compareAdmissionChoices = sanitizeCompareChoices(safeLocalStorage.getJson(COMPARE_ADMISSION_CHOICES_KEY, {}));
  const recentUniversities = serializeRecentUniversityEntries(readRecentUniversities());
  const programFilters = sanitizeProgramFilters(safeLocalStorage.getJson(PROGRAM_FILTERS_STORAGE_KEY, {}));
  const settings = readSettingsArray().map(({ key, value }) => ({ key, value }));
  const theme = getThemePreference();
  const language = getCurrentLanguage();

  return {
    app: "UniSearch",
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    exportedAt: new Date().toISOString(),
    data: {
      profile: hasProfileContent(profile) ? profile : null,
      savedUniversities,
      compareUniversities,
      compareAdmissionChoices,
      recentUniversities,
      programFilters,
      settings,
      theme,
      language,
    },
  };
}

/**
 * Serialize current user data to pretty-printed JSON.
 * @returns {string}
 */
export function serializeUserDataBackup() {
  return `${JSON.stringify(buildUserDataBackup(), null, 2)}\n`;
}

/**
 * Parse and strictly validate a UniSearch backup JSON string.
 * @param {string} rawText
 * @returns {{
 *   ok: true,
 *   backup: {
 *     version: number,
 *     exportedAt: string,
 *     data: {
 *       profile: ReturnType<typeof normalizeProfileData> | null,
 *       hasProfileField: boolean,
 *       savedUniversities: string[] | null,
 *       compareUniversities: string[] | null,
 *       compareAdmissionChoices: Record<string, Record<string, string>> | null,
 *       recentUniversities: Array<string | { id: string, visitedAt: number }> | null,
 *       programFilters: Record<string, { major?: string, level?: string }> | null,
 *       settings: Array<{ key: string, value: unknown }> | null,
 *       theme: "light" | "dark" | "system" | null,
 *       language: "eng" | "rus" | "kaz" | null,
 *     },
 *   },
 *   summary: {
 *     exportedAt: string,
 *     hasProfile: boolean,
 *     savedCount: number,
 *     compareCount: number,
 *     recentCount: number,
 *     hasSettings: boolean,
 *   },
 * } | { ok: false, errorCode: "too_large" | "invalid_json" | "invalid_format" | "unsupported_version" }}
 */
export function parseUserDataBackup(rawText) {
  if (typeof rawText !== "string" || !rawText.trim()) {
    return { ok: false, errorCode: "invalid_json" };
  }
  if (rawText.length > MAX_BACKUP_BYTES) {
    return { ok: false, errorCode: "too_large" };
  }

  /** @type {unknown} */
  let parsed;
  try {
    parsed = JSON.parse(rawText);
  } catch (error) {
    if (error instanceof SyntaxError) return { ok: false, errorCode: "invalid_json" };
    throw error;
  }

  if (!isPlainObject(parsed) || parsed.format !== BACKUP_FORMAT || !isPlainObject(parsed.data)) {
    return { ok: false, errorCode: "invalid_format" };
  }

  const version = Number(parsed.version);
  if (!Number.isInteger(version) || version < 1) {
    return { ok: false, errorCode: "invalid_format" };
  }
  if (version > BACKUP_VERSION) {
    return { ok: false, errorCode: "unsupported_version" };
  }

  const rawData = parsed.data;
  if (rawData.profile && isFutureProfile(rawData.profile)) {
    return { ok: false, errorCode: "unsupported_version" };
  }

  const hasProfileField = Object.hasOwn(rawData, "profile");
  const normalizedProfile = isPlainObject(rawData.profile) ? normalizeProfileData(rawData.profile) : null;
  const profilePresent = Boolean(normalizedProfile && hasProfileContent(normalizedProfile));

  const savedUniversities = Object.hasOwn(rawData, "savedUniversities")
    ? sanitizeIdList(rawData.savedUniversities, MAX_SAVED_IDS)
    : null;
  const compareUniversities = Object.hasOwn(rawData, "compareUniversities")
    ? sanitizeIdList(rawData.compareUniversities, MAX_COMPARE_UNIVERSITIES)
    : null;
  const compareAdmissionChoices = Object.hasOwn(rawData, "compareAdmissionChoices")
    ? sanitizeCompareChoices(rawData.compareAdmissionChoices)
    : null;
  const recentUniversities = Object.hasOwn(rawData, "recentUniversities")
    ? serializeRecentUniversityEntries(normalizeRecentUniversityEntries(rawData.recentUniversities, MAX_RECENT_UNIVERSITIES))
    : null;
  const programFilters = Object.hasOwn(rawData, "programFilters")
    ? sanitizeProgramFilters(rawData.programFilters)
    : null;
  const settings = Object.hasOwn(rawData, "settings")
    ? normalizeBackupSettings(rawData.settings)
    : null;
  const theme = typeof rawData.theme === "string" && rawData.theme.trim()
    ? normalizeThemePreference(rawData.theme)
    : null;
  const rawLang = typeof rawData.language === "string" ? rawData.language.trim().toLowerCase() : "";
  const language = VALID_LANGUAGES.has(rawLang) ? /** @type {"eng" | "rus" | "kaz"} */ (rawLang) : null;
  const exportedAt = typeof parsed.exportedAt === "string" ? parsed.exportedAt.trim() : "";

  return {
    ok: true,
    backup: {
      version,
      exportedAt,
      data: {
        profile: profilePresent ? normalizedProfile : null,
        hasProfileField,
        savedUniversities,
        compareUniversities,
        compareAdmissionChoices,
        recentUniversities,
        programFilters,
        settings,
        theme,
        language,
      },
    },
    summary: {
      exportedAt,
      hasProfile: profilePresent,
      savedCount: savedUniversities ? savedUniversities.length : 0,
      compareCount: compareUniversities ? compareUniversities.length : 0,
      recentCount: recentUniversities ? recentUniversities.length : 0,
      hasSettings: Boolean(settings?.length || theme || language),
    },
  };
}

/**
 * Apply a validated backup object to local storage and emit UI synchronization events.
 * @param {Extract<ReturnType<typeof parseUserDataBackup>, { ok: true }>["backup"]} backup
 * @returns {Promise<boolean>}
 */
export async function applyUserDataBackup(backup) {
  if (!backup || !isPlainObject(backup.data)) return false;
  const {
    profile,
    hasProfileField,
    savedUniversities,
    compareUniversities,
    compareAdmissionChoices,
    recentUniversities,
    programFilters,
    settings,
    theme,
    language,
  } = backup.data;

  if (hasProfileField) {
    if (profile) saveProfile(profile);
    else clearProfile();
  }
  if (savedUniversities !== null) {
    writeIdListStorage(SAVED_UNIVERSITIES_KEY, savedUniversities);
  }
  if (compareUniversities !== null) {
    writeIdListStorage(COMPARE_UNIVERSITIES_KEY, compareUniversities);
  }
  if (compareAdmissionChoices !== null) {
    safeLocalStorage.setJson(COMPARE_ADMISSION_CHOICES_KEY, compareAdmissionChoices);
  }
  if (recentUniversities !== null) {
    writeRecentUniversities(recentUniversities);
  }
  if (programFilters !== null) {
    safeLocalStorage.setJson(PROGRAM_FILTERS_STORAGE_KEY, programFilters);
  }
  if (settings !== null) {
    const importedKeys = new Set(settings.map(({ key }) => key));
    const optionalKeys = new Set([...ACCESSIBILITY_SETTING_KEYS, ...GUIDE_READING_SETTING_KEYS]);
    const retainedPreferences = readSettingsArray().filter(({ key }) =>
      optionalKeys.has(key) && !importedKeys.has(key)
    );
    const saved = writeSettingsArray([...settings, ...retainedPreferences]);
    const preferredCurrency = getPreferredCurrencySetting();
    const displayMode = getCurrencyDisplayModeSetting();
    safeLocalStorage.set("unisearch_preferred_currency", preferredCurrency);
    safeDispatchEvent("settingsChanged", { settings: saved, key: "import", value: saved });
    safeDispatchEvent("currencyChanged", {
      key: SETTING_PREFERRED_CURRENCY,
      currency: preferredCurrency,
      preferredCurrency,
      mode: displayMode,
      displayMode,
    });
  }
  if (theme) {
    applyTheme(theme, { persist: true });
  }
  if (language && language !== getCurrentLanguage()) {
    await ensureNamespaces(getActiveNamespaces(), language);
    setLanguage(language, { persist: true, emit: true });
    applyTranslations();
  }
  safeDispatchEvent("unisearch:data-imported", { version: backup.version });
  return true;
}

/**
 * Erase all user-owned data stored in this browser (profile, saved/compare/recent lists,
 * saved program filters, settings, and theme) while keeping the current interface language.
 */
export function clearAllDeviceData() {
  clearProfile();
  writeIdListStorage(SAVED_UNIVERSITIES_KEY, []);
  writeIdListStorage(COMPARE_UNIVERSITIES_KEY, []);
  safeLocalStorage.remove(COMPARE_ADMISSION_CHOICES_KEY);
  clearRecentUniversities();
  safeLocalStorage.remove(PROGRAM_FILTERS_STORAGE_KEY);
  resetSettingsToDefaults();
  applyTheme("system", { persist: true });
  safeDispatchEvent("unisearch:data-cleared", { scope: "all" });
}

/**
 * Trigger a browser download of the current user data backup JSON file.
 * @returns {string} The generated filename.
 */
export function downloadUserDataBackup() {
  const dateStamp = new Date().toISOString().slice(0, 10);
  const filename = `unisearch-backup-${dateStamp}.json`;
  const payload = serializeUserDataBackup();
  const blob = new Blob([payload], { type: "application/json;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.rel = "noopener";
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  return filename;
}
