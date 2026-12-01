import { API_BASE, getExamDisplayName } from "../../utils.js";
import { getCurrentLanguage, t, tFormat } from "../../i18n.js";
import {
  KIND_CEFR,
  KIND_EXAM,
  KIND_NATIVE,
  findEditedLanguageIndex,
  getBreakdownScheme,
  getExam,
  getExamInputMode,
  getLangLabel,
  normalizeBreakdownDefs,
  normalizeKind,
  normalizeLangEntry,
  usesOverallScoreInput,
  validateExamScore,
} from "./language-helpers.js";

/**
 * Returns the normalized, non-null language proof entries from a profile object.
 * @param {{ languages?: Array<Record<string, any>> } | null | undefined} profile
 * @returns {Array<Record<string, any>>}
 */
export function getNormalizedLanguageEntries(profile) {
  return (Array.isArray(profile?.languages) ? profile.languages : [])
    .map(normalizeLangEntry)
    .filter(Boolean);
}

/**
 * Finds the index of an existing entry matching a draft's identity key.
 * @param {Array<Record<string, any>>} entries
 * @param {{ code?: string, kind?: string, exam?: string, taken_on?: string } | null} draft
 * @returns {number}
 */
export function findExistingLanguageEntryIndex(entries, draft) {
  const list = Array.isArray(entries) ? entries : [];
  const item = draft && typeof draft === "object" ? draft : null;
  if (!item?.code || !item?.kind) return -1;
  if (item.kind === KIND_EXAM) {
    if (!item.exam) return -1;
    return list.findIndex((x) => (
      x.code === item.code
      && x.kind === item.kind
      && x.exam === item.exam
      && String(x.taken_on || "") === String(item.taken_on || "")
    ));
  }
  return list.findIndex((x) => x.code === item.code && x.kind === item.kind);
}

/**
 * Builds the identity draft used to decide whether the action button reads "Add" or "Edit".
 * @param {{ code?: string, kind?: string, exam?: string, takenOn?: string }} values
 * @returns {{ code: string, kind: string, exam?: string, taken_on?: string } | null}
 */
export function buildLanguageDraftFromValues({ code, kind, exam, takenOn }) {
  const cleanCode = String(code || "").trim().toLowerCase();
  const cleanKind = normalizeKind(kind);
  if (!cleanCode || !cleanKind) return null;
  if (cleanKind === KIND_EXAM) {
    const cleanExam = String(exam || "").trim();
    if (!cleanExam) return null;
    const cleanTakenOn = String(takenOn || "").trim();
    return { code: cleanCode, kind: cleanKind, exam: cleanExam, ...(cleanTakenOn ? { taken_on: cleanTakenOn } : {}) };
  }
  return { code: cleanCode, kind: cleanKind };
}

/**
 * Reports whether the language editor currently holds unsaved draft input.
 * @param {{ kind?: string, examValues?: Array<string | null | undefined> }} state
 * @returns {boolean}
 */
export function isLanguageEditorDirty({ kind, examValues = [] }) {
  const cleanKind = normalizeKind(kind);
  if (cleanKind === KIND_NATIVE || cleanKind === KIND_CEFR) return true;
  if (cleanKind !== KIND_EXAM) return false;
  return examValues.some((value) => String(value || "").trim().length > 0);
}

/**
 * Validates an optional ISO exam date (`YYYY-MM-DD`, not in the future, and not partially entered).
 * @param {string} takenOn
 * @param {{ badInput?: boolean, todayIso?: string }} [options]
 * @returns {boolean}
 */
export function isValidLanguageTakenOn(takenOn, { badInput = false, todayIso = new Date().toISOString().slice(0, 10) } = {}) {
  if (badInput) return false;
  if (!takenOn) return true;
  return /^\d{4}-\d{2}-\d{2}$/.test(takenOn) && takenOn <= todayIso;
}

/**
 * Computes the automatic overall score when all fixed breakdown sections are filled.
 * @param {Record<string, any>} examObj
 * @param {string} examId
 * @param {Array<{ score: number }>} components
 * @returns {number}
 */
export function computeBreakdownAutoScore(examObj, examId, components) {
  const scheme = getBreakdownScheme(examObj);
  const values = components.map((item) => Number(item.score));
  const autoStrategy = String(
    scheme.auto_total_strategy
    || (String(examObj?.id || examId).toUpperCase().startsWith("IELTS") ? "average" : "sum")
  ).trim().toLowerCase();
  let total = values.reduce((sum, value) => sum + value, 0);
  if (autoStrategy === "average" && values.length > 0) {
    total = Math.round((total / values.length) * 2) / 2;
  }
  return total;
}

/**
 * Validates all user inputs in the language form and produces the `/languages/validate` payload.
 * @param {{
 *   cfg: Record<string, any>,
 *   code: string,
 *   kind: string,
 *   cefrLevel?: string | number,
 *   examId?: string,
 *   overallScoreRaw?: string,
 *   takenOn?: string,
 *   takenOnBadInput?: boolean,
 *   breakdownValues?: Record<string, string>,
 *   todayIso?: string,
 * }} input
 * @returns {
 *   | { ok: true, payload: Record<string, any> }
 *   | { ok: false, error: string, focusTarget?: "takenOn" | "breakdown", focusExam?: string }
 * }
 */
export function validateLanguageSubmission(input) {
  const {
    cfg,
    cefrLevel,
    overallScoreRaw = "",
    takenOnBadInput = false,
    breakdownValues = {},
    todayIso = new Date().toISOString().slice(0, 10),
  } = input;

  const code = String(input.code || "").trim().toLowerCase();
  const kind = normalizeKind(input.kind);
  if (!code || !kind) {
    return { ok: false, error: t("languages.error.choose_language_type", "Choose language and type") };
  }

  const takenOn = kind === KIND_EXAM ? String(input.takenOn || "").trim() : "";
  if (kind === KIND_EXAM && !isValidLanguageTakenOn(takenOn, { badInput: takenOnBadInput, todayIso })) {
    return {
      ok: false,
      error: t("profile.evidence.error.dates", "Check the dates for this evidence."),
      focusTarget: "takenOn",
    };
  }

  if (kind === KIND_NATIVE) {
    return { ok: true, payload: { code, kind } };
  }

  if (kind === KIND_CEFR) {
    const level = Number(cefrLevel);
    if (!Number.isInteger(level) || level < 1 || level > 6) {
      return { ok: false, error: t("languages.error.choose_cefr", "Choose CEFR level") };
    }
    return { ok: true, payload: { code, kind, level } };
  }

  const examId = String(input.examId || "").trim();
  const examObj = getExam(cfg, code, examId);
  if (!examObj) {
    return { ok: false, error: t("languages.error.choose_exam", "Choose exam") };
  }

  const payload = { code, kind, exam: examId, ...(takenOn ? { taken_on: takenOn } : {}) };
  const examMode = getExamInputMode(examObj);

  if (examMode === "number") {
    const parsedTotal = validateExamScore(examObj, code, overallScoreRaw, { required: true });
    if (parsedTotal.error) return { ok: false, error: parsedTotal.error };
    payload.score = parsedTotal.score;
    return { ok: true, payload };
  }

  if (examMode === "subject_breakdown") {
    const definitions = normalizeBreakdownDefs(getBreakdownScheme(examObj).fixed_components);
    const components = [];
    for (const def of definitions) {
      const raw = String(breakdownValues[def.exam] || "").trim();
      if (!raw) continue;
      const childExam = getExam(cfg, code, def.exam);
      const parsed = validateExamScore(childExam || { id: def.exam }, code, raw, { required: false });
      if (parsed.error) {
        return { ok: false, error: parsed.error, focusTarget: "breakdown", focusExam: def.exam };
      }
      if (!parsed.empty) components.push({ exam: def.exam, score: parsed.score });
    }

    if (components.length === definitions.length && definitions.length > 0) {
      payload.score = computeBreakdownAutoScore(examObj, examId, components);
      payload.details = { components };
      return { ok: true, payload };
    }

    // Sections are optional: without a full set the applicant's overall score is the evidence.
    if (!usesOverallScoreInput(examObj)) {
      return { ok: false, error: t("languages.exam_breakdown_required", "Enter a score for every section") };
    }
    const parsedTotal = validateExamScore(examObj, code, overallScoreRaw, { required: true });
    if (parsedTotal.error) return { ok: false, error: parsedTotal.error };
    payload.score = parsedTotal.score;
    if (components.length) payload.details = { components };
    return { ok: true, payload };
  }

  return { ok: true, payload };
}

/**
 * Merges a validated entry into existing saved language rows without mutating the source array.
 * Keeps the edited row in place when language/kind/exam match, deduplicating date collisions.
 * @param {Array<Record<string, any>>} existingRows
 * @param {Record<string, any> | null} submittedEditingEntry
 * @param {Record<string, any>} validatedEntry
 * @returns {{ entries: Array<Record<string, any>>, isUpdate: boolean }}
 */
export function mergeValidatedLanguageEntry(existingRows, submittedEditingEntry, validatedEntry) {
  const rows = Array.isArray(existingRows) ? [...existingRows] : [];
  const existsIdx = rows.findIndex((row) => (
    row.code === validatedEntry.code
    && row.kind === validatedEntry.kind
    && (validatedEntry.kind !== KIND_EXAM
      || (row.exam === validatedEntry.exam && String(row.taken_on || "") === String(validatedEntry.taken_on || "")))
  ));
  const editedIdx = findEditedLanguageIndex(rows.map(normalizeLangEntry), submittedEditingEntry, validatedEntry);
  const isUpdate = editedIdx >= 0 || existsIdx >= 0;

  if (editedIdx >= 0) {
    rows[editedIdx] = validatedEntry;
    if (existsIdx >= 0 && existsIdx !== editedIdx) rows.splice(existsIdx, 1);
  } else if (existsIdx >= 0) {
    rows[existsIdx] = validatedEntry;
  } else {
    rows.push(validatedEntry);
  }

  return { entries: rows, isUpdate };
}

/**
 * Removes the first normalized language entry matching a serialized row key.
 * @param {Array<Record<string, any>>} entries
 * @param {string} removedKey
 * @returns {{ entries: Array<Record<string, any>>, removed: boolean }}
 */
export function removeLanguageEntryByKey(entries, removedKey) {
  const list = Array.isArray(entries) ? entries : [];
  const at = list.findIndex((entry) => JSON.stringify(entry) === removedKey);
  if (at < 0) return { entries: list, removed: false };
  return { entries: list.toSpliced(at, 1), removed: true };
}

/**
 * Formats the success toast copy shown after adding or updating a language entry.
 * @param {Record<string, any>} cfg
 * @param {Record<string, any>} entry
 * @param {{ isUpdate: boolean, valueLabel?: string, locale?: string }} options
 * @returns {string}
 */
export function formatLanguageSavedToast(cfg, entry, { isUpdate, valueLabel = "", locale = getCurrentLanguage() } = {}) {
  if (entry?.kind === KIND_EXAM && valueLabel) {
    const langLabel = getLangLabel(cfg, entry.code);
    const examLabel = getExamDisplayName(entry.exam, { langCode: entry.code, locale });
    return isUpdate
      ? tFormat("languages.updated_value", { language: langLabel, exam: examLabel, value: valueLabel }, `Updated ${langLabel} ${examLabel}: ${valueLabel}`)
      : tFormat("languages.added_value", { language: langLabel, exam: examLabel, value: valueLabel }, `Added ${langLabel} ${examLabel}: ${valueLabel}`);
  }
  return isUpdate
    ? t("languages.updated", "Language updated")
    : t("languages.added", "Language added");
}

/**
 * Resolves which editor entry and focus target to open for deep links (`?language_exam=` / `?language=`).
 * @param {Record<string, any>} cfg
 * @param {Array<Record<string, any>>} entries
 * @param {{ exam?: string, code?: string, fallbackCode?: string }} options
 * @returns {{ entry: Record<string, any>, saved: Record<string, any> | null, isNativePicker: boolean } | null}
 */
export function resolveDeepLinkLanguageTarget(cfg, entries, { exam = "", code = "", fallbackCode = "" } = {}) {
  const cleanExam = String(exam || "").trim();
  const cleanCode = String(code || "").trim().toLowerCase();
  if (!cleanExam && !cleanCode) return null;

  const lang = cleanCode || "en";
  if (!(cfg?.languages || []).some((row) => row.code === lang)) return null;
  if (cleanExam && !getExam(cfg, lang, cleanExam)) return null;

  const list = Array.isArray(entries) ? entries : [];
  const saved = cleanExam
    ? list.findLast((entry) => entry.code === lang && entry.kind === KIND_EXAM && entry.exam === cleanExam) || null
    : null;
  const entry = saved || (cleanExam ? { code: lang, kind: KIND_EXAM, exam: cleanExam } : { code: fallbackCode, kind: KIND_NATIVE });
  return { entry, saved, isNativePicker: !cleanExam };
}

/**
 * Validates a language submission payload against `/languages/validate` and normalizes the returned entry.
 * @param {Record<string, any>} payload
 * @param {AbortSignal} [signal]
 * @returns {Promise<Record<string, any>>}
 */
export async function postLanguageValidation(payload, signal) {
  const res = await fetch(`${API_BASE}/languages/validate`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    signal,
  });
  let json = {};
  try {
    json = await res.json();
  } catch {
    json = {};
  }
  if (!res.ok) {
    const error = new Error("language_validate_failed");
    error.detail = json?.detail || json?.message || json?.error || "";
    throw error;
  }
  const entry = normalizeLangEntry(json?.language);
  if (!entry) throw new Error("Server returned invalid language data");
  return entry;
}
