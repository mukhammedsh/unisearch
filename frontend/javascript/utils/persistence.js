// @ts-check
import { isReviewedAdmissionsId } from "./admissions-membership.js";
import {
  FALLBACK_LANG_LIMITS,
  canonicalizeExamId,
  clampNumberToLimits,
  getExamConfig,
  getLangExamLimits,
} from "./config.js";
import { getUiLanguageForApi } from "./locale.js";
import { clamp } from "./runtime.js";
import { safeLocalStorage } from "./safe-storage.js";
import { convert, formatMoney } from "../currency.js";

/**
 * @typedef {Record<string, unknown>} PlainObject
 * @typedef {{
 *   kind: string,
 *   language: string,
 *   country?: string,
 *   qualification_level?: string,
 *   started_on?: string,
 *   completed_on?: string,
 *   status?: string,
 *   entirely_in_language?: boolean,
 * }} LanguageEvidenceEntry
 * @typedef {{
 *   university_id: string,
 *   kind: string,
 *   program_id?: string,
 *   status?: string,
 *   units?: number,
 *   major_units?: number,
 *   completed_major_subjects?: number,
 *   expected_completion_on?: string,
 *   metric?: string,
 *   value?: number,
 *   scale?: number,
 *   as_of_term?: string,
 *   credential_id?: string,
 *   score_percent?: number,
 *   completed_on?: string,
 * }} InstitutionalEvidenceEntry
 * @typedef {{
 *   studyOptionId?: string,
 *   applicationRouteId?: string,
 *   studyLevel?: string,
 *   applicantRoute?: string,
 *   intendedEntryCycle?: string,
 *   feeStatusContext?: string,
 *   programId?: string,
 *   programName?: string,
 *   categoryId?: string,
 *   requirementProfileId?: string,
 *   fundingOptionId?: string,
 *   choiceKey?: string,
 *   [key: string]: unknown,
 * }} AdmissionChoiceSelection
 * @typedef {{
 *   id: string,
 *   exam: string,
 *   score?: number,
 *   raw_value?: string,
 *   display_value?: string,
 *   details?: PlainObject,
 *   taken_on?: string,
 *   [key: string]: unknown,
 * }} NormalizedExamEntry
 * @typedef {{
 *   code: string,
 *   kind: string,
 *   level?: number,
 *   exam?: string,
 *   score?: number,
 *   raw_value?: string,
 *   display_value?: string,
 *   details?: PlainObject,
 *   taken_on?: string,
 *   [key: string]: unknown,
 * }} NormalizedLanguageEntry
 * @typedef {{
 *   _v: number,
 *   budget: unknown,
 *   budgetCurrency: string,
 *   gpa: number | string,
 *   gpaScale: 4 | 5,
 *   exams: NormalizedExamEntry[],
 *   languages: NormalizedLanguageEntry[],
 *   major: string,
 *   interests: string,
 *   studyMode: string,
 *   studyLevel: string,
 *   selectedAdmissionChoices: Record<string, AdmissionChoiceSelection>,
 *   admissionChoiceResetNotices: string[],
 *   languageEvidence: LanguageEvidenceEntry[],
 *   institutionalEvidence: InstitutionalEvidenceEntry[],
 *   [key: string]: unknown,
 * }} NormalizedProfile
 * @typedef {{
 *   studyMode: string,
 *   locale: "eng" | "rus" | "kaz",
 *   budget?: number,
 *   gpa?: number,
 *   gpa_scale?: 4 | 5,
 *   major?: string,
 *   interests?: string,
 *   exams?: NormalizedExamEntry[],
 *   languages?: NormalizedLanguageEntry[],
 *   language_evidence?: LanguageEvidenceEntry[],
 *   institutional_evidence?: InstitutionalEvidenceEntry[],
 *   selectedAdmissionChoices?: Record<string, AdmissionChoiceSelection>,
 *   study_level?: string,
 * }} ApiProfilePayload
 * @typedef {Record<string, unknown>} FiltersState
 */

const PROFILE_STORAGE_KEY = "unisearch_profile";
const FILTERS_KEY = "unisearch_filters";

/** @type {NormalizedProfile | null} */
let profileMemoryFallback = null;
let profileMemoryUnpersisted = false;
/** @type {FiltersState} */
let filtersMemoryFallback = {};

export const PROFILE_VERSION = 2;

// Removed applicant inputs. Saved profiles may still carry them: they are stripped on load and never sent to the API.
const REMOVED_PROFILE_KEYS = [
  // Funding type is a catalog filter, not a profile answer.
  "fundingType",
  "funding_type",
  "citizenship",
  "citizenships",
  "familyIncomeAmount",
  "familyIncomeCurrency",
  "currentResidenceCountry",
  "current_residence_country",
  "currentResidenceOther",
  "current_residence_other",
  "countryOfEducation",
  "country_of_education",
  "countryOfEducationOther",
  "country_of_education_other",
  "educationCredential",
  "education_credential",
  "educationCredentialOther",
  "education_credential_other",
  "applicantRoute",
  "applicant_route",
  // Entry cycle and fee status are chosen per university (selectedAdmissionChoices), not in the general profile.
  "intendedEntryCycle",
  "intended_entry_cycle",
  "feeStatusContext",
  "fee_status_context",
];

const PROFILE_DEFAULTS = {
  _v: PROFILE_VERSION,
  budget: "",
  budgetCurrency: "USD",
  languageEvidence: [],
  institutionalEvidence: [],
  gpa: "",
  gpaScale: 4,
  exams: [],
  languages: [],
  major: "",
  interests: "",
  studyMode: "Any",
  studyLevel: "Any",
  selectedAdmissionChoices: {},
};

/**
 * @param {PlainObject | null | undefined} selection
 */
export function extractAdmissionSelectionTargetFields(selection) {
  return {
    programId: String(selection?.programId || selection?.program_id || "").trim(),
    programName: String(selection?.programName || selection?.program_name || "").trim(),
    categoryId: String(selection?.categoryId || selection?.category_id || "").trim(),
    requirementProfileId: String(selection?.requirementProfileId || selection?.requirement_profile_id || "").trim(),
    fundingOptionId: String(selection?.fundingOptionId || selection?.funding_option_id || "").trim(),
  };
}

/**
 * @param {PlainObject | null | undefined} row
 * @returns {{ rawValue: string, displayValue: string, details: PlainObject | null }}
 */
function readRawScoreMetadata(row) {
  const rawValue = String(row?.raw_value || row?.rawValue || "").trim();
  const displayValue = String(row?.display_value || row?.displayValue || "").trim();
  /** @type {PlainObject | null} */
  let details = null;
  if (row?.details && typeof row.details === "object" && !Array.isArray(row.details)) {
    try {
      details = /** @type {PlainObject} */ (structuredClone(row.details));
    } catch {
      details = null;
    }
  }
  return { rawValue, displayValue, details };
}

/**
 * @template {PlainObject} TBase
 * @param {TBase} base
 * @param {{ score: number | null, rawValue: string, displayValue: string, details: PlainObject | null, takenOn: string }} meta
 * @returns {TBase & { score?: number, raw_value?: string, display_value?: string, details?: PlainObject, taken_on?: string }}
 */
function buildNormalizedScoreEntry(base, { score, rawValue, displayValue, details, takenOn }) {
  /** @type {TBase & { score?: number, raw_value?: string, display_value?: string, details?: PlainObject, taken_on?: string }} */
  const next = { ...base };
  if (score !== null) next.score = score;
  if (rawValue) next.raw_value = rawValue;
  if (displayValue) next.display_value = displayValue;
  if (details) next.details = details;
  if (takenOn) next.taken_on = takenOn;
  return next;
}

/**
 * @param {number} value
 * @param {number} min
 * @param {number} step
 * @returns {number}
 */
function roundToStep(value, min, step) {
  const base = Number.isFinite(min) ? min : 0;
  const out = base + Math.round((value - base) / step) * step;
  return Math.round(out * 1000) / 1000;
}

/**
 * @param {unknown} score
 * @param {{ min?: number, max?: number, step?: number } | null | undefined} config
 * @returns {number | null}
 */
function clampWithConfig(score, config) {
  if (score === "" || score === null || score === undefined) return null;
  const raw = typeof score === "string" ? score.trim() : score;
  if (raw === "") return null;
  let value = Number(raw);
  if (!Number.isFinite(value)) return null;
  const min = Number.isFinite(Number(config?.min)) ? Number(config?.min) : -Infinity;
  const max = Number.isFinite(Number(config?.max)) ? Number(config?.max) : Infinity;
  const step = Number.isFinite(Number(config?.step)) ? Number(config?.step) : null;
  value = clamp(value, min, max);
  if (step && step > 0) value = roundToStep(value, min, step);
  return clamp(value, min, max);
}

/**
 * @param {unknown} examId
 * @returns {string}
 */
function canonicalProfileExamKey(examId) {
  return String(examId || "").trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
}

/**
 * @param {unknown} value
 * @param {boolean} [allowFuture]
 * @returns {string}
 */
function normalizeEvidenceDate(value, allowFuture = false) {
  const text = String(value || "").trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return "";
  const date = new Date(`${text}T00:00:00Z`);
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== text) return "";
  return allowFuture || text <= new Date().toISOString().slice(0, 10) ? text : "";
}

/**
 * @param {unknown} rows
 * @returns {LanguageEvidenceEntry[]}
 */
function normalizeLanguageEvidence(rows) {
  if (!Array.isArray(rows)) return [];
  /** @type {LanguageEvidenceEntry[]} */
  const out = [];
  for (const item of rows.slice(0, 10)) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const row = /** @type {PlainObject} */ (item);
    const kind = String(row.kind || "").trim();
    const language = String(row.language || "").trim().toLowerCase();
    if (!["primary_language", "education", "employment"].includes(kind)
      || !/^[a-z]{2,3}(?:-[a-z0-9]{2,8})*$/i.test(language)) continue;
    /** @type {LanguageEvidenceEntry} */
    const next = { kind, language };
    const country = String(row.country || "").trim().slice(0, 80);
    const qualification = String(row.qualification_level || "").trim();
    const startedOn = normalizeEvidenceDate(row.started_on);
    const completedOn = normalizeEvidenceDate(row.completed_on);
    if (startedOn && completedOn && startedOn > completedOn) continue;
    const rawStatus = typeof row.status === "string" ? row.status : "";
    const status = ["completed", "in_progress", "unknown"].includes(rawStatus) ? rawStatus : "unknown";
    if (country) next.country = country;
    if (["secondary", "bachelor", "master", "doctorate", "professional", "other"].includes(qualification)) next.qualification_level = qualification;
    if (startedOn) next.started_on = startedOn;
    if (completedOn) next.completed_on = completedOn;
    next.status = status;
    if (typeof row.entirely_in_language === "boolean") next.entirely_in_language = row.entirely_in_language;
    out.push(next);
  }
  return out;
}

/**
 * @param {unknown} rows
 * @returns {InstitutionalEvidenceEntry[]}
 */
function normalizeInstitutionalEvidence(rows) {
  if (!Array.isArray(rows)) return [];
  const institutions = new Set(["mit-usa-cambridge"]);
  /** @type {readonly ["units" | "major_units" | "completed_major_subjects", number][]} */
  const enrollmentLimits = [["units", 10000], ["major_units", 10000], ["completed_major_subjects", 1000]];
  /** @type {InstitutionalEvidenceEntry[]} */
  const out = [];
  for (const item of rows.slice(0, 20)) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const row = /** @type {PlainObject} */ (item);
    const universityId = typeof row.university_id === "string" ? row.university_id : "";
    if (!institutions.has(universityId)) continue;
    const kind = String(row.kind || "").trim();
    /** @type {InstitutionalEvidenceEntry} */
    const next = { university_id: universityId, kind };
    const programId = String(row.program_id || "").trim().slice(0, 128);
    if (programId) next.program_id = programId;
    if (kind === "enrollment") {
      const rawStatus = typeof row.status === "string" ? row.status : "";
      next.status = ["enrolled", "on_leave", "completed", "not_enrolled", "unknown"].includes(rawStatus) ? rawStatus : "unknown";
      for (const [field, maximum] of enrollmentLimits) {
        const rawValue = row[field];
        const value = Number(rawValue);
        if (rawValue !== null && rawValue !== undefined && String(rawValue).trim() !== ""
          && typeof rawValue !== "boolean" && Number.isInteger(value) && value >= 0 && value <= maximum) next[field] = value;
      }
      const expected = normalizeEvidenceDate(row.expected_completion_on, true);
      if (expected) next.expected_completion_on = expected;
      out.push(next);
      continue;
    }
    if (kind === "gpa") {
      const metric = String(row.metric || "");
      const value = Number(row.value);
      const scale = Number(row.scale);
      if (!["overall", "technical"].includes(metric)
        || row.value === null || row.value === undefined || String(row.value).trim() === ""
        || row.scale === null || row.scale === undefined || String(row.scale).trim() === ""
        || typeof row.value === "boolean" || typeof row.scale === "boolean"
        || !Number.isFinite(value) || !Number.isFinite(scale) || value < 0 || value > 5 || scale < 1 || scale > 5 || value > scale) continue;
      next.metric = metric;
      next.value = value;
      next.scale = scale;
      const term = String(row.as_of_term || "").trim().slice(0, 40);
      if (term) next.as_of_term = term;
      out.push(next);
      continue;
    }
    if (kind === "credential") {
      const credential = String(row.credential_id || "").trim().slice(0, 128);
      if (!credential) continue;
      next.credential_id = credential;
      const rawStatus = typeof row.status === "string" ? row.status : "";
      next.status = ["completed", "in_progress", "not_completed", "unknown"].includes(rawStatus) ? rawStatus : "unknown";
      const scorePercent = Number(row.score_percent);
      if (row.score_percent !== undefined && row.score_percent !== null && typeof row.score_percent !== "boolean"
        && String(row.score_percent).trim() !== "" && Number.isFinite(scorePercent) && scorePercent >= 0 && scorePercent <= 100) next.score_percent = scorePercent;
      const completed = normalizeEvidenceDate(row.completed_on);
      if (completed) next.completed_on = completed;
      out.push(next);
    }
  }
  return out;
}

/**
 * @param {unknown} rawSelection
 * @returns {AdmissionChoiceSelection | null}
 */
function normalizeAdmissionChoiceSelection(rawSelection) {
  if (!rawSelection || typeof rawSelection !== "object" || Array.isArray(rawSelection)) return null;
  const selection = /** @type {PlainObject} */ (rawSelection);
  const choiceKey = String(selection.choiceKey || selection.choice_key || "").trim();
  const studyOptionId = String(selection.studyOptionId || selection.study_option_id || "").trim();
  const applicationRouteId = String(selection.applicationRouteId || selection.application_route_id || "").trim();
  const legacyProgramId = String(selection.programId || selection.program_id || selection.programName || selection.program_name || "").trim();
  if (!choiceKey && !studyOptionId && !applicationRouteId && !legacyProgramId) return null;

  const knownChoiceKeys = new Set([
    "programId", "program_id",
    "studyOptionId", "study_option_id", "applicationRouteId", "application_route_id",
    "studyLevel", "study_level", "applicantRoute", "applicant_route",
    "intendedEntryCycle", "intended_entry_cycle", "feeStatusContext", "fee_status_context",
    "programName", "program_name",
    "categoryId", "category_id",
    "requirementProfileId", "requirement_profile_id",
    "fundingOptionId", "funding_option_id",
    "choiceKey", "choice_key",
  ]);
  /** @type {PlainObject} */
  const extraChoiceKeys = {};
  for (const [k, v] of Object.entries(selection)) {
    if (!knownChoiceKeys.has(k)) {
      extraChoiceKeys[k] = v;
    }
  }
  const studyLevelValue = selection.studyLevel ?? selection.study_level;
  const studyLevel = studyLevelValue === "" ? "" : (typeof studyLevelValue === "string" && ["preparation", "undergraduate", "masters", "doctoral", "professional", "residency", "non_degree"].includes(studyLevelValue)) ? studyLevelValue : undefined;
  const applicantRouteValue = selection.applicantRoute ?? selection.applicant_route;
  const applicantRoute = applicantRouteValue === "" ? "" : (typeof applicantRouteValue === "string" && ["first_year", "transfer", "graduate"].includes(applicantRouteValue)) ? applicantRouteValue : undefined;
  const cycleValue = selection.intendedEntryCycle ?? selection.intended_entry_cycle;
  const intendedEntryCycle = typeof cycleValue === "string" ? cycleValue.trim().slice(0, 40) : undefined;
  const feeStatusValue = selection.feeStatusContext ?? selection.fee_status_context;
  const feeStatusContext = typeof feeStatusValue === "string" && ["unknown", "self_reported_home_domestic", "self_reported_international_overseas", "other"].includes(feeStatusValue)
    ? feeStatusValue
    : undefined;

  return {
    ...extraChoiceKeys,
    ...(studyOptionId ? { studyOptionId: studyOptionId.slice(0, 128) } : {}),
    ...(applicationRouteId ? { applicationRouteId: applicationRouteId.slice(0, 256) } : {}),
    ...(studyLevel !== undefined ? { studyLevel } : {}),
    ...(applicantRoute !== undefined ? { applicantRoute } : {}),
    ...(intendedEntryCycle !== undefined ? { intendedEntryCycle } : {}),
    ...(feeStatusContext !== undefined ? { feeStatusContext } : {}),
    ...extractAdmissionSelectionTargetFields(selection),
    choiceKey,
  };
}

/**
 * The identity normalization keeps unique per profile: one exam per canonical id and date.
 * Survives `normalizeProfileData`, which rebuilds the exam objects.
 * @param {{ id?: string, exam?: string, taken_on?: string }} row
 * @returns {string}
 */
export function profileExamIdentity(row) {
  const normalizedId = canonicalizeExamId(String(row?.id || row?.exam || "").trim());
  return `${canonicalProfileExamKey(normalizedId)}::${normalizeEvidenceDate(row?.taken_on)}`;
}

/**
 * @param {unknown} rawInput
 * @returns {boolean}
 */
export function isFutureProfile(rawInput) {
  if (!rawInput || typeof rawInput !== "object" || Array.isArray(rawInput)) return false;
  const raw = /** @type {PlainObject} */ (rawInput);
  const v = Number(raw._v);
  return Number.isFinite(v) && v > PROFILE_VERSION;
}

/**
 * @param {unknown} rawInput
 * @returns {boolean}
 */
export function isLegacyProfile(rawInput) {
  if (!rawInput || typeof rawInput !== "object" || Array.isArray(rawInput)) return false;
  const raw = /** @type {PlainObject} */ (rawInput);
  const v = Number(raw._v);
  // Future version must NEVER be treated as legacy!
  if (Number.isFinite(v) && v > PROFILE_VERSION) return false;
  // Missing version or version < PROFILE_VERSION is legacy
  if (!Number.isFinite(v) || v < PROFILE_VERSION) return true;
  // Version is exactly PROFILE_VERSION: check if any legacy aliases remain
  // "name" is a removed nickname field: old profiles containing it need one-time migration.
  if (
    "name" in raw
    || "budget_currency" in raw
    || "gpa_scale" in raw
    || "gpa_raw" in raw
    || "user_gpa_scale" in raw
    || "study_level" in raw
    || "selected_admission_choices" in raw
    || REMOVED_PROFILE_KEYS.some((key) => key in raw)
  ) {
    return true;
  }
  if (Array.isArray(raw.exams)) {
    for (const item of raw.exams) {
      if (item && typeof item === "object" && !Array.isArray(item)) {
        const e = /** @type {PlainObject} */ (item);
        if ("rawValue" in e || "displayValue" in e || !e.id || !e.exam || e.id !== e.exam) {
          return true;
        }
      }
    }
  }
  if (Array.isArray(raw.languages)) {
    for (const item of raw.languages) {
      if (item && typeof item === "object" && !Array.isArray(item)) {
        const l = /** @type {PlainObject} */ (item);
        if ("lang" in l || "examId" in l || "rawValue" in l || "displayValue" in l) {
          return true;
        }
      }
    }
  }
  if (raw.selectedAdmissionChoices && typeof raw.selectedAdmissionChoices === "object" && !Array.isArray(raw.selectedAdmissionChoices)) {
    for (const choice of Object.values(raw.selectedAdmissionChoices)) {
      if (choice && typeof choice === "object" && !Array.isArray(choice)) {
        if (
          "choice_key" in choice
          || "program_id" in choice
          || "program_name" in choice
          || "category_id" in choice
          || "requirement_profile_id" in choice
          || "funding_option_id" in choice
        ) {
          return true;
        }
      }
    }
  }
  const choices = raw.selectedAdmissionChoices && typeof raw.selectedAdmissionChoices === "object" && !Array.isArray(raw.selectedAdmissionChoices)
    ? raw.selectedAdmissionChoices
    : raw.selected_admission_choices;
  if (choices && typeof choices === "object" && !Array.isArray(choices)) {
    for (const [institutionId, choice] of Object.entries(choices)) {
      if (isReviewedAdmissionsId(institutionId)
        && (isLegacyAdmissionChoice(choice) || (hasCanonicalAdmissionChoiceId(choice) && hasLegacyAdmissionChoiceFields(choice)))) return true;
    }
  }
  return false;
}

/**
 * @param {unknown} choice
 * @returns {boolean}
 */
function isLegacyAdmissionChoice(choice) {
  if (!choice || typeof choice !== "object" || Array.isArray(choice)) return false;
  const row = /** @type {PlainObject} */ (choice);
  return !hasCanonicalAdmissionChoiceId(row) && Boolean(String(row.programId || row.program_id || row.choiceKey || row.choice_key || "").trim());
}

/**
 * @param {unknown} choice
 * @returns {boolean}
 */
function hasCanonicalAdmissionChoiceId(choice) {
  if (!choice || typeof choice !== "object" || Array.isArray(choice)) return false;
  const row = /** @type {PlainObject} */ (choice);
  return Boolean(String(row.studyOptionId || row.study_option_id || "").trim()
    || String(row.applicationRouteId || row.application_route_id || "").trim());
}

/**
 * @param {unknown} choice
 * @returns {boolean}
 */
function hasLegacyAdmissionChoiceFields(choice) {
  if (!choice || typeof choice !== "object" || Array.isArray(choice)) return false;
  return ["programId", "program_id", "programName", "program_name", "categoryId", "category_id", "requirementProfileId", "requirement_profile_id", "fundingOptionId", "funding_option_id", "choiceKey", "choice_key"]
    .some((key) => key in choice);
}

/**
 * @param {string} institutionId
 * @param {unknown} selection
 * @returns {AdmissionChoiceSelection | null}
 */
function normalizeAdmissionChoiceForInstitution(institutionId, selection) {
  if (isReviewedAdmissionsId(institutionId) && !hasCanonicalAdmissionChoiceId(selection)) return null;
  const normalized = normalizeAdmissionChoiceSelection(selection);
  if (isReviewedAdmissionsId(institutionId) && normalized) {
    for (const key of ["programId", "programName", "categoryId", "requirementProfileId", "fundingOptionId", "choiceKey"]) delete normalized[key];
  }
  return normalized;
}

/**
 * @param {unknown} profile
 * @returns {NormalizedProfile}
 */
export function normalizeProfileData(profile) {
  const raw = /** @type {PlainObject} */ (profile && typeof profile === "object" && !Array.isArray(profile) ? profile : {});

  // Preserve unknown/future fields from raw
  // "name" and REMOVED_PROFILE_KEYS are removed fields kept here so legacy values are stripped, not preserved.
  const knownRootKeys = new Set([
    "_v", "name", "budget", "budgetCurrency", "budget_currency",
    "gpa", "gpaScale", "gpa_scale", "gpa_raw", "user_gpa_scale",
    "exams", "languages", "major", "interests",
    "studyMode",
    "studyLevel", "study_level",
    "languageEvidence", "language_evidence", "institutionalEvidence", "institutional_evidence",
    "selectedAdmissionChoices", "selected_admission_choices",
    "admissionChoiceResetNotices",
    ...REMOVED_PROFILE_KEYS,
  ]);
  /** @type {PlainObject} */
  const extraFields = {};
  for (const [k, v] of Object.entries(raw)) {
    if (!knownRootKeys.has(k)) {
      extraFields[k] = v;
    }
  }

  // Version: preserve future version numbers (> PROFILE_VERSION); otherwise canonical PROFILE_VERSION
  const rawVersion = Number(raw._v);
  const version = Number.isFinite(rawVersion) && rawVersion > PROFILE_VERSION ? rawVersion : PROFILE_VERSION;

  const budget = raw.budget === null || raw.budget === undefined || raw.budget === "" ? "" : raw.budget;
  const budgetCurrencyRaw = String(raw.budgetCurrency || raw.budget_currency || "").trim().toUpperCase();
  const budgetCurrency = budgetCurrencyRaw || PROFILE_DEFAULTS.budgetCurrency;
  const major = String(raw.major ?? "").trim();
  const studyMode = String(raw.studyMode || PROFILE_DEFAULTS.studyMode).trim() || PROFILE_DEFAULTS.studyMode;

  const studyLevel = typeof raw.studyLevel === "string"
    ? raw.studyLevel.trim()
    : (typeof raw.study_level === "string" ? raw.study_level.trim() : PROFILE_DEFAULTS.studyLevel);

  const languageEvidence = normalizeLanguageEvidence(raw.languageEvidence ?? raw.language_evidence);
  const institutionalEvidence = normalizeInstitutionalEvidence(raw.institutionalEvidence ?? raw.institutional_evidence);

  const interests = String(raw.interests ?? "").trim().slice(0, 1200);

  // Selected admission choices:
  // Canonical selectedAdmissionChoices (if an object, including an intentionally empty {}) takes
  // strict precedence over legacy selected_admission_choices to prevent resurrecting choices
  // that the user intentionally removed.
  // Legacy selected_admission_choices is used only when canonical selectedAdmissionChoices is absent.
  const rawChoices = /** @type {PlainObject} */ (
    (raw.selectedAdmissionChoices && typeof raw.selectedAdmissionChoices === "object" && !Array.isArray(raw.selectedAdmissionChoices))
      ? raw.selectedAdmissionChoices
      : (raw.selected_admission_choices && typeof raw.selected_admission_choices === "object" && !Array.isArray(raw.selected_admission_choices))
        ? raw.selected_admission_choices
        : {}
  );
  const admissionChoiceResetNotices = Array.isArray(raw.admissionChoiceResetNotices)
    ? raw.admissionChoiceResetNotices.filter((id) => typeof id === "string" && Boolean(id.trim()))
    : [];
  /** @type {Set<string>} */
  const resetNotices = new Set(admissionChoiceResetNotices);
  /** @type {Record<string, AdmissionChoiceSelection>} */
  const selectedAdmissionChoices = {};
  for (const [universityId, selection] of Object.entries(rawChoices)) {
    const institutionId = String(universityId || "").trim();
    if (!institutionId) continue;
    if (!isFutureProfile(raw) && isReviewedAdmissionsId(institutionId) && isLegacyAdmissionChoice(selection)) {
      resetNotices.add(institutionId);
      continue;
    }
    const normalizedChoice = isReviewedAdmissionsId(institutionId) && isFutureProfile(raw)
      ? normalizeAdmissionChoiceSelection(selection)
      : normalizeAdmissionChoiceForInstitution(institutionId, selection);
    if (normalizedChoice) selectedAdmissionChoices[institutionId] = normalizedChoice;
  }

  // Priority rule: valid canonical gpaScale (4 or 5) takes precedence over legacy gpa_scale / user_gpa_scale.
  // Fallback to gpa_scale / user_gpa_scale only when gpaScale is not 4 or 5.
  let rawGpaScale = raw.gpaScale;
  if (Number(rawGpaScale) !== 4 && Number(rawGpaScale) !== 5) {
    rawGpaScale = raw.gpa_scale ?? raw.user_gpa_scale;
  }
  /** @type {4 | 5} */
  const gpaScale = Number(rawGpaScale) === 5 ? 5 : 4;
  const gpaMax = gpaScale === 5 ? 5 : 4;
  /** @param {unknown} value */
  const clampGpa = (value) => {
    if (value === "" || value === null || value === undefined) return null;
    const normalized = String(value).trim().replace(/,/g, ".");
    if (normalized === "") return null;
    const num = Number(normalized);
    if (!Number.isFinite(num)) return null;
    return Math.max(0, Math.min(gpaMax, Math.round(num * 100) / 100));
  };
  let normalizedGpa = clampGpa(raw.gpa);
  if (normalizedGpa === null) {
    normalizedGpa = clampGpa(raw.gpa_raw);
  }

  const rawExams = Array.isArray(raw.exams) ? raw.exams : [];
  /** @type {Map<string, NormalizedExamEntry>} */
  const dedupedExams = new Map();
  rawExams.forEach((item) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) return;
    const row = /** @type {PlainObject} */ (item);
    const rawId = String(row.id || row.exam || "").trim();
    if (!rawId) return;
    const normalizedId = canonicalizeExamId(rawId);
    if (!normalizedId) return;
    const takenOn = normalizeEvidenceDate(row.taken_on);
    const key = `${canonicalProfileExamKey(normalizedId)}::${takenOn}`;

    if (String(normalizedId).toUpperCase() === "GPA") {
      if (normalizedGpa === null) normalizedGpa = clampGpa(row.score);
      return;
    }

    const config = getExamConfig(normalizedId);
    const { rawValue, displayValue, details } = readRawScoreMetadata(row);
    const clamped = config ? clampWithConfig(row.score, config) : Number(row.score);
    const score = typeof clamped === "number" && Number.isFinite(clamped) ? clamped : null;
    if (score === null && !rawValue && !details) return;

    const knownExamKeys = new Set(["id", "exam", "score", "raw_value", "rawValue", "display_value", "displayValue", "details", "taken_on"]);
    /** @type {PlainObject} */
    const extraExamKeys = {};
    for (const [k, v] of Object.entries(row)) {
      if (!knownExamKeys.has(k)) {
        extraExamKeys[k] = v;
      }
    }

    /** @type {NormalizedExamEntry} */
    const normalizedExam = buildNormalizedScoreEntry(
      { ...extraExamKeys, id: normalizedId, exam: normalizedId },
      { score, rawValue, displayValue, details, takenOn }
    );

    if (!dedupedExams.has(key)) {
      dedupedExams.set(key, normalizedExam);
      return;
    }

    const existing = dedupedExams.get(key);
    const existingScore = Number(existing?.score);
    const nextScore = Number(score);
    if (
      (Number.isFinite(nextScore) && (!Number.isFinite(existingScore) || nextScore >= existingScore))
      || (!Number.isFinite(existingScore) && !Number.isFinite(nextScore))
    ) {
      dedupedExams.set(key, { ...existing, ...normalizedExam, id: normalizedId, exam: normalizedId });
    }
  });
  const exams = Array.from(dedupedExams.values());

  const rawLanguages = Array.isArray(raw.languages) ? raw.languages : [];
  /** @type {NormalizedLanguageEntry[]} */
  const languages = [];
  for (const item of rawLanguages) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const row = /** @type {PlainObject} */ (item);

    const code = String(row.code || row.lang || "").trim().toLowerCase();
    const kind = String(row.kind || "").trim().toLowerCase();
    if (!code || !kind) continue;

    const knownLangKeys = new Set(["code", "lang", "kind", "level", "exam", "examId", "score", "raw_value", "rawValue", "display_value", "displayValue", "details", "taken_on"]);
    /** @type {PlainObject} */
    const extraLangKeys = {};
    for (const [k, v] of Object.entries(row)) {
      if (!knownLangKeys.has(k)) {
        extraLangKeys[k] = v;
      }
    }

    const takenOn = normalizeEvidenceDate(row.taken_on);
    if (kind === "native") {
      languages.push({ ...extraLangKeys, code, kind: "native" });
      continue;
    }
    if (kind === "cefr") {
      const level = Number(row.level);
      if (Number.isInteger(level) && level >= 1 && level <= 6) languages.push({ ...extraLangKeys, code, kind: "cefr", level });
      continue;
    }
    if (kind !== "exam") continue;

    const examId = String(row.exam || row.examId || "").trim();
    if (!examId) continue;
    const { rawValue, displayValue, details } = readRawScoreMetadata(row);
    const limits = getLangExamLimits(examId) || FALLBACK_LANG_LIMITS[examId] || null;
    const clamped = limits ? clampNumberToLimits(row.score, limits) : Number(row.score);
    const normalizedScore = typeof clamped === "number" && Number.isFinite(clamped) ? clamped : null;
    if (normalizedScore === null && !rawValue && !displayValue && !details) continue;

    languages.push(buildNormalizedScoreEntry(
      { ...extraLangKeys, code, kind: "exam", exam: examId },
      { score: normalizedScore, rawValue, displayValue, details, takenOn }
    ));
  }

  return {
    ...extraFields,
    _v: version,
    budget,
    budgetCurrency,
    gpa: normalizedGpa === null ? "" : normalizedGpa,
    gpaScale,
    exams,
    languages,
    major,
    interests,
    studyMode,
    studyLevel: studyLevel || PROFILE_DEFAULTS.studyLevel,
    selectedAdmissionChoices,
    admissionChoiceResetNotices: [...resetNotices],
    languageEvidence,
    institutionalEvidence,
  };
}

/** @returns {NormalizedProfile} */
export function loadProfile() {
  const readMemoryFallback = () => {
    if (!profileMemoryFallback || typeof profileMemoryFallback !== "object") return null;
    return normalizeProfileData(profileMemoryFallback);
  };

  // If in-memory fallback has unpersisted changes (due to future profile or storage write error),
  // return in-memory state directly to prevent clobbering edits with stale data from localStorage!
  if (profileMemoryUnpersisted && profileMemoryFallback) {
    return readMemoryFallback() || normalizeProfileData({});
  }

  const raw = safeLocalStorage.getJson(PROFILE_STORAGE_KEY, null);
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return readMemoryFallback() || normalizeProfileData({});
  }

  // Future-version safety: do NOT downgrade and do NOT overwrite localStorage!
  if (isFutureProfile(raw)) {
    const normalized = normalizeProfileData(raw);
    profileMemoryFallback = normalized;
    return normalized;
  }

  const normalized = normalizeProfileData(raw);
  profileMemoryFallback = normalized;

  if (isLegacyProfile(raw)) {
    try {
      const persisted = safeLocalStorage.setJson(PROFILE_STORAGE_KEY, normalized);
      if (!persisted) {
        console.warn("Failed to persist migrated profile in localStorage; using in-memory fallback (persists only until page reload).");
      }
    } catch (err) {
      console.warn("Failed to migrate profile in localStorage:", err);
    }
  }

  return normalized;
}

export function formatSavedBudget() {
  const { budget, budgetCurrency } = loadProfile();
  return formatMoney(budget, budgetCurrency);
}

/** @returns {ApiProfilePayload} */
export function loadProfileForApi() {
  const profile = loadProfile();
  /** @type {ApiProfilePayload} */
  const payload = {
    studyMode: String(profile?.studyMode || "Any").trim() || "Any",
    locale: getUiLanguageForApi(),
  };

  const budget = String(profile?.budget ?? "").trim() ? Number(profile.budget) : Number.NaN;
  const budgetCurrency = String(profile?.budgetCurrency || "USD").trim().toUpperCase();
  if (Number.isFinite(budget) && budget >= 0) {
    const usdBudget = convert(budget, budgetCurrency, "USD");
    payload.budget = Math.min(1000000, Math.max(0, Math.round(usdBudget)));
  }

  const gpa = String(profile?.gpa ?? "").trim() ? Number(profile.gpa) : Number.NaN;
  /** @type {4 | 5} */
  const gpaScale = Number(profile?.gpaScale) === 5 ? 5 : 4;
  if (Number.isFinite(gpa) && gpa >= 0) {
    payload.gpa = gpa;
    payload.gpa_scale = gpaScale;
  }

  if (String(profile?.major || "").trim()) {
    payload.major = String(profile.major).trim();
  }

  if (String(profile?.interests || "").trim()) {
    payload.interests = String(profile.interests).trim();
  }

  /** @type {NormalizedExamEntry[]} */
  const apiExams = [];
  for (const row of Array.isArray(profile?.exams) ? profile.exams : []) {
    const id = String(row?.id || row?.exam || "").trim();
    const rawScore = Number(row?.score);
    const score = Number.isFinite(rawScore) ? rawScore : null;
    const { rawValue, displayValue, details } = readRawScoreMetadata(row);
    if (!id || (score === null && !rawValue && !details)) continue;
    apiExams.push(buildNormalizedScoreEntry(
      { id, exam: id },
      { score, rawValue, displayValue, details, takenOn: normalizeEvidenceDate(row?.taken_on) }
    ));
  }
  payload.exams = apiExams;

  /** @type {NormalizedLanguageEntry[]} */
  const apiLanguages = [];
  for (const row of Array.isArray(profile?.languages) ? profile.languages : []) {
    const code = String(row?.code || row?.lang || "").trim().toLowerCase();
    const kind = String(row?.kind || "").trim().toLowerCase();
    if (!code || !kind) continue;
    const takenOn = normalizeEvidenceDate(row?.taken_on);
    if (kind === "native") {
      apiLanguages.push({ code, kind: "native" });
      continue;
    }
    if (kind === "cefr") {
      const level = Number(row?.level);
      if (Number.isInteger(level) && level >= 1 && level <= 6) apiLanguages.push({ code, kind: "cefr", level });
      continue;
    }
    if (kind !== "exam") continue;
    const exam = String(row?.exam || row?.examId || "").trim();
    const rawScore = Number(row?.score);
    const score = Number.isFinite(rawScore) ? rawScore : null;
    const { rawValue, displayValue, details } = readRawScoreMetadata(row);
    if (!exam || (score === null && !rawValue && !details)) continue;
    apiLanguages.push(buildNormalizedScoreEntry(
      { code, kind: "exam", exam },
      { score, rawValue, displayValue, details, takenOn }
    ));
  }
  payload.languages = apiLanguages;

  payload.language_evidence = normalizeLanguageEvidence(profile?.languageEvidence ?? profile?.language_evidence);
  payload.institutional_evidence = normalizeInstitutionalEvidence(profile?.institutionalEvidence ?? profile?.institutional_evidence);

  if (profile?.selectedAdmissionChoices && typeof profile.selectedAdmissionChoices === "object" && !Array.isArray(profile.selectedAdmissionChoices)) {
    /** @type {Record<string, AdmissionChoiceSelection>} */
    const choices = {};
    for (const [universityId, selection] of Object.entries(profile.selectedAdmissionChoices)) {
      const institutionId = String(universityId || "").trim();
      if (!institutionId) continue;
      const normalizedChoice = normalizeAdmissionChoiceForInstitution(institutionId, selection);
      if (normalizedChoice) choices[institutionId] = normalizedChoice;
    }
    if (Object.keys(choices).length) {
      payload.selectedAdmissionChoices = choices;
    }
  }

  if (String(profile?.studyLevel || "").trim() && String(profile.studyLevel).trim() !== "Any") {
    payload.study_level = String(profile.studyLevel).trim();
  }
  return payload;
}

/**
 * @param {unknown} profile
 * @returns {boolean}
 */
export function saveProfile(profile) {
  const normalized = normalizeProfileData(profile);
  normalized.admissionChoiceResetNotices = normalized.admissionChoiceResetNotices.filter((institutionId) => {
    const choice = normalized.selectedAdmissionChoices[institutionId];
    return !(choice?.studyOptionId && choice?.applicationRouteId);
  });
  profileMemoryFallback = normalized;

  // Future-version write protection:
  // An existing version of the application must NOT silently overwrite an unknown future schema in localStorage!
  // Check parsed JSON first, and if unparseable/corrupt, check raw string for future version tags (_v >= 3).
  const existingRaw = safeLocalStorage.getJson(PROFILE_STORAGE_KEY, null);
  let isExistingFuture = isFutureProfile(existingRaw);
  if (!isExistingFuture && existingRaw === null) {
    const rawString = safeLocalStorage.get(PROFILE_STORAGE_KEY, "");
    if (rawString && /"_v"\s*:\s*([3-9]|\d{2,})/.test(rawString)) {
      isExistingFuture = true;
    }
  }

  if (isExistingFuture || isFutureProfile(profile)) {
    console.warn("Refusing to overwrite future-version profile in localStorage; keeping in-memory fallback (persists only until page reload).");
    profileMemoryUnpersisted = true;
    window.dispatchEvent(new Event("profileUpdated"));
    return false;
  }

  const persisted = safeLocalStorage.setJson(PROFILE_STORAGE_KEY, normalized);
  if (!persisted) {
    profileMemoryUnpersisted = true;
    console.warn("Failed to persist profile in localStorage; using in-memory fallback (persists only until page reload).");
  } else {
    profileMemoryUnpersisted = false;
  }
  window.dispatchEvent(new Event("profileUpdated"));
  return persisted;
}

export function clearProfile() {
  profileMemoryFallback = null;
  profileMemoryUnpersisted = false;
  const cleared = safeLocalStorage.remove(PROFILE_STORAGE_KEY);
  window.dispatchEvent(new Event("profileUpdated"));
  return cleared;
}

/**
 * @param {string} universityId
 * @returns {string}
 */
export function getSelectedAdmissionChoice(universityId) {
  const universityKey = String(universityId || "").trim();
  if (!universityKey) return "";
  return String(loadProfile()?.selectedAdmissionChoices?.[universityKey]?.choiceKey || "").trim();
}

/**
 * @param {string} universityId
 * @param {unknown} selection
 * @returns {boolean}
 */
export function saveSelectedAdmissionChoice(universityId, selection) {
  const universityKey = String(universityId || "").trim();
  if (!universityKey || universityKey === "__proto__" || universityKey === "constructor" || universityKey === "prototype") {
    return false;
  }
  const profile = normalizeProfileData(loadProfile());
  const existing = profile.selectedAdmissionChoices && typeof profile.selectedAdmissionChoices === "object"
    ? profile.selectedAdmissionChoices
    : {};
  const entries = new Map(Object.entries(existing));
  const normalizedSelection = normalizeAdmissionChoiceSelection(selection);
  if (normalizedSelection) entries.set(universityKey, normalizedSelection);
  else entries.delete(universityKey);
  /** @type {Record<string, AdmissionChoiceSelection>} */
  const selections = Object.fromEntries(entries);
  profile.selectedAdmissionChoices = selections;
  return saveProfile(profile);
}

/**
 * @param {unknown} rawProfile
 */
export function calculateProfileCompletion(rawProfile) {
  const profile = /** @type {PlainObject} */ (rawProfile && typeof rawProfile === "object" ? rawProfile : {});

  const budgetRaw = String(profile.budget ?? "").trim();
  const hasBudget = budgetRaw !== "";

  const studyModeRaw = String((profile.studyMode ?? profile.study_mode) ?? "").trim();
  const hasStudyMode = studyModeRaw !== "";

  const gpaRaw = String(profile.gpa ?? "").trim();
  const hasGpa = gpaRaw !== "";

  const hasExams = Array.isArray(profile.exams) && profile.exams.length > 0 && profile.exams.some((entry) => {
    const e = /** @type {PlainObject | null} */ (entry && typeof entry === "object" ? entry : null);
    return Boolean(e && (e.exam || e.id || e.name || Number.isFinite(Number(e.score)) || e.rawValue || e.raw_value));
  });

  const hasLanguages = Array.isArray(profile.languages) && profile.languages.length > 0 && profile.languages.some((entry) => {
    const l = /** @type {PlainObject | null} */ (entry && typeof entry === "object" ? entry : null);
    return Boolean(l && (l.code || l.lang || l.name || l.exam));
  });

  const majorRaw = String(profile.major ?? "").trim();
  const hasMajor = majorRaw !== "";

  const details = {
    budget: hasBudget,
    studyMode: hasStudyMode,
    gpa: hasGpa,
    exams: hasExams,
    languages: hasLanguages,
    major: hasMajor,
  };

  const total = 6;
  const completed = Object.values(details).filter(Boolean).length;
  const percentage = Math.round((completed / total) * 100);

  return {
    completed,
    total,
    percentage,
    details,
  };
}

/**
 * @param {FiltersState | null | undefined} state
 */
export function saveFilters(state) {
  if (!state) return;
  // Filters changed inside the saved-universities view (`?saved=1`) stay in that view, so the
  // catalog keeps the filters the user set there; only the list/map choice is shared.
  if (state.saved_view) {
    writeFiltersPayload({ ...loadFilters(), viewMode: state.viewMode || "list" });
    return;
  }
  writeFiltersPayload({
    q: state.q,
    country: state.country,
    region: state.region,
    city: state.city,
    study_level: state.study_level,
    funding_type: state.funding_type || "",
    profile_level_seed: state.profile_level_seed,
    only_reviewed: !!state.only_reviewed,
    min_tuition: state.min_tuition,
    max_tuition: state.max_tuition,
    cost_basis: state.cost_basis === "tuition" ? "tuition" : "annual_total",
    sort: state.sort,
    practice_vs_science: state.practice_vs_science,
    social_vs_hardcore: state.social_vs_hardcore,
    budget_vs_prestige: state.budget_vs_prestige,
    city_vs_campus: state.city_vs_campus,
    viewMode: state.viewMode || "list",
    activeTab: state.activeTab || "catalog",
  });
}

/**
 * @param {FiltersState} payload
 */
function writeFiltersPayload(payload) {
  filtersMemoryFallback = { ...payload };
  if (!safeLocalStorage.setJson(FILTERS_KEY, payload)) {
    console.warn("Failed to persist filters in localStorage; using in-memory fallback.");
  }
}

/**
 * @returns {FiltersState}
 */
export function loadFilters() {
  const parsed = safeLocalStorage.getJson(FILTERS_KEY, null);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return { ...filtersMemoryFallback };
  const record = /** @type {FiltersState} */ (parsed);
  filtersMemoryFallback = { ...record };
  return record;
}
