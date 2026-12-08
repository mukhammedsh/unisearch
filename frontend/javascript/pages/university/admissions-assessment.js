/* frontend/javascript/pages/university/admissions-assessment.js */

import { escapeHtml, escapeHtmlAttr } from "../../utils/format.js";
import { getCurrentLanguage, t, tFormat, tPlural } from "../../i18n.js";
import { heroIcon } from "../../icons.js";
import { routeGuideSection } from "../../routes.js";
import { formatExamValue, getExamConfig, getExamDisplayName } from "../../utils/config.js";
import { translateAdmissionEntry, translateProgramName } from "../../university-translations.js";
import { hasLabel, label, PREFIX } from "./admissions-labels.js";
import { factTitle, hasPublishedIdentity, periodLine, recordStatusLine, scope, sources, sourcesBlock } from "./admissions-records.js";
import { renderAdmissionsValue } from "./admissions-values.js";
import { readableFacts } from "./admissions-route-reading.js";

function countedMinimumLabel(exam, minimum) {
  const scheme = getExamConfig(exam)?.breakdown_scheme;
  const component = minimum.exam_ids?.[0] || scheme?.selectable_components?.[0] || scheme?.fixed_components?.[0];
  const subject = typeof component === "object" ? component.exam : component || exam;
  return tFormat(`${PREFIX}counted_minimum`, { count: minimum.count, minimum: formatExamValue(subject, minimum.minimum, { locale: getCurrentLanguage(), context: "requirement" }) });
}

function renderAssessmentRule(rule, referenceLabels) {
  if (!rule) return "";
  rule = Object.fromEntries(Object.entries(rule).filter(([key]) => key !== "kind"));
  if (!Array.isArray(rule?.alternatives)) return renderAdmissionsValue(rule, referenceLabels);
  return renderAdmissionsValue({ ...rule, alternatives: rule.alternatives.map(alternative => ({
    ...alternative,
    ...(alternative.exam_id && alternative.minimum != null ? { minimum: formatExamValue(alternative.exam_id, alternative.minimum, { locale: getCurrentLanguage(), context: "requirement" }) } : {}),
    ...(alternative.component_minimums ? { component_minimums: Object.fromEntries(Object.entries(alternative.component_minimums).map(([exam, minimum]) => [exam, formatExamValue(exam, minimum, { locale: getCurrentLanguage(), context: "requirement" })])) } : {}),
    ...(alternative.components_at_least ? { components_at_least: countedMinimumLabel(alternative.exam_id, alternative.components_at_least) } : {}),
  })) }, referenceLabels);
}

function renderMinimumChecks(provided) {
  const checks = Array.isArray(provided?.minimum_checks) ? provided.minimum_checks : [];
  if (!checks.length) return "";
  const format = (exam, value) => value == null ? t("admission.requirements_fit.check.not_provided", "Not provided")
    : formatExamValue(exam, value, { locale: getCurrentLanguage() });
  const rows = checks.map(check => {
    const counted = check.minimum && typeof check.minimum === "object";
    const minimum = counted ? countedMinimumLabel(check.exam, check.minimum) : format(check.exam, check.minimum);
    const reported = counted ? tFormat(`${PREFIX}counted_provided`, { reported: check.provided?.reported ?? label("unknown"), met: check.provided?.meeting_minimum ?? label("unknown") }) : format(check.exam, check.provided);
    const status = ["met", "unmet", "missing", "unassessed"].includes(check.status) ? check.status : "unassessed";
    return `<li data-minimum-exam="${escapeHtmlAttr(check.exam)}" data-minimum-status="${status}"><strong>${escapeHtml(getExamDisplayName(check.exam, { locale: getCurrentLanguage() }))}</strong><span> · ${escapeHtml(label("minimum"))}: ${escapeHtml(minimum)}</span><span> · ${escapeHtml(label("provided"))}: ${escapeHtml(reported)}</span><span> · ${escapeHtml(label(status))}</span></li>`;
  }).join("");
  return `<ul class="admissions-catalog__items" data-minimum-checks>${rows}</ul>`;
}

const LANGUAGE_EVIDENCE_KINDS = new Set(["education", "employment", "primary_language"]);
const INSTITUTIONAL_EVIDENCE_KINDS = new Set(["enrollment", "gpa", "credential"]);
// Fact domains whose records are rendered beside the assessment on the Admission tab.
export const ASSESSMENT_RECORD_DOMAINS = ["requirements", "application", "offer_enrollment", "reference"];

const EVIDENCE_LABELS = {
  degree_units: "Total degree units", major_units: "Units in the major requirements", major_subjects_short: "Major subjects",
  expected_completion: "Expected completion", as_of_term: "As of term", credential_other: "Program credential",
  "entirely.yes": "Yes, entirely", "entirely.no": "No",
  "metric.overall": "Overall GPA", "metric.technical": "Technical GPA", "metric.major": "Major GPA",
  "status.completed": "Completed", "status.in_progress": "In progress", "status.enrolled": "Enrolled", "status.on_leave": "On leave", "status.not_enrolled": "Not enrolled", "status.unknown": "Not specified",
  "language_kind.primary_language": "First language", "language_kind.education": "Education", "language_kind.employment": "Work experience",
  "institution_kind.enrollment": "Enrollment or course progress", "institution_kind.gpa": "Program GPA", "institution_kind.credential": "Program credential",
};

// Applicant evidence reads as one sentence; internal field names such as "Code" or "Kind" are never shown.
function evidenceLine(row, resolved) {
  const text = (key, raw = "") => t(`profile.evidence.${key}`, EVIDENCE_LABELS[key] ?? raw);
  const detail = (key, value) => value === null || value === undefined || value === "" ? "" : `${text(key)}: ${value}`;
  if (LANGUAGE_EVIDENCE_KINDS.has(row.kind)) {
    const entirely = typeof row.entirely_in_language === "boolean" ? text(`entirely.${row.entirely_in_language ? "yes" : "no"}`) : "";
    const qualification = row.qualification_level ? text(`qualification.${row.qualification_level}`, row.qualification_level) : "";
    return [[text(`language_kind.${row.kind}`, row.kind), String(row.language || "").toUpperCase()].filter(Boolean).join(" · "),
      row.country, qualification, row.started_on, row.completed_on, entirely].filter(Boolean).join(" · ");
  }
  const credential = row.kind === "credential"
    ? [row.credential_id && resolved.reference_labels?.[row.credential_id] ? translateProgramName(resolved.reference_labels[row.credential_id], resolved.reference_labels[row.credential_id], { optionId: row.credential_id }) : text("credential_other"),
      row.score_percent !== null && row.score_percent !== undefined ? `${row.score_percent}%` : ""].filter(Boolean).join(" ") : "";
  return [text(`institution_kind.${row.kind}`, row.kind),
    row.study ? `${label("field.study")}: ${translateProgramName(row.study, row.study, { optionId: row.program_id })}` : "",
    row.kind === "gpa" ? `${text(`metric.${row.metric}`, row.metric)}: ${row.value}/${row.scale}` : "", credential,
    row.kind !== "gpa" && row.status ? text(`status.${row.status}`, row.status) : "",
    detail("degree_units", row.units), detail("major_units", row.major_units), detail("major_subjects_short", row.completed_major_subjects),
    detail("expected_completion", row.expected_completion_on), detail("as_of_term", row.as_of_term)].filter(Boolean).join(" · ");
}

function renderEvidenceList(rows, resolved) {
  const lines = rows.map(row => evidenceLine(row, resolved)).filter(Boolean);
  return lines.length ? `<ul class="admissions-catalog__items" data-reported-evidence>${lines.map(line => `<li>${escapeHtml(line)}</li>`).join("")}</ul>` : "";
}

const ATTEMPT_KEYS = new Set(["id", "exam", "score", "raw_value", "display_value", "taken_on", "details", "code", "kind", "minimum_checks"]);

// A reported test attempt: one line with the test, its result and date, then any section results.
function renderReportedAttempt(attempt) {
  const locale = getCurrentLanguage();
  const hasScore = Number.isFinite(attempt.score) && getExamConfig(attempt.exam);
  const result = hasScore ? formatExamValue(attempt.exam, attempt, { locale }) : String(attempt.display_value ?? attempt.raw_value ?? attempt.score ?? "");
  const line = [`${getExamDisplayName(attempt.exam, { locale })}${result ? `: ${result}` : ""}`,
    attempt.taken_on ? `${label("field.taken_on")}: ${attempt.taken_on}` : ""].filter(Boolean).join(" · ");
  const rest = Object.fromEntries(Object.entries(attempt).filter(([key]) => !ATTEMPT_KEYS.has(key) || key === "details"));
  return `<p class="admissions-catalog__reported">${escapeHtml(line)}</p>${renderAdmissionsValue(rest)}`;
}

function renderReportedEvidence(value, resolved) {
  if (Array.isArray(value)) {
    const items = value.map(item => renderReportedEvidence(item, resolved)).filter(Boolean);
    return items.length ? `<ul class="admissions-catalog__items">${items.map(item => `<li>${item}</li>`).join("")}</ul>` : "";
  }
  if (!value || typeof value !== "object") return renderAdmissionsValue(value, resolved.reference_labels);
  if (typeof value.exam === "string") return renderReportedAttempt(value);
  if (LANGUAGE_EVIDENCE_KINDS.has(value.kind) || INSTITUTIONAL_EVIDENCE_KINDS.has(value.kind)) return `<p class="admissions-catalog__reported">${escapeHtml(evidenceLine(value, resolved))}</p>`;
  const wrapped = ["exams", "institutional_evidence", "possible_exemption_evidence", "self_reported_exemption"].filter(key => value[key] !== null && value[key] !== undefined);
  if (wrapped.length) return wrapped.map(key => renderReportedEvidence(value[key], resolved)).join("");
  return renderAdmissionsValue(Object.fromEntries(Object.entries(value).filter(([key]) => !["code", "kind"].includes(key))), resolved.reference_labels);
}

const CHECK_STATUSES = new Set(["met", "unmet", "missing", "unassessed"]);
const GENERIC_CHECK_KINDS = new Set(["published_rule", "conditional_rule", "unresolved_rule", "stale_annotation", "source_state"]);
const checkStatus = check => CHECK_STATUSES.has(check.status) ? check.status : "unassessed";

function reportedEvidenceRows(assessment, resolved) {
  const reported = assessment.reportedEvidence || {};
  return [
    ...(reported.language_evidence || []),
    ...(reported.institutional_evidence || []).map(row => ({
      ...row,
      ...(row.program_id ? { study: resolved.reference_labels?.[row.program_id] || (row.program_id === resolved.selected_option?.id ? resolved.selected_option.title : label("unknown")) } : {}),
    })),
  ];
}

// A check whose source record is rendered beside the assessment points to it instead of repeating the record.
function recordedFactLookup(resolved, recordDomains) {
  const recordedIds = new Set(recordDomains.flatMap(domain => resolved.fact_groups?.[domain] || []));
  const factIds = new Set(readableFacts(resolved, { tier: "any" }).map(row => row.id));
  return id => Boolean(id) && recordedIds.has(id) && factIds.has(id);
}

function assessmentNextStep(reason, sourceOnly) {
  if (reason === "applicability_unknown") return "applicability";
  if (sourceOnly || reason === "no_published_requirements") return "no_numeric";
  if (reason === "missing_evidence") return "missing";
  return ["unassessed_minimums", "source_fact_changed", "source_state_not_verified"].includes(reason) ? "unassessed" : "";
}

function checkDisplayItem(check, resolved) {
  const fact = (resolved.facts || []).find(row => row.id === check.factId) || check.sourceRule;
  const heading = fact ? factTitle(fact, resolved, "requirements") : "";
  const kind = label(`kind.${check.kind}`);
  const identities = [...(check.examIds || []), ...(check.rule?.alternatives || []).map(row => row.exam_id)]
    .filter(id => id && getExamConfig(id)).map(id => getExamDisplayName(id, { locale: getCurrentLanguage() }));
  const credential = check.rule?.credential_id;
  if (credential && resolved.reference_labels?.[credential]) identities.push(resolved.reference_labels[credential]);
  const generic = GENERIC_CHECK_KINDS.has(check.kind);
  const title = [...new Set((identities.length ? identities : [heading, ...(!generic || !heading ? [kind] : [])]).filter(Boolean))].join(" · ");
  const item = { check, title, context: identities.length ? [...new Set([heading, kind].filter(Boolean))].join(" · ") : "" };
  const groupable = check.kind === "published_rule" && check.status === "unassessed" && fact && !hasPublishedIdentity(fact, resolved)
    && !check.numericMinimum && !check.measurable && check.minimum == null && !check.rule && !identities.length;
  return { item, groupable };
}

// Unassessed published rules without their own identity are grouped under one shared title.
function groupDisplayChecks(checks, resolved) {
  const displayChecks = [];
  const anonymousGroups = new Map();
  for (const check of checks) {
    const { item, groupable } = checkDisplayItem(check, resolved);
    if (!groupable) displayChecks.push([item]);
    else if (anonymousGroups.has(item.title)) anonymousGroups.get(item.title).push(item);
    else {
      const group = [item];
      anonymousGroups.set(item.title, group);
      displayChecks.push(group);
    }
  }
  return displayChecks;
}

function renderAssessmentSummary({ available, percent, evaluated, nextStep, reason }) {
  const hasUnmet = evaluated.some(check => check.status === "unmet");
  return `<h2>${escapeHtml(label("assessment"))}</h2>
    ${available ? `<p><strong>${escapeHtml(percent)}%</strong></p>${evaluated.length ? `<p>${escapeHtml(tFormat(`${PREFIX}assessment_count`, { met: evaluated.filter(check => check.status === "met").length, total: evaluated.length }))}</p>` : ""}${hasUnmet ? `<p>${escapeHtml(label("reason.requirements_not_met"))}</p>` : ""}<p class="admissions-catalog__meta">${escapeHtml(label("assessment_limits"))}</p>` : `<p>${escapeHtml(nextStep ? label(`assessment_next_${nextStep}`) : reason)}${hasUnmet ? ` ${escapeHtml(label("reason.requirements_not_met"))}` : ""}${nextStep === "missing" ? ` <a href="/profile.html" data-route="profile">${escapeHtml(label("assessment_profile"))}</a>` : ""}</p>`}`;
}

function translateCheckConditions(check, cond) {
  if (!Array.isArray(cond) || !check.factId) return cond;
  return cond.map(item => (item && item.kind === "remaining_conditions" && Array.isArray(item.conditions)
    ? { ...item, conditions: item.conditions.map((entry, idx) => translateAdmissionEntry(`${check.factId}#/remaining_conditions/${idx}`, entry)) }
    : item));
}

function renderCheckConditions(check, recorded, resolved) {
  const seenConditions = new Set();
  const sourceRule = check.sourceRule;
  return (recorded
    ? [[translateCheckConditions(check, check.conditions), ""]]
    : [
        [translateCheckConditions(check, check.conditions), ""],
        [sourceRule?.conditions, sourceRule?.id ? `${sourceRule.id}#/conditions` : ""],
        [sourceRule?.conditions_and_exceptions, sourceRule?.id ? `${sourceRule.id}#/conditions_and_exceptions` : ""],
        [sourceRule?.exceptions, sourceRule?.id ? `${sourceRule.id}#/exceptions` : ""],
      ])
    .filter(([value]) => value !== null && value !== undefined).map(([value, prefix]) => renderAdmissionsValue(value, resolved.reference_labels, prefix))
    .filter(html => html && !seenConditions.has(html) && seenConditions.add(html)).join("");
}

// The full source record, its status, period, scope and conditions live in the records list; the check keeps only its own result.
function renderCheckSourceRecord(check, recorded, resolved) {
  if (recorded || !check.sourceRule) return "";
  const sourceRule = renderAdmissionsValue(check.sourceRule.value, resolved.reference_labels, check.sourceRule.id ? `${check.sourceRule.id}#/value` : "");
  return `${sourceRule ? `<div><strong>${escapeHtml(label("source_rule"))}</strong>${sourceRule}</div>` : ""}${recordStatusLine(check.sourceRule)}${periodLine(check.sourceRule)}`;
}

function renderCheck({ check, title, context }, resolved, recorded, grouped = false) {
  const status = checkStatus(check);
  const provided = check.provided ?? check.providedExamId;
  const minimumChecks = renderMinimumChecks(provided);
  const reportedAttempt = minimumChecks ? Object.fromEntries(Object.entries(provided).filter(([key]) => key !== "minimum_checks")) : provided;
  if (minimumChecks && reportedAttempt.details) {
    reportedAttempt.details = Object.fromEntries(Object.entries(reportedAttempt.details).filter(([key]) => !["total_strategy", "best_of"].includes(key)));
  }
  const rule = renderAssessmentRule(check.rule, resolved.reference_labels);
  const conditions = renderCheckConditions(check, recorded, resolved);
  const body = `<div class="admissions-catalog__body${grouped ? " admissions-catalog__check" : ""}">
        ${context ? `<p class="admissions-catalog__meta">${escapeHtml(context)}</p>` : ""}
        ${rule ? `<div><strong>${escapeHtml(label("rule"))}</strong>${rule}</div>` : ""}
        ${renderCheckSourceRecord(check, recorded, resolved)}
        ${check.minimum !== null && check.minimum !== undefined ? `<p><strong>${escapeHtml(label("minimum"))}:</strong> ${escapeHtml(check.minimum)}</p>` : ""}
        ${minimumChecks}
        ${provided !== null && provided !== undefined ? `<div><strong>${escapeHtml(label("provided"))}</strong>${renderReportedEvidence(reportedAttempt, resolved)}</div>` : ""}
        ${conditions ? `<div><strong>${escapeHtml(label("conditions"))}</strong>${conditions}</div>` : ""}
        ${!recorded && check.sourceRule ? scope(check.sourceRule, resolved) : ""}
        ${check.reason && hasLabel(`reason.${check.reason}`) ? `<p>${escapeHtml(label(`reason.${check.reason}`))}</p>` : ""}
        ${recorded ? `<p><button type="button" class="admissions-catalog__record-link" data-admissions-record-link="${escapeHtmlAttr(check.factId)}">${escapeHtml(label("record_link"))}</button></p>` : ""}
        ${sourcesBlock(sources({ ...check, checked_at: check.checked_at ?? check.sourceRule?.checked_at }, resolved))}
      </div>`;
  return grouped ? body : `<details class="admissions-catalog__fact admissions-catalog__check motion-disclosure"><summary class="admissions-catalog__heading"><span>${escapeHtml(title)}</span><span class="ui-badge ui-badge--accent admissions-catalog__status">${escapeHtml(label(status))}</span>${heroIcon("chevron-down", "admissions-disclosure-icon")}</summary>${body}</details>`;
}

function renderCheckGroup(group, resolved, hasRecord) {
  if (group.length === 1) return renderCheck(group[0], resolved, hasRecord(group[0].check.factId));
  return `<details class="admissions-catalog__fact admissions-catalog__check motion-disclosure"><summary class="admissions-catalog__heading"><span>${escapeHtml(group[0].title)} (${escapeHtml(tPlural(`${PREFIX}check_group_count`, group.length))})</span><span class="ui-badge ui-badge--accent admissions-catalog__status">${escapeHtml(label("unassessed"))}</span>${heroIcon("chevron-down", "admissions-disclosure-icon")}</summary><div class="admissions-catalog__body">${group.map(item => renderCheck(item, resolved, hasRecord(item.check.factId), true)).join("")}</div></details>`;
}

// `keyFacts` builds the detail for the key-facts row, which already states the result, so the reason sentence is replaced by the next step.
function assessmentParts(resolved, { recordDomains = [], keyFacts = false } = {}) {
  const assessment = resolved.assessment;
  if (!assessment) return null;
  const percent = assessment.chancePercent;
  const available = typeof percent === "number" && Number.isFinite(percent);
  const checks = assessment.activeChoice?.details?.checks || [];
  const evaluated = checks.filter(check => check.measurable && ["met", "unmet"].includes(check.status));
  const reportedRows = reportedEvidenceRows(assessment, resolved);
  const hasRecord = recordedFactLookup(resolved, recordDomains);
  const hasReasonLabel = assessment.reason && hasLabel(`reason.${assessment.reason}`);
  const reason = hasReasonLabel ? label(`reason.${assessment.reason}`) : label("assessment_unavailable");
  const hasNumericChecks = checks.some(check => check.measurable || check.numericMinimum);
  const sourceOnly = checks.length > 0 && !hasNumericChecks;
  const nextStep = assessmentNextStep(assessment.reason, sourceOnly);
  const summary = renderAssessmentSummary({ available, percent, evaluated, nextStep, reason });
  const resultNote = keyFacts
    ? (!available && nextStep ? `<p>${escapeHtml(label(`assessment_next_${nextStep}`))}</p>` : "")
    : hasReasonLabel ? `<p>${escapeHtml(reason)}</p>` : "";
  const guideLink = `<a class="admissions-catalog__guide-link" href="${escapeHtmlAttr(routeGuideSection("guide-unichance"))}">${escapeHtml(label("guide_link"))}</a>`;
  const detail = `<p class="admissions-catalog__meta">${escapeHtml(label("assessment_meaning"))} ${guideLink}</p><p class="admissions-catalog__meta">${escapeHtml(label("self_reported"))}</p>${resultNote}${sourceOnly && checks.some(check => check.status === "unassessed") ? `<p class="admissions-catalog__meta">${escapeHtml(label("assessment_next_unassessed"))}</p>` : ""}${["missing", "unassessed"].filter(status => checks.some(check => check.status === status)).map(status => `<p class="admissions-catalog__meta">${escapeHtml(t(`${PREFIX}check_next_${status}`))}</p>`).join("")}<div class="admissions-catalog__list">${groupDisplayChecks(checks, resolved).map(group => renderCheckGroup(group, resolved, hasRecord)).join("")}</div>
    ${reportedRows.length ? `<details class="admissions-catalog__fact motion-disclosure"><summary class="admissions-catalog__heading"><span>${escapeHtml(label("provided"))}</span>${heroIcon("chevron-down", "admissions-disclosure-icon")}</summary><div class="admissions-catalog__body"><p class="admissions-catalog__meta">${escapeHtml(label("self_reported"))}</p>${renderEvidenceList(reportedRows, resolved)}</div></details>` : ""}`;
  return { summary, detail };
}

const assessmentDisclosure = detail => `<details class="admissions-catalog__assessment-detail motion-disclosure"><summary>${escapeHtml(label("check_details"))}${heroIcon("chevron-down", "admissions-disclosure-icon")}</summary><div class="admissions-catalog__body">${detail}</div></details>`;

export function renderAdmissionsAssessment(resolved, { presentation, recordDomains = [] } = {}) {
  const parts = assessmentParts(resolved, { recordDomains });
  if (!parts) return "";
  return `<section class="admissions-catalog__section admissions-catalog__assessment" data-requirements-match>${parts.summary}${presentation === "simple" ? assessmentDisclosure(parts.detail) : parts.detail}</section>`;
}

// The checks behind the key-facts requirements summary, as one collapsed disclosure without a second summary sentence.
export function renderAssessmentChecks(resolved, { recordDomains = [] } = {}) {
  const parts = assessmentParts(resolved, { recordDomains, keyFacts: true });
  return parts ? assessmentDisclosure(parts.detail) : "";
}
