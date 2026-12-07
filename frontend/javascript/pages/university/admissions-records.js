/* frontend/javascript/pages/university/admissions-records.js */

import { escapeHtml } from "../../utils/format.js";
import { getCurrentLanguage, t } from "../../i18n.js";
import { heroIcon } from "../../icons.js";
import { translateAdmissionEntry, translateFactSource } from "../../university-translations.js";
import { hasReviewWarning, isPublished, publicationState, PUBLICATION_LABEL_KEYS, reviewState, REVIEW_LABEL_KEYS } from "./admissions-status.js";
import { admissionsCycleLabel, admissionsProgramLabel, admissionsRouteName, label } from "./admissions-labels.js";
import { renderAdmissionsValue, safeUrl, sourceLink } from "./admissions-values.js";

const TOPIC_HEADINGS = [
  ["eligibility", ["eligibility", "restriction", "restrictions"]],
  ["academic", ["academic", "qualification", "qualifications", "credential", "credentials", "prerequisite", "prerequisites", "preparation"]],
  ["language", ["english", "language"]],
  ["tests", ["test", "tests", "gre", "minima"]],
  ["documents", ["document", "documents", "materials", "essays", "questions", "sample", "samples"]],
  ["portfolio", ["portfolio", "portfolios", "interview", "interviews"]],
  ["application", ["application", "admissions", "admission", "route", "routes", "selection"]],
  ["deadlines", ["deadline", "deadlines", "window", "windows", "dates", "timing", "timeline"]],
  ["costs", ["cost", "costs", "tuition", "fee", "fees", "charges", "billing", "payment"]],
  ["funding", ["funding", "aid", "scholarship", "scholarships"]],
  ["study", ["study", "curriculum", "duration", "structure", "tracks", "content"]],
  ["completion", ["completion", "declaration"]],
  ["offers", ["offer", "offers", "enrollment", "enrolment", "decision", "decisions"]],
  ["admitted_profile", ["admitted", "profile"]],
  ["support", ["housing", "support"]],
];

// One line per distinct official URL, with the source or fact check date.
export function sources(row, resolved) {
  const ids = row.source_ids || row.sourceIds || [];
  const byUrl = new Map();
  for (const source of (resolved.sources || []).filter(item => ids.includes(item.id))) {
    const url = safeUrl(source.url);
    if (!url) continue;
    if (!byUrl.has(url)) byUrl.set(url, { titles: new Set(), dates: new Set() });
    const entry = byUrl.get(url);
    if (source.title) entry.titles.add(translateFactSource(source.title, source.title, { sourceId: source.id }));
    if (source.checked_at) entry.dates.add(source.checked_at);
  }
  const caption = escapeHtml(t("university.admissions.checked", "Last checked"));
  const missingDate = escapeHtml(t("university.admissions.check_date_unrecorded", "Check date not recorded"));
  const meta = dates => `<span class="admissions-catalog__meta">${dates.length ? `${caption}: ${dates.map(escapeHtml).join(", ")}` : missingDate}</span>`;
  if (row.checked_at) {
    if (!byUrl.size) return `<div>${meta([row.checked_at])}</div>`;
    for (const entry of byUrl.values()) if (!entry.dates.size) entry.dates.add(row.checked_at);
  }
  return [...byUrl].map(([url, entry]) => `<div>${sourceLink(url, [...entry.titles].join(" · ") || label("source"), { pretranslated: true })}${meta([...entry.dates])}</div>`).join("");
}

export const sourcesBlock = html => html ? `<div class="admissions-catalog__sources">${html}</div>` : "";

// Conditions, combined conditions-and-exceptions and exceptions often repeat the same sentence; show each once.
export function recordConditions(row, resolved) {
  const seen = new Set();
  return [
    [row.conditions, row.id ? `${row.id}#/conditions` : ""],
    [row.conditions_and_exceptions, row.id ? `${row.id}#/conditions_and_exceptions` : ""],
    [row.exceptions, row.id ? `${row.id}#/exceptions` : ""],
  ].filter(([value]) => value !== null && value !== undefined)
    .map(([value, prefix]) => renderAdmissionsValue(value, resolved.reference_labels, prefix)).filter(html => html && !seen.has(html) && seen.add(html)).join("");
}

// Baseline states (published, verified) are not repeated per record; only deviations and scope applicability are listed.
export function recordStatusLine(row, historical = false) {
  const parts = [
    ...(!historical ? [label(row.applicability?.status === "matched" ? "matched" : "scope_varies")] : []),
    ...(historical || !isPublished(row) ? [`${label("publication")}: ${publicationLabel(row, historical)}`] : []),
    ...(hasReviewWarning(row) || reviewState(row) === "carried_forward" ? [`${label("review")}: ${reviewLabel(row)}`] : []),
  ];
  return parts.length ? `<p class="admissions-catalog__meta">${parts.map(escapeHtml).join(" · ")}</p>` : "";
}

export const periodOf = row => row.period && typeof row.period === "object" ? row.period.label : row.period;
export const periodLine = row => periodOf(row) ? `<p class="admissions-catalog__meta">${escapeHtml(label("period"))}: ${escapeHtml(periodOf(row))}</p>` : "";

export function recordDetails(content) {
  return content.trim() ? `<details class="admissions-catalog__evidence motion-disclosure"><summary>${escapeHtml(label("source_scope_details"))}${heroIcon("chevron-down", "admissions-disclosure-icon")}</summary><div class="admissions-catalog__body">${content}</div></details>` : "";
}

export function scope(row, resolved) {
  const declared = row.scope || {};
  const names = {
    ...(declared.option_ids?.includes(resolved.selected_option?.id) ? { study: admissionsProgramLabel(resolved.selected_option).title } : {}),
    ...(declared.route_ids?.includes(resolved.selected_route?.id) ? { application: admissionsRouteName(resolved.selected_route, { presentation: getCurrentLanguage() === "eng" ? undefined : "simple" }) } : {}),
    ...Object.fromEntries(["levels", "applicant_categories", "cycle", "fee_status", "additional_dimensions"].filter(key => declared[key] && (!Array.isArray(declared[key]) || declared[key].length))
      .map(key => [key, key === "cycle" && typeof declared.cycle === "string" ? admissionsCycleLabel(declared.cycle, { id: row.id ? `${row.id}#/scope/cycle` : "" }) || declared.cycle : declared[key]])),
  };
  return Object.keys(names).length ? `<div class="admissions-catalog__scope"><strong>${escapeHtml(label("scope"))}</strong>${renderAdmissionsValue(names, resolved.reference_labels, row.id ? `${row.id}#/scope` : "")}</div>` : "";
}

export function publicationLabel(row, historical) {
  if (historical) return label("historical");
  return label(PUBLICATION_LABEL_KEYS[publicationState(row)] || "needs_review");
}

export function reviewLabel(row) {
  return label(REVIEW_LABEL_KEYS[reviewState(row)] || "needs_review");
}

const GENERIC_IDENTITIES = new Set(["rule", "requirement", "requirements", "test", "exam", "qualification", "required", "not_required", "unknown", "not_published"]);

// The record's own published title, as [text, JSON pointer suffix], or undefined.
export function explicitTitleEntry(row) {
  return [
    [row.title, "/title"],
    [row.label, "/label"],
    [row.value?.title, "/value/title"],
    [row.value?.label, "/value/label"],
    [row.value?.heading, "/value/heading"],
  ].find(([value]) => typeof value === "string" && value.trim());
}

// A specific test, exam, qualification or name in the record value, as [text, JSON pointer suffix], or undefined.
function identityEntry(row) {
  return [
    [row.value?.test, "/value/test"],
    [row.value?.exam, "/value/exam"],
    [row.value?.qualification, "/value/qualification"],
    [row.value?.name, "/value/name"],
  ].find(([value]) => typeof value === "string" && value.trim() && !GENERIC_IDENTITIES.has(value.trim().toLowerCase()));
}

// The id of the record's only source when no other current or historical record cites it, else null.
function exclusiveSourceId(row, resolved) {
  const ids = row.source_ids || row.sourceIds || [];
  if (ids.length !== 1) return null;
  const citing = [...(resolved.facts || []), ...(resolved.history?.facts || [])].filter(fact => (fact.source_ids || fact.sourceIds || []).includes(ids[0]));
  return citing.length === 1 ? ids[0] : null;
}

export function factTitle(row, resolved, domain) {
  const titleEntry = explicitTitleEntry(row);
  if (titleEntry) return translateAdmissionEntry(row.id ? `${row.id}#${titleEntry[1]}` : "", titleEntry[0]);
  if (domain === "requirements" && row.value && typeof row.value === "object") {
    if (row.value.IELTS_Academic) return label("topic.language");
    if (row.value.NAT) return `${label("topic.academic")} · NAT`;
    if (row.value.NUFYP || row.value.undergraduate || row.value.academic_alternatives) return label("topic.academic");
  }
  const identity = identityEntry(row);
  if (identity) return translateAdmissionEntry(row.id ? `${row.id}#${identity[1]}` : "", identity[0]);
  const sourceId = exclusiveSourceId(row, resolved);
  const source = sourceId !== null ? (resolved.sources || []).find(item => item.id === sourceId) : null;
  if (source?.title) return translateFactSource(source.title, source.title, { sourceId: source.id });
  const tokens = new Set([row.topic || "", ...(row.topics || [])].join(" ").toLowerCase().split(/[_\s-]+/));
  const headings = TOPIC_HEADINGS.filter(([, words]) => words.some(word => tokens.has(word))).map(([key]) => key);
  if (domain === "degree_completion" && !headings.includes("completion")) headings.push("completion");
  // General application wording adds no distinction when the topic names specific requirements or dates.
  const specific = headings.filter(key => key !== "application");
  return ((specific.length ? specific : headings).slice(0, 2)).map(key => label(`topic.${key}`)).join(" · ") || label(`domain.${domain}`);
}

export function hasPublishedIdentity(row, resolved) {
  return Boolean(explicitTitleEntry(row) || identityEntry(row)) || exclusiveSourceId(row, resolved) !== null;
}
