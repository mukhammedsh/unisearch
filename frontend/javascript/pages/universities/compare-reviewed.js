// Comparison of two universities whose admissions data has been rechecked (the reviewed model).
// Pairs of earlier-format universities keep the comparison in compare.js; the two kinds are never mixed in one pair,
// so this module can stay when the earlier format is removed.
//
// Each column reads one admission context. Without a chosen program it reads the university's shared first-year
// route, the same answers the university Overview gives; a university that admits per program says so until a
// program is chosen in the picker. A choice made here is the same saved choice the university page uses.
// Layout follows the familiar product-comparison pattern: identity heads, topic sections, a label per row and one
// value per university, with a compact sticky strip of names while the heads are out of view.
import { API_BASE, bindImageFallbacks, loadProfile, loadProfileForApi, markMotionEnter, saveSelectedAdmissionChoice } from "../../utils.js";
import { formatSavedBudget } from "../../utils/persistence.js";
import { escapeHtml, escapeHtmlAttr } from "../../utils/format.js";
import { t, tFormat } from "../../i18n.js";
import { heroIcon } from "../../icons.js";
import { renderFilterTabs } from "../../components/tabs.js";
import { navigateToAppRoute, routeCompareSelection, routeUniversityDetail } from "../../routes.js";
import { COMPARE_UNIVERSITIES_KEY, fetchUniversityDetailCached, writeIdListStorage } from "../shared/cache.js";
import { trFactSource } from "../shared/data-labels.js";
import { formatUiNumber, toFiniteNumber } from "../shared/ui-format.js";
import { safeUrl } from "../shared/urls.js";
import { compareCampusHtml, compareLocationText, compareRankText, compareUniversityName, fetchCompareStudyOptions, universityLinkAttrs } from "./compare-helpers.js";
import { admissionContextFromPage, admissionContextUrl } from "../university/admissions-context.js";
import { admissionsCycleLabel, admissionsProgramLabel, studyOptionEssentials } from "../university/admissions-render.js";
import { costFact, deadlineFact, fundingFact, MARK_ICONS } from "../university/admissions-key-facts.js";
import { isEvidenceReviewed, isPublished } from "../university/admissions-status.js";
import { billingPeriodLabel } from "../university/admissions-presentation.js";
import {
  loadAdmissionsTranslationsForUniversities,
  loadAdmissionsTranslationsForUniversity,
  translateAdmissionEntry,
} from "../../university-translations.js";
import { checklistItems, costCard, deadlineCard, firstYearSharedRoute, peopleItems } from "../university/overview-summary.js";
import { comparisonPdfButton, pdfDeadlineItems, printComparisonPdf } from "./compare-pdf.js";
import {
  compareShareButtonHtml,
  handleCompareShareClick,
  readReviewedCompareSlotParams,
  syncReviewedCompareUrl,
} from "./compare-share.js";
import {
  catalogLabel,
  columnScope,
  hasSelection,
  isMismatched,
  label,
  readColumnContext,
  readsFacts,
  routeLabel,
} from "./compare-reviewed-column.js";
import { openPicker, openUniversitySwapDialog } from "./compare-pickers.js";

// A link into the university page that opens the same context and tab the column was read from.
function detailHref(column, hash = "") {
  const base = new URL(routeUniversityDetail(column.id), window.location.href);
  const url = hasSelection(column.context) ? admissionContextUrl(base, column.context) : base;
  url.hash = hash;
  return url.pathname + url.search + url.hash;
}

// One value cell. `main` is the answer, `details` are muted lines, `items` a checklist and `sources` official links.
function cellHtml(column, value) {
  const id = escapeHtmlAttr(column.id);
  if (!value) return `<dd class="compare-reviewed__cell" data-uni-id="${id}" data-empty><p class="compare-reviewed__muted">${escapeHtml(label("value.not_published"))}</p></dd>`;
  if (value.state) {
    const action = value.action
      ? `<button type="button" class="ui-btn ui-btn--sm compare-reviewed__inline-pick" data-compare-pick="${id}" aria-label="${escapeHtmlAttr(value.action.ariaLabel)}">${heroIcon("academic-cap", "ui-icon ui-icon--16")}<span>${escapeHtml(value.action.label)}</span></button>`
      : "";
    return `<dd class="compare-reviewed__cell" data-uni-id="${id}" data-state="${escapeHtmlAttr(value.state)}"><p class="compare-reviewed__muted">${escapeHtml(value.text)}</p>${action}</dd>`;
  }
  const tone = value.tone ? ` data-tone="${escapeHtmlAttr(value.tone)}"` : "";
  const main = value.main ? `<p class="compare-reviewed__value"${tone}${value.kind ? ` data-kind="${escapeHtmlAttr(value.kind)}"` : ""}>${escapeHtml(value.main)}</p>` : "";
  const details = (value.details || []).filter((entry) => entry && (entry.text || typeof entry === "string")).map((entry) => {
    const text = typeof entry === "string" ? entry : entry.text;
    const detailTone = typeof entry === "string" || !entry.tone ? "" : ` data-tone="${escapeHtmlAttr(entry.tone)}"`;
    return `<p class="compare-reviewed__detail"${detailTone}>${escapeHtml(text)}</p>`;
  }).join("");
  const items = value.items?.length ? `<ul class="compare-reviewed__checklist">${value.items.map((entry) => {
    const icon = MARK_ICONS[entry.mark] ? heroIcon(MARK_ICONS[entry.mark], "ui-icon ui-icon--16") : "";
    const note = !entry.note ? ""
      : entry.href ? `<a class="compare-reviewed__checklist-note" href="${escapeHtmlAttr(entry.href)}" data-route="profile">${escapeHtml(entry.note)}</a>`
      : `<span class="compare-reviewed__checklist-note">${escapeHtml(entry.note)}</span>`;
    return `<li data-mark="${escapeHtmlAttr(entry.mark)}"><span class="compare-reviewed__mark" aria-hidden="true">${icon}</span><span class="sr-only">${escapeHtml(t(`university.ux2.needs.mark_${entry.mark}`))}: </span><span class="compare-reviewed__checklist-body"><span${entry.prose ? " data-prose" : ""}>${escapeHtml(entry.text)}</span>${note}</span></li>`;
  }).join("")}</ul>` : "";
  const sources = (value.sources || []).filter(Boolean).map((source) => {
    const href = safeUrl(source.url);
    const text = escapeHtml(source.label);
    return `<span class="compare-reviewed__source">${source.unnamed ? "" : `${escapeHtml(t("university.ux2.source"))} `}${href ? `<a href="${escapeHtmlAttr(href)}" target="_blank" rel="noopener noreferrer">${text}</a>` : text}</span>`;
  }).join("");
  const extra = value.extra || "";
  const link = value.link ? `<a class="compare-reviewed__link" href="${escapeHtmlAttr(value.link.href)}"${value.link.external ? ' target="_blank" rel="noopener noreferrer"' : universityLinkAttrs()}>${escapeHtml(value.link.label)}${heroIcon(value.link.external ? "arrow-top-right-on-square" : "chevron-right", "ui-icon ui-icon--16")}</a>` : "";
  return `<dd class="compare-reviewed__cell" data-uni-id="${id}">${main}${details}${items}${sources}${extra}${link}</dd>`;
}

// The placeholder a fact cell shows when the column does not read a context with facts.
function scopePlaceholder(column, { withAction = false } = {}) {
  const scope = columnScope(column);
  if (scope === "loading") return { state: "loading", text: label("value.loading") };
  if (scope === "error") return { state: "error", text: label("value.error") };
  if (scope === "no_route") return { state: "no_route", text: label("value.no_route") };
  const actionLabel = scope === "route" ? label("action.choose_route") : label("action.choose");
  const action = withAction
    ? { label: actionLabel, ariaLabel: `${actionLabel} — ${compareUniversityName(column.university)}` }
    : null;
  if (scope === "route") return { state: "route", text: label("value.choose_route"), action };
  if (scope === "mismatch") return { state: "mismatch", text: label("value.mismatch"), action };
  return { state: "choose", text: label("value.depends"), action };
}

function cardValue(card, column, hash) {
  return {
    main: card.headline,
    kind: card.answerKind,
    tone: card.tone,
    details: [...(card.lines || []), ...(card.aside || [])],
    items: card.items,
    link: card.link ? { href: detailHref(column, hash), label: card.link.label } : null,
  };
}

// Rows of one section: every row has a label and one value per column. A row whose values are all missing is left out.
function rowsHtml(columns, rows) {
  return rows.map((row) => {
    const values = columns.map(row.value);
    if (!row.keepEmpty && values.every((value) => !value)) return "";
    return `<div class="compare-reviewed__row" data-compare-row="${escapeHtmlAttr(row.id)}">
      <dt class="compare-reviewed__row-label">${escapeHtml(label(`row.${row.id}`))}</dt>
      ${columns.map((column, index) => cellHtml(column, values[index])).join("")}
    </div>`;
  }).join("");
}

function sectionHtml(id, columns, rows, note = "") {
  const body = rowsHtml(columns, rows);
  if (!body.trim()) return "";
  return `<section class="compare-reviewed__section" data-compare-section="${escapeHtmlAttr(id)}" aria-labelledby="compareSection-${escapeHtmlAttr(id)}">
    <h2 class="compare-reviewed__section-title" id="compareSection-${escapeHtmlAttr(id)}">${escapeHtml(label(`section.${id}`))}</h2>
    <dl class="compare-reviewed__rows">${body}</dl>
    ${note}
  </section>`;
}

function programRows() {
  return [
    {
      id: "study",
      keepEmpty: true,
      value: (column) => {
        const scope = columnScope(column);
        if (!["program", "route", "no_route"].includes(scope)) return { state: "none", text: label("value.no_program") };
        const essentials = studyOptionEssentials(column.resolved).filter(([key]) => ["duration", "mode", "language", "location"].includes(key)).map(([, value]) => value);
        const [main, ...details] = essentials;
        return main ? { main, kind: "text", details } : null;
      },
    },
    {
      id: "route",
      keepEmpty: true,
      value: (column) => {
        const scope = columnScope(column);
        if (scope === "route") return { state: "route", text: label("value.choose_route") };
        if (scope === "no_route") return { state: "no_route", text: label("value.no_route") };
        if (!["program", "institution"].includes(scope)) return { state: "none", text: label("value.no_program") };
        return { main: routeLabel(column.resolved.selected_route), kind: "text" };
      },
    },
  ];
}

function admissionRows(columns, profileExamIds, { forPdf = false } = {}) {
  return [
    {
      id: "deadline",
      keepEmpty: true,
      value: (column) => {
        if (!readsFacts(column)) return scopePlaceholder(column, { withAction: !forPdf });
        const items = forPdf ? pdfDeadlineItems(column.resolved) : [];
        if (items.length) return { items };
        return cardValue(deadlineCard(deadlineFact(column.resolved, new Date(), { profileExamIds })), column, "tab-deadlines");
      },
    },
    {
      id: "needs",
      keepEmpty: true,
      value: (column) => {
        if (!readsFacts(column)) return scopePlaceholder(column);
        const items = checklistItems(column.resolved, forPdf ? null : loadProfileForApi());
        const link = { href: detailHref(column, "tab-admission"), label: t("university.ux2.link.needs") };
        return items.length ? { items, link } : { main: t("university.ux2.needs.empty"), kind: "text", link };
      },
    },
  ];
}

// Named funding programs published for the selected program and route, each with what the source says about it
// (a published exclusion, an unconfirmed fit or a possible award). A possible award is never shown as a promise.
const FUNDING_AVAILABILITY = {
  excluded_by_published_course_rules: "funding_excluded",
  not_established: "funding_unconfirmed",
};

function fundingPrograms(resolved) {
  const ids = new Set(resolved?.fact_groups?.funding || []);
  const optionId = resolved?.selected_option?.id;
  const routeIds = new Set([resolved?.selected_route?.id, ...(resolved?.selected_route?.shared_policy_context_ids || [])]);
  const rows = (resolved?.facts || []).filter((row) => ids.has(row.id) && isPublished(row) && isEvidenceReviewed(row)
    && row.applicability?.status !== "mismatched" && typeof row.value?.funding_program === "string"
    && (!row.scope?.option_ids?.length || row.scope.option_ids.includes(optionId))
    && (!row.scope?.route_ids?.length || row.scope.route_ids.some((id) => routeIds.has(id))));
  const unique = new Map(rows.map((row) => [JSON.stringify([row.value.funding_program, row.value.availability]), row]));
  return [...unique.values()].map((row) => {
    const name = row.value.funding_program === "Need-based Aid"
      ? t("university.admissions.reading.aid_title")
      : translateAdmissionEntry(row.id ? `${row.id}#/value/funding_program` : "", row.value.funding_program);
    // A possible award is named alone; the policy note above already says that nothing is awarded or deducted.
    const status = FUNDING_AVAILABILITY[row.value.availability];
    return { factId: row.id, text: status ? `${name}: ${t(`university.admissions.reading.${status}`)}` : name };
  });
}

const FEE_STATUSES = [
  ["unknown", "fee.both"],
  ["self_reported_home_domestic", "fee.home"],
  ["self_reported_international_overseas", "fee.overseas"],
];

// Where a price differs by the fee status a university assigns (Home or Overseas), the reader picks which price to see.
function feeStatusControl(column) {
  const costs = column.resolved?.selected_costs || {};
  const quote = costs.annual_total || costs.tuition;
  const current = column.context.fee_status_context || "unknown";
  // Only a Home/Overseas split maps onto these choices; other published categories stay in the price range and its note.
  const homeOverseas = ["home", "overseas"].every(code => (quote?.fee_codes || []).includes(code));
  if (!homeOverseas && current === "unknown") return "";
  // A filter-tab bar (not a connected segmented control) still fits a phone-width comparison column: it scrolls.
  const options = renderFilterTabs({
    label: label("fee.label"),
    attr: "data-compare-fee",
    activeKey: current,
    items: FEE_STATUSES.map(([value, key]) => ({ key: value, label: label(key) })),
    itemAttrs: `data-uni-id="${escapeHtmlAttr(column.id)}"`,
    className: "compare-reviewed__fee-options",
  });
  return `<div class="compare-reviewed__fee">
    <span class="compare-reviewed__fee-label" aria-hidden="true">${escapeHtml(label("fee.label"))}</span>
    ${options}
  </div>`;
}

function costRows(budgetUsd, { forPdf = false, budgetLabel } = {}) {
  const budgetMissing = t("university.admissions.key_facts.budget_missing");
  return [
    {
      id: "cost",
      keepEmpty: true,
      value: (column) => {
        if (!readsFacts(column)) return scopePlaceholder(column);
        const fact = costFact(column.resolved, budgetUsd, { original: forPdf, budgetLabel });
        const value = cardValue(costCard(fact), column, "tab-finance");
        // A price for the whole program or per credit names its period in the reader's language instead of a yearly figure.
        const costs = column.resolved?.selected_costs || {};
        const billing = (costs.annual_total || costs.tuition)?.billing_period;
        if (fact.status === "not_annual" && billingPeriodLabel(billing)) {
          value.main = `${fact.amount} ${billingPeriodLabel(billing)}`;
          value.kind = "";
          value.details = [t("university.ux2.cost.before_aid"), fact.cycleReferenceNote,
            ...(fact.basis === "tuition" ? [t("university.ux2.cost.living_extra")] : [])].filter(Boolean);
        }
        if (fact.feeCategoryNote) value.details.push(fact.feeCategoryNote);
        // The missing-budget hint is said once under the section, not in every column.
        value.details = value.details.filter((entry) => (typeof entry === "string" ? entry : entry.text) !== budgetMissing);
        // Where the price depends on a fee status the university assigns, say so and link its own explanation.
        if (fact.links?.length) {
          value.details.push(label("fee.note"));
          value.sources = fact.links.map((entry) => ({ url: entry.url, label: entry.label, unnamed: true }));
        }
        if (!forPdf) value.extra = feeStatusControl(column);
        return value;
      },
    },
    {
      id: "funding",
      keepEmpty: true,
      value: (column) => {
        if (!readsFacts(column)) return scopePlaceholder(column);
        const fact = fundingFact(column.resolved);
        const programs = fundingPrograms(column.resolved);
        // Published policies are often a full sentence, so they read as body text rather than as a headline figure.
        return { main: fact.text, kind: fact.text.length > 90 ? "prose" : "text", details: [...(fact.notes || []), ...programs.map((program) => program.text)],
          sourceFactIds: programs.map((program) => program.factId) };
      },
    },
  ];
}

const rankSource = (university) => {
  const meta = university?.rank_meta || {};
  const name = typeof meta.source === "string" && meta.source.trim() ? trFactSource(meta.source) : "";
  return name || safeUrl(meta.source_url) ? { label: name || t("university.admissions.official_source"), url: meta.source_url, unnamed: !name } : null;
};

function peopleValue(university, kinds) {
  const item = peopleItems(university).find((entry) => kinds.includes(entry.kind));
  return item ? { main: item.text, kind: "text", details: item.details || [], sources: [item.source] } : null;
}

function studentsValue(university) {
  const enrollment = university?.enrollment_breakdown || {};
  const total = toFiniteNumber(enrollment.total_headcount);
  if (total === null || total <= 0) return null;
  const undergraduate = toFiniteNumber(enrollment.undergraduate_count);
  const graduate = toFiniteNumber(enrollment.graduate_count);
  const href = safeUrl(enrollment.source_url);
  const sourceName = [typeof enrollment.source === "string" ? trFactSource(enrollment.source) : "", enrollment.census_year || ""].filter(Boolean).join(" · ");
  return {
    main: tFormat("universities.compare.reviewed.students", { total: formatUiNumber(total) }),
    kind: "text",
    details: undergraduate !== null && graduate !== null
      ? [tFormat("universities.compare.reviewed.students_detail", { undergraduate: formatUiNumber(undergraduate), graduate: formatUiNumber(graduate) })] : [],
    sources: sourceName || href ? [{ label: sourceName || t("university.admissions.official_source"), url: href, unnamed: !sourceName }] : [],
  };
}

function universityRows() {
  return [
    {
      id: "rank",
      value: (column) => {
        const text = compareRankText(column.university);
        return text === t("common.na", "N/A") ? null : { main: text, details: [], sources: [rankSource(column.university)] };
      },
    },
    { id: "selectivity", value: (column) => peopleValue(column.university, ["selectivity", "acceptance"]) },
    { id: "students", value: (column) => studentsValue(column.university) },
    { id: "international", value: (column) => peopleValue(column.university, ["international"]) },
    { id: "housing", value: (column) => peopleValue(column.university, ["housing"]) },
  ];
}

function scopeText(column) {
  const scope = columnScope(column);
  const resolved = column.resolved;
  const rawCycle = resolved?.context?.intended_entry_cycle || resolved?.context?.cycle || "";
  const cycle = rawCycle ? admissionsCycleLabel(rawCycle) || rawCycle : "";
  if (scope === "program" || scope === "route" || scope === "no_route") {
    const option = resolved.selected_option;
    const program = admissionsProgramLabel(option);
    const meta = [
      ...(option.levels || []).map((level) => catalogLabel(`level.${level}`)),
      ...(option.awards || []).filter((award) => !program.title.includes(award)),
      ...(scope === "program" && resolved.selected_route ? [routeLabel(resolved.selected_route)] : []),
      ...(scope === "program" && cycle ? [cycle] : []),
    ];
    return { title: program.title, meta: scope === "route" ? [...meta, label("scope.route_meta")].join(" · ") : meta.join(" · ") };
  }
  if (scope === "institution") {
    return { title: label("scope.institution"), meta: [label("scope.institution_meta"), cycle].filter(Boolean).join(" · ") };
  }
  if (scope === "mismatch") return { title: label("scope.mismatch"), meta: label("scope.mismatch_meta") };
  if (scope === "loading") return { title: label("value.loading"), meta: "" };
  if (scope === "error") return { title: label("value.error"), meta: "" };
  return { title: label("scope.choose"), meta: label("scope.choose_meta") };
}

function headHtml(column, index, photos) {
  const name = compareUniversityName(column.university);
  const scope = columnScope(column);
  const text = scopeText(column);
  const action = scope === "error"
    ? `<button type="button" class="ui-btn ui-btn--sm compare-reviewed__button" data-compare-retry="${escapeHtmlAttr(column.id)}">${heroIcon("arrow-path", "ui-icon ui-icon--16")}<span>${escapeHtml(label("retry"))}</span></button>`
    : `<button type="button" class="ui-btn ui-btn--sm compare-reviewed__button${["choose", "route", "mismatch"].includes(scope) ? " ui-btn--primary compare-reviewed__button--primary" : ""}" data-compare-pick="${escapeHtmlAttr(column.id)}"${scope === "loading" ? " disabled" : ""}>${heroIcon(column.context.study_option_id ? "pencil-square" : "academic-cap", "ui-icon ui-icon--16")}<span>${escapeHtml(label(scope === "route" ? "action.choose_route" : column.context.study_option_id ? "action.change" : "action.choose"))}</span></button>`;
  return `<article class="compare-reviewed__head" data-uni-id="${escapeHtmlAttr(column.id)}" data-compare-slot="${index + 1}" data-scope="${escapeHtmlAttr(scope)}">
    ${compareCampusHtml(column.id, photos)}
    <div class="compare-reviewed__identity-bar">
      <a class="compare-reviewed__identity" href="${escapeHtmlAttr(detailHref(column))}"${universityLinkAttrs()}>
        <span class="compare-reviewed__identity-text"><strong>${escapeHtml(name)}</strong><small>${escapeHtml(compareLocationText(column.university))}</small></span>
      </a>
      <button type="button" class="ui-btn ui-btn--sm compare-reviewed__swap" data-compare-swap="${escapeHtmlAttr(column.id)}">${heroIcon("arrows-right-left", "ui-icon ui-icon--16")}<span>${escapeHtml(t("universities.compare.swap_university"))}</span></button>
    </div>
    <div class="compare-reviewed__scope" aria-live="polite">
      <span class="compare-reviewed__scope-label">${escapeHtml(label("scope.label"))}</span>
      <p class="compare-reviewed__scope-title">${escapeHtml(text.title)}</p>
      ${text.meta ? `<p class="compare-reviewed__scope-meta">${escapeHtml(text.meta)}</p>` : ""}
      ${loadProfile()?.admissionChoiceResetNotices?.includes(column.id) && !hasSelection(column.context)
        ? `<p class="compare-reviewed__scope-meta" role="status" data-admission-reset-notice="${escapeHtmlAttr(column.id)}">${escapeHtml(catalogLabel("reset_notice"))}</p>` : ""}
    </div>
    ${action}
  </article>`;
}

function stripHtml(columns) {
  return `<div class="compare-reviewed__strip-anchor"><div class="compare-reviewed__strip" data-compare-strip aria-hidden="true">
    ${columns.map((column) => {
      const scope = columnScope(column);
      const sub = ["program", "institution", "route", "no_route"].includes(scope) ? scopeText(column).title : "";
      return `<span class="compare-reviewed__strip-item"><span class="compare-reviewed__strip-name">${escapeHtml(compareUniversityName(column.university))}</span>${sub ? `<span class="compare-reviewed__strip-scope">${escapeHtml(sub)}</span>` : ""}</span>`;
    }).join("")}
  </div></div>`;
}

function printReviewedComparison(container, columns) {
  const summaries = columns.map((column) => {
    const scope = scopeText(column);
    const { resolved } = column;
    const route = readsFacts(column) ? resolved.selected_route : null;
    const fee = FEE_STATUSES.find(([value]) => value === column.context.fee_status_context && value !== "unknown");
    return {
      name: compareUniversityName(column.university),
      context: [scope.title, scope.meta, route && fee && label(fee[1])].filter(Boolean),
      resolved: route || columnScope(column) === "route" || columnScope(column) === "no_route" ? resolved : null,
    };
  });
  printComparisonPdf(container, summaries, [
    ...programRows().filter(({ id }) => id === "study" && columns.some((column) => column.resolved?.selected_option)),
    ...admissionRows(columns, [], { forPdf: true }),
    ...costRows(undefined, { forPdf: true }),
  ].map((row) => ({ label: label(`row.${row.id}`), values: columns.map(row.value) })));
}

export function renderReviewedComparisonPage(columns, { budgetUsd, budgetLabel, profileExamIds = [], photos } = {}) {
  const hasProgram = columns.some((column) => ["program", "route", "no_route"].includes(columnScope(column)));
  const readable = columns.some((column) => readsFacts(column));
  const profileNote = (text) => `<p class="compare-reviewed__section-note">${escapeHtml(text)} <a href="/profile.html" data-route="profile">${escapeHtml(label("open_profile"))}</a></p>`;
  const needsHint = readable && !profileExamIds.length ? profileNote(t("university.ux2.needs.profile_hint")) : "";
  const budgetHint = readable && !(Number.isFinite(budgetUsd) && budgetUsd > 0) ? profileNote(label("budget_hint")) : "";
  return `<div class="compare-reviewed" data-reviewed-comparison>
    <header class="compare-reviewed__header">
      <div class="compare-reviewed__heading">
        <p class="compare-results-kicker">${escapeHtml(t("universities.compare.results.kicker"))}</p>
        <h1 class="compare-reviewed__title">${escapeHtml(t("universities.compare.results.title"))}</h1>
        <p class="compare-reviewed__intro">${escapeHtml(label("intro"))}</p>
        <p class="compare-reviewed__hint">${escapeHtml(label("heads_note"))}</p>
      </div>
      <div class="compare-reviewed__actions">
        <button class="ui-btn ui-btn--sm ui-btn--ghost compare-reviewed__button compare-reviewed__button--quiet" type="button" data-action="back-to-catalog">${heroIcon("arrow-left", "ui-icon ui-icon--16")}<span>${escapeHtml(t("universities.compare.back_to_catalog"))}</span></button>
        ${compareShareButtonHtml()}
        ${comparisonPdfButton(!readable || columns.some((column) => column.status === "loading"))}
      </div>
    </header>
    <div class="compare-reviewed__heads" data-compare-heads>
      ${columns.map((column, index) => headHtml(column, index, photos)).join("")}
    </div>
    ${stripHtml(columns)}
    ${sectionHtml("admission", columns, admissionRows(columns, profileExamIds), needsHint)}
    ${sectionHtml("cost", columns, costRows(budgetUsd, { budgetLabel }), budgetHint)}
    ${hasProgram ? sectionHtml("program", columns, programRows()) : ""}
    ${sectionHtml("university", columns, universityRows())}
    <p class="compare-reviewed__note">${escapeHtml(label("note"))}</p>
  </div>`;
}

function loadingHtml() {
  return `<div class="compare-reviewed" data-reviewed-comparison aria-busy="true">
    <div class="compare-reviewed__state" role="status"><span class="ui-spinner ui-spinner--lg" aria-hidden="true"></span><span>${escapeHtml(label("value.loading"))}</span></div>
  </div>`;
}


// Mounts the comparison for two reviewed universities. Returns controls the page uses on profile and language changes.
export function mountReviewedComparison(container, universities, photos) {
  let disposed = false;
  let saving = false;
  let observer = null;
  let picker = null;
  const pageUrl = new URL(window.location.href);
  const columns = universities.map((university, index) => {
    const id = String(university.id);
    const sharedContext = readReviewedCompareSlotParams(pageUrl, index);
    return {
      university,
      id,
      context: sharedContext || admissionContextFromPage(new URL(window.location.pathname, window.location.origin), loadProfileForApi(), id),
      fromSharedUrl: Boolean(sharedContext),
      sharedRoute: null,
      routesLoaded: false,
      resolved: null,
      status: "loading",
      request: null,
    };
  });
  syncReviewedCompareUrl(columns);

  async function loadColumn(column) {
    column.request?.abort();
    const request = column.request = new AbortController();
    column.status = "loading";
    try {
      const translationsPromise = loadAdmissionsTranslationsForUniversity(column.id).catch(() => null);
      // The shared first-year route is offered in the program picker; the server reads it on its own when nothing is chosen.
      const routesPromise = column.routesLoaded
        ? Promise.resolve(null)
        : fetchCompareStudyOptions(column.id, { page: 1 }, { apiBase: API_BASE, signal: request.signal });
      const [resolved, data] = await Promise.all([
        readColumnContext(column.id, column.context, request.signal),
        routesPromise,
        translationsPromise,
      ]);
      if (data) {
        column.sharedRoute = firstYearSharedRoute(data.shared_routes);
        column.routesLoaded = true;
      }
      if (request !== column.request || disposed) return;
      column.resolved = resolved;
      column.status = "ready";
    } catch (error) {
      if (request.signal.aborted || request !== column.request || disposed) return;
      console.error("Failed to load a reviewed comparison column:", error);
      column.status = "error";
    }
  }

  function render() {
    if (disposed || !container.isConnected) return;
    const profile = loadProfileForApi();
    container.innerHTML = renderReviewedComparisonPage(columns, {
      photos,
      budgetUsd: profile.budget,
      budgetLabel: formatSavedBudget(),
      profileExamIds: (profile.exams || []).map((exam) => exam.id),
    });
    bindImageFallbacks(container);
    observeHeads();
  }

  // The name strip appears only while the full heads are scrolled out of view.
  function observeHeads() {
    observer?.disconnect();
    const heads = container.querySelector("[data-compare-heads]");
    const strip = container.querySelector("[data-compare-strip]");
    if (!heads || !strip || typeof IntersectionObserver !== "function") return;
    observer = new IntersectionObserver(([entry]) => {
      strip.classList.toggle("is-visible", !entry.isIntersecting && entry.boundingClientRect.top < 0);
    }, { threshold: 0 });
    observer.observe(heads);
  }

  async function reloadColumn(column) {
    const pending = loadColumn(column);
    render();
    await pending;
    render();
  }

  // The same saved choice the university page reads; a program without a readable route is not saved.
  function persistChoice(column, context, resolved) {
    saving = true;
    if (context && resolved?.selected_route && !isMismatched(resolved)) {
      saveSelectedAdmissionChoice(column.id, {
        // A route the server filled in is not the reader's choice and is not saved; it is filled in again on every read.
        studyOptionId: resolved.selected_option?.id || "",
        applicationRouteId: context.application_route_id || "",
        studyLevel: context.study_level,
        intendedEntryCycle: context.intended_entry_cycle,
        feeStatusContext: context.fee_status_context,
      });
    } else {
      // The shared first-year route is the column default, so choosing it clears the saved choice.
      saveSelectedAdmissionChoice(column.id, null);
    }
    saving = false;
  }

  function applyChoice(column, context, resolved) {
    column.fromSharedUrl = false;
    persistChoice(column, context, resolved);
    column.request?.abort();
    if (context) {
      column.context = context;
      column.resolved = resolved;
      column.status = "ready";
      syncReviewedCompareUrl(columns);
      render();
      return;
    }
    column.context = { ...column.context, study_option_id: "", application_route_id: "", study_level: "" };
    syncReviewedCompareUrl(columns);
    void reloadColumn(column);
  }

  const onClick = (event) => {
    const shareBtn = event.target.closest("[data-compare-share]");
    if (shareBtn) {
      syncReviewedCompareUrl(columns);
      void handleCompareShareClick(shareBtn, window.location.href);
      return;
    }
    if (event.target.closest("[data-compare-pdf-export]")) {
      printReviewedComparison(container, columns);
      return;
    }
    const swap = event.target.closest("[data-compare-swap]");
    if (swap) {
      const colIndex = columns.findIndex((entry) => entry.id === swap.dataset.compareSwap);
      if (colIndex < 0) return;
      const column = columns[colIndex];
      const otherId = columns[1 - colIndex]?.id || "";
      picker = openUniversitySwapDialog({
        currentUni: column.university,
        otherId,
        trigger: swap,
        reviewedOnly: true,
        onChoose: async (picked) => {
          try {
            const detail = await fetchUniversityDetailCached(picked.id);
            if (disposed || !detail) return;
            column.request?.abort();
            column.university = detail;
            column.id = String(detail.id);
            column.fromSharedUrl = false;
            column.context = admissionContextFromPage(new URL(window.location.pathname, window.location.origin), loadProfileForApi(), column.id);
            column.sharedRoute = null;
            column.routesLoaded = false;
            column.resolved = null;
            const nextIds = columns.map((c) => c.id);
            writeIdListStorage(COMPARE_UNIVERSITIES_KEY, nextIds);
            syncReviewedCompareUrl(columns);
            void reloadColumn(column);
          } catch (error) {
            console.error("Failed to swap reviewed comparison university:", error);
            column.status = "error";
            render();
          }
        },
      });
      return;
    }
    const pick = event.target.closest("[data-compare-pick]");
    if (pick) {
      const column = columns.find((entry) => entry.id === pick.dataset.comparePick);
      if (column) picker = openPicker({ column, trigger: pick, onApply: (context, resolved) => applyChoice(column, context, resolved) });
      return;
    }
    const fee = event.target.closest("[data-compare-fee]");
    if (fee) {
      const column = columns.find((entry) => entry.id === fee.dataset.uniId);
      if (!column || column.status === "loading" || (column.context.fee_status_context || "unknown") === fee.dataset.compareFee) return;
      const { uniId, compareFee } = fee.dataset;
      const hadFocus = document.activeElement === fee;
      column.context = { ...column.context, fee_status_context: compareFee };
      syncReviewedCompareUrl(columns);
      void reloadColumn(column).then(() => {
        // Loading removes the pressed button; return focus to it unless the reader has moved on.
        if (hadFocus && document.activeElement === document.body) {
          container.querySelector(`[data-uni-id="${CSS.escape(uniId)}"][data-compare-fee="${CSS.escape(compareFee)}"]`)?.focus({ preventScroll: true });
        }
        // A chosen program keeps its fee status with the saved choice; the shared default route is not saved.
        if (hasSelection(column.context) && column.status === "ready") persistChoice(column, column.context, column.resolved);
      });
      return;
    }
    const retry = event.target.closest("[data-compare-retry]");
    if (retry) {
      const column = columns.find((entry) => entry.id === retry.dataset.compareRetry);
      if (column) void reloadColumn(column);
      return;
    }
    if (event.target.closest("[data-action='back-to-catalog']")) {
      event.preventDefault();
      navigateToAppRoute(routeCompareSelection());
    }
  };
  container.addEventListener("click", onClick);

  container.innerHTML = loadingHtml();
  const ready = Promise.all(columns.map(loadColumn)).then(() => {
    render();
    markMotionEnter(container, ".compare-reviewed__head, .compare-reviewed__section", { limit: 8, staggerMs: 24 });
  });

  return {
    ready,
    async rerender() {
      await loadAdmissionsTranslationsForUniversities(columns.map((column) => column.id)).catch(() => null);
      render();
    },
    // Saved choices, budget or exam results changed elsewhere: read them again unless this page made the change.
    onProfileUpdated() {
      if (saving || disposed) return;
      const profile = loadProfileForApi();
      columns.forEach((column) => {
        if (!column.fromSharedUrl) {
          column.context = admissionContextFromPage(new URL(window.location.pathname, window.location.origin), profile, column.id);
        }
      });
      syncReviewedCompareUrl(columns);
      void Promise.all(columns.map(loadColumn)).then(render);
    },
    dispose() {
      disposed = true;
      observer?.disconnect();
      picker?.close?.();
      columns.forEach((column) => column.request?.abort());
      container.removeEventListener("click", onClick);
    },
  };
}
