// @ts-check
// Pure applicant-profile schema: normalization, legacy migration detection, and version checks.
// Storage (localStorage, in-memory fallbacks) and the API payload live in persistence.js.
import { isReviewedAdmissionsId } from "./admissions-membership.js";
import {
  FALLBACK_LANG_LIMITS,
  canonicalExamKey,
  canonicalizeExamId,
  clampNumberToLimits,
  getExamConfig,
  getLangExamLimits,
} from "./config.js";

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
 * @typedef {{ rawValue: string, displayValue: string, details: PlainObject | null }} RawScoreMetadata
 */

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

const DEFAULT_BUDGET_CURRENCY = "USD";
const DEFAULT_STUDY_MODE = "Any";
const DEFAULT_STUDY_LEVEL = "Any";

// "name" and REMOVED_PROFILE_KEYS are removed fields listed here so legacy values are stripped, not preserved.
const KNOWN_ROOT_KEYS = new Set([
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

const KNOWN_EXAM_KEYS = new Set(["id", "exam", "score", "raw_value", "rawValue", "display_value", "displayValue", "details", "taken_on"]);
const KNOWN_LANGUAGE_KEYS = new Set(["code", "lang", "kind", "level", "exam", "examId", "score", "raw_value", "rawValue", "display_value", "displayValue", "details", "taken_on"]);

// Pre-canonical admission choice fields; the canonical ids are studyOptionId and applicationRouteId.
const LEGACY_CHOICE_FIELD_KEYS = ["programId", "program_id", "programName", "program_name", "categoryId", "category_id", "requirementProfileId", "requirement_profile_id", "fundingOptionId", "funding_option_id", "choiceKey", "choice_key"];
const KNOWN_CHOICE_KEYS = new Set([
  ...LEGACY_CHOICE_FIELD_KEYS,
  "studyOptionId", "study_option_id", "applicationRouteId", "application_route_id",
  "studyLevel", "study_level", "applicantRoute", "applicant_route",
  "intendedEntryCycle", "intended_entry_cycle", "feeStatusContext", "fee_status_context",
]);
const CHOICE_STUDY_LEVELS = ["preparation", "undergraduate", "masters", "doctoral", "professional", "residency", "non_degree"];
const CHOICE_APPLICANT_ROUTES = ["first_year", "transfer", "graduate"];
const CHOICE_FEE_STATUSES = new Set(["unknown", "self_reported_home_domestic", "self_reported_international_overseas", "other"]);

/**
 * @param {unknown} value
 * @returns {value is PlainObject}
 */
function isPlainObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

/**
 * Copies the keys this schema does not own, so unknown and future fields survive normalization.
 * @param {PlainObject} row
 * @param {Set<string>} knownKeys
 * @returns {PlainObject}
 */
function pickUnknownKeys(row, knownKeys) {
  /** @type {PlainObject} */
  const extra = {};
  for (const [key, value] of Object.entries(row)) {
    if (!knownKeys.has(key)) extra[key] = value;
  }
  return extra;
}

/**
 * @param {unknown} value
 * @returns {boolean}
 */
function isBlankNumberInput(value) {
  return value === null || value === undefined || typeof value === "boolean" || String(value).trim() === "";
}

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
 * @param {PlainObject} row
 * @returns {RawScoreMetadata}
 */
export function readRawScoreMetadata(row) {
  const rawValue = String(row.raw_value || row.rawValue || "").trim();
  const displayValue = String(row.display_value || row.displayValue || "").trim();
  /** @type {PlainObject | null} */
  let details = null;
  if (isPlainObject(row.details)) {
    try {
      details = /** @type {PlainObject} */ (structuredClone(row.details));
    } catch (error) {
      // Score details that cannot be cloned (functions, DOM nodes) are dropped rather than stored by reference.
      if (!(error instanceof DOMException)) throw error;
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
export function buildNormalizedScoreEntry(base, { score, rawValue, displayValue, details, takenOn }) {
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
 * A blank exam score stays missing (null) instead of becoming 0.
 * @param {unknown} score
 * @param {import("./config.js").NumericLimits} config
 * @returns {number | null}
 */
function clampExamScore(score, config) {
  if (score === null || score === undefined || String(score).trim() === "") return null;
  return clampNumberToLimits(score, config);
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
 * @param {unknown} rawStatus
 * @param {readonly string[]} allowed
 * @returns {string}
 */
function pickStatus(rawStatus, allowed) {
  return typeof rawStatus === "string" && allowed.includes(rawStatus) ? rawStatus : "unknown";
}

/**
 * @param {unknown} rows
 * @returns {LanguageEvidenceEntry[]}
 */
export function normalizeLanguageEvidence(rows) {
  if (!Array.isArray(rows)) return [];
  /** @type {LanguageEvidenceEntry[]} */
  const out = [];
  for (const row of rows.slice(0, 10)) {
    if (!isPlainObject(row)) continue;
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
    if (country) next.country = country;
    if (["secondary", "bachelor", "master", "doctorate", "professional", "other"].includes(qualification)) next.qualification_level = qualification;
    if (startedOn) next.started_on = startedOn;
    if (completedOn) next.completed_on = completedOn;
    next.status = pickStatus(row.status, ["completed", "in_progress", "unknown"]);
    if (typeof row.entirely_in_language === "boolean") next.entirely_in_language = row.entirely_in_language;
    out.push(next);
  }
  return out;
}

/** @type {readonly ["units" | "major_units" | "completed_major_subjects", number][]} */
const ENROLLMENT_COUNT_LIMITS = [["units", 10000], ["major_units", 10000], ["completed_major_subjects", 1000]];
const INSTITUTIONAL_EVIDENCE_UNIVERSITIES = new Set(["mit-usa-cambridge"]);

/**
 * @param {PlainObject} row
 * @param {InstitutionalEvidenceEntry} next
 * @returns {InstitutionalEvidenceEntry}
 */
function normalizeEnrollmentEvidence(row, next) {
  next.status = pickStatus(row.status, ["enrolled", "on_leave", "completed", "not_enrolled", "unknown"]);
  for (const [field, maximum] of ENROLLMENT_COUNT_LIMITS) {
    const rawValue = row[field];
    const value = Number(rawValue);
    if (!isBlankNumberInput(rawValue) && Number.isInteger(value) && value >= 0 && value <= maximum) next[field] = value;
  }
  const expected = normalizeEvidenceDate(row.expected_completion_on, true);
  if (expected) next.expected_completion_on = expected;
  return next;
}

/**
 * @param {PlainObject} row
 * @param {InstitutionalEvidenceEntry} next
 * @returns {InstitutionalEvidenceEntry | null}
 */
function normalizeGpaEvidence(row, next) {
  const metric = String(row.metric || "");
  const value = Number(row.value);
  const scale = Number(row.scale);
  if (!["overall", "technical"].includes(metric)
    || isBlankNumberInput(row.value) || isBlankNumberInput(row.scale)
    || !Number.isFinite(value) || !Number.isFinite(scale) || value < 0 || value > 5 || scale < 1 || scale > 5 || value > scale) return null;
  next.metric = metric;
  next.value = value;
  next.scale = scale;
  const term = String(row.as_of_term || "").trim().slice(0, 40);
  if (term) next.as_of_term = term;
  return next;
}

/**
 * @param {PlainObject} row
 * @param {InstitutionalEvidenceEntry} next
 * @returns {InstitutionalEvidenceEntry | null}
 */
function normalizeCredentialEvidence(row, next) {
  const credential = String(row.credential_id || "").trim().slice(0, 128);
  if (!credential) return null;
  next.credential_id = credential;
  next.status = pickStatus(row.status, ["completed", "in_progress", "not_completed", "unknown"]);
  const scorePercent = Number(row.score_percent);
  if (!isBlankNumberInput(row.score_percent) && Number.isFinite(scorePercent) && scorePercent >= 0 && scorePercent <= 100) next.score_percent = scorePercent;
  const completed = normalizeEvidenceDate(row.completed_on);
  if (completed) next.completed_on = completed;
  return next;
}

const INSTITUTIONAL_EVIDENCE_NORMALIZERS = {
  enrollment: normalizeEnrollmentEvidence,
  gpa: normalizeGpaEvidence,
  credential: normalizeCredentialEvidence,
};

/**
 * @param {unknown} rows
 * @returns {InstitutionalEvidenceEntry[]}
 */
export function normalizeInstitutionalEvidence(rows) {
  if (!Array.isArray(rows)) return [];
  /** @type {InstitutionalEvidenceEntry[]} */
  const out = [];
  for (const row of rows.slice(0, 20)) {
    if (!isPlainObject(row)) continue;
    const universityId = typeof row.university_id === "string" ? row.university_id : "";
    if (!INSTITUTIONAL_EVIDENCE_UNIVERSITIES.has(universityId)) continue;
    const kind = String(row.kind || "").trim();
    if (!Object.hasOwn(INSTITUTIONAL_EVIDENCE_NORMALIZERS, kind)) continue;
    /** @type {InstitutionalEvidenceEntry} */
    const next = { university_id: universityId, kind };
    const programId = String(row.program_id || "").trim().slice(0, 128);
    if (programId) next.program_id = programId;
    const normalized = INSTITUTIONAL_EVIDENCE_NORMALIZERS[/** @type {keyof typeof INSTITUTIONAL_EVIDENCE_NORMALIZERS} */ (kind)](row, next);
    if (normalized) out.push(normalized);
  }
  return out;
}

/**
 * @param {unknown} value
 * @param {readonly string[]} allowed
 * @returns {string | undefined} "" is kept as an explicit "not chosen"; unknown values are dropped.
 */
function pickChoiceEnum(value, allowed) {
  if (value === "") return "";
  return typeof value === "string" && allowed.includes(value) ? value : undefined;
}

/**
 * @param {unknown} rawSelection
 * @returns {AdmissionChoiceSelection | null}
 */
export function normalizeAdmissionChoiceSelection(rawSelection) {
  if (!isPlainObject(rawSelection)) return null;
  const selection = rawSelection;
  const choiceKey = String(selection.choiceKey || selection.choice_key || "").trim();
  const studyOptionId = String(selection.studyOptionId || selection.study_option_id || "").trim();
  const applicationRouteId = String(selection.applicationRouteId || selection.application_route_id || "").trim();
  const legacyProgramId = String(selection.programId || selection.program_id || selection.programName || selection.program_name || "").trim();
  if (!choiceKey && !studyOptionId && !applicationRouteId && !legacyProgramId) return null;

  const studyLevel = pickChoiceEnum(selection.studyLevel ?? selection.study_level, CHOICE_STUDY_LEVELS);
  const applicantRoute = pickChoiceEnum(selection.applicantRoute ?? selection.applicant_route, CHOICE_APPLICANT_ROUTES);
  const cycleValue = selection.intendedEntryCycle ?? selection.intended_entry_cycle;
  const intendedEntryCycle = typeof cycleValue === "string" ? cycleValue.trim().slice(0, 40) : undefined;
  const feeStatusValue = selection.feeStatusContext ?? selection.fee_status_context;
  const feeStatusContext = typeof feeStatusValue === "string" && CHOICE_FEE_STATUSES.has(feeStatusValue)
    ? feeStatusValue
    : undefined;

  return {
    ...pickUnknownKeys(selection, KNOWN_CHOICE_KEYS),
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
  return `${canonicalExamKey(normalizedId)}::${normalizeEvidenceDate(row?.taken_on)}`;
}

/**
 * @param {unknown} rawInput
 * @returns {boolean}
 */
export function isFutureProfile(rawInput) {
  if (!isPlainObject(rawInput)) return false;
  const v = Number(rawInput._v);
  return Number.isFinite(v) && v > PROFILE_VERSION;
}

/**
 * @param {unknown} choice
 * @returns {boolean}
 */
function hasCanonicalAdmissionChoiceId(choice) {
  if (!isPlainObject(choice)) return false;
  return Boolean(String(choice.studyOptionId || choice.study_option_id || "").trim()
    || String(choice.applicationRouteId || choice.application_route_id || "").trim());
}

/**
 * @param {unknown} choice
 * @returns {boolean}
 */
function isLegacyAdmissionChoice(choice) {
  if (!isPlainObject(choice)) return false;
  return !hasCanonicalAdmissionChoiceId(choice) && Boolean(String(choice.programId || choice.program_id || choice.choiceKey || choice.choice_key || "").trim());
}

/**
 * @param {unknown} choice
 * @returns {boolean}
 */
function hasLegacyAdmissionChoiceFields(choice) {
  if (!isPlainObject(choice)) return false;
  return LEGACY_CHOICE_FIELD_KEYS.some((key) => key in choice);
}

/**
 * @param {unknown} rows
 * @param {(row: PlainObject) => boolean} predicate
 * @returns {boolean}
 */
function someObjectRow(rows, predicate) {
  return Array.isArray(rows) && rows.some((row) => isPlainObject(row) && predicate(row));
}

/**
 * @param {PlainObject} raw
 * @returns {boolean}
 */
function hasLegacyAdmissionChoices(raw) {
  if (isPlainObject(raw.selectedAdmissionChoices)
    && someObjectRow(Object.values(raw.selectedAdmissionChoices), (choice) => (
      "choice_key" in choice
      || "program_id" in choice
      || "program_name" in choice
      || "category_id" in choice
      || "requirement_profile_id" in choice
      || "funding_option_id" in choice
    ))) {
    return true;
  }
  const choices = isPlainObject(raw.selectedAdmissionChoices) ? raw.selectedAdmissionChoices : raw.selected_admission_choices;
  if (!isPlainObject(choices)) return false;
  return Object.entries(choices).some(([institutionId, choice]) => isReviewedAdmissionsId(institutionId)
    && (isLegacyAdmissionChoice(choice) || (hasCanonicalAdmissionChoiceId(choice) && hasLegacyAdmissionChoiceFields(choice))));
}

/**
 * @param {unknown} rawInput
 * @returns {boolean}
 */
export function isLegacyProfile(rawInput) {
  if (!isPlainObject(rawInput)) return false;
  const raw = rawInput;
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
  if (someObjectRow(raw.exams, (e) => "rawValue" in e || "displayValue" in e || !e.id || !e.exam || e.id !== e.exam)) return true;
  if (someObjectRow(raw.languages, (l) => "lang" in l || "examId" in l || "rawValue" in l || "displayValue" in l)) return true;
  return hasLegacyAdmissionChoices(raw);
}

/**
 * @param {string} institutionId
 * @param {unknown} selection
 * @returns {AdmissionChoiceSelection | null}
 */
export function normalizeAdmissionChoiceForInstitution(institutionId, selection) {
  if (isReviewedAdmissionsId(institutionId) && !hasCanonicalAdmissionChoiceId(selection)) return null;
  const normalized = normalizeAdmissionChoiceSelection(selection);
  if (isReviewedAdmissionsId(institutionId) && normalized) {
    for (const key of ["programId", "programName", "categoryId", "requirementProfileId", "fundingOptionId", "choiceKey"]) delete normalized[key];
  }
  return normalized;
}

/**
 * Canonical selectedAdmissionChoices (if an object, including an intentionally empty {}) takes
 * strict precedence over legacy selected_admission_choices to prevent resurrecting choices
 * that the user intentionally removed.
 * @param {PlainObject} raw
 * @returns {{ selectedAdmissionChoices: Record<string, AdmissionChoiceSelection>, admissionChoiceResetNotices: string[] }}
 */
function normalizeSelectedAdmissionChoices(raw) {
  const rawChoices = isPlainObject(raw.selectedAdmissionChoices)
    ? raw.selectedAdmissionChoices
    : (isPlainObject(raw.selected_admission_choices) ? raw.selected_admission_choices : {});
  const isFuture = isFutureProfile(raw);
  /** @type {Set<string>} */
  const resetNotices = new Set(Array.isArray(raw.admissionChoiceResetNotices)
    ? raw.admissionChoiceResetNotices.filter((id) => typeof id === "string" && Boolean(id.trim()))
    : []);
  /** @type {Record<string, AdmissionChoiceSelection>} */
  const selectedAdmissionChoices = {};
  for (const [universityId, selection] of Object.entries(rawChoices)) {
    const institutionId = String(universityId || "").trim();
    if (!institutionId) continue;
    const reviewed = isReviewedAdmissionsId(institutionId);
    if (!isFuture && reviewed && isLegacyAdmissionChoice(selection)) {
      resetNotices.add(institutionId);
      continue;
    }
    const normalizedChoice = reviewed && isFuture
      ? normalizeAdmissionChoiceSelection(selection)
      : normalizeAdmissionChoiceForInstitution(institutionId, selection);
    if (normalizedChoice) selectedAdmissionChoices[institutionId] = normalizedChoice;
  }
  return { selectedAdmissionChoices, admissionChoiceResetNotices: [...resetNotices] };
}

/**
 * @param {4 | 5} gpaMax
 * @returns {(value: unknown) => number | null}
 */
function createGpaClamp(gpaMax) {
  return (value) => {
    if (value === "" || value === null || value === undefined) return null;
    const normalized = String(value).trim().replace(/,/g, ".");
    if (normalized === "") return null;
    const num = Number(normalized);
    if (!Number.isFinite(num)) return null;
    return Math.max(0, Math.min(gpaMax, Math.round(num * 100) / 100));
  };
}

/**
 * Valid canonical gpaScale (4 or 5) takes precedence over legacy gpa_scale / user_gpa_scale.
 * @param {PlainObject} raw
 * @returns {4 | 5}
 */
function normalizeGpaScale(raw) {
  let rawGpaScale = raw.gpaScale;
  if (Number(rawGpaScale) !== 4 && Number(rawGpaScale) !== 5) {
    rawGpaScale = raw.gpa_scale ?? raw.user_gpa_scale;
  }
  return Number(rawGpaScale) === 5 ? 5 : 4;
}

/**
 * Normalizes exams and keeps one entry per canonical id and date (the higher score wins).
 * A legacy "GPA" exam row is not an exam: its first valid score is returned as `gpaFromExams`.
 * @param {unknown} rawExams
 * @param {(value: unknown) => number | null} clampGpa
 * @returns {{ exams: NormalizedExamEntry[], gpaFromExams: number | null }}
 */
function normalizeExams(rawExams, clampGpa) {
  /** @type {Map<string, NormalizedExamEntry>} */
  const dedupedExams = new Map();
  /** @type {number | null} */
  let gpaFromExams = null;
  for (const row of Array.isArray(rawExams) ? rawExams : []) {
    if (!isPlainObject(row)) continue;
    const rawId = String(row.id || row.exam || "").trim();
    if (!rawId) continue;
    const normalizedId = canonicalizeExamId(rawId);
    if (!normalizedId) continue;
    if (String(normalizedId).toUpperCase() === "GPA") {
      if (gpaFromExams === null) gpaFromExams = clampGpa(row.score);
      continue;
    }

    const takenOn = normalizeEvidenceDate(row.taken_on);
    const config = getExamConfig(normalizedId);
    const { rawValue, displayValue, details } = readRawScoreMetadata(row);
    const clamped = config ? clampExamScore(row.score, config) : Number(row.score);
    const score = typeof clamped === "number" && Number.isFinite(clamped) ? clamped : null;
    if (score === null && !rawValue && !details) continue;

    /** @type {NormalizedExamEntry} */
    const normalizedExam = buildNormalizedScoreEntry(
      { ...pickUnknownKeys(row, KNOWN_EXAM_KEYS), id: normalizedId, exam: normalizedId },
      { score, rawValue, displayValue, details, takenOn }
    );

    const key = `${canonicalExamKey(normalizedId)}::${takenOn}`;
    const existing = dedupedExams.get(key);
    if (!existing) {
      dedupedExams.set(key, normalizedExam);
      continue;
    }
    const existingScore = Number(existing.score);
    const nextScore = Number(score);
    if (
      (Number.isFinite(nextScore) && (!Number.isFinite(existingScore) || nextScore >= existingScore))
      || (!Number.isFinite(existingScore) && !Number.isFinite(nextScore))
    ) {
      dedupedExams.set(key, { ...existing, ...normalizedExam, id: normalizedId, exam: normalizedId });
    }
  }
  return { exams: Array.from(dedupedExams.values()), gpaFromExams };
}

/**
 * @param {PlainObject} row
 * @returns {NormalizedLanguageEntry | null}
 */
function normalizeLanguageEntry(row) {
  const code = String(row.code || row.lang || "").trim().toLowerCase();
  const kind = String(row.kind || "").trim().toLowerCase();
  if (!code || !kind) return null;
  const extra = pickUnknownKeys(row, KNOWN_LANGUAGE_KEYS);
  if (kind === "native") return { ...extra, code, kind: "native" };
  if (kind === "cefr") {
    const level = Number(row.level);
    return Number.isInteger(level) && level >= 1 && level <= 6 ? { ...extra, code, kind: "cefr", level } : null;
  }
  if (kind !== "exam") return null;

  const examId = String(row.exam || row.examId || "").trim();
  if (!examId) return null;
  const { rawValue, displayValue, details } = readRawScoreMetadata(row);
  const limits = getLangExamLimits(examId) || FALLBACK_LANG_LIMITS[examId] || null;
  const clamped = limits ? clampNumberToLimits(row.score, limits) : Number(row.score);
  const score = typeof clamped === "number" && Number.isFinite(clamped) ? clamped : null;
  if (score === null && !rawValue && !displayValue && !details) return null;
  return buildNormalizedScoreEntry(
    { ...extra, code, kind: "exam", exam: examId },
    { score, rawValue, displayValue, details, takenOn: normalizeEvidenceDate(row.taken_on) }
  );
}

/**
 * @param {unknown} rawLanguages
 * @returns {NormalizedLanguageEntry[]}
 */
function normalizeLanguages(rawLanguages) {
  /** @type {NormalizedLanguageEntry[]} */
  const languages = [];
  for (const row of Array.isArray(rawLanguages) ? rawLanguages : []) {
    if (!isPlainObject(row)) continue;
    const entry = normalizeLanguageEntry(row);
    if (entry) languages.push(entry);
  }
  return languages;
}

/**
 * @param {unknown} profile
 * @returns {NormalizedProfile}
 */
export function normalizeProfileData(profile) {
  const raw = isPlainObject(profile) ? profile : /** @type {PlainObject} */ ({});

  // Version: preserve future version numbers (> PROFILE_VERSION); otherwise canonical PROFILE_VERSION
  const rawVersion = Number(raw._v);
  const version = Number.isFinite(rawVersion) && rawVersion > PROFILE_VERSION ? rawVersion : PROFILE_VERSION;

  const budget = raw.budget === null || raw.budget === undefined || raw.budget === "" ? "" : raw.budget;
  const budgetCurrency = String(raw.budgetCurrency || raw.budget_currency || "").trim().toUpperCase() || DEFAULT_BUDGET_CURRENCY;
  const studyMode = String(raw.studyMode || DEFAULT_STUDY_MODE).trim() || DEFAULT_STUDY_MODE;
  const studyLevel = typeof raw.studyLevel === "string"
    ? raw.studyLevel.trim()
    : (typeof raw.study_level === "string" ? raw.study_level.trim() : DEFAULT_STUDY_LEVEL);

  const gpaScale = normalizeGpaScale(raw);
  const clampGpa = createGpaClamp(gpaScale);
  const { exams, gpaFromExams } = normalizeExams(raw.exams, clampGpa);
  const gpa = clampGpa(raw.gpa) ?? clampGpa(raw.gpa_raw) ?? gpaFromExams;

  return {
    ...pickUnknownKeys(raw, KNOWN_ROOT_KEYS),
    _v: version,
    budget,
    budgetCurrency,
    gpa: gpa === null ? "" : gpa,
    gpaScale,
    exams,
    languages: normalizeLanguages(raw.languages),
    major: String(raw.major ?? "").trim(),
    interests: String(raw.interests ?? "").trim().slice(0, 1200),
    studyMode,
    studyLevel: studyLevel || DEFAULT_STUDY_LEVEL,
    ...normalizeSelectedAdmissionChoices(raw),
    languageEvidence: normalizeLanguageEvidence(raw.languageEvidence ?? raw.language_evidence),
    institutionalEvidence: normalizeInstitutionalEvidence(raw.institutionalEvidence ?? raw.institutional_evidence),
  };
}
