// @ts-check
// Profile and catalog-filter storage. The profile schema itself lives in profile-schema.js.
import { APP_EVENTS } from "./app-events.js";
import { getUiLanguageForApi } from "./locale.js";
import {
  buildNormalizedScoreEntry,
  isFutureProfile,
  isLegacyProfile,
  normalizeAdmissionChoiceForInstitution,
  normalizeAdmissionChoiceSelection,
  normalizeInstitutionalEvidence,
  normalizeLanguageEvidence,
  normalizeProfileData,
  readRawScoreMetadata,
} from "./profile-schema.js";
import { safeLocalStorage } from "./safe-storage.js";
import { convert, formatMoney } from "../currency.js";

// Kept for modules and tests that import the schema through the storage module.
export {
  PROFILE_VERSION,
  extractAdmissionSelectionTargetFields,
  isFutureProfile,
  isLegacyProfile,
  normalizeProfileData,
  profileExamIdentity,
} from "./profile-schema.js";

/**
 * @typedef {import("./profile-schema.js").PlainObject} PlainObject
 * @typedef {import("./profile-schema.js").NormalizedProfile} NormalizedProfile
 * @typedef {import("./profile-schema.js").NormalizedExamEntry} NormalizedExamEntry
 * @typedef {import("./profile-schema.js").NormalizedLanguageEntry} NormalizedLanguageEntry
 * @typedef {import("./profile-schema.js").LanguageEvidenceEntry} LanguageEvidenceEntry
 * @typedef {import("./profile-schema.js").InstitutionalEvidenceEntry} InstitutionalEvidenceEntry
 * @typedef {import("./profile-schema.js").AdmissionChoiceSelection} AdmissionChoiceSelection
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

/** @returns {NormalizedProfile} */
export function loadProfile() {
  // If in-memory fallback has unpersisted changes (due to future profile or storage write error),
  // return in-memory state directly to prevent clobbering edits with stale data from localStorage!
  if (profileMemoryUnpersisted && profileMemoryFallback) {
    return normalizeProfileData(profileMemoryFallback);
  }

  const raw = safeLocalStorage.getJson(PROFILE_STORAGE_KEY, null);
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return normalizeProfileData(profileMemoryFallback || {});
  }

  const normalized = normalizeProfileData(raw);
  profileMemoryFallback = normalized;

  // Future-version profiles are never legacy, so they are neither downgraded nor overwritten here.
  if (isLegacyProfile(raw)) {
    const persisted = safeLocalStorage.setJson(PROFILE_STORAGE_KEY, normalized);
    if (!persisted) {
      console.warn("Failed to persist migrated profile in localStorage; using in-memory fallback (persists only until page reload).");
    }
  }

  return normalized;
}

export function formatSavedBudget() {
  const { budget, budgetCurrency } = loadProfile();
  return formatMoney(budget, budgetCurrency);
}

/**
 * Score rows for the API: the stored entry without unknown fields, and only when it carries a value.
 * @template {PlainObject} TBase
 * @param {TBase} base
 * @param {NormalizedExamEntry | NormalizedLanguageEntry} row
 */
function toApiScoreEntry(base, row) {
  const rawScore = Number(row.score);
  const score = Number.isFinite(rawScore) ? rawScore : null;
  const { rawValue, displayValue, details } = readRawScoreMetadata(row);
  if (score === null && !rawValue && !details) return null;
  return buildNormalizedScoreEntry(base, { score, rawValue, displayValue, details, takenOn: row.taken_on || "" });
}

/**
 * @param {NormalizedLanguageEntry} row
 * @returns {NormalizedLanguageEntry | null}
 */
function toApiLanguageEntry(row) {
  const { code, kind } = row;
  if (kind === "native") return { code, kind: "native" };
  if (kind === "cefr") return { code, kind: "cefr", level: row.level };
  return row.exam ? toApiScoreEntry({ code, kind: "exam", exam: row.exam }, row) : null;
}

/**
 * @param {Record<string, AdmissionChoiceSelection>} selections
 * @returns {Record<string, AdmissionChoiceSelection>}
 */
function toApiAdmissionChoices(selections) {
  /** @type {Record<string, AdmissionChoiceSelection>} */
  const choices = {};
  for (const [institutionId, selection] of Object.entries(selections)) {
    const normalizedChoice = normalizeAdmissionChoiceForInstitution(institutionId, selection);
    if (normalizedChoice) choices[institutionId] = normalizedChoice;
  }
  return choices;
}

/** @returns {ApiProfilePayload} */
export function loadProfileForApi() {
  const profile = loadProfile();
  /** @type {ApiProfilePayload} */
  const payload = {
    studyMode: profile.studyMode,
    locale: getUiLanguageForApi(),
  };

  const budget = String(profile.budget ?? "").trim() ? Number(profile.budget) : Number.NaN;
  if (Number.isFinite(budget) && budget >= 0) {
    const usdBudget = convert(budget, profile.budgetCurrency, "USD");
    payload.budget = Math.min(1000000, Math.max(0, Math.round(usdBudget)));
  }

  const gpa = String(profile.gpa).trim() ? Number(profile.gpa) : Number.NaN;
  if (Number.isFinite(gpa) && gpa >= 0) {
    payload.gpa = gpa;
    payload.gpa_scale = profile.gpaScale;
  }

  if (profile.major) payload.major = profile.major;
  if (profile.interests) payload.interests = profile.interests;

  payload.exams = profile.exams
    .map((row) => toApiScoreEntry({ id: row.id, exam: row.id }, row))
    .filter((row) => row !== null);
  payload.languages = profile.languages
    .map(toApiLanguageEntry)
    .filter((row) => row !== null);

  payload.language_evidence = normalizeLanguageEvidence(profile.languageEvidence);
  payload.institutional_evidence = normalizeInstitutionalEvidence(profile.institutionalEvidence);

  const choices = toApiAdmissionChoices(profile.selectedAdmissionChoices);
  if (Object.keys(choices).length) payload.selectedAdmissionChoices = choices;

  if (profile.studyLevel !== "Any") payload.study_level = profile.studyLevel;
  return payload;
}

/**
 * Whether storage already holds a profile written by a newer app version. Unparseable data is
 * checked for a future version tag (_v >= 3) so a corrupt future profile is not clobbered either.
 * @returns {boolean}
 */
function storedProfileIsFuture() {
  const existingRaw = safeLocalStorage.getJson(PROFILE_STORAGE_KEY, null);
  if (isFutureProfile(existingRaw)) return true;
  if (existingRaw !== null) return false;
  const rawString = safeLocalStorage.get(PROFILE_STORAGE_KEY, "");
  return Boolean(rawString && /"_v"\s*:\s*([3-9]|\d{2,})/.test(rawString));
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

  // An existing version of the application must NOT silently overwrite an unknown future schema in localStorage!
  if (storedProfileIsFuture() || isFutureProfile(profile)) {
    console.warn("Refusing to overwrite future-version profile in localStorage; keeping in-memory fallback (persists only until page reload).");
    profileMemoryUnpersisted = true;
    window.dispatchEvent(new Event(APP_EVENTS.profileUpdated));
    return false;
  }

  const persisted = safeLocalStorage.setJson(PROFILE_STORAGE_KEY, normalized);
  profileMemoryUnpersisted = !persisted;
  if (!persisted) {
    console.warn("Failed to persist profile in localStorage; using in-memory fallback (persists only until page reload).");
  }
  window.dispatchEvent(new Event(APP_EVENTS.profileUpdated));
  return persisted;
}

export function clearProfile() {
  profileMemoryFallback = null;
  profileMemoryUnpersisted = false;
  const cleared = safeLocalStorage.remove(PROFILE_STORAGE_KEY);
  window.dispatchEvent(new Event(APP_EVENTS.profileUpdated));
  return cleared;
}

/**
 * @param {string} universityId
 * @returns {string}
 */
export function getSelectedAdmissionChoice(universityId) {
  const universityKey = String(universityId || "").trim();
  if (!universityKey) return "";
  return String(loadProfile().selectedAdmissionChoices[universityKey]?.choiceKey || "").trim();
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
  const profile = loadProfile();
  const entries = new Map(Object.entries(profile.selectedAdmissionChoices));
  const normalizedSelection = normalizeAdmissionChoiceSelection(selection);
  if (normalizedSelection) entries.set(universityKey, normalizedSelection);
  else entries.delete(universityKey);
  return saveProfile({ ...profile, selectedAdmissionChoices: Object.fromEntries(entries) });
}

/**
 * @param {unknown} rawProfile
 */
export function calculateProfileCompletion(rawProfile) {
  const profile = /** @type {PlainObject} */ (rawProfile && typeof rawProfile === "object" ? rawProfile : {});
  /** @param {unknown} value */
  const isFilled = (value) => String(value ?? "").trim() !== "";

  const hasExams = Array.isArray(profile.exams) && profile.exams.some((entry) => {
    const e = /** @type {PlainObject | null} */ (entry && typeof entry === "object" ? entry : null);
    return Boolean(e && (e.exam || e.id || e.name || Number.isFinite(Number(e.score)) || e.rawValue || e.raw_value));
  });

  const hasLanguages = Array.isArray(profile.languages) && profile.languages.some((entry) => {
    const l = /** @type {PlainObject | null} */ (entry && typeof entry === "object" ? entry : null);
    return Boolean(l && (l.code || l.lang || l.name || l.exam));
  });

  const details = {
    budget: isFilled(profile.budget),
    studyMode: isFilled(profile.studyMode ?? profile.study_mode),
    gpa: isFilled(profile.gpa),
    exams: hasExams,
    languages: hasLanguages,
    major: isFilled(profile.major),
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
