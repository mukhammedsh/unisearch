import { escapeHtml, escapeHtmlAttr } from "../../utils/format.js";
import { t, tPlural } from "../../i18n.js";
import { heroIcon } from "../../icons.js";
import { translateAdmissionEntry } from "../../university-translations.js";
import { hasReviewWarning, isPublished, needsResolution, reviewState } from "./admissions-status.js";
import { renderAdmissionsAssessment } from "./admissions-assessment.js";
import { label, PREFIX } from "./admissions-labels.js";
import { explicitTitleEntry, factTitle, hasPublishedIdentity, periodLine, periodOf, publicationLabel, recordConditions, recordDetails, recordStatusLine, reviewLabel, scope, sources, sourcesBlock } from "./admissions-records.js";
import { localizeCodeTokens, renderAdmissionsValue } from "./admissions-values.js";

// Compatibility re-exports for modules and tests that read the admissions renderers from this file.
export { renderAdmissionsAssessment } from "./admissions-assessment.js";
export { admissionDeadlineTitle, admissionsCycleLabel, admissionsProgramLabel, admissionsRouteName } from "./admissions-labels.js";
export { renderStudyOptionOverview, studyOptionEssentials } from "./admissions-study-overview.js";
export { renderAdmissionsValue } from "./admissions-values.js";

const DOMAINS = ["institution", "study", "degree_completion", "requirements", "application", "offer_enrollment", "deadlines", "costs", "funding", "career", "student_support", "other"];

function programDetailTitle(row) {
  if (explicitTitleEntry(row)) return "";
  const value = row.value || {};
  if (value.course_page_tuition_fees) return label("program_detail.fees");
  if (value.ItCSB || value.minimum_program_units || value.advisingExpectations || value.programGradingPolicies) return label("program_detail.degree_policies");
  if (value.structure || value.study_periods_pathways_and_components || value.variant_progression_conditions) return label("program_detail.curriculum");
  return "";
}

function renderPublishedTable(table, title) {
  if (!Array.isArray(table) || !table.length) return "";
  const [header, ...rows] = table.filter(Array.isArray);
  const label = String(title || "").trim();
  const cells = (values, tag, attrs = "") => `<tr>${values.map(value => `<${tag}${attrs}>${escapeHtml(String(value ?? ""))}</${tag}>`).join("")}</tr>`;
  const regionAttrs = label ? ` role="region" aria-label="${escapeHtmlAttr(label)}"` : "";
  const captionHtml = label ? `<caption class="sr-only">${escapeHtml(label)}</caption>` : "";
  return `<div class="admissions-catalog__table-wrap" tabindex="0"${regionAttrs}><table class="admissions-catalog__table">${captionHtml}<thead>${cells(header || [], "th", ' scope="col"')}</thead><tbody>${rows.map(row => cells(row, "td")).join("")}</tbody></table></div>`;
}

function factStatusBadges(row) {
  const publication = publicationLabel(row, false);
  const review = reviewLabel(row);
  const reviewWarning = hasReviewWarning(row);
  return [
    !isPublished(row) ? publication : "",
    (reviewWarning || reviewState(row) === "carried_forward") && review !== publication ? review : "",
  ].filter(Boolean);
}

function renderStatusBadges(values) {
  return [...new Set(values)].map(value => `<span class="ui-badge ui-badge--accent admissions-catalog__status">${escapeHtml(value)}</span>`).join("");
}

function renderQualificationTable(row, resolved) {
  const entries = row.value?.labelled_qualifications;
  if (!Array.isArray(entries) || !entries.length) return "";
  const qualifications = entries.filter(item => item && typeof item.qualification_or_country === "string");
  if (!qualifications.length) return "";
  const conditions = recordConditions(row, resolved);
  const badges = renderStatusBadges(factStatusBadges(row));
  const note = typeof row.value.interpretation === "string" ? `<p class="admissions-catalog__note">${escapeHtml(row.value.interpretation)}</p>` : "";
  // The list above already shows each qualification name, its tables, its full wording and the note.
  // The full record keeps only what the list cannot show: other fields, tables in an unexpected shape and unnamed entries.
  const isTable = table => Array.isArray(table) && table.every(Array.isArray);
  const residual = entries.map(item => {
    if (!qualifications.includes(item)) return item;
    const tables = Array.isArray(item.tables) ? item.tables : [];
    const rest = Object.fromEntries(Object.entries(item).filter(([key]) => !["qualification_or_country", "published_text"].includes(key) && !(key === "tables" && tables.every(isTable))));
    return Object.keys(rest).length ? { qualification_or_country: item.qualification_or_country, ...rest } : null;
  }).filter(Boolean);
  const remaining = { ...Object.fromEntries(Object.entries(row.value).filter(([key]) => !["labelled_qualifications", "interpretation"].includes(key))),
    ...(residual.length ? { labelled_qualifications: residual } : {}) };
  const remainingHtml = renderAdmissionsValue(remaining, resolved.reference_labels, row.id ? `${row.id}#/value` : "");
  return `<details class="admissions-catalog__fact admissions-catalog__qualification-table motion-disclosure" data-admissions-fact="${escapeHtmlAttr(row.id || "")}" open>
    <summary class="admissions-catalog__heading"><span>${escapeHtml(label("published_qualification_table"))}</span><span class="ui-badge ui-badge--accent admissions-catalog__status">${escapeHtml(tPlural(`${PREFIX}qualification_count`, qualifications.length, { count: String(qualifications.length) }, `${qualifications.length} qualifications`))}</span>${badges}${heroIcon("chevron-down", "admissions-disclosure-icon")}</summary>
    <div class="admissions-catalog__body">${note}${conditions ? `<div><strong>${escapeHtml(label("conditions"))}</strong>${conditions}</div>` : ""}<div class="admissions-catalog__qualification-list">${qualifications.map(item => `<details class="admissions-catalog__qualification motion-disclosure"><summary>${escapeHtml(item.qualification_or_country)}</summary>
      ${(Array.isArray(item.tables) ? item.tables.map(table => renderPublishedTable(table, item.qualification_or_country)).join("") : "")}
      ${item.published_text ? `<details class="admissions-catalog__evidence motion-disclosure"><summary>${escapeHtml(label("full_source_text"))}${heroIcon("chevron-down", "admissions-disclosure-icon")}</summary><p class="admissions-catalog__source-text">${escapeHtml(item.published_text)}</p></details>` : ""}
    </details>`).join("")}</div>
    ${remainingHtml ? `<details class="admissions-catalog__evidence motion-disclosure"><summary>${escapeHtml(label("full_source_record"))}${heroIcon("chevron-down", "admissions-disclosure-icon")}</summary><div class="admissions-catalog__body">${remainingHtml}</div></details>` : ""}
    ${recordDetails(`${recordStatusLine(row)}${scope(row, resolved)}${periodLine(row)}`)}
    ${sourcesBlock(sources(row, resolved))}</div>
  </details>`;
}

function conflictExplanation(row) {
  if (!needsResolution(row)) return "";
  const reason = typeof row.reason === "string" ? row.reason : "";
  const next = typeof row.official_next_step === "string" ? row.official_next_step : "";
  const reasonText = reason ? translateAdmissionEntry(row.id ? `${row.id}#/reason` : "", reason) : "";
  const nextText = next ? translateAdmissionEntry(row.id ? `${row.id}#/official_next_step` : "", next) : "";
  return `${reasonText ? `<p>${escapeHtml(reasonText)}</p>` : ""}${nextText ? `<p><strong>${escapeHtml(label("next_step"))}:</strong> ${escapeHtml(nextText)}</p>` : ""}`;
}

function applicantFactValue(row) {
  const value = row.value;
  if (!row.official_next_step || !value || typeof value !== "object" || Array.isArray(value)
    || value.next_official_step !== row.official_next_step) return value;
  return Object.fromEntries(Object.entries(value).filter(([key]) => key !== "next_official_step"));
}

function renderGroupedFact(row, resolved, domain, { withSources = true } = {}) {
  const conditions = recordConditions(row, resolved);
  const inline = ["deadlines", "costs", "funding"].includes(domain);
  return `<div class="admissions-catalog__group-record" data-admissions-fact="${escapeHtmlAttr(row.id || "")}">
    ${renderStatusBadges(factStatusBadges(row))}
    ${renderAdmissionsValue(applicantFactValue(row), resolved.reference_labels, row.id ? `${row.id}#/value` : "")}
    ${conflictExplanation(row)}
    ${conditions ? `<div><strong>${escapeHtml(label("conditions"))}</strong>${conditions}</div>` : ""}
    ${inline ? scope(row, resolved) : ""}${periodLine(row)}
    ${recordDetails(`${recordStatusLine(row)}${inline ? "" : scope(row, resolved)}`)}
    ${withSources ? sourcesBlock(sources(row, resolved)) : ""}
  </div>`;
}

function renderFact(row, resolved, domain = "other", historical = false, simple = false) {
  const title = simple ? factTitle(row, resolved, domain) : row.title || row.label;
  const topic = escapeHtml(label(`domain.${domain}`));
  const value = applicantFactValue(row);
  const valuePrefix = row.id ? `${row.id}#/value` : "";
  const conditions = recordConditions(row, resolved);
  const period = periodOf(row);
  const publication = publicationLabel(row, historical);
  const review = reviewLabel(row);
  const reviewWarning = hasReviewWarning(row) || reviewState(row) === "carried_forward";
  if (simple) {
    const inline = ["deadlines", "costs", "funding"].includes(domain);
    // Scope and period appear once: inline for dates, costs and funding, otherwise inside the source details.
    return `<details class="admissions-catalog__fact motion-disclosure" data-admissions-fact="${escapeHtmlAttr(row.id || "")}" ${inline ? "open" : ""}>
    <summary class="admissions-catalog__heading"><span>${escapeHtml(title)}</span>${historical || !isPublished(row) ? `<span class="ui-badge ui-badge--accent admissions-catalog__status">${escapeHtml(publication)}</span>` : ""}${!historical && reviewWarning && review !== publication ? `<span class="ui-badge ui-badge--accent admissions-catalog__status">${escapeHtml(review)}</span>` : ""}${heroIcon("chevron-down", "admissions-disclosure-icon")}</summary>
    <div class="admissions-catalog__body">
      ${renderAdmissionsValue(value, resolved.reference_labels, valuePrefix)}
      ${conflictExplanation(row)}
      ${conditions ? `<div><strong>${escapeHtml(label("conditions"))}</strong>${conditions}</div>` : ""}
      ${inline ? scope(row, resolved) : ""}${periodLine(row)}
      ${recordDetails(`${recordStatusLine(row, historical)}${inline ? "" : scope(row, resolved)}`)}
      ${sourcesBlock(sources(row, resolved))}
    </div>
  </details>`;
  }
  const links = sources(row, resolved);
  return `<details class="admissions-catalog__fact motion-disclosure" data-admissions-fact="${escapeHtmlAttr(row.id || "")}">
    <summary class="admissions-catalog__heading"><span>${title ? escapeHtml(title) : topic}</span><span class="ui-badge ui-badge--accent admissions-catalog__status">${escapeHtml(publicationLabel(row, historical))}</span>${!historical ? `<span class="ui-badge ui-badge--accent admissions-catalog__status">${escapeHtml(label(row.applicability?.status === "matched" ? "matched" : "conditional"))}</span>` : ""}${heroIcon("chevron-down", "admissions-disclosure-icon")}</summary>
    <div class="admissions-catalog__body">
      ${!historical ? `<p class="admissions-catalog__meta">${escapeHtml(label(row.applicability?.status === "matched" ? "matched" : "conditional"))}</p>` : ""}
      <p class="admissions-catalog__meta">${escapeHtml(label("review"))}: ${escapeHtml(reviewLabel(row))}</p>
      ${renderAdmissionsValue(value, resolved.reference_labels, valuePrefix)}
      ${conflictExplanation(row)}
      ${conditions ? `<div><strong>${escapeHtml(label("conditions"))}</strong>${conditions}</div>` : ""}
      ${scope(row, resolved)}
      ${period ? `<p class="admissions-catalog__meta">${escapeHtml(label("period"))}: ${escapeHtml(period)}</p>` : ""}
      ${row.checked_at ? `<p class="admissions-catalog__meta">${escapeHtml(label("checked"))}: ${escapeHtml(row.checked_at)}</p>` : ""}
      ${links ? `<div class="admissions-catalog__sources">${links}</div>` : ""}
    </div>
  </details>`;
}

export function renderAdmissionsFacts(resolved, domains = DOMAINS, { presentation, includeReferenceScopeNote = true, emptyMessage = true, programOnly = false } = {}) {
  const facts = new Map((resolved.facts || []).filter(row => row.applicability?.status !== "mismatched").map(row => [row.id, row]));
  const seen = new Set();
  const sections = domains.map(domain => {
    const rows = (resolved.fact_groups?.[domain] || []).map(id => facts.get(id)).filter(row => {
      if (!row || (presentation === "simple" && seen.has(row.id))) return false;
      seen.add(row.id);
      return true;
    });
    if (!rows.length) return "";
    const sectionHeading = label(programOnly && domain === "study" ? "program_detail.study" : `domain.${domain}`);
    let omitHeading = false;
    const content = presentation === "simple" ? (() => {
      const genericGroups = new Map();
      const groupPositions = new Set();
      const output = [];
      for (const row of rows) {
        if (Array.isArray(row.value?.labelled_qualifications)) {
          const table = renderQualificationTable(row, resolved);
          if (table) { output.push(table); continue; }
        }
        if (hasPublishedIdentity(row, resolved)) {
          output.push(renderFact(row, resolved, domain, false, true));
          continue;
        }
        const title = factTitle(row, resolved, domain);
        if (!genericGroups.has(title)) {
          genericGroups.set(title, []);
          groupPositions.add(output.length);
          output.push(title);
        }
        const group = genericGroups.get(title);
        group.push(row);
      }
      omitHeading = output.length === 1 && groupPositions.has(0)
        && String(output[0] || "").trim().toLowerCase() === String(sectionHeading || "").trim().toLowerCase();
      return output.map((item, index) => {
        if (!groupPositions.has(index)) return item;
        const group = genericGroups.get(item);
        if (group.length === 1) return renderFact(group[0], resolved, domain, false, true);
        const warnings = group.flatMap(factStatusBadges);
        // Records of one group often cite the same official pages; list those sources once for the group.
        const lines = group.map(row => sources(row, resolved));
        const shared = lines[0] && lines.every(line => line === lines[0]);
        return `<details class="admissions-catalog__fact admissions-catalog__fact-group motion-disclosure" data-admissions-group="${escapeHtmlAttr(domain)}" ${["deadlines", "costs", "funding"].includes(domain) ? "open" : ""}>
          <summary class="admissions-catalog__heading"><span>${escapeHtml(item)}</span>${renderStatusBadges(warnings)}${heroIcon("chevron-down", "admissions-disclosure-icon")}</summary>
          <div class="admissions-catalog__body"><div class="admissions-catalog__group-list">${group.map(row => renderGroupedFact(row, resolved, domain, { withSources: !shared })).join("")}</div>${shared ? sourcesBlock(lines[0]) : ""}</div>
        </details>`;
      }).join("");
    })() : rows.map(row => renderFact(row, resolved, domain, false, false)).join("");
    const headingHtml = omitHeading ? "" : `<h3>${escapeHtml(sectionHeading)}</h3>`;
    return `<section class="admissions-catalog__section" data-admissions-domain="${escapeHtmlAttr(domain)}">${headingHtml}<div class="admissions-catalog__list">${content}</div></section>`;
  }).filter(Boolean);
  return sections.length ? `${presentation === "simple" && includeReferenceScopeNote ? `<p class="admissions-catalog__meta">${escapeHtml(t("university.admissions.reading.reference_scope_note"))}</p>` : ""}${sections.join("")}`
    : emptyMessage ? `<p class="admissions-catalog__meta">${escapeHtml(label("no_facts"))}</p>` : "";
}

export const renderAdmissionsUnknowns = resolved => renderUnknowns(resolved, resolved.unknowns || [], true);

function renderUnknowns(resolved, unknowns = resolved.unknowns || [], simple = false) {
  if (!unknowns.length) return "";
  const rows = `<div class="admissions-catalog__list">${unknowns.map(row => {
    const reason = row.reason ? translateAdmissionEntry(row.id ? `${row.id}#/reason` : "", "") || localizeCodeTokens(row.reason) : label("unknown");
    const next = row.official_next_step ? translateAdmissionEntry(row.id ? `${row.id}#/official_next_step` : "", "") || localizeCodeTokens(row.official_next_step) : "";
    return `<div class="admissions-catalog__unknown"><p>${escapeHtml(reason)}</p>${next ? `<p><strong>${escapeHtml(label("next_step"))}:</strong> ${escapeHtml(next)}</p>` : ""}${scope(row, resolved)}${sourcesBlock(sources(row, resolved))}</div>`;
  }).join("")}</div>`;
  return simple ? `<details class="admissions-catalog__fact admissions-catalog__unknowns motion-disclosure"><summary class="admissions-catalog__heading">${escapeHtml(label("unknowns"))} (${unknowns.length})${heroIcon("chevron-down", "admissions-disclosure-icon")}</summary><div class="admissions-catalog__body">${rows}</div></details>` : `<section class="admissions-catalog__section"><h3>${escapeHtml(label("unknowns"))}</h3>${rows}</section>`;
}

export function renderAdmissionsContext(resolved, { domains = DOMAINS, includeAssessment = true, includeUnknowns = true, includeHistory = true, includeSourceNote = true, includeReferenceScopeNote = true, presentation, programOnly = false, overviewCoverage = null } = {}) {
  const institutionRouteReading = resolved?.reading_scope === "institution_route" && resolved?.selected_route;
  if ((!resolved?.selected_option && !institutionRouteReading) || (!resolved?.selected_route && !programOnly && !institutionRouteReading)) return `<p class="admissions-catalog__meta">${escapeHtml(label("no_context"))}</p>`;
  if (programOnly) {
    const optionFact = row => row.applicability?.status !== "mismatched" && row.scope?.option_ids?.includes(resolved.selected_option.id)
      && (!row.scope.route_ids?.length || ["study_content", "study_structure"].includes(row.topic));
    domains = domains.filter(domain => ["study", "degree_completion", "career", "other"].includes(domain));
    const coveredKeys = new Set(overviewCoverage?.valueKeys || []);
    const facts = (resolved.facts || []).filter(optionFact).map(sourceRow => {
      const value = sourceRow.id === overviewCoverage?.factId
        ? Object.fromEntries(Object.entries(sourceRow.value).filter(([key]) => !coveredKeys.has(key))) : sourceRow.value;
      const hasConditions = [sourceRow.conditions, sourceRow.conditions_and_exceptions, sourceRow.exceptions]
        .some(item => Array.isArray(item) ? item.length : Boolean(item));
      if (sourceRow.id === overviewCoverage?.factId && !Object.keys(value).length && !hasConditions) return null;
      const row = value === sourceRow.value ? sourceRow : { ...sourceRow, value };
      const title = programDetailTitle(row);
      return title ? { ...row, title } : row;
    }).filter(Boolean);
    resolved = { ...resolved, facts, unknowns: (resolved.unknowns || []).filter(optionFact), history: { ...resolved.history, facts: (resolved.history?.facts || []).filter(optionFact), unknowns: (resolved.history?.unknowns || []).filter(optionFact) } };
    if (!resolved.facts.some(row => domains.some(domain => resolved.fact_groups?.[domain]?.includes(row.id)))
      && (!includeUnknowns || !resolved.unknowns.length)
      && (!includeHistory || !(resolved.history?.facts?.length || resolved.history?.unknowns?.length))) return "";
  }
  const history = resolved.history || {};
  const historyFacts = history.facts || [];
  const historyUnknowns = history.unknowns || [];
  const historyCount = historyFacts.length + historyUnknowns.length;
  return `<div class="admissions-catalog">${includeSourceNote && presentation !== "simple" ? `<p class="admissions-catalog__meta">${escapeHtml(label("source_text_note"))}</p>` : ""}
    ${includeAssessment && !programOnly ? renderAdmissionsAssessment(resolved, { presentation, recordDomains: domains }) : ""}
    ${domains.length ? renderAdmissionsFacts(resolved, domains, { presentation, includeReferenceScopeNote: includeReferenceScopeNote && !programOnly, emptyMessage: !programOnly, programOnly }) : ""}
    ${includeUnknowns ? renderUnknowns(resolved, resolved.unknowns || [], presentation === "simple") : ""}
    ${includeHistory && historyCount ? `<details class="admissions-catalog__fact motion-disclosure"><summary class="admissions-catalog__heading"><span>${escapeHtml(label("history"))} (${historyCount})</span>${heroIcon("chevron-down", "admissions-disclosure-icon")}</summary><div class="admissions-catalog__body"><p class="admissions-catalog__meta">${escapeHtml(label("history_note"))}</p>${historyFacts.map(row => renderFact(row, resolved, "other", true, presentation === "simple")).join("")}${renderUnknowns(resolved, historyUnknowns, presentation === "simple")}</div></details>` : ""}
  </div>`;
}
