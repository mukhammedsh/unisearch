import { getCurrentLanguage, t } from "./i18n.js";
import { API_BASE } from "./utils.js";
import { normalizeTranslationKey } from "./utils/text.js";
import { loadStaticAdmissionsTranslations, loadStaticTranslations } from "./utils/static-snapshot.js";

const CACHE = {
  byLang: new Map(),
  inFlightByLang: new Map(),
  admissionsByKey: new Map(),
  inFlightAdmissionsByKey: new Map(),
  mergedAdmissionsByLang: new Map(),
};

function normalizeLang(value) {
  const raw = String(value || "").trim().toLowerCase();
  if (raw.startsWith("ru") || raw === "rus") return "rus";
  if (raw.startsWith("kk") || raw.startsWith("kaz")) return "kaz";
  return "eng";
}

function getPack(lang = getCurrentLanguage()) {
  return CACHE.byLang.get(normalizeLang(lang)) || null;
}

function getMergedAdmissions(lang = getCurrentLanguage()) {
  const norm = normalizeLang(lang);
  return CACHE.mergedAdmissionsByLang.get(norm) || null;
}

function mergeInstitutionAdmissions(lang, data) {
  let merged = CACHE.mergedAdmissionsByLang.get(lang);
  if (!merged) {
    merged = {
      admissions_entries: Object.create(null),
      admissions_fields: Object.create(null),
      admissions_summaries: Object.create(null),
    };
    CACHE.mergedAdmissionsByLang.set(lang, merged);
  }
  if (data?.admissions_entries && typeof data.admissions_entries === "object") {
    Object.assign(merged.admissions_entries, data.admissions_entries);
  }
  if (data?.admissions_fields && typeof data.admissions_fields === "object") {
    Object.assign(merged.admissions_fields, data.admissions_fields);
  }
  if (data?.admissions_summaries && typeof data.admissions_summaries === "object") {
    Object.assign(merged.admissions_summaries, data.admissions_summaries);
  }
}

function lookupAdmissionsValue(bucket, key, lang = getCurrentLanguage()) {
  const norm = normalizeLang(lang);
  const merged = getMergedAdmissions(norm)?.[bucket];
  if (merged && typeof merged === "object" && Object.hasOwn(merged, key)) {
    return merged[key];
  }
  const fallback = getPack(norm)?.[bucket];
  if (fallback && typeof fallback === "object" && Object.hasOwn(fallback, key)) {
    return fallback[key];
  }
  return undefined;
}

function getGroup(group, lang = getCurrentLanguage()) {
  const pack = getPack(lang);
  const groups = pack && typeof pack.groups === "object" ? pack.groups : null;
  if (!groups) return null;
  const row = groups[String(group || "").trim()];
  return row && typeof row === "object" ? row : null;
}

// Replacement rules translate a complete standalone label only. Applying them to words inside a longer
// English sentence produced mixed text ("Регистрационный сбор is USD 100"), so any other text is left to
// an exact translation or shown whole in its source language.
const LABEL_RULE_INDEX = new WeakMap();

function labelKey(text) {
  return String(text || "").trim().replace(/\s+/g, " ").toLowerCase();
}

function translateStandaloneLabel(text, rules) {
  if (!Array.isArray(rules) || !rules.length) return "";
  let index = LABEL_RULE_INDEX.get(rules);
  if (!index) {
    index = new Map();
    rules.forEach((rule) => {
      if (Array.isArray(rule) && rule.length >= 2 && String(rule[1]).trim()) index.set(labelKey(rule[0]), String(rule[1]));
    });
    LABEL_RULE_INDEX.set(rules, index);
  }
  const raw = String(text || "").trim();
  const tail = raw.match(/[.:;,]+$/)?.[0] || "";
  const translated = index.get(labelKey(raw.slice(0, raw.length - tail.length)));
  if (!translated) return "";
  const capitalized = /^\p{Lu}/u.test(raw) ? translated.replace(/^\p{Ll}/u, (letter) => letter.toUpperCase()) : translated;
  return `${capitalized}${tail}`;
}

export function humanizeMachineLabel(value, fallback = "") {
  const raw = String(value || fallback || "").trim();
  if (!raw) return String(fallback || "");

  const spaced = raw
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!spaced) return String(fallback || "");

  return spaced.replace(/\b[a-z]/g, (match) => match.toUpperCase());
}

export async function loadUniversityTranslationsForLanguage(language, force = false) {
  const lang = normalizeLang(language);
  if (!force && CACHE.byLang.has(lang)) return CACHE.byLang.get(lang);

  if (!force && CACHE.inFlightByLang.has(lang)) {
    return CACHE.inFlightByLang.get(lang);
  }

  const qs = new URLSearchParams({ lang }).toString();
  const inFlight = loadStaticTranslations(lang)
    .then((staticPayload) => {
      if (staticPayload) return staticPayload;
      return fetch(`${API_BASE}/universities/translations?${qs}`, { cache: "no-cache" }).then((res) => {
        if (!res.ok) throw new Error(`universities/translations http ${res.status}`);
        return res.json();
      });
    })
    .then((payload) => {
      const payloadLang = normalizeLang(payload?.lang || lang);
      const data = payload?.data && typeof payload.data === "object" ? payload.data : {};
      if (payloadLang !== lang || (lang === "kaz" && !Object.keys(data.university_names || {}).length)) {
        throw new Error(`universities/translations returned ${payloadLang} for ${lang}`);
      }
      CACHE.byLang.set(payloadLang, data);
      return data;
    })
    .catch((error) => {
      console.warn(`University translation data for ${lang} is unavailable`, error);
      return null;
    })
    .finally(() => {
      CACHE.inFlightByLang.delete(lang);
    });

  CACHE.inFlightByLang.set(lang, inFlight);
  return inFlight;
}

export async function initUniversityTranslations(force = false) {
  return loadUniversityTranslationsForLanguage(getCurrentLanguage(), force);
}

/**
 * Synchronous check: true when the translation pack for `language` is already cached in memory.
 * @param {string} [language]
 * @returns {boolean}
 */
export function hasLoadedUniversityTranslations(language = getCurrentLanguage()) {
  return CACHE.byLang.has(normalizeLang(language));
}

/**
 * Synchronous check: true when the admissions translation pack for `universityId` and `language` is cached in memory.
 * @param {string} universityId
 * @param {string} [language]
 * @returns {boolean}
 */
export function hasLoadedAdmissionsTranslations(universityId, language = getCurrentLanguage()) {
  const id = String(universityId || "").trim();
  if (!id) return false;
  return CACHE.admissionsByKey.has(`${normalizeLang(language)}:${id}`);
}

/**
 * Lazily load verified ID-indexed admissions translations for one reviewed university and language.
 * Caches by (institution_id, lang) and degrades safely to null on network or server errors.
 * @param {string} universityId
 * @param {string} [language]
 * @param {boolean} [force=false]
 * @returns {Promise<Record<string, unknown> | null>}
 */
export async function loadAdmissionsTranslationsForUniversity(
  universityId,
  language = getCurrentLanguage(),
  force = false,
) {
  const id = String(universityId || "").trim();
  if (!id) return null;
  const lang = normalizeLang(language);
  const key = `${lang}:${id}`;

  if (!force && CACHE.admissionsByKey.has(key)) {
    return CACHE.admissionsByKey.get(key);
  }
  if (!force && CACHE.inFlightAdmissionsByKey.has(key)) {
    return CACHE.inFlightAdmissionsByKey.get(key);
  }

  const qs = new URLSearchParams({ lang }).toString();
  const inFlight = loadStaticAdmissionsTranslations(id, lang)
    .then((staticPayload) => {
      if (staticPayload) return staticPayload;
      return fetch(`${API_BASE}/universities/${encodeURIComponent(id)}/admissions-translations?${qs}`, {
        cache: "no-cache",
      }).then((res) => {
        if (!res.ok) throw new Error(`admissions-translations http ${res.status}`);
        return res.json();
      });
    })
    .then((payload) => {
      const payloadLang = normalizeLang(payload?.lang || lang);
      const data = payload?.data && typeof payload.data === "object" ? payload.data : null;
      if (payloadLang !== lang || !data) {
        throw new Error(`admissions-translations returned ${payloadLang} for ${id}/${lang}`);
      }
      CACHE.admissionsByKey.set(key, data);
      mergeInstitutionAdmissions(payloadLang, data);
      return data;
    })
    .catch((error) => {
      console.warn("Admissions translation data is unavailable for %s (%s)", id, lang, error);
      return null;
    })
    .finally(() => {
      CACHE.inFlightAdmissionsByKey.delete(key);
    });

  CACHE.inFlightAdmissionsByKey.set(key, inFlight);
  return inFlight;
}

/**
 * Lazily load reviewed admissions translations for multiple institutions in parallel.
 * @param {Iterable<string>} universityIds
 * @param {string} [language]
 * @param {boolean} [force=false]
 * @returns {Promise<Array<Record<string, unknown> | null>>}
 */
export async function loadAdmissionsTranslationsForUniversities(
  universityIds,
  language = getCurrentLanguage(),
  force = false,
) {
  const uniqueIds = [...new Set(Array.from(universityIds || [], (id) => String(id || "").trim()).filter(Boolean))];
  if (!uniqueIds.length) return [];
  return Promise.all(uniqueIds.map((id) => loadAdmissionsTranslationsForUniversity(id, language, force)));
}

/**
 * Clear per-university admissions translation caches (intended for unit tests).
 */
export function resetAdmissionsTranslationsCache() {
  CACHE.admissionsByKey.clear();
  CACHE.inFlightAdmissionsByKey.clear();
  CACHE.mergedAdmissionsByLang.clear();
}

export function translateDataValue(group, value, fallback = "") {
  const raw = String(value || "").trim();
  if (!raw) return String(fallback || "");
  if (normalizeLang(getCurrentLanguage()) === "eng") return raw;

  const map = getGroup(group);
  if (!map) return raw;
  return map[normalizeTranslationKey(raw)] || raw;
}

export function translateWord(key, fallback = "") {
  const k = String(key || "").trim();
  if (!k) return String(fallback || "");

  const pack = getPack();
  const words = pack && typeof pack.words === "object" ? pack.words : null;
  const common = pack && typeof pack.common === "object" ? pack.common : null;
  if (words && words[k] != null) return String(words[k]);
  if (common && common[k] != null) return String(common[k]);

  return String(t(k, String(fallback || "")) || String(fallback || ""));
}

export function translateTemplate(key, fallback = "", params = {}) {
  let out = translateWord(key, fallback);
  const map = params && typeof params === "object" ? params : {};
  Object.keys(map).forEach((paramKey) => {
    out = out.replaceAll(`{${paramKey}}`, String(map[paramKey]));
  });
  return out;
}

export function translateUnknownField(fieldLabel, fallback = "") {
  const rawLabel = String(fieldLabel || fallback || "Data").trim() || String(fallback || "Data");
  const label = /[_-]/.test(rawLabel) ? humanizeMachineLabel(rawLabel, rawLabel) : rawLabel;
  return translateTemplate("common.placeholder_unknown", "{field} unknown", { field: label });
}

export function translateUnknownWord(key, fallback = "") {
  return translateUnknownField(translateWord(key, fallback), fallback);
}

export function translateUniversityName(id, fallback = "") {
  const uniId = String(id || "").trim();
  const fallbackText = String(fallback || "");
  if (!uniId) return fallbackText;

  const pack = getPack();
  const map = pack && typeof pack.university_names === "object" ? pack.university_names : null;
  if (map && map[uniId]) return String(map[uniId]);

  const key = `university.name.${uniId}`;
  const localized = String(t(key, "") || "").trim();
  return localized || fallbackText;
}

export function translateUniversityDescription(university, fallback = "") {
  const lang = normalizeLang(getCurrentLanguage());
  const source = String(fallback || university?.description || "").trim();
  if (lang === "eng") return source;

  const uniId = String(university?.id || "").trim();
  if (uniId) {
    const descriptions = getPack(lang)?.university_descriptions;
    const fromPack = String(descriptions?.[uniId] || "").trim();
    if (fromPack) return fromPack;
    const key = `university.description.${uniId}`;
    const localized = String(t(key, "") || "").trim();
    if (localized) return localized;
  }

  return source;
}

export function translateAdmissionText(value, fallback = "") {
  const raw = String(value || "").trim();
  if (!raw) return String(fallback || "");
  if (normalizeLang(getCurrentLanguage()) === "eng") return raw;

  const pack = getPack();
  const exact = pack && typeof pack.admission_exact === "object" ? pack.admission_exact : null;
  if (exact) {
    if (exact[raw]) return String(exact[raw]);
    const normQuotes = raw.replace(/[\u2018\u2019`]/g, "'");
    if (exact[normQuotes]) return String(exact[normQuotes]);
  }

  return translateStandaloneLabel(raw, pack?.admission_replace) || raw;
}

/**
 * Look up a reviewed admissions translation by its stable entity/pointer ID.
 * Falls back to universal single-word replacement labels or the source text.
 * @param {string} id
 * @param {string} [fallback=""]
 * @returns {string}
 */
export function translateAdmissionEntry(id, fallback = "") {
  const raw = String(fallback || "").trim();
  const key = String(id || "").trim();
  if (!key && !raw) return "";
  if (normalizeLang(getCurrentLanguage()) === "eng") return raw;
  if (key) {
    const hit = lookupAdmissionsValue("admissions_entries", key);
    if (hit !== undefined) return String(hit);
  }
  const pack = getPack();
  return raw ? (translateStandaloneLabel(raw, pack?.admission_replace) || raw) : "";
}

/**
 * Look up a localized field label for a reviewed admissions JSON key.
 * @param {string} fieldKey
 * @param {string} [fallback=""]
 * @returns {string}
 */
export function translateAdmissionField(fieldKey, fallback = "") {
  const key = String(fieldKey || "").trim();
  if (!key) return String(fallback || "");
  if (normalizeLang(getCurrentLanguage()) === "eng") return String(fallback || "");
  const hit = lookupAdmissionsValue("admissions_fields", key);
  if (hit !== undefined) return String(hit);
  return String(fallback || "");
}

/**
 * Look up a reviewed admissions section summary by stable entity/pointer ID and section.
 * @param {string} id
 * @param {{ section?: string }} [options]
 * @returns {string}
 */
export function translateAdmissionSummary(id, { section = "" } = {}) {
  const key = String(id || "").trim();
  const sec = String(section || "").trim();
  if (!key || !sec) return "";
  const hit = lookupAdmissionsValue("admissions_summaries", key);
  return hit && typeof hit === "object" ? String(hit[sec] || "") : "";
}

export function translateFundingAwardField(award, field, value) {
  const raw = String(value ?? "").trim();
  if (!raw) return t("university.finance.award_unknown", "Not published");
  const awardId = String(award?.id || "").trim();
  const fieldKey = String(field || "").trim();
  if (!awardId || !fieldKey) return raw;
  const localized = translateAdmissionText(raw, raw);
  return t(`university.finance.award.copy.${awardId}.${fieldKey}`, localized);
}

export function translateTrackLabel(value, fallback = "") {
  const raw = String(value || "").trim();
  if (!raw) return String(fallback || "");
  if (normalizeLang(getCurrentLanguage()) === "eng") return raw;

  const pack = getPack();
  const map = pack && typeof pack.track_labels === "object" ? pack.track_labels : null;
  if (map) {
    const k = normalizeTranslationKey(raw);
    if (map[k]) return String(map[k]);
    if (map[raw]) return String(map[raw]);
  }

  const out = translateAdmissionText(raw, raw);
  return out !== raw ? out : translateStandaloneLabel(raw, pack?.track_label_fallback_replace) || raw;
}

export function translateProgramName(value, fallback = "", { optionId = "", preferBase = false } = {}) {
  const raw = String(value || "").trim();
  const id = String(optionId || "").trim();
  if (!raw && !id) return String(fallback || "");
  if (normalizeLang(getCurrentLanguage()) === "eng") return raw || String(fallback || "");

  if (id) {
    const addr = preferBase ? `${id}#/program_name` : `${id}#/title`;
    const exactHit = lookupAdmissionsValue("admissions_entries", addr);
    if (exactHit !== undefined) return String(exactHit);
    if (!preferBase && !raw.includes("(")) {
      const baseHit = lookupAdmissionsValue("admissions_entries", `${id}#/program_name`);
      if (baseHit !== undefined) return String(baseHit);
    }
    return raw || String(fallback || "");
  }

  const pack = getPack();
  const map = pack && typeof pack.program_names === "object" ? pack.program_names : null;
  if (map) {
    const k = normalizeTranslationKey(raw);
    if (map[k]) return String(map[k]);
    if (map[raw]) return String(map[raw]);
  }

  return raw;
}

export function translateFactSource(value, fallback = "", { sourceId = "" } = {}) {
  const raw = String(value || fallback || "").trim();
  const id = String(sourceId || "").trim();
  if (!raw && !id) return String(fallback || "");
  if (normalizeLang(getCurrentLanguage()) === "eng") return raw || String(fallback || "");

  if (id) {
    const hit = lookupAdmissionsValue("admissions_entries", id);
    return hit !== undefined ? String(hit) : (raw || String(fallback || ""));
  }

  const pack = getPack();
  const map = pack && typeof pack.fact_sources === "object" ? pack.fact_sources : null;
  if (map && map[raw]) return String(map[raw]);

  const exact = pack && typeof pack.admission_exact === "object" ? pack.admission_exact : null;
  if (exact && exact[raw]) return String(exact[raw]);

  const program = translateProgramName(raw);
  if (program !== raw) return program;
  return raw;
}

export function translateFactStatus(value, fallback = "") {
  const raw = String(value || fallback || "").trim().toLowerCase().replace(/[\s-]+/g, "_");
  if (!raw) return String(fallback || "");
  const fallbackLabel = humanizeMachineLabel(raw, raw);
  return typeof t === "function" ? t(`facts.status.${raw}`, fallbackLabel) : fallbackLabel;
}
