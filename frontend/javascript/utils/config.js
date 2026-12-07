// @ts-check
import { API_BASE } from "./runtime.js";
import { formatPlural } from "./format.js";
import { getUiLanguageForApi, normalizeUiLanguageForApi } from "./locale.js";
import { createSafeStorage } from "./safe-storage.js";
import { loadStaticConfig } from "./static-snapshot.js";
import { t } from "../i18n.js";
import {
  DEFAULT_EXAM_CONFIG,
  EXAM_KEY_ALIASES,
  EXAM_LABELS_I18N,
  EXAM_LABEL_OVERRIDES,
  EXAM_VALUE_LABELS,
} from "../data/exam-labels.js";

/**
 * @typedef {"eng" | "rus" | "kaz"} UiLocaleCode
 * @typedef {"locations" | "exams-config" | "languages-config"} StaticConfigName
 * @typedef {{ value: number, short_label: string }} ExamLevelBand
 * @typedef {{
 *   subject_count_min?: number,
 *   subject_count_max?: number,
 *   best_of?: number,
 *   grades?: string[],
 *   grade_points?: Record<string, number>,
 *   total_strategy?: string,
 * }} ExamGradeScheme
 * @typedef {{
 *   fixed_components?: string[],
 *   total_strategy?: string,
 *   parent_score_label?: string,
 *   best_of?: number,
 * }} ExamBreakdownScheme
 * @typedef {{
 *   label?: string,
 *   labels?: Partial<Record<UiLocaleCode, string>>,
 *   hidden?: boolean,
 *   input_mode?: string,
 *   min?: number,
 *   max?: number,
 *   type?: string,
 *   step?: number,
 *   breakdown_scheme?: ExamBreakdownScheme,
 *   grade_scheme?: ExamGradeScheme,
 *   level_scheme?: { bands?: ExamLevelBand[] },
 * }} ExamConfigEntry
 * @typedef {{
 *   id?: string,
 *   exam?: string,
 *   score?: number | string | null,
 *   raw_value?: string,
 *   rawValue?: string,
 *   display_value?: string,
 *   displayValue?: string,
 *   scale?: number | string,
 *   gpaScale?: number | string,
 *   details?: {
 *     components?: ExamScoreEntry[],
 *     extra_scores?: ExamScoreEntry[],
 *   } | null,
 * }} ExamScoreEntry
 * @typedef {{
 *   locale?: string,
 *   lang?: string,
 *   uiLang?: string,
 *   langCode?: string,
 *   context?: string,
 *   includeLevelPrefix?: boolean,
 *   includeScale?: boolean,
 *   scale?: number | string,
 *   gpaScale?: number | string,
 * }} ExamFormatOptions
 * @typedef {{ added: string, required: string, level: string, total: string, points: string[] }} ExamValueWordPack
 * @typedef {{ id?: string, label?: string, min?: number, max?: number, step?: number }} LangExamRow
 * @typedef {{ language_exams?: Record<string, LangExamRow[]>, [key: string]: unknown }} LangConfigData
 * @typedef {{ min?: number | string, max?: number | string, step?: number | string }} NumericLimits
 */

export const MAJOR_OPTIONS = [
  "Computer Science",
  "Engineering",
  "Business",
  "Medicine",
  "Natural Sciences",
  "Economics",
  "Physics",
  "Mathematics",
  "Law",
  "Social Sciences",
  "Architecture",
  "Psychology",
  "Humanities",
  "Design",
  "Life Sciences",
  "Education",
  "Agriculture",
];

/** @type {Record<string, NumericLimits>} */
export const FALLBACK_LANG_LIMITS = {
  IELTS: { min: 0, max: 9, step: 0.5 },
  TOEFL: { min: 0, max: 120, step: 1 },
  Duolingo: { min: 10, max: 160, step: 1 },
  DET: { min: 10, max: 160, step: 1 },
  Cambridge: { min: 80, max: 230, step: 1 },
  Cambridge_C1_Advanced: { min: 142, max: 210, step: 1 },
  Cambridge_C2_Proficiency: { min: 162, max: 230, step: 1 },
  PTE: { min: 10, max: 90, step: 1 },
};

/** @returns {Record<string, ExamConfigEntry>} */
function cloneDefaultExamConfig() {
  return structuredClone(DEFAULT_EXAM_CONFIG);
}

/** @type {Record<string, ExamConfigEntry>} */
export const EXAM_CONFIG = cloneDefaultExamConfig();
/** @type {LangConfigData} */
export const LANG_CONFIG = {};
/** @type {Record<string, string[]>} */
export const CITY_OPTIONS_BY_COUNTRY = {};

/** @type {Promise<Record<string, ExamConfigEntry>> | null} */
let examConfigPromise = null;
/** @type {Promise<LangConfigData> | null} */
let langConfigPromise = null;
/** @type {Promise<Record<string, string[]>> | null} */
let cityDbPromise = null;

const configCacheStorage = createSafeStorage("local");
const CONFIG_CACHE_PREFIX = "unisearch_config_cache_v2";
const CONFIG_CACHE_TTL_MS = 6 * 60 * 60 * 1000;

/**
 * @param {string} key
 * @returns {string}
 */
function configCacheKey(key) {
  return `${CONFIG_CACHE_PREFIX}:${key}`;
}

/**
 * @param {string} key
 * @param {{ allowStale?: boolean }} [options]
 * @returns {unknown}
 */
function readConfigCache(key, options = {}) {
  const record = /** @type {{ savedAt?: unknown, data?: unknown } | null} */ (
    configCacheStorage.getJson(configCacheKey(key), null)
  );
  if (!record || typeof record !== "object") return null;
  const savedAt = Number(record.savedAt || 0);
  if (!options.allowStale && (!savedAt || Date.now() - savedAt > CONFIG_CACHE_TTL_MS)) {
    return null;
  }
  return record.data ?? null;
}

/**
 * @param {string} key
 * @param {unknown} data
 */
function writeConfigCache(key, data) {
  configCacheStorage.setJson(configCacheKey(key), {
    savedAt: Date.now(),
    data,
  });
}

/**
 * @param {string} key
 * @param {string} url
 * @param {StaticConfigName | ""} [staticName]
 * @returns {Promise<unknown>}
 */
async function fetchJsonWithConfigCache(key, url, staticName = "") {
  if (staticName) {
    const staticData = await loadStaticConfig(staticName).catch(() => null);
    if (staticData) return staticData;
  }
  const cached = readConfigCache(key);
  if (cached) return cached;

  try {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`HTTP error! status: ${response.status}`);
    const data = await response.json();
    writeConfigCache(key, data);
    return data;
  } catch (error) {
    const stale = readConfigCache(key, { allowStale: true });
    if (stale) return stale;
    throw error;
  }
}

/**
 * Exam id reduced to uppercase letters and digits, so "TOEFL_iBT" and "toefl ibt" compare equal.
 * @param {unknown} value
 * @returns {string}
 */
export function canonicalExamKey(value) {
  return String(value || "").trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
}

/**
 * @param {string} [value]
 * @returns {UiLocaleCode}
 */
function examConfigLocale(value = "") {
  return normalizeUiLanguageForApi(value) || getUiLanguageForApi();
}

/**
 * The loaded config key for an uppercase exam id, matched exactly first and then by canonical form.
 * @param {string} id
 * @returns {string}
 */
function findExamConfigKey(id) {
  if (EXAM_CONFIG[id]) return id;
  const canon = canonicalExamKey(id);
  return Object.keys(EXAM_CONFIG).find((key) => canonicalExamKey(key) === canon) || "";
}

/**
 * @param {unknown} examId
 * @returns {string}
 */
export function canonicalizeExamId(examId) {
  const raw = String(examId || "").trim().toUpperCase();
  if (!raw) return "";

  for (const candidate of [raw, ...(EXAM_KEY_ALIASES[raw] || [])]) {
    const key = findExamConfigKey(candidate);
    if (key) return key;
  }
  return raw;
}

/**
 * @param {unknown} examId
 * @returns {ExamConfigEntry | null}
 */
export function getExamConfig(examId) {
  const raw = String(examId || "").trim();
  if (!raw) return null;
  const id = canonicalizeExamId(raw);
  return EXAM_CONFIG[id] || EXAM_CONFIG[raw] || EXAM_CONFIG[raw.toUpperCase()] || null;
}

/**
 * @param {unknown} examId
 * @returns {string}
 */
export function getExamInputMode(examId) {
  const config = getExamConfig(examId);
  const raw = String(config?.input_mode || "").trim().toLowerCase();
  if (raw) return raw;
  if (String(config?.type || "").trim().toLowerCase() === "bool") return "flag";
  return "number";
}

/**
 * @param {unknown} examId
 * @returns {ExamLevelBand[]}
 */
export function getExamLevelBands(examId) {
  const bands = getExamConfig(examId)?.level_scheme?.bands;
  return Array.isArray(bands) ? bands : [];
}

/**
 * @param {unknown} examId
 * @param {unknown} value
 * @returns {string}
 */
export function getExamBandShortLabel(examId, value) {
  const numericValue = Number(value);
  if (!Number.isFinite(numericValue)) return "";
  const match = getExamLevelBands(examId).find((row) => Number(row?.value) === numericValue);
  return String(match?.short_label || "").trim();
}

export async function ensureExamConfig() {
  if (!examConfigPromise) {
    examConfigPromise = (async () => {
      try {
        const raw = /** @type {{ exams?: Record<string, ExamConfigEntry> } | Record<string, ExamConfigEntry> | null} */ (
          await fetchJsonWithConfigCache("exams_v3", `${API_BASE}/exams/config`, "exams-config")
        );
        const loaded = raw && typeof raw === "object" && "exams" in raw && raw.exams ? raw.exams : raw;
        Object.keys(EXAM_CONFIG).forEach((k) => delete EXAM_CONFIG[k]);
        if (loaded && typeof loaded === "object") Object.assign(EXAM_CONFIG, loaded);
        window.dispatchEvent(new Event("examConfigLoaded"));
      } catch (error) {
        console.error("Error loading exam config:", error);
        Object.keys(EXAM_CONFIG).forEach((k) => delete EXAM_CONFIG[k]);
        Object.assign(EXAM_CONFIG, cloneDefaultExamConfig());
      }
      return EXAM_CONFIG;
    })();
  }
  return examConfigPromise;
}

export async function ensureLanguageConfig() {
  if (!langConfigPromise) {
    langConfigPromise = (async () => {
      try {
        const loadedLang = await fetchJsonWithConfigCache("languages", `${API_BASE}/languages/config`, "languages-config");
        Object.keys(LANG_CONFIG).forEach((k) => delete LANG_CONFIG[k]);
        if (loadedLang && typeof loadedLang === "object") Object.assign(LANG_CONFIG, loadedLang);
        window.dispatchEvent(new Event("languageConfigLoaded"));
      } catch (error) {
        console.error("Error loading language config:", error);
        Object.keys(LANG_CONFIG).forEach((k) => delete LANG_CONFIG[k]);
      }
      return LANG_CONFIG;
    })();
  }
  return langConfigPromise;
}

export async function ensureCityDatabase() {
  if (!cityDbPromise) {
    cityDbPromise = (async () => {
      try {
        const loadedCities = await fetchJsonWithConfigCache("locations", `${API_BASE}/locations`, "locations");
        Object.keys(CITY_OPTIONS_BY_COUNTRY).forEach((k) => delete CITY_OPTIONS_BY_COUNTRY[k]);
        if (loadedCities && typeof loadedCities === "object") Object.assign(CITY_OPTIONS_BY_COUNTRY, loadedCities);
        window.dispatchEvent(new Event("citiesLoaded"));
      } catch (error) {
        console.error("Error loading cities:", error);
      }
      return CITY_OPTIONS_BY_COUNTRY;
    })();
  }
  return cityDbPromise;
}

/**
 * Letter grade of a single-subject exam whose grade points are known ("A*" for A_LEVEL_MATHEMATICS 6).
 * @param {string} examId
 * @param {unknown} score
 * @returns {string}
 */
function singleSubjectGradeLabel(examId, score) {
  const scheme = getExamConfig(examId)?.grade_scheme;
  const points = scheme?.grade_points;
  if (!points || typeof points !== "object") return "";
  return Object.entries(points).find(([, value]) => Number(value) === Number(score))?.[0] || "";
}

/**
 * "A*A*A" for a "best N grades" total (A-Level): the applicant's own grades, not the internal points sum.
 * Empty when any component has no letter grade or the grades do not add up to the stored total.
 * @param {ExamBreakdownScheme} scheme
 * @param {ExamScoreEntry[]} components
 * @param {number} total
 * @returns {string}
 */
function bestOfGradesLabel(scheme, components, total) {
  if (String(scheme?.total_strategy || "").trim().toLowerCase() !== "best_of_sum") return "";
  const count = Number(scheme?.best_of);
  if (!Number.isInteger(count) || count < 1 || components.length < count) return "";
  const graded = components.map((item) => ({
    score: Number(item?.score),
    grade: singleSubjectGradeLabel(String(item?.exam || item?.id || "").trim(), item?.score),
  }));
  if (graded.some((item) => !Number.isFinite(item.score) || !item.grade)) return "";
  const best = graded.sort((a, b) => b.score - a.score).slice(0, count);
  if (best.reduce((sum, item) => sum + item.score, 0) !== Number(total)) return "";
  return best.map((item) => item.grade).join("");
}

/**
 * @param {string} examId
 * @param {ExamScoreEntry | null} entry
 * @param {ExamValueWordPack} words
 * @param {ExamFormatOptions} [options]
 * @returns {string}
 */
function formatCompositeExamValue(examId, entry, words, options = {}) {
  if (!entry || typeof entry !== "object") return "";
  const scheme = getExamConfig(examId)?.breakdown_scheme;
  if (!scheme || typeof scheme !== "object") return "";

  const components = Array.isArray(entry?.details?.components) ? entry.details.components : [];
  const extraScores = Array.isArray(entry?.details?.extra_scores) ? entry.details.extra_scores : [];
  if (!components.length && !extraScores.length) return "";

  const totalStrategy = String(scheme?.total_strategy || "").trim().toLowerCase();
  const totalLabelRaw = String(scheme?.parent_score_label || "").trim();
  const totalLabel = /^(total|overall)$/i.test(totalLabelRaw)
    ? (words.total || "Total")
    : (totalLabelRaw || words.total || "Total");
  /** @type {string[]} */
  const parts = [];
  // A section name repeats its test ("SAT: Math") only where the test is not named right before it.
  const parentName = getExamDisplayName(examId, options);
  /** @param {string} childExam */
  const sectionName = (childExam) => {
    const name = getExamDisplayName(childExam, options);
    return parentName && name.startsWith(`${parentName}: `) ? name.slice(parentName.length + 2) : name;
  };

  [...components, ...extraScores].forEach((item) => {
    if (!item || typeof item !== "object") return;
    const childExam = String(item.exam || item.id || "").trim();
    if (!childExam) return;
    const value = formatExamValue(childExam, item, { ...options, includeLevelPrefix: false });
    if (!value) return;
    parts.push(`${sectionName(childExam)} ${value}`);
  });

  // The total leads (an entered overall score, or a summed one such as SAT 1310), with its sections in brackets.
  const total = Number(entry?.score);
  if (!Number.isFinite(total)) return parts.join(", ");
  const grades = bestOfGradesLabel(scheme, components, total);
  const totalText = grades || (totalStrategy === "use_parent_score" ? `${totalLabel} ${entry.score}` : String(entry.score));
  return parts.length ? `${totalText} (${parts.join(", ")})` : totalText;
}

/**
 * @param {string} examId
 * @param {ExamScoreEntry | number | string | null | undefined} valueOrEntry
 * @param {ExamFormatOptions} [options]
 * @returns {string}
 */
export function formatExamValue(examId, valueOrEntry, options = {}) {
  const locale = examConfigLocale(options?.locale || options?.lang || "");
  const words = EXAM_VALUE_LABELS[locale] || EXAM_VALUE_LABELS.eng;
  const entry = valueOrEntry && typeof valueOrEntry === "object" && !Array.isArray(valueOrEntry) ? valueOrEntry : null;
  const rawValue = String(entry?.display_value || entry?.displayValue || entry?.raw_value || entry?.rawValue || "").trim();
  const score = entry ? entry?.score : valueOrEntry;
  const mode = getExamInputMode(examId);
  const normalizedId = canonicalizeExamId(examId);

  if (mode === "subject_breakdown") {
    const composite = formatCompositeExamValue(examId, entry, words, options);
    if (composite) return composite;
  }
  if (mode === "flag") return options?.context === "requirement" ? words.required
    : Number(score) === 1 ? words.added : t("profile.exam_not_recorded", "Not recorded", locale);
  if (rawValue) return rawValue;
  if (score == null || String(score).trim() === "") return "";
  if (mode === "grade_combo" && Number.isFinite(Number(score))) {
    const scheme = getExamConfig(examId)?.grade_scheme;
    const isSingleSubject = Number(scheme?.subject_count_min) === 1 && Number(scheme?.subject_count_max) === 1 && Number(scheme?.best_of) === 1;
    if (isSingleSubject && scheme?.grade_points && typeof scheme.grade_points === "object") {
      const inverted = Object.entries(scheme.grade_points).find(([, pts]) => Number(pts) === Number(score));
      if (inverted?.[0]) return String(inverted[0]);
    }
    if (Number(score) <= 1) return options?.context === "requirement" ? words.required : words.added;
  }

  if (mode === "band_select") {
    const band = getExamBandShortLabel(examId, score);
    if (band) return options?.includeLevelPrefix === false ? band : `${words.level} ${band}`;
  }

  if (normalizedId === "GPA" && Number.isFinite(Number(score))) {
    const s = Number(score);
    const valStr = String(Number(s.toFixed(2)));
    if (options?.includeScale === false) return valStr;
    const isScale5 = Number(options?.scale) === 5 || Number(options?.gpaScale) === 5 || Number(entry?.scale) === 5 || Number(entry?.gpaScale) === 5 || s > 4.0;
    const scale = isScale5 ? "5.0" : "4.0";
    return `${valStr} (/${scale})`;
  }

  const canonId = canonicalExamKey(normalizedId);
  const needsPointsSuffix = ["ALEVELCERT", "APTOTAL", "IBDIPLOMA", "NUETTOTAL", "NUET", "HKDSEWEIGHTEDTOTAL"].includes(canonId);
  if (needsPointsSuffix && Number.isFinite(Number(score)) && Number(score) > 0) {
    return `${score} ${formatPlural(score, words.points, locale)}`;
  }

  return String(score ?? "").trim();
}

/**
 * @param {string} examId
 * @param {string} [locale]
 * @returns {string}
 */
function localizedExamLabel(examId, locale = "") {
  const lang = normalizeUiLanguageForApi(locale) || getUiLanguageForApi();
  const pack = EXAM_LABELS_I18N[lang] || EXAM_LABELS_I18N.eng;
  const fallbackPack = EXAM_LABELS_I18N.eng;
  const candidates = [
    canonicalExamKey(examId),
    canonicalExamKey(canonicalizeExamId(examId)),
    canonicalExamKey(String(examId || "").toUpperCase()),
  ].filter(Boolean);

  for (const key of candidates) {
    if (pack[key]) return pack[key];
  }
  for (const key of candidates) {
    if (fallbackPack[key]) return fallbackPack[key];
  }
  return "";
}

/**
 * @param {string} examId
 * @returns {string}
 */
function humanizeExamId(examId) {
  return String(examId || "").trim()
    .replaceAll("_", " ")
    .replace(/\bIbt\b/g, "iBT")
    .replace(/\bNuet\b/g, "NUET")
    .replace(/\bDsh\b/g, "DSH")
    .replace(/\bTdn\b/g, "TDN")
    .replace(/\bJlpt\b/g, "JLPT")
    .replace(/\bTopik\b/g, "TOPIK")
    .replace(/\bHsk\b/g, "HSK")
    .replace(/\bTcf\b/g, "TCF")
    .replace(/\bDelf\b/g, "DELF")
    .replace(/\bDalf\b/g, "DALF");
}

/**
 * @param {string} examId
 * @param {string} [langCode]
 * @returns {string}
 */
function getLangExamLabel(examId, langCode = "") {
  const targetId = String(examId || "").trim();
  if (!targetId) return "";

  const groups = LANG_CONFIG.language_exams;
  if (!groups || typeof groups !== "object") return "";
  const code = String(langCode || "").trim().toLowerCase();
  if (code && Array.isArray(groups[code])) {
    const found = groups[code].find((row) => String(row?.id || "").trim() === targetId);
    if (found?.label) return String(found.label);
  }
  for (const items of Object.values(groups)) {
    if (!Array.isArray(items)) continue;
    const found = items.find((row) => String(row?.id || "").trim() === targetId);
    if (found?.label) return String(found.label);
  }
  return "";
}

/**
 * @param {string} examId
 * @param {ExamFormatOptions} [options]
 * @returns {string}
 */
export function getExamDisplayName(examId, options = {}) {
  const raw = String(examId || "").trim();
  if (!raw) return "";
  const id = canonicalizeExamId(raw);
  const uiLocale = String(options?.locale || options?.lang || options?.uiLang || "").trim();
  const config = getExamConfig(id || raw);
  const cfgLabels = config?.labels && typeof config.labels === "object" ? config.labels : null;
  const localeKey = examConfigLocale(uiLocale);

  const localized = localizedExamLabel(id || raw, uiLocale);
  if (localized) return localized;
  if (cfgLabels?.[localeKey]) return String(cfgLabels[localeKey]).trim();
  if (config?.label) return String(config.label).trim();

  const langLabel = getLangExamLabel(raw, options.langCode || "");
  if (langLabel) return langLabel;

  return EXAM_LABEL_OVERRIDES[id] || EXAM_LABEL_OVERRIDES[raw] || EXAM_LABEL_OVERRIDES[raw.toUpperCase()] || humanizeExamId(raw);
}

/**
 * @param {string} examId
 * @param {LangConfigData} [langConfig]
 * @returns {NumericLimits | null}
 */
export function getLangExamLimits(examId, langConfig = LANG_CONFIG) {
  const exams = langConfig?.language_exams;
  if (!exams) return null;
  for (const locale of Object.keys(exams)) {
    const rows = exams[locale];
    if (!Array.isArray(rows)) continue;
    const found = rows.find((row) => row?.id === examId);
    if (found) return { min: found.min, max: found.max, step: found.step };
  }
  return null;
}

/**
 * @param {unknown} value
 * @param {NumericLimits | null | undefined} limits
 * @returns {number | null}
 */
export function clampNumberToLimits(value, limits) {
  const amount = Number(value);
  if (!Number.isFinite(amount)) return null;
  if (!limits) return amount;

  let out = amount;
  const min = Number(limits.min);
  const max = Number(limits.max);
  const step = Number(limits.step);

  if (Number.isFinite(min)) out = Math.max(min, out);
  if (Number.isFinite(max)) out = Math.min(max, out);
  if (Number.isFinite(step) && step > 0) {
    const base = Number.isFinite(min) ? min : 0;
    out = base + Math.round((out - base) / step) * step;
    if (Number.isFinite(min)) out = Math.max(min, out);
    if (Number.isFinite(max)) out = Math.min(max, out);
    out = Math.round(out * 1000) / 1000;
  }
  return out;
}
