import { escapeHtml, escapeHtmlAttr } from "../../utils/format.js";
import { formatPrice, formatPriceRange } from "../../currency.js";
import { getCurrentLanguage, t, tFormat } from "../../i18n.js";
import { ASSESSMENT_RECORD_DOMAINS, renderAssessmentChecks } from "./admissions-assessment.js";
import { admissionDeadlineTitle, admissionsCycleLabel, admissionsRouteName, admissionWindowName } from "./admissions-labels.js";
import { formatPublishedDate } from "./admissions-presentation.js";
import { getReviewedDeadlineEvents, groupedDateRecords, hasDateRecords, nextAnnualOccurrence, publishedDateText, publishesDateRecords } from "./reviewed-dates.js";
import { isEvidenceReviewed, isPublishedReference } from "./admissions-status.js";
import { translateAdmissionEntry } from "../../university-translations.js";
import { heroIcon } from "../../icons.js";
import { badgeClass } from "../../components/badge.js";
import { originalPriceDisclosure } from "../shared/finance.js";
import { safeUrl } from "../shared/urls.js";
import { glossaryTerms, renderTermList, routeWording, termsForRoute } from "./admissions-glossary.js";
import { applicationFeeText, fundingReading } from "./admissions-funding-lines.js";
import { keyFactsChecklist, minimumChecklist, missingEvidenceNotes } from "./admissions-checklist.js";
import { monthlyLivingEstimates } from "./admissions-living.js";
import { focusesSelection, readableFacts } from "./admissions-route-reading.js";

const label = key => t(`university.admissions.key_facts.${key}`);
const locale = () => ({ eng: "en-US", rus: "ru-RU", kaz: "kk-KZ" })[getCurrentLanguage()] || "en-US";
// Dates an applicant must act on; openings, decisions and replies are not deadlines to meet.
const ACTION_KINDS = new Set(["application", "funding", "funding_consideration", "test", "test_submission", "booking"]);
const DAY_MS = 86400000;
const TEST_KINDS = new Set(["test", "test_submission", "booking"]);
// Funding facts may state the university's need policy in one short field; only these named fields are shown as a policy.
const FUNDING_POLICY_FIELDS = ["international_need"];

// Short answers follow the reader's currency setting with rounded, compact converted amounts.
const summary = () => ({ presentation: "summary", locale: locale() });

export function requirementsFact(resolved) {
  const assessment = resolved?.assessment || {};
  const checks = assessment.activeChoice?.details?.checks || [];
  const measurable = checks.filter(check => check.measurable && ["met", "unmet"].includes(check.status));
  const percent = assessment.chancePercent;
  const text = Number.isFinite(percent) && measurable.length
    ? tFormat("university.admissions.key_facts.requirements_met", {
      met: measurable.filter(check => check.status === "met").length, total: measurable.length, percent: Math.round(percent),
    })
    : t(`university.admissions.catalog.reason.${assessment.reason}`) || t("university.admissions.catalog.assessment_unavailable");
  const tone = assessment.reason === "requirements_not_met" ? "warning" : Number.isFinite(percent) && percent >= 100 ? "success" : "";
  // With a checklist the items themselves say what to add; without one, the notes do.
  const missing = assessment.reason === "missing_evidence" && !minimumChecklist(resolved).length ? missingEvidenceNotes(checks) : [];
  // Unchecked documents need no note: the checklist names only what can be compared, and the documents list sits below.
  return { text, tone, cycleRequired: assessment.reason === "entry_cycle_required", notes: missing };
}

// The same marks as the Overview checklist: a check, a warning, or a dot for something still to add; a recommendation
// carries an information mark, never a pass or fail.
// "partial" is a result whose overall score meets a minimum while section scores are still missing; "note" is a plain fact.
export const MARK_ICONS = { met: "check-circle", below: "exclamation-triangle", partial: "exclamation-circle", recommended: "information-circle", note: "information-circle" };

const profileLink = (href, text, className) => `<a class="${className}" href="${escapeHtmlAttr(href)}" data-route="profile">${escapeHtml(text)}</a>`;

function renderMinimumChecklist(items) {
  if (!items.length) return "";
  // A note that asks for a missing result is itself the link to that test in the profile.
  const note = item => !item.note ? "" : item.href ? profileLink(item.href, item.note, "admissions-key-facts__checklist-note")
    : `<span class="admissions-key-facts__checklist-note">${escapeHtml(item.note)}</span>`;
  const hint = item => item.hint ? profileLink(item.hint.href, item.hint.text, "admissions-key-facts__checklist-note") : "";
  return `<ul class="admissions-key-facts__checklist">${items.map(item => `<li data-mark="${item.mark}"${item.kind === "language_recommendation" ? " data-recommendation" : ""}><span class="admissions-key-facts__mark" aria-hidden="true">${MARK_ICONS[item.mark] ? heroIcon(MARK_ICONS[item.mark], "ui-icon ui-icon--16") : ""}</span>
    <span class="sr-only">${escapeHtml(t(`university.ux2.needs.mark_${item.mark}`))}: </span><span><span class="admissions-key-facts__checklist-text">${escapeHtml(item.text)}</span>${note(item)}${item.have ? `<span class="admissions-key-facts__checklist-note">${escapeHtml(item.have)}</span>` : ""}${item.detail ? `<span class="admissions-key-facts__checklist-note">${escapeHtml(item.detail)}</span>` : ""}${hint(item)}</span></li>`).join("")}</ul>`;
}

// Keeps a test-specific date only when the applicant has not entered a different test of the same requirement.
function withoutUnusedAlternatives(entries, profileExamIds) {
  const owned = new Set(profileExamIds.map(id => String(id).toUpperCase()));
  const group = event => [event.kind, event.applicationCategory, event.cycle].join("|");
  const alternatives = new Map();
  for (const { event } of entries) {
    if (event.examId) alternatives.set(group(event), new Set([...(alternatives.get(group(event)) || []), event.examId.toUpperCase()]));
  }
  return entries.filter(({ event }) => {
    const exam = event.examId?.toUpperCase();
    return !exam || owned.has(exam) || ![...alternatives.get(group(event))].some(other => other !== exam && owned.has(other));
  });
}

// Reviewed deadline facts of the path that publish yearless rounds or a period; a partly published fact still publishes
// the period or rounds its records list.
function deadlineRows(resolved) {
  const ids = new Set(resolved?.fact_groups?.deadlines || []);
  // Application rounds of the selected program or route answer the next date even when their fact is filed elsewhere.
  const ownRounds = row => groupedDateRecords(resolved, row.id, "rounds").length > 0 && focusesSelection(resolved, row);
  return readableFacts(resolved, { tier: "any" }).filter(row => (ids.has(row.id) || ownRounds(row))
    && isEvidenceReviewed(row) && (isPublishedReference(row) || publishesDateRecords(resolved, row)));
}

const applicationPeriod = resolved => deadlineRows(resolved).flatMap(row => groupedDateRecords(resolved, row.id, "period")).find(record => record.text?.trim()) || null;

// A rolling intake and dates not yet published for some applicants are said beside the period, so it is not read as a deadline.
function periodAnswer(period, terms, extraNotes = []) {
  const notes = [period.rolling ? label("deadline_rolling") : "", period.international_dates_pending ? label("deadline_international_tba") : "", ...extraNotes].filter(Boolean);
  return { status: "period", tone: "", terms, notes, text: tFormat("university.admissions.key_facts.deadline_period", { period: translateAdmissionEntry(period.id ? `${period.id}#/text` : "", period.text) }) };
}

export function deadlineFact(resolved, now = new Date(), { profileExamIds = [] } = {}) {
  const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  // Dated references from an earlier cycle do not describe the next date to meet.
  const dated = withoutUnusedAlternatives(getReviewedDeadlineEvents(resolved)
    .filter(event => ACTION_KINDS.has(event.kind) && event.publicationStatus !== "published_dated_reference")
    .map(event => ({ event, day: Date.parse(`${event.deadline}T00:00:00Z`) }))
    .filter(entry => Number.isFinite(entry.day))
    .sort((left, right) => left.day - right.day), profileExamIds);
  const describe = entry => ({ title: admissionDeadlineTitle(entry.event), date: formatPublishedDate(entry.event.deadline) });
  // Terms come from the published round name and the application route, not from the translated title.
  const termsFor = (...names) => termsForRoute(glossaryTerms(names, routeWording(resolved?.selected_route)), resolved?.selected_route);
  const countdown = entry => {
    const days = Math.round((entry.day - today) / DAY_MS);
    return { days, text: days ? tFormat("university.admissions.key_facts.deadline_upcoming", { ...describe(entry), days })
      : tFormat("university.admissions.key_facts.deadline_today", describe(entry)) };
  };
  const ahead = dated.filter(entry => entry.day >= today);
  // The application deadline is the headline; a test or booking date that comes first is shown beneath it.
  const upcoming = ahead.find(entry => entry.event.kind === "application") || ahead[0];
  // A published application period stays the answer when its own fact adds only test dates (NU's IELTS/TOEFL deadline
  // beside the rolling 2027/28 period); an upcoming test date is a note beside it.
  const period = dated.length && hasDateRecords(resolved) ? applicationPeriod(resolved) : null;
  if (period && dated.every(entry => entry.event.sourceFactId === period.fact_id && entry.event.kind !== "application")) {
    return periodAnswer(period, termsFor(ahead[0]?.event.name), ahead[0] ? [tFormat("university.admissions.key_facts.deadline_also", { text: countdown(ahead[0]).text })] : []);
  }
  if (upcoming) {
    const { days, text } = countdown(upcoming);
    const earlier = ahead.find(entry => entry.day < upcoming.day && TEST_KINDS.has(entry.event.kind));
    return { status: "upcoming", days, tone: days <= 30 ? "warning" : "", terms: termsFor(upcoming.event.name, earlier?.event.name), text,
      // The next date as structured parts, so a summary can lead with the date and show the round name separately.
      next: { title: describe(upcoming).title, date: describe(upcoming).date },
      notes: earlier ? [tFormat("university.admissions.key_facts.deadline_earlier", { text: countdown(earlier).text })] : [] };
  }
  if (dated.length) return { status: "passed", tone: "danger", terms: termsFor(dated.at(-1).event.name), text: tFormat("university.admissions.key_facts.deadline_passed", describe(dated.at(-1))) };
  // Yearless dates stay as published unless their record says they recur every year; periods always stay as published.
  const ids = new Set(resolved?.fact_groups?.deadlines || []);
  // Without date records (an older API response) the page cannot tell which dates apply, so it says they are unavailable.
  if (!hasDateRecords(resolved)) return ids.size ? { status: "unavailable", tone: "", terms: termsFor(), text: label("deadline_unavailable") } : { status: "none", tone: "", text: label("deadline_none") };
  const rows = deadlineRows(resolved);
  const windowName = admissionWindowName;
  // Round dates the source publishes without a year: a yearless day or approximate wording.
  const yearlessRounds = rows.flatMap(row => groupedDateRecords(resolved, row.id, "rounds"))
    .filter(record => record.event === "application" && record.name && !record.date);
  const annual = yearlessRounds.filter(record => record.annual)
    .map(record => ({ record, ...nextAnnualOccurrence(record, today) }))
    .filter(entry => entry.day);
  if (annual.length) {
    const next = annual.reduce((first, entry) => entry.day < first.day ? entry : first);
    const days = Math.round((next.day - today) / DAY_MS);
    const named = entry => ({ name: windowName(entry.record.name), date: formatPublishedDate(publishedDateText(entry.record)) });
    // Windows that passed more recently than the next one's last occurrence are returned for summaries that list them;
    // the answer itself names only the next date, and the dates table shows the passed rounds.
    const passedEntries = annual.filter(entry => entry !== next && next.lapsed && entry.lapsed && entry.last > next.last);
    // The university names no year, so the countdown is an estimate for the date's next occurrence.
    const dateText = formatPublishedDate(publishedDateText(next.record));
    const upcoming = tFormat(`university.admissions.key_facts.deadline_recurring_${days ? "next" : "today"}`,
      { name: windowName(next.record.name), date: dateText, days });
    return { status: "recurring", days, tone: days <= 30 ? "warning" : "", terms: termsFor(next.record.name),
      text: upcoming,
      next: { title: windowName(next.record.name), date: dateText },
      passedWindows: passedEntries.map(named) };
  }
  const yearless = yearlessRounds.map(record => `${windowName(record.name)}: ${formatPublishedDate(publishedDateText(record))}`);
  if (yearless.length) return { status: "yearless", tone: "", terms: termsFor(yearlessRounds.map(record => record.name)),
    text: tFormat("university.admissions.key_facts.deadline_yearless", { dates: [...new Set(yearless)].join("; ") }) };
  const published = applicationPeriod(resolved);
  if (published) return periodAnswer(published, termsFor());
  return ids.size ? { status: "described", tone: "", terms: termsFor(), text: label("deadline_described") } : { status: "none", tone: "", text: label("deadline_none") };
}

// The official fee-status page is the source of the reviewed fee-status fact, so it follows the catalog data.
function feeStatusSource(resolved) {
  const fact = readableFacts(resolved).find(row => row.topic === "fee_status");
  const source = (resolved?.sources || []).find(item => fact?.source_ids?.includes(item.id) && safeUrl(item.url));
  return source ? safeUrl(source.url) : "";
}

/**
 * Whether the selection has a reviewed, published fact in the cost group that applies to it.
 * @param {{facts?: Array<{id: string, applicability?: {status?: string}}>, fact_groups?: {costs?: string[]}}} resolved
 * @returns {boolean}
 */
function hasReviewedCostDetails(resolved) {
  return readableFacts(resolved, { groups: ["costs"] }).length > 0;
}

export function costFact(resolved, budgetUsd, { original = false, budgetLabel = "" } = {}) {
  const costs = resolved?.selected_costs || {};
  const basis = costs.annual_total ? "annual_total" : costs.tuition ? "tuition" : "";
  // A program, route and level that do not go together have no price; that is not an unpublished price.
  if (!basis && Object.values(resolved?.context_applicability || {}).includes("mismatched")) return { status: "mismatched", tone: "", text: label("cost_mismatched"), notes: [] };
  // Without a recorded price, a reviewed cost fact may still publish an amount in its own wording (a past intake, a
  // part-time or award variant); the answer then points to those details instead of saying no price is published.
  if (!basis && hasReviewedCostDetails(resolved)) return { status: "described", tone: "", text: label("cost_described"), notes: [] };
  if (!basis) return { status: "unknown", tone: "", text: label("cost_unknown"), notes: [] };
  const quote = costs[basis];
  const priceOptions = { ...summary(), original };
  const amount = formatPriceRange(quote.min, quote.max, quote.currency, priceOptions);
  // A total this site adds up (published tuition plus a living estimate) says so and shows both parts,
  // so it is never mistaken for a published figure or contradicted by the tuition shown elsewhere.
  const calculated = quote.calculation === "tuition_plus_living_range" && costs.tuition && Number.isFinite(quote.living_min);
  // The estimate templates carry their own "≈", so a converted figure must not add a second one.
  const withoutApprox = (value) => String(value).replace(/^≈\s*/, "");
  const text = tFormat(`university.admissions.key_facts.${calculated ? "cost_estimate" : basis === "annual_total" ? "cost_total" : "cost_tuition"}`,
    { amount: calculated ? withoutApprox(amount) : amount });
  const breakdown = calculated ? tFormat("university.admissions.key_facts.cost_breakdown", {
    tuition: formatPriceRange(costs.tuition.min, costs.tuition.max, costs.tuition.currency, priceOptions),
    living: withoutApprox(formatPriceRange(quote.living_min, quote.living_max, quote.currency, priceOptions)) }) : "";
  // A published yearly budget names the tuition it includes, so the reader sees what the rest pays for.
  const tuitionShare = !calculated && basis === "annual_total" && costs.tuition && costs.tuition.currency === quote.currency
    && Number.isFinite(costs.tuition.max) && costs.tuition.max < quote.min
    ? tFormat("university.admissions.key_facts.cost_tuition_share", { tuition: formatPriceRange(costs.tuition.min, costs.tuition.max, costs.tuition.currency, priceOptions) }) : "";
  // The amount and its basis are also returned separately, so a summary can lead with the figure.
  const originalPriceNote = original ? "" : originalPriceDisclosure(quote.min, quote.max, quote.currency);
  const periodRecord = quote.period ? (resolved?.price_records || []).find(record => (!quote.fact_ids?.length || quote.fact_ids.includes(record.fact_id)) && record.period_label === quote.period) : null;
  const periodId = periodRecord?.id ? `${periodRecord.id}#/period_label` : "";
  const parts = { amount, basis, period: quote.period || "", periodId, originalPriceNote };
  // A monthly estimate is shown as published, beside the price, and never multiplied into a yearly total.
  const monthly = monthlyLivingEstimates(resolved);
  parts.livingMonthlyNote = monthly.length ? tFormat("university.admissions.key_facts.cost_living_monthly", {
    amount: monthly.map(entry => withoutApprox(formatPriceRange(entry.amount, entry.amount, entry.currency, priceOptions))).join(" / ") }) : "";
  // The living-cost year is named only when its source states one.
  const livingYear = /\b20\d{2}(?:[-–/]\d{2,4})?\b/.exec(String(quote.living_reference || ""))?.[0];
  parts.livingYearNote = calculated && livingYear ? tFormat("university.admissions.key_facts.cost_living_year", { year: livingYear }) : "";
  // Tuition this site multiplies from a per-term price says so; a published price in the same range is not called a calculation.
  parts.termNote = (quote.term_calculations || []).map(entry => tFormat(`university.admissions.key_facts.${calculated ? "cost_term_in_total" : "cost_term"}`, {
    tuition: formatPriceRange(entry.tuition, entry.tuition, entry.currency, priceOptions),
    per_term: formatPriceRange(entry.per_term, entry.per_term, entry.currency, priceOptions), terms: entry.terms })).join(" ");
  const notes = [originalPriceNote, breakdown || tuitionShare, parts.termNote, parts.livingYearNote, parts.livingMonthlyNote, quote.period ? tFormat("university.admissions.key_facts.cost_period", {
    // Only an explicit entry label names an intake; an academic-year price period stays as published.
    period: /\bentry\b/i.test(quote.period) ? admissionsCycleLabel(quote.period, { id: periodId }) || quote.period : quote.period }) : ""];
  const cycleReferenceNote = quote.cycle_status === "dated_reference" ? label("cost_cycle_unconfirmed") : "";
  parts.cycleReferenceNote = cycleReferenceNote;
  const referenceNote = [cycleReferenceNote, breakdown || tuitionShare || (quote.calculation === "tuition_plus_living_range"
    ? t("university.admissions.key_facts.cost_calculated_reference") : "")].filter(Boolean).join(" ");
  if (cycleReferenceNote) notes.unshift(cycleReferenceNote);
  // The explanation is general: the university, not the applicant's nationality or residence, sets the classification.
  // Home/Overseas is asked only for prices the source codes that way; other categories are named, never chosen.
  const feeStatusDepends = quote.fee_status_match === "unknown" && (quote.fee_codes || []).length > 1;
  if (feeStatusDepends) notes.push(label("cost_fee_status"), t("university.admissions.glossary.fee_status.text"));
  const uncodedCategories = quote.fee_status_match === "not_required" && (quote.fee_statuses || []).length > 1
    ? quote.fee_statuses.map(status => {
      const record = (resolved?.price_records || []).find(item => (!quote.fact_ids?.length || quote.fact_ids.includes(item.fact_id)) && item.fee_category?.label === status);
      return translateAdmissionEntry(record?.id ? `${record.id}#/fee_category/label` : "", status);
    }) : [];
  // Named, never chosen: the comparison repeats the same line under its price.
  parts.feeCategoryNote = uncodedCategories.length ? tFormat("university.admissions.key_facts.cost_fee_category", { categories: uncodedCategories.join(", ") }) : "";
  if (parts.feeCategoryNote) notes.push(parts.feeCategoryNote);
  const feeStatusPage = (feeStatusDepends || quote.fee_status_match === "matched") ? feeStatusSource(resolved) : "";
  const links = feeStatusPage ? [{ url: feeStatusPage, label: label("cost_fee_status_source") }] : [];
  if (!quote.annual_comparable) return { status: "not_annual", tone: "", text, links, feeStatusAction: feeStatusDepends, notes: [...notes, label("cost_not_annual")].filter(Boolean), referenceNote, ...parts };
  if (cycleReferenceNote) return { status: "dated_reference", tone: "", text, links, feeStatusAction: feeStatusDepends, notes: notes.filter(Boolean), referenceNote, ...parts };
  if (!quote.usd) return { status: "not_comparable", tone: "", text, links, feeStatusAction: feeStatusDepends, notes: notes.filter(Boolean), referenceNote, ...parts };
  if (!(Number.isFinite(budgetUsd) && budgetUsd > 0)) return { status: "no_budget", tone: "", text, links, feeStatusAction: feeStatusDepends, notes: [...notes, label("budget_missing")].filter(Boolean), referenceNote, ...parts };
  const budget = budgetLabel || formatPrice(budgetUsd, "USD");
  const status = quote.usd.min > budgetUsd ? "over" : quote.usd.max > budgetUsd ? "partial"
    : basis === "tuition" ? "tuition_within" : "within";
  // The published amount stays neutral; only the comparison with the applicant's budget carries a status colour.
  const flag = { text: tFormat(`university.admissions.key_facts.budget_${status}`, { budget }),
    tone: { over: "danger", partial: "warning", tuition_within: "warning", within: "success" }[status] };
  return { status, tone: "", flag, text, links, feeStatusAction: feeStatusDepends, notes: notes.filter(Boolean), referenceNote, ...parts };
}

// Reviewed funding records that apply to the selected route, never to another path of the university.
const fundingRows = resolved => readableFacts(resolved, { groups: ["funding"] });

// Funding records that apply to the path and are published, with or without a stated limit (NU's grant conditions are published for
// 2027/28 with deadlines still to come). A limited publication is still the university's own statement, so it may be summarised.
const limitedFundingRows = resolved => readableFacts(resolved, { groups: ["funding"], tier: "reference" });

// One short statement the university itself publishes about meeting financial need, phrased as policy rather than an award.
function fundingPolicy(rows) {
  for (const row of rows.filter(item => item.applicability?.route === "matched")) {
    for (const field of FUNDING_POLICY_FIELDS) {
      const statement = typeof row.value?.[field] === "string" ? row.value[field].trim() : "";
      if (statement) return translateAdmissionEntry(row.id ? `${row.id}#/value/${field}` : "", statement);
    }
  }
  return "";
}

// The university's published need policy for the selected route as one statement, or "" when none is published.
export const fundingPolicyStatement = resolved => fundingPolicy(fundingRows(resolved));

export function fundingFact(resolved, { onCostsTab = false } = {}) {
  const rows = fundingRows(resolved);
  const terms = termsForRoute(glossaryTerms(rows.map(row => typeof row.value === "string" ? row.value : row.value?.required)), resolved?.selected_route);
  const policy = fundingPolicy(rows);
  // Award type, coverage and deadline, as the university publishes them, so the answer is not only a pointer to the records.
  // Named programs no line describes are returned too; the comparison lists them, the full records show them on the page.
  const { lines, programs } = fundingReading(limitedFundingRows(resolved), resolved?.date_records);
  // A separate support application is a different route of the same institution, not a second admission chance.
  const support = (resolved?.available_routes || []).find(route => route.classification === "financial_support_application"
    && route.id !== resolved.selected_route?.id);
  if (support) return { terms, lines, programs, notes: policy ? [tFormat("university.admissions.key_facts.funding_policy", { policy })] : [], supportRouteId: support.id,
    text: tFormat("university.admissions.key_facts.funding_route", { route: admissionsRouteName(support, { presentation: "simple" }) }) };
  const count = (resolved?.fact_groups?.funding || []).length;
  if (policy && count) return { terms: termsForRoute(glossaryTerms(policy), resolved?.selected_route), lines, programs,
    text: tFormat("university.admissions.key_facts.funding_policy", { policy }) };
  // The records are only claimed to be "below" or "on the tab" when they say something there: the lines above are the answer,
  // and the full records stay behind the "Sources" disclosure.
  const text = !count ? label("funding_none") : label(lines.length ? "funding_lines_lead" : onCostsTab ? "funding_records_here" : "funding_records");
  return { terms, lines, programs, text };
}

function row(key, fact, action = "", shownTerms = null, extra = "") {
  const flag = fact.flag ? `<p class="${badgeClass(fact.flag.tone, "admissions-key-facts__flag")}">${escapeHtml(fact.flag.text)}</p>` : "";
  const notes = flag + (fact.notes || (fact.note ? [fact.note] : [])).map(note => `<p class="admissions-reading__note">${escapeHtml(note)}</p>`).join("");
  const links = (fact.links || []).map(link => `<a class="admissions-key-facts__source" href="${escapeHtmlAttr(link.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(link.label)}${heroIcon("arrow-top-right-on-square", "ui-icon ui-icon--16")}</a>`).join("");
  const lines = fact.lines?.length ? `<ul class="admissions-key-facts__lines">${fact.lines.map(line => `<li>${escapeHtml(line)}</li>`).join("")}</ul>` : "";
  // The fee status is set in the selection editor; the button opens it with that field in view.
  const feeStatus = fact.feeStatusAction ? `<button type="button" class="admissions-key-facts__link" data-key-facts-fee-status>${escapeHtml(label("set_fee_status"))}</button>` : "";
  const marker = key === "requirements" ? " data-requirements-match" : "";
  return `<div class="admissions-key-facts__row" data-key-fact="${key}"${marker}${fact.status ? ` data-key-fact-status="${escapeHtmlAttr(fact.status)}"` : ""}>
    <dt>${escapeHtml(label(key))}</dt>
    <dd>${fact.text ? `<p class="admissions-key-facts__value"${fact.tone ? ` data-tone="${fact.tone}"` : ""}>${escapeHtml(fact.text)}</p>` : ""}${fact.before || ""}${notes}${lines}${links}${renderTermList(fact.terms || [], shownTerms)}${feeStatus}${action}${extra}</dd></div>`;
}

// The page's single requirements-match summary: the key-fact result, the minimums checklist and caveats that belong
// beside a number. How each check was made stays behind the tab's closed "Sources" disclosure (requirementsCheckDetails).
function requirementsRow(resolved, cycleAction, shownTerms, profile) {
  const fact = requirementsFact(resolved);
  const assessment = resolved?.assessment || {};
  const checks = assessment.activeChoice?.details?.checks || [];
  const evaluated = checks.filter(check => check.measurable && ["met", "unmet"].includes(check.status));
  const available = Number.isFinite(assessment.chancePercent) && evaluated.length;
  const checklist = keyFactsChecklist(resolved, profile);
  // Without a measured share the checklist itself is the answer, so the row introduces it instead of describing the check.
  // A checklist already says what to add, so a missing result never replaces it with a generic "add your results".
  // A list of published facts only (an English requirement with nothing to compare) is introduced as such, not as "your results".
  const text = !available && checklist.length && ["unassessed_minimums", "missing_evidence"].includes(assessment.reason)
    ? label(checklist.every(item => item.mark === "note") ? "requirements_published_lead" : "requirements_checklist_lead") : fact.text;
  const notes = [
    ...(available && evaluated.some(check => check.status === "unmet") ? [t("university.admissions.catalog.reason.requirements_not_met")] : []),
    ...(fact.notes || []),
    ...(available ? [t("university.admissions.catalog.assessment_limits")] : []),
  ];
  const profileAction = assessment.reason === "missing_evidence"
    ? `<a class="admissions-key-facts__link" href="/profile.html" data-route="profile">${escapeHtml(t("university.admissions.catalog.assessment_profile"))}</a>` : "";
  return row("requirements", { ...fact, text, notes, before: renderMinimumChecklist(checklist) },
    `${fact.cycleRequired ? cycleAction : ""}${profileAction}`, shownTerms);
}

/**
 * How each published condition was checked against the profile, as one closed disclosure for the Admission tab's
 * "Sources" block; the key facts above already state the result.
 * @param {object|null} resolved The admissions-context response.
 * @returns {string} The disclosure as HTML, or "" without an assessment.
 */
export const requirementsCheckDetails = resolved => renderAssessmentChecks(resolved, { recordDomains: ASSESSMENT_RECORD_DOMAINS });

// Where the application is made, as one link to the university's own application page.
// Kazakhstan school and degree documents are this site's main audience, so a reviewed note that the university publishes
// no ruling on them is answered at the top in plain words. A published ruling stays in the requirements detail.
const CREDENTIAL_TOPICS = new Set(["qualification_recognition", "country_specific_qualification_equivalency"]);
const KAZAKHSTAN = /\bKazakhstan\b/;

/**
 * The applicant-facing answer for a Kazakhstan document when the university publishes no ruling on it.
 * @param {object|null} resolved The admissions-context response.
 * @returns {{text: string, links: Array<{url: string, label: string}>}|null}
 */
export function kazakhstanCredentialFact(resolved) {
  const fact = readableFacts(resolved, { tier: "any" }).find(row => CREDENTIAL_TOPICS.has(row.topic)
    && ["verified", "carried_forward"].includes(row.normalized_status?.review) && row.normalized_status?.publication !== "published"
    && KAZAKHSTAN.test([JSON.stringify(row.value ?? ""), ...(row.scope?.applicant_categories || [])].join(" ")));
  if (!fact) return null;
  const source = (resolved?.sources || []).find(item => fact.source_ids?.includes(item.id) && safeUrl(item.url));
  return { text: label("credential_unlisted"), links: source ? [{ url: safeUrl(source.url), label: label("credential_source") }] : [] };
}

function credentialRow(resolved) {
  const fact = kazakhstanCredentialFact(resolved);
  return fact ? row("credential", fact) : "";
}

function applyRow(resolved, applicationUrl) {
  if (!applicationUrl) return "";
  const action = `<a class="admissions-application-link" href="${escapeHtmlAttr(applicationUrl)}" target="_blank" rel="noopener noreferrer">${escapeHtml(t("university.admissions.reading.official_application"))}${heroIcon("arrow-top-right-on-square", "ui-icon ui-icon--16")}</a>`;
  // A path applied for through UCAS is not applied for on the university site, so the answer names the service.
  // Otherwise the link names the official site itself, so no sentence repeats it.
  const viaUcas = glossaryTerms(routeWording(resolved?.selected_route)).includes("ucas");
  return row("apply", { text: viaUcas ? label("apply_text_ucas") : "" }, action);
}

// The application fee as the university publishes it; nothing is shown when no fee amount is published for the path.
function applicationFeeRow(resolved) {
  const text = applicationFeeText(resolved);
  return text ? row("application_fee", { text }) : "";
}

// The funding row: what the university offers for this path and, when it is a separate application, the action that opens it.
// The Admission tab names the date and cost in one line each; their breakdowns and caveats live on the Dates and Costs tabs.
const brief = fact => ({ ...fact, notes: [] });
// The cost row keeps only what changes how its figure reads: a calculated tuition, the living-cost year and a
// monthly living estimate shown beside the price.
const costBrief = fact => ({ ...fact, notes: [fact.cycleReferenceNote, fact.termNote, fact.livingYearNote, fact.livingMonthlyNote].filter(Boolean) });

function fundingRow(resolved, shownTerms, { onCostsTab = false } = {}) {
  // The funding application is not a way in, so it is opened from here rather than offered among the paths.
  const funding = fundingFact(resolved, { onCostsTab });
  const action = funding.supportRouteId ? `<button type="button" class="admissions-key-facts__link" data-key-facts-route="${escapeHtmlAttr(funding.supportRouteId)}">${escapeHtml(label("open_funding_route"))}</button>` : "";
  return row("funding", funding, action, shownTerms);
}

// The plain answers that open the Dates and Costs tabs: the same facts as the Admission key facts, so every tab
// answers its question first and keeps the official records behind its sources disclosure.
/**
 * @param {object|null} resolved The admissions-context response; nothing is rendered without a selected route.
 * @param {"deadlines"|"finance"} tab The tab whose answers lead it.
 * @param {{budgetUsd?: number, budgetLabel?: string, profileExamIds?: string[], now?: Date}} [options]
 * @returns {string} The answers block as HTML, or "".
 */
export function renderTabAnswers(resolved, tab, { budgetUsd, budgetLabel, profileExamIds = [], now = new Date() } = {}) {
  if (!resolved?.selected_route) return "";
  const shownTerms = new Set(resolved.context?.study_level === "undergraduate" ? ["foundation"] : []);
  // The dates table below explains the round names, so the answer above it does not repeat those terms.
  const rows = tab === "deadlines" ? [row("deadline", { ...deadlineFact(resolved, now, { profileExamIds }), terms: [] }, "", shownTerms)]
    : [row("cost", costFact(resolved, budgetUsd, { budgetLabel }), "", shownTerms), applicationFeeRow(resolved), fundingRow(resolved, shownTerms, { onCostsTab: true })];
  return `<section class="admissions-key-facts admissions-key-facts--tab" data-tab-answers="${tab}" aria-label="${escapeHtmlAttr(label("title"))}">
    <dl class="admissions-key-facts__list">${rows.join("")}</dl></section>`;
}

/**
 * @param {object|null} resolved The admissions-context response; nothing is rendered without a selected route.
 * @param {{budgetUsd?: number, budgetLabel?: string, profileExamIds?: string[], now?: Date, applicationUrl?: string,
 *   profile?: {languages?: Array<object>}}} [options] `profile` is the API profile, read for the native language and English tests.
 * @returns {string} The key-facts block as HTML, or "".
 */
export function renderAdmissionsKeyFacts(resolved, { budgetUsd, budgetLabel, profileExamIds = [], now = new Date(), applicationUrl = "", profile = {}, returnRoute = null } = {}) {
  if (!resolved?.selected_route) return "";
  // A separate grant application is read on its own, so the block says so and offers the admission path it was opened from.
  const supportNotice = resolved.selected_route.classification === "financial_support_application"
    ? `<p class="admissions-key-facts__notice" data-funding-route-notice>${escapeHtml(label("funding_route_viewing"))}${returnRoute
      ? ` <button type="button" class="admissions-key-facts__link" data-key-facts-route="${escapeHtmlAttr(returnRoute.id)}">${escapeHtml(tFormat("university.admissions.key_facts.back_to_route",
        { route: admissionsRouteName(returnRoute, { presentation: "simple" }) }))}</button>` : ""}</p>` : "";
  // The entry cycle belongs to this university's selection, so the action opens the entry-year field.
  const cycleAction = `<button type="button" class="admissions-key-facts__link" data-key-facts-cycle="edit">${escapeHtml(label("set_cycle"))}</button>`;
  const open = (tab, key) => `<button type="button" class="admissions-key-facts__link" data-open-tab="${tab}">${escapeHtml(label(key))}</button>`;
  // A glossary term is explained once per key-facts block, in the first row that names it. A path read for the first
  // year does not need the Foundation term its shared route name carries.
  const shownTerms = new Set(resolved.context?.study_level === "undergraduate" ? ["foundation"] : []);
  return `<section class="admissions-key-facts" data-admissions-key-facts aria-labelledby="admissionsKeyFactsTitle">
    <h2 id="admissionsKeyFactsTitle">${escapeHtml(label("title"))}</h2>${supportNotice}
    <dl class="admissions-key-facts__list">
      ${requirementsRow(resolved, cycleAction, shownTerms, profile)}
      ${credentialRow(resolved)}
      ${applyRow(resolved, applicationUrl)}
      ${row("deadline", brief(deadlineFact(resolved, now, { profileExamIds })), open("tab-deadlines", "open_deadlines"), shownTerms)}
      ${row("cost", costBrief(costFact(resolved, budgetUsd, { budgetLabel })), open("tab-finance", "open_finance"), shownTerms)}
      ${applicationFeeRow(resolved)}
      ${fundingRow(resolved, shownTerms)}
    </dl>
  </section>`;
}
