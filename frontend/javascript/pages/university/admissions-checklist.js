// The requirements checklist of a read route: published minimums with the applicant's own status, the English line,
// one test and the documents. Overview and the comparison show the whole list; the Admission key facts show the minimums
// and the English line, with the same precedence, so the two never disagree about English.
import { getCurrentLanguage, t, tFormat } from "../../i18n.js";
import { translateAdmissionEntry } from "../../university-translations.js";
import { getExamDisplayName } from "../../utils/config.js";
import { DOCUMENT_LABEL_KEYS, TEST_ONLY_DOCUMENT } from "./admissions-documents.js";
import { englishRequirementItems } from "./admissions-english.js";
import { belowMinimumSectionsText, minimumNumber, missingSectionNames, sectionMinimumsText } from "./admissions-minimums.js";
import { readableFacts, requirementRecordsByFact } from "./admissions-route-reading.js";

const label = key => t(`university.admissions.key_facts.${key}`);
const MAX_CHECKLIST_ITEMS = 5;
const TEST_TOPICS = new Set(["academic_tests", "standardized_tests"]);
const DOCUMENT_TOPICS = new Set(["documents", "application_documents", "application_process"]);
const isString = value => typeof value === "string" && value.trim() !== "";

const REQUIREMENT_KINDS = { academic_requirement: "academic", language_requirement: "language", exam_alternatives: "exam", required_exam_presence: "exam" };
const examName = id => getExamDisplayName(id, { locale: getCurrentLanguage() });

// One item the applicant can add, named from the check's own missing parts; nothing is assumed about the values.
function missingInputItem(entry, alternatives = []) {
  const needs = new Set(entry.needs || []);
  if (entry.field === "gpa") return label("requirements_add_gpa");
  const part = needs.has("taken_on") && needs.has("components") ? "date_sections" : needs.has("taken_on") ? "date" : needs.has("components") ? "sections" : "result";
  // A test whose published rule names its sections (the UNT's literacy scores) says which ones to add.
  const sections = part.endsWith("sections") ? missingSectionNames(alternatives.find(alternative => alternative.exam_id === entry.exam)) : "";
  return tFormat(`university.admissions.key_facts.requirements_add_${part}${sections ? "_named" : ""}`, { exam: examName(entry.exam), sections });
}

// Tells the applicant what to add for checks whose evidence is missing, and which overall scores already meet a published minimum.
export function missingEvidenceNotes(checks) {
  const lines = [];
  for (const check of checks.filter(item => item.status === "missing" && REQUIREMENT_KINDS[item.kind])) {
    const items = [...new Set(check.kind === "required_exam_presence"
      ? (check.examIds || []).map(id => missingInputItem({ exam: id, needs: ["result"] })) : (check.missingInputs || []).map(entry => missingInputItem(entry, check.rule?.alternatives)))];
    if (!items.length) continue;
    lines.push(tFormat(`university.admissions.key_facts.requirements_need_${items.length > 1 ? "any" : "one"}`,
      { requirement: label(`requirements_kind_${REQUIREMENT_KINDS[check.kind]}`), items: items.join("; ") }));
  }
  if (!lines.length) return [];
  // Only the overall score of a test alternative is named; a met section minimum does not make the alternative met.
  const met = [...new Set(checks.flatMap(check => {
    const totals = new Set((check.rule?.alternatives || []).map(alternative => alternative.exam_id));
    return (check.provided?.minimum_checks || []).filter(item => item.status === "met" && totals.has(item.exam)).map(item => examName(item.exam));
  }))];
  return [...new Set(lines), ...(met.length ? [tFormat("university.admissions.key_facts.requirements_already_met", { items: met.join(", ") })] : [])];
}

// One accepted result as published: the test and its overall minimum, or the GPA and its scale.
function alternativeText(alternative) {
  if (alternative.profile_field === "gpa") {
    return Number.isFinite(alternative.minimum) ? tFormat(`university.admissions.key_facts.minimum_gpa${alternative.scale ? "_scale" : ""}`,
      { minimum: minimumNumber("", alternative.minimum), scale: alternative.scale }) : label("requirements_add_gpa");
  }
  const name = examName(alternative.exam_id);
  if (!Number.isFinite(alternative.minimum)) return name;
  const total = `${name} ${minimumNumber(alternative.exam_id, alternative.minimum)}`;
  // Section minimums stand beside the total, so a total that meets the minimum is never read as the whole requirement.
  const sections = sectionMinimumsText(alternative);
  return sections ? tFormat("university.admissions.key_facts.minimum_with_sections", { minimum: total, sections }) : total;
}

// What the applicant entered for a check, in the same plain form.
function providedText(provided) {
  if (!provided || typeof provided !== "object") return "";
  if (provided.exam && Number.isFinite(provided.score)) return `${examName(provided.exam)} ${minimumNumber(provided.exam, provided.score)}`;
  if (provided.field === "gpa" && Number.isFinite(provided.value)) return `GPA ${minimumNumber("", provided.value)}`;
  // A met GPA alternative reports the profile GPA with its scale ({gpa, gpa_scale}).
  if (Number.isFinite(provided.gpa)) {
    return Number.isFinite(provided.gpa_scale)
      ? tFormat("university.admissions.key_facts.minimum_gpa_scale", { minimum: minimumNumber("", provided.gpa), scale: provided.gpa_scale })
      : `GPA ${minimumNumber("", provided.gpa)}`;
  }
  return "";
}

// A profile link that opens the language editor at one English test, so a missing result or section score is entered in place.
const profileLanguageExamHref = exam => `/profile.html?language_exam=${encodeURIComponent(exam)}`;

/**
 * The applicant's English as the profile states it: a native English entry, another native language only, or nothing said.
 * @param {{languages?: Array<{code?: string, kind?: string, exam?: string, score?: number}>}} [profile] The API profile.
 * @returns {"native"|"not_native"|"unknown"}
 */
export function englishStatus(profile) {
  const native = (profile?.languages || []).filter(row => row?.kind === "native").map(row => String(row.code || "").toLowerCase());
  return native.includes("en") ? "native" : native.length ? "not_native" : "unknown";
}

/**
 * A published English-test recommendation for applicants whose first language is not English, as one checklist item.
 * It is never a pass or fail: the applicant's own result is shown beside it, and an unknown native language adds a hint.
 * @param {object|null} resolved The admissions-context response.
 * @param {{languages?: Array<object>}} [profile] The API profile, for the native language and English test results.
 * @returns {object|null} A checklist item, or null when no such recommendation applies or English is the applicant's native language.
 */
export function englishRecommendationItem(resolved, profile = {}) {
  const status = englishStatus(profile);
  if (status === "native") return null;
  const ids = new Set(resolved?.fact_groups?.requirements || []);
  const record = [...requirementRecordsByFact(resolved).values()].find(row => ids.has(row.fact_id)
    && row.category === "language_recommendation" && row.presence === "strongly_recommended"
    && row.non_native_english_only && Array.isArray(row.exams));
  if (!record) return null;
  const published = record.exams.filter(row => row.exam_id && Number.isFinite(row.minimum));
  const results = (profile?.languages || []).filter(row => row?.kind === "exam" && Number.isFinite(row.score));
  // The applicant's own test leads; without one, IELTS stands for the list, which stays on the Admission tab below.
  const own = published.find(row => results.some(result => result.exam === row.exam_id));
  const shown = own || published.find(row => row.exam_id === "IELTS") || published[0];
  if (!shown) return null;
  const result = own
    ? results.filter(entry => entry.exam === own.exam_id).reduce((best, entry) => (!best || entry.score > best.score ? entry : best), null)
    : null;
  const text = tFormat(`university.admissions.key_facts.recommended_english${Number.isFinite(shown.recommended) ? "_better" : ""}`, {
    exam: examName(shown.exam_id),
    minimum: minimumNumber(shown.exam_id, shown.minimum),
    better: Number.isFinite(shown.recommended) ? minimumNumber(shown.exam_id, shown.recommended) : "",
  });
  const mark = !result ? "recommended" : result.score >= shown.minimum ? "met" : "below";
  const resultText = result ? `${examName(result.exam)} ${minimumNumber(result.exam, result.score)}` : "";
  const have = !result ? "" : tFormat(`university.admissions.key_facts.minimum_have${mark === "below" ? "_below" : ""}`, { result: resultText });
  const hint = result ? null
    : status === "unknown" ? { text: label("recommended_english_native_hint"), href: "/profile.html?language=en" }
    : status === "not_native" ? { text: label("recommended_english_add_hint"), href: profileLanguageExamHref(shown.exam_id) }
    : null;
  return { kind: "language_recommendation", factId: record.fact_id, mark, text, note: label(`recommended_english_condition${status === "not_native" ? "_not_native" : ""}`),
    // A short form of the condition for the Overview, which has no room for the long note; it is not needed once the profile says English is not the first language.
    ...(status === "unknown" ? { condition: label("recommended_english_if_not_native") } : {}), ...(have ? { have } : {}),
    ...(hint ? { hint } : {}) };
}

// The path's published academic and language minimums as a short checklist, each with the applicant's own status:
// met, below the minimum, or what to add. Shared by the Admission key facts and the Overview "What you'll need" card.
// A language check that needs a result or section scores links to that test in the profile.
export function minimumChecklist(resolved) {
  const checks = resolved?.assessment?.activeChoice?.details?.checks || [];
  return checks.filter(check => REQUIREMENT_KINDS[check.kind]).map(check => {
    // A required test may come with only what to add (Imperial's TMUA), which still names the test.
    const named = ids => [...new Set(ids.filter(Boolean))].map(exam_id => ({ exam_id }));
    const alternatives = check.kind === "required_exam_presence" ? named(check.examIds || [])
      : check.rule?.alternatives?.length ? check.rule.alternatives : named((check.missingInputs || []).map(input => input.exam));
    const items = [...new Set(alternatives.map(alternativeText))];
    if (!items.length) return null;
    const requirement = label(`requirements_kind_${REQUIREMENT_KINDS[check.kind]}`);
    const text = tFormat(`university.admissions.key_facts.minimum_${items.length > 1 ? "any" : "one"}`, { requirement, items: items.join(", ") });
    const have = providedText(check.provided);
    const adds = check.status === "missing" ? [...new Set((check.missingInputs || []).map(entry => missingInputItem(entry, check.rule?.alternatives)))] : [];
    // A result already entered stays visible beside what is still missing, with whether its overall score meets the minimum.
    const overallMet = (check.provided?.minimum_checks || []).some(item => item.exam === check.provided?.exam && item.status === "met");
    // A total that meets the minimum while section scores are missing is checked in part: neither met nor still to prepare.
    const mark = { met: "met", unmet: "below" }[check.status] || (adds.length && overallMet ? "partial" : "todo");
    // A section below its minimum is named, because the overall score of the same result may meet it.
    const belowSections = mark === "below" && overallMet ? belowMinimumSectionsText(check.provided?.minimum_checks, check.provided?.exam) : "";
    const note = adds.length && have ? tFormat(`university.admissions.key_facts.minimum_have_${overallMet ? "overall_" : ""}add`, { result: have, items: adds.join(", ") })
      : adds.length ? tFormat("university.admissions.key_facts.minimum_add", { items: adds.join(", ") })
      // A result the check could not count (NU accepts SAT for Foundation only from international applicants) is not a pass.
      : have && belowSections ? tFormat("university.admissions.key_facts.minimum_have_below_sections", { result: have, sections: belowSections })
      : have ? tFormat(`university.admissions.key_facts.minimum_have${{ below: "_below", todo: "_unconfirmed" }[mark] || ""}`, { result: have }) : "";
    const detail = ["exam_alternatives", "required_exam_presence"].includes(check.kind) && Boolean(check.rule?.no_numeric_cutoff ?? check.no_numeric_cutoff)
      ? t("university.admissions.reading.no_numeric_cutoff") : "";
    const languageExam = check.kind === "language_requirement" && adds.length ? (check.missingInputs || []).find(input => input.exam)?.exam : "";
    const href = !adds.length ? "" : languageExam ? profileLanguageExamHref(languageExam) : "/profile.html";
    return { kind: REQUIREMENT_KINDS[check.kind], factId: check.factId, mark, text, note, ...(detail ? { detail } : {}), ...(href ? { href } : {}) };
  }).filter(Boolean);
}

/**
 * The checklist parts of a read route, each in display order.
 * English precedence: no line when a published language minimum is checked; otherwise the English requirement lines the
 * checks do not measure, then a recommendation for applicants whose first language is not English, then the published
 * language recommendation.
 * @param {object|null} resolved The admissions-context response.
 * @param {{languages?: Array<object>}|null} [profile] The API profile; null leaves out the profile-based recommendation.
 * @returns {{minimums: object[], tests: object[], language: object[], documents: object[]}}
 */
function checklistParts(resolved, profile) {
  const checks = new Map((resolved?.assessment?.activeChoice?.details?.checks || []).map(check => [check.factId, check]));
  const recordsByFact = requirementRecordsByFact(resolved);
  const item = (kind, row, text, soft = false, extra = {}) => ({ kind, factId: row.id, mark: markFor(checks.get(row.id), soft), text, ...extra });
  const structured = { tests: [], language: [], documents: [] };
  const plain = { tests: [], documents: [] };
  for (const row of readableFacts(resolved, { groups: ["requirements", "application"] })) {
    const record = recordsByFact.get(row.id);
    if (record?.category === "exam_presence") {
      const soft = isSoft(record.presence_kind || record.presence);
      const exams = listOr(record.alternatives.map(examName));
      structured.tests.push(item("tests", row, record.presence === "required" || !record.presence
        ? tFormat("university.ux2.needs.test", { exams })
        : tFormat("university.ux2.needs.test_other", { exams, presence: presenceLabel(record.presence) }), soft));
      continue;
    }
    if (record?.category === "language_recommendation") {
      const english = tFormat("university.ux2.needs.english", { presence: presenceLabel(record.presence) });
      // A recommendation that applies only when English is not the first language says so beside the test.
      const condition = isSoft(record.presence) && record.non_native_english_only ? `, ${t("university.ux2.needs.if_not_native")}` : "";
      structured.language.push(item("language", row, `${english}${condition}`, isSoft(record.presence)));
      continue;
    }
    const value = row.value;
    if (value && typeof value === "object" && !Array.isArray(value)) {
      if (Array.isArray(value.required) && value.required.every(isString) && DOCUMENT_TOPICS.has(row.topic)) {
        for (const [index, document] of value.required.entries()) {
          if (TEST_ONLY_DOCUMENT.test(document)) continue;
          const key = DOCUMENT_LABEL_KEYS[document];
          structured.documents.push(item("documents", row, key ? t(`university.admissions.reading.${key}`) : translateAdmissionEntry(row.id ? `${row.id}#/value/required/${index}` : "", document)));
        }
      }
    } else if (isString(value)) {
      // A university that publishes these as one sentence keeps its own (translated) wording.
      if (TEST_TOPICS.has(row.topic)) plain.tests.push(item("tests", row, translateAdmissionEntry(row.id ? `${row.id}#/value` : "", value), false, { prose: true }));
      else if (row.topic === "application_documents") plain.documents.push(item("documents", row, translateAdmissionEntry(row.id ? `${row.id}#/value` : "", value), false, { prose: true }));
    }
  }
  // Published numeric minimums (NU's IELTS and SAT, for example) say more than a test name, so they lead when assessed.
  const minimums = minimumChecklist(resolved);
  const kinds = new Set(minimums.map(entry => entry.kind));
  const tests = kinds.has("exam") || kinds.has("academic") ? []
    : structured.tests.slice(0, 1).concat(structured.tests.length ? [] : plain.tests.slice(0, 1));
  const englishLines = englishRequirementItems(resolved);
  const recommendation = profile === null || englishLines.length ? null : englishRecommendationItem(resolved, profile);
  const language = kinds.has("language") ? []
    : englishLines.length ? englishLines : recommendation ? [recommendation] : structured.language.slice(0, 1);
  const documents = structured.documents.length ? structured.documents : plain.documents.slice(0, 1);
  return { minimums, tests, language, documents };
}

/**
 * The key-facts part of the checklist: the published minimums and the English line.
 * @param {object|null} resolved The admissions-context response.
 * @param {{languages?: Array<object>}} [profile] The API profile.
 * @returns {object[]}
 */
export function keyFactsChecklist(resolved, profile = {}) {
  const { minimums, language } = checklistParts(resolved, profile);
  return [...minimums, ...language];
}

/**
 * Fact ids already summarized in the key-facts requirements checklist, so the reading section below does not repeat them.
 * @param {object|null} resolved The admissions-context response.
 * @param {{languages?: Array<object>}} [profile] The API profile.
 * @returns {Set<string>}
 */
export function coveredRequirementFactIds(resolved, profile = {}) {
  const { minimums, language } = checklistParts(resolved, profile);
  // English requirement lines stay in the reading section, which explains the levels and other tests.
  const ids = [...minimums, ...language.filter(entry => entry.kind === "language_recommendation")].map(entry => entry.factId);
  return new Set(ids.filter(Boolean));
}

// A short checklist of the tests, language test and documents the route publishes. Marks come from the applicant's
// own profile evidence: met, to add, or below a published minimum. Nothing here is a probability.
// `profile` (the API profile, optional) lets a recommended English test show the applicant's own result, as on the Admission tab.
export function checklistItems(resolved, profile = null) {
  const { minimums, tests, language, documents } = checklistParts(resolved, profile);
  const brief = ({ kind, factId, mark, text, note, href }) => ({ kind, factId, mark, text, ...(note ? { note } : {}), ...(href ? { href } : {}) });
  // The Overview has no room for the long condition note, so a recommendation keeps its short condition and the applicant's result.
  const languageLine = entry => entry.kind === "language_recommendation"
    ? { kind: "language", factId: entry.factId, mark: entry.mark,
      text: [entry.condition ? `${entry.text}, ${entry.condition}` : entry.text, entry.have].filter(Boolean).join(". ") }
    : { kind: entry.kind, factId: entry.factId, mark: entry.mark, text: entry.text, ...(entry.prose ? { prose: true } : {}) };
  return [...minimums.map(brief), ...tests, ...language.map(languageLine), ...documents].slice(0, MAX_CHECKLIST_ITEMS);
}

// A recommendation that is not checked against a minimum is shown as one, never as something still to prepare.
function markFor(check, soft = false) {
  return ({ met: "met", unmet: "below" })[check?.status] || (soft ? "recommended" : "todo");
}
const isSoft = presence => isString(presence) && presence !== "required";
const listOr = names => names.join(` ${t("university.ux2.or")} `);
const presenceLabel = presence => t(`university.ux2.needs.presence_${presence}`) || t(`university.admissions.catalog.enum.${presence}`) || String(presence).replaceAll("_", " ");
