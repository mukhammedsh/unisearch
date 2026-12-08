// Short funding lines (award, coverage, deadline) and the application fee, read from facts the catalog already holds, so
// the answer is visible without opening a source record. Each line states what the university publishes; an award is never promised.
import { formatPrice } from "../../currency.js";
import { t, tFormat } from "../../i18n.js";
import { translateAdmissionEntry } from "../../university-translations.js";
import { formatPublishedDate } from "./admissions-presentation.js";
import { publishedDateText } from "./reviewed-dates.js";
import { readableFacts } from "./admissions-route-reading.js";

const MAX_FUNDING_LINES = 5;
const isText = value => typeof value === "string" && value.trim() !== "";
const published = (id, text) => translateAdmissionEntry(id, text.trim());
// A discount for paying in one payment is not an award for need or merit, so it is not listed among the funding options.
const PAYMENT_DISCOUNT = /\bpayment discount\b|\bnot a need\/merit award\b/i;

// A named competitive award with an amount and a deadline (Imperial Inspires); the deadline is its reviewed date record.
function awardLines(rowId, value, due) {
  if (!isText(value.funding_program) || value.funding_type === "paid" || value.availability === "excluded_by_published_course_rules") return [];
  const lines = [];
  if (isText(value.value)) lines.push(`${value.funding_program}: ${published(rowId ? `${rowId}#/value/value` : "", value.value)}`);
  if (due) {
    const dueText = tFormat("university.admissions.key_facts.funding_apply_by", {
      date: formatPublishedDate(publishedDateText(due)), time: [due.time || due.time_text, due.timezone_label].filter(isText).join(" ") }).trimEnd();
    lines.push(dueText.endsWith(",") ? dueText.slice(0, -1).trimEnd() : dueText);
  }
  if (isText(value.outcome)) lines.push(published(rowId ? `${rowId}#/value/outcome` : "", value.outcome));
  return lines;
}

// Tuition discounts by group, as {group: percent} (NU's published fee discounts).
function coverageLines(value) {
  const entries = Object.entries(value.published_tuition_coverage_percent || {}).filter(([, percent]) => Number.isFinite(percent));
  return entries.sort((left, right) => right[1] - left[1]).map(([group, percent]) => tFormat("university.admissions.key_facts.funding_coverage",
    { percent, group: t(`university.admissions.key_facts.coverage_${group.toLowerCase()}`) || group.replaceAll("_", " ") }));
}

// The category a coverage applies to: its translation when the catalog has one, otherwise the published wording before the first colon (the list of examples).
function coverageGroup(rowId, index, scope) {
  const full = published(rowId ? `${rowId}#/value/published_tuition_coverage_options/${index}/scope` : "", scope);
  if (full !== scope.trim()) return full;
  return published(rowId ? `${rowId}#/value/published_tuition_coverage_options/${index}/scope_summary` : "", scope.split(":")[0]);
}

// A separate grant application: how it is applied for and the tuition coverage each category receives (NU's financial support).
function optionLines(rowId, value) {
  const options = (Array.isArray(value.published_tuition_coverage_options) ? value.published_tuition_coverage_options : [])
    .map((option, index) => ({ option, index }))
    .filter(({ option }) => Number.isFinite(option?.coverage_percent) && isText(option.scope) && !PAYMENT_DISCOUNT.test(option.scope));
  return [
    ...(isText(value.process) ? [published(rowId ? `${rowId}#/value/process` : "", value.process)] : []),
    ...options.map(({ option, index }) => tFormat("university.admissions.key_facts.funding_coverage",
      { percent: option.coverage_percent, group: coverageGroup(rowId, index, option.scope) })),
  ];
}

/**
 * Up to five lines that say what funding the university publishes for the path: award type, coverage and deadline.
 * @param {Array<object>} rows Reviewed funding facts that apply to the selected path.
 * @returns {string[]} The lines; empty when no fact has a shape that can be summarised (nothing is then promised on the page).
 */
export function fundingKeyLines(rows, dateRecords = []) {
  return fundingLineEntries(rows, dateRecords).map(entry => entry.text);
}

const objectValue = row => row.value && typeof row.value === "object" && !Array.isArray(row.value) ? row.value : null;

/**
 * The same lines as `fundingKeyLines`, each with the fact it comes from.
 * @param {Array<object>} rows Reviewed funding facts that apply to the selected path.
 * @param {Array<object>} [dateRecords] Date records of the response.
 * @returns {Array<{factId: string, text: string}>}
 */
function fundingLineEntries(rows, dateRecords = []) {
  const seen = new Set();
  const entries = rows.flatMap(row => {
    const value = objectValue(row);
    const due = (Array.isArray(dateRecords) ? dateRecords : []).find(record => record.fact_id === row.id && record.group === "award");
    return (value ? [...awardLines(row.id, value, due), ...optionLines(row.id, value), ...coverageLines(value)] : []).map(text => ({ factId: row.id, text }));
  }).filter(entry => !seen.has(entry.text) && seen.add(entry.text));
  return entries.slice(0, MAX_FUNDING_LINES);
}

// What the source says about a named program beside its name: a published exclusion or an unconfirmed fit.
const FUNDING_AVAILABILITY = {
  excluded_by_published_course_rules: "funding_excluded",
  not_established: "funding_unconfirmed",
};

/**
 * Funding lines and the named programs that no line already describes, so a program the university names without an
 * amount (or names as excluded for this course) is still listed. A possible award is never shown as a promise.
 * @param {Array<object>} rows Reviewed funding facts that apply to the selected path.
 * @param {Array<object>} [dateRecords] Date records of the response.
 * @returns {{lines: string[], programs: Array<{factId: string, text: string}>}}
 */
export function fundingReading(rows, dateRecords = []) {
  const entries = fundingLineEntries(rows, dateRecords);
  const described = new Set(entries.map(entry => entry.factId));
  const named = rows.filter(row => isText(objectValue(row)?.funding_program) && objectValue(row).funding_type !== "paid" && !described.has(row.id));
  const unique = new Map(named.map(row => [JSON.stringify([row.value.funding_program, row.value.availability]), row]));
  const programs = [...unique.values()].map(row => {
    const name = row.value.funding_program === "Need-based Aid"
      ? t("university.admissions.reading.aid_title")
      : published(row.id ? `${row.id}#/value/funding_program` : "", row.value.funding_program);
    const status = FUNDING_AVAILABILITY[row.value.availability];
    return { factId: row.id, text: status ? `${name}: ${t(`university.admissions.reading.${status}`)}` : name };
  });
  return { lines: entries.map(entry => entry.text), programs };
}

/**
 * The application fee the university publishes as an amount, with its late fee when it has one.
 * @param {object|null} resolved The admissions-context response.
 * @returns {string} One sentence, or "" when no reviewed fee amount applies to the path.
 */
export function applicationFeeText(resolved) {
  const row = readableFacts(resolved).find(fact => fact.topic === "application_fee"
    && Number.isFinite(fact.value?.amount) && isText(fact.value?.currency));
  if (!row) return "";
  const { amount, currency, late_fee: late, late_window: window } = row.value;
  const fee = tFormat("university.admissions.key_facts.application_fee_amount", { amount: formatPrice(amount, currency) });
  if (!Number.isFinite(late)) return fee;
  // Only the wording the data states is translated; an unfamiliar window is left out rather than guessed.
  const lastWeeks = /last two weeks/i.test(window || "");
  return `${fee} ${tFormat(`university.admissions.key_facts.application_fee_late${lastWeeks ? "_window" : ""}`, { amount: formatPrice(late, currency) })}`;
}
