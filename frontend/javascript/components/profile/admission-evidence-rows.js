import { t } from "../../i18n.js";

// Only evidence that a reviewed assessment check reads is collected: the MIT Course 6-9 and MITx credential checks.
export const INSTITUTIONS = [
  ["mit-usa-cambridge", "profile.evidence.institution.mit"],
];
export const PROGRAMS = {
  "mit-usa-cambridge": [
    ["mit-bs-6-9", "profile.evidence.program.mit_course_6_9"],
  ],
};
export const CREDENTIALS = {
  "mit-usa-cambridge": [
    ["mitx-dedp-micromasters", "profile.evidence.credential.mit_dedp"],
    ["sc0x-course-credential", "profile.evidence.credential.mit_sc0x"],
  ],
};
export const SUPPORTED_EVIDENCE = {
  "mit-usa-cambridge": ["enrollment", "gpa", "credential"],
};
export const LANGUAGE_KINDS = ["primary_language", "education", "employment"];
// Reviewed language checks (admissions_assessment.py) read only English-language background.
const EVIDENCE_LANGUAGE = "en";
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MIT_MAJOR_PROGRAM = "mit-bs-6-9";
const SCORED_CREDENTIAL = "sc0x-course-credential";
// [record key, input id, kept only for the MIT Course 6-9 program]
const ENROLLMENT_COUNTS = [
  ["units", "institutionEvidenceUnits", false],
  ["major_units", "institutionEvidenceMajorUnits", true],
  ["completed_major_subjects", "institutionEvidenceMajorSubjects", true],
];

/**
 * @typedef {(id: string) => string} ReadField Current value of the form control with this id.
 * @typedef {Record<string, string | number | boolean>} EvidenceRow
 * @typedef {{ row: EvidenceRow, error?: undefined } | { row?: undefined, error: { message: string, fieldId: string } }} EvidenceResult
 */

/** @returns {EvidenceResult} */
function invalid(message, fieldId) {
  return { error: { message, fieldId } };
}

function validDate(value, allowFuture = false) {
  if (!DATE_RE.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value) return false;
  return allowFuture || value <= new Date().toISOString().slice(0, 10);
}

/** @param {ReadField} read */
const trimmed = (read, id) => String(read(id) || "").trim();

const invalidDates = (fieldId) => invalid(t("profile.evidence.error.dates", "Check the dates for this evidence."), fieldId);

/**
 * @param {ReadField} read
 * @returns {EvidenceResult}
 */
export function readLanguageRow(read) {
  const kind = read("languageEvidenceKind");
  if (!LANGUAGE_KINDS.includes(kind)) {
    return invalid(t("profile.evidence.error.language", "Choose how you know English."), "languageEvidenceKind");
  }
  const row = { kind, language: EVIDENCE_LANGUAGE };
  if (kind === "primary_language") return { row };

  const country = trimmed(read, "languageEvidenceCountry");
  const qualification = read("languageEvidenceQualification");
  const startedOn = read("languageEvidenceStarted");
  const completedOn = read("languageEvidenceCompleted");
  const entirely = read("languageEvidenceEntirely");
  if (country) row.country = country.slice(0, 80);
  if (qualification) row.qualification_level = qualification;
  if (startedOn) row.started_on = startedOn;
  if (completedOn) row.completed_on = completedOn;
  row.status = read("languageEvidenceStatus") || "unknown";
  if (entirely === "yes") row.entirely_in_language = true;
  else if (entirely === "no") row.entirely_in_language = false;

  if ((startedOn && !validDate(startedOn)) || (completedOn && !validDate(completedOn)) || (startedOn && completedOn && startedOn > completedOn)) {
    return invalidDates("languageEvidenceStarted");
  }
  if (kind === "education" && !qualification) {
    return invalid(t("profile.evidence.error.qualification", "Choose the education level for this evidence."), "languageEvidenceQualification");
  }
  return { row };
}

/**
 * @param {ReadField} read
 * @param {EvidenceRow} row
 * @returns {EvidenceResult}
 */
function readEnrollment(read, row) {
  row.status = read("institutionEvidenceEnrollmentStatus") || "unknown";
  for (const [key, fieldId, majorOnly] of ENROLLMENT_COUNTS) {
    const raw = trimmed(read, fieldId);
    if (!raw) continue;
    const count = Number(raw);
    if (!Number.isInteger(count) || count < 0 || count > 10000) {
      return invalid(t("profile.evidence.error.units", "Enter a non-negative whole number of units."), "institutionEvidenceUnits");
    }
    if (!majorOnly || row.program_id === MIT_MAJOR_PROGRAM) row[key] = count;
  }
  const expectedCompletion = read("institutionEvidenceExpectedCompletion");
  if (expectedCompletion) {
    if (!validDate(expectedCompletion, true)) return invalidDates("institutionEvidenceExpectedCompletion");
    row.expected_completion_on = expectedCompletion;
  }
  return { row };
}

/**
 * @param {ReadField} read
 * @param {EvidenceRow} row
 * @returns {EvidenceResult}
 */
function readGpa(read, row) {
  const metric = read("institutionEvidenceMetric");
  const valueRaw = trimmed(read, "institutionEvidenceValue");
  const scaleRaw = trimmed(read, "institutionEvidenceScale");
  const value = Number(valueRaw);
  const scale = Number(scaleRaw);
  const term = trimmed(read, "institutionEvidenceTerm");
  if (!["overall", "technical"].includes(metric) || !valueRaw || !scaleRaw || !Number.isFinite(value) || !Number.isFinite(scale) || value < 0 || value > 5 || scale < 1 || scale > 5 || value > scale) {
    return invalid(t("profile.evidence.error.gpa", "Enter a GPA within its stated scale."), "institutionEvidenceValue");
  }
  Object.assign(row, { metric, value, scale });
  if (term) row.as_of_term = term.slice(0, 40);
  return { row };
}

/**
 * @param {ReadField} read
 * @param {EvidenceRow} row
 * @returns {EvidenceResult}
 */
function readCredential(read, row) {
  const credential = trimmed(read, "institutionEvidenceCredential");
  if (!credential) {
    return invalid(t("profile.evidence.error.credential", "Choose a listed credential."), "institutionEvidenceCredential");
  }
  row.credential_id = credential.slice(0, 128);
  row.status = read("institutionEvidenceCredentialStatus") || "unknown";
  const scoreRaw = trimmed(read, "institutionEvidenceCredentialScore");
  if (credential === SCORED_CREDENTIAL && scoreRaw) {
    const scorePercent = Number(scoreRaw);
    if (!Number.isFinite(scorePercent) || scorePercent < 0 || scorePercent > 100) {
      return invalid(t("profile.evidence.error.percentage", "Enter a score between 0 and 100 percent."), "institutionEvidenceCredentialScore");
    }
    row.score_percent = scorePercent;
  }
  const completedOn = read("institutionEvidenceCredentialDate");
  if (completedOn) {
    if (!validDate(completedOn)) return invalidDates("institutionEvidenceCredentialDate");
    row.completed_on = completedOn;
  }
  return { row };
}

const INSTITUTION_READERS = { enrollment: readEnrollment, gpa: readGpa, credential: readCredential };

/**
 * @param {ReadField} read
 * @returns {EvidenceResult}
 */
export function readInstitutionRow(read) {
  const universityId = read("institutionEvidenceUniversity");
  const kind = read("institutionEvidenceKind");
  if (!INSTITUTIONS.some(([id]) => id === universityId) || !SUPPORTED_EVIDENCE[universityId]?.includes(kind)) {
    return invalid(t("profile.evidence.error.institution", "Choose a supported university and evidence type."), "institutionEvidenceUniversity");
  }
  const row = { university_id: universityId, kind };
  const programId = trimmed(read, "institutionEvidenceProgram");
  if (programId) row.program_id = programId.slice(0, 128);
  return INSTITUTION_READERS[kind](read, row);
}
