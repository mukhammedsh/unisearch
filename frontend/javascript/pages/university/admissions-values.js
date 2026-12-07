/* frontend/javascript/pages/university/admissions-values.js */

import { escapeHtml, escapeHtmlAttr } from "../../utils/format.js";
import { getCurrentLanguage, t } from "../../i18n.js";
import { heroIcon } from "../../icons.js";
import { formatExamValue, getExamConfig, getExamDisplayName } from "../../utils/config.js";
import { translateAdmissionEntry, translateAdmissionField, translateFactSource, translateProgramName } from "../../university-translations.js";
import { safeUrl as safeSharedUrl } from "../shared/urls.js";
import { hasLabel, label, PREFIX } from "./admissions-labels.js";

export const escapePointer = segment => String(segment).replace(/~/g, "~0").replace(/\//g, "~1");
export const entryPointer = (prefix, segment) => (prefix ? `${prefix}/${escapePointer(segment)}` : "");

const INTERNAL_FIELDS = new Set([
  "id", "topic", "topics", "provenance", "attributes", "index_attributes", "source_locator",
  "review_attempts", "scope", "measurable", "blocksNumericScore",
  "addressed_conditions", "covered_check_ids", "subjects_field", "field", "mapping_reviewed_at", "score_strategy", "component_count",
  "origin", "university_id", "program_id", "option_ids", "route_ids", "applicant_routes", "cycles",
  "bulletin_external_admissions_field_present", "bulletin_internal_admissions_field_present", "bulletin_coterm_admissions_field_present",
  "legacy_field",
]);
const ENUM_LABELS = {
  source_conflict_requires_confirmation: "conflicting",
  strongly_recommended: "enum.strongly_recommended", not_stated: "enum.not_stated",
  not_published_on_this_page: "enum.not_published_on_this_page", paper: "enum.paper", digital: "enum.digital",
  preparation: "study_level.preparation", undergraduate: "study_level.undergraduate", masters: "study_level.masters", doctoral: "study_level.doctoral", professional: "study_level.professional", residency: "study_level.residency", non_degree: "study_level.non_degree",
  first_year: "applicant.first_year", transfer: "applicant.transfer", graduate: "applicant.graduate",
  self_reported_home_domestic: "fee.home", self_reported_international_overseas: "fee.overseas",
  required: "enum.required", not_required: "enum.not_required", recommended: "enum.recommended",
  unknown: "unknown", published: "published", unassessed: "unassessed", not_published: "not_published", needs_review: "needs_review",
  enrolled: "enum.enrolled", completed: "enum.completed", in_progress: "enum.in_progress", not_started: "enum.not_started",
  overall: "enum.overall", technical: "enum.technical", major: "enum.major",
  required_coursework: "enum.required_coursework", study_period_or_pathway: "enum.study_period_or_pathway",
  project_or_dissertation: "enum.project_or_dissertation", student_choice_coursework: "enum.student_choice_coursework",
  published_catalog_expected_length: "enum.published_catalog_expected_length",
  catalog_metadata_not_fixed_individual_duration: "enum.catalog_metadata_not_fixed_individual_duration",
  required_if_applicable: "enum.required_if_applicable", not_accepted: "enum.not_accepted", not_set: "unknown",
  prior_cycle_only: "enum.prior_cycle_only", published_current_page_cycle: "enum.published_current_page_cycle",
  same_all_statuses: "enum.same_all_statuses", postgraduate_taught: "enum.postgraduate_taught",
  independent_award_entry: "enum.independent_award_entry", course_application: "enum.course_application",
  post_admission_major: "enum.post_admission_major", institution_wide: "enum.institution_wide",
  program_specific: "enum.program_specific", route_wide: "enum.route_wide",
  academic_year: "enum.academic_year", one_time: "enum.one_time",
};
// Structured snake_case codes are shown through localized `enum.<code>` labels; codes without one are humanized, never shown raw.
const CODE_VALUE = /^[a-z][a-z0-9]*(?:_[a-z0-9]+)+$/;
const CODE_IN_TEXT = /(?<![\w@./-])[a-z][a-z0-9]*(?:_[a-z0-9]+)+(?![\w@/-])/g;
const humanizeCode = code => { const words = code.replaceAll("_", " "); return words.charAt(0).toUpperCase() + words.slice(1); };
const codeLabel = code => t(`${PREFIX}enum.${code}`, humanizeCode(code));
export const localizeCodeTokens = text => String(text).replace(CODE_IN_TEXT, code => codeLabel(code));

export const safeUrl = (value) => safeSharedUrl(value, { allowImplicitHttps: false });

export function sourceLink(url, title = label("source"), { sourceId = "", pretranslated = false } = {}) {
  const safe = safeUrl(url);
  const localizedTitle = pretranslated ? title : translateFactSource(title, title, { sourceId });
  return safe ? `<a href="${escapeHtmlAttr(safe)}" target="_blank" rel="noopener noreferrer">${escapeHtml(localizedTitle)}${heroIcon("arrow-top-right-on-square", "ui-icon ui-icon--16 admissions-catalog__source-icon")}</a>` : "";
}

function internalField(key) {
  if (["exam_id", "credential_id"].includes(key)) return false;
  // Selector fields are join keys into the source page markup, not applicant-facing facts.
  return INTERNAL_FIELDS.has(key) || /(?:^|_)(?:ids?|hash|sha256|refs?)$/.test(key) || /(?:Id|Ids|Revision|Hash)$/.test(key) || /selector/i.test(key);
}

// A nested `scope` list of course names is published content; the record-level `scope` object stays internal.
const publishedScopeList = (key, entry) => key === "scope" && Array.isArray(entry) && entry.length > 0 && entry.every(item => typeof item === "string");

function fieldLabel(key, referenceLabels = {}) {
  if (key === "assessment_state") return escapeHtml(label("field.status"));
  if (Object.hasOwn(referenceLabels, key)) return escapeHtml(translateProgramName(referenceLabels[key], referenceLabels[key], { optionId: key }));
  if (getExamConfig(key)) return escapeHtml(getExamDisplayName(key, { locale: getCurrentLanguage() }));
  const localized = t(`${PREFIX}field.${key}`);
  if (localized) return escapeHtml(localized);
  const text = key.replace(/([a-z])([A-Z])/g, "$1 $2").replaceAll("_", " ");
  const field = text.charAt(0).toUpperCase() + text.slice(1);
  return escapeHtml(translateAdmissionField(key, field));
}

function scalar(value, referenceLabels = {}, entryId = "") {
  if (value === null || value === undefined) return escapeHtml(label("unknown"));
  if (typeof value === "boolean") return escapeHtml(label(value ? "yes" : "no"));
  if (typeof value === "number") {
    const locale = { eng: "en-US", rus: "ru-RU", kaz: "kk-KZ" }[getCurrentLanguage()];
    const [mantissa, exponent = "0"] = String(value).toLowerCase().split("e");
    const fractionDigits = Math.min(20, (mantissa.split(".")[1] || "").length + Math.max(0, Number(exponent) || 0));
    return new Intl.NumberFormat(locale, { maximumFractionDigits: fractionDigits }).format(value);
  }
  const text = String(value);
  if (Object.hasOwn(referenceLabels, text)) return escapeHtml(translateProgramName(referenceLabels[text], referenceLabels[text], { optionId: text }));
  const languageKinds = { education: "Education", employment: "Work experience", primary_language: "First language" };
  if (Object.hasOwn(languageKinds, text)) return escapeHtml(t(`profile.evidence.language_kind.${text}`, languageKinds[text]));
  if (/^(?:source-[a-f0-9]+|[a-f0-9]{32,}|[a-f0-9-]{36})$/i.test(text)) return "";
  if (ENUM_LABELS[text]) return escapeHtml(label(ENUM_LABELS[text]));
  if (hasLabel(`kind.${text}`)) return escapeHtml(label(`kind.${text}`));
  if (getExamConfig(text) || /^(?:TOEFL|GMAT|IELTS|DUOLINGO|CAMBRIDGE)_/.test(text)) return escapeHtml(getExamDisplayName(text));
  if (/^https?:\/\//i.test(text)) return sourceLink(text);
  if (CODE_VALUE.test(text)) return escapeHtml(codeLabel(text));
  const localized = localizeCodeTokens(text);
  const translated = entryId ? translateAdmissionEntry(entryId, "") : "";
  if (translated) return escapeHtml(translated);
  if (!entryId) {
    const program = translateProgramName(text);
    if (program !== text) return escapeHtml(program);
  }
  return escapeHtml(translateAdmissionEntry("", localized));
}

// Prepared bulletin notes can embed a Python dict literal, e.g. "...: {'externalAdmissions': True}.".
// The literal is split on commas and each entry is matched on its own, so no pattern can backtrack across entries.
const PYTHON_DICT_ENTRY = /^'([A-Za-z]\w*)'\s*:\s*(True|False|None|-?\d+(?:\.\d+)?)$/;

function pythonDictFlags(text) {
  const trimmed = text.trim();
  const end = trimmed.endsWith("}.") ? trimmed.length - 2 : trimmed.endsWith("}") ? trimmed.length - 1 : -1;
  const start = trimmed.lastIndexOf("{", end);
  if (end < 0 || start < 0) return null;
  const parts = trimmed.slice(start + 1, end).split(",").map(part => part.trim());
  if (parts.at(-1) === "") parts.pop();
  const entries = parts.map(part => PYTHON_DICT_ENTRY.exec(part));
  if (!entries.length || entries.some(entry => !entry)) return null;
  const flags = Object.fromEntries(entries.map(([, key, raw]) => [key,
    raw === "True" ? true : raw === "False" ? false : raw === "None" ? null : Number(raw)]));
  return { note: trimmed.slice(0, start).trim().replace(/:$/, "").trim(), flags };
}

export function renderAdmissionsValue(value, referenceLabels = {}, idPrefix = "") {
  if (typeof value === "string") {
    const dict = pythonDictFlags(value);
    if (dict) {
      const note = dict.note ? `<p>${escapeHtml(translateAdmissionEntry("", dict.note))}</p>` : "";
      return `${note}${renderAdmissionsValue(dict.flags, referenceLabels)}`;
    }
  }
  if (Array.isArray(value)) {
    // Identical rendered items add no information, so each is shown once.
    const items = [...new Set(value.map((item, idx) => renderAdmissionsValue(item, referenceLabels, entryPointer(idPrefix, idx))).filter(Boolean))];
    return items.length ? `<ul class="admissions-catalog__items">${items.map(item => `<li>${item}</li>`).join("")}</ul>` : "";
  }
  if (value && typeof value === "object") {
    const entries = Object.entries(value).filter(([key, entry]) => !internalField(key)
      || publishedScopeList(key, entry)
      || (key === "applicant_routes" && Array.isArray(entry) && entry.some(item => item && typeof item === "object"))).map(([key, entry]) => {
      const content = key === "score" && Number.isFinite(entry) && getExamConfig(value.exam)
        ? escapeHtml(formatExamValue(value.exam, value, { locale: getCurrentLanguage() })) : renderAdmissionsValue(entry, referenceLabels, entryPointer(idPrefix, key));
      return content ? `<div class="admissions-catalog__entry"><dt>${fieldLabel(key, referenceLabels)}</dt><dd>${content}</dd></div>` : "";
    }).filter(Boolean);
    return entries.length ? `<dl class="admissions-catalog__values">${entries.join("")}</dl>` : "";
  }
  return scalar(value, referenceLabels, idPrefix);
}
