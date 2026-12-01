// Reviewed admission dates of the four reviewed universities, read only from the strict date records that the
// admissions-context response carries (`date_records`). No fact value or official wording is parsed for a date here;
// the wording a record keeps is shown as published.
import { isEvidenceReviewed, isPublished, isPublishedReference, isReviewedPublished, publicationState } from "./admissions-status.js";

const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/**
 * @typedef {object} DateRecord A strict date record (backend `DateRecord`) as the page receives it.
 * @property {string} id
 * @property {string} fact_id
 * @property {string} event application, decision, funding, funding_consideration, test, test_submission, booking, booking_open, opens, reply or start.
 * @property {string} [name] The published round or window name.
 * @property {string} [date] An exact date (YYYY-MM-DD).
 * @property {string} [month_day] A yearless day (MM-DD).
 * @property {boolean} [annual] The fact says the yearless day recurs every year.
 * @property {string} [text] Wording shown as published.
 * @property {string} [time] A clock time (HH:MM).
 * @property {string} [time_text] Published time wording that is not a clock time.
 * @property {string} [timezone] The time zone ID that fixes the instant.
 * @property {string} [timezone_label] The time zone as the page shows it.
 * @property {{fact_id: string}} [time_source] The fact the time comes from; the time shows only while it applies.
 * @property {boolean} [past_cycle] A dated reference from an earlier cycle.
 * @property {string} [cycle]
 * @property {string[]} [applicant_categories]
 * @property {string} [application_category]
 * @property {string} [exam_id]
 * @property {string[]} [tests]
 * @property {boolean} [rolling]
 * @property {boolean} [international_dates_pending]
 * @property {string} [group] rounds, tests, entries, programs, ucas, events, dated_reference, scholarship, aid_priority, award or period.
 * @property {boolean} [calendar] false keeps an exact date off the calendar.
 * @property {string} [source_url]
 */

/**
 * Whether the response carries date records at all. An older API response without the field cannot say which dates
 * apply, so pages report the dates as unavailable rather than absent.
 * @param {object|null} resolved The admissions-context response.
 * @returns {boolean}
 */
export const hasDateRecords = resolved => Array.isArray(resolved?.date_records);

/**
 * The date records of one fact, in file order.
 * @param {object|null} resolved The admissions-context response.
 * @param {string} factId
 * @returns {DateRecord[]}
 */
export const factDateRecords = (resolved, factId) => (hasDateRecords(resolved) ? resolved.date_records : []).filter(record => record.fact_id === factId);

/**
 * The records of one fact in one published layout.
 * @param {object|null} resolved
 * @param {string} factId
 * @param {string} group
 * @returns {DateRecord[]}
 */
export const groupedDateRecords = (resolved, factId, group) => factDateRecords(resolved, factId).filter(record => record.group === group);

/**
 * The published date of a record as the shared date formatter reads it: an exact date, "Month D" for a yearless day,
 * or the wording as published.
 * @param {DateRecord|undefined} record
 * @returns {string}
 */
export function publishedDateText(record) {
  if (!record) return "";
  if (record.text) return record.text;
  if (record.date) return record.date;
  if (record.month_day) {
    const [month, day] = record.month_day.split("-").map(Number);
    return `${MONTH_NAMES[month - 1]} ${day}`;
  }
  return "";
}

/**
 * The applicant categories of a record in the shape its fact published them: one category as text, several as a list.
 * @param {DateRecord} record
 * @returns {string|string[]|undefined}
 */
export const publishedCategories = record => (record.applicant_categories?.length === 1 ? record.applicant_categories[0] : record.applicant_categories);

// A time taken from another fact is shown only while that fact is part of the path and reviewed.
function timeSourceFact(resolved, record) {
  if (!record.time_source) return null;
  return (resolved.facts || []).find(fact => fact.id === record.time_source.fact_id && isReviewedPublished(fact) && fact.applicability?.status !== "mismatched") || null;
}

const sourceUrlOf = (resolved, row) => resolved.sources?.find(source => row?.source_ids?.includes(source.id))?.url || "";

const REFERENCE_GROUPS = new Set(["events", "dated_reference"]);

/**
 * Whether a reviewed fact publishes dates through its records. A published fact does; a fact published with limits or
 * only partly published publishes the dated entries its records list as events or as a dated reference, and nothing
 * else of it is shown here (an unconfirmed entry keeps `calendar: false`).
 * @param {object|null} resolved
 * @param {object} row A fact.
 * @returns {boolean}
 */
export function publishesDateRecords(resolved, row) {
  if (!isEvidenceReviewed(row)) return false;
  if (isPublished(row)) return true;
  return (isPublishedReference(row) || publicationState(row) === "partially_published")
    && factDateRecords(resolved, row.id).some(record => REFERENCE_GROUPS.has(record.group) || record.group === "rounds" || record.group === "period");
}

// Reviewed facts of the selected path whose dates reach the calendar.
function calendarFacts(resolved) {
  const option = resolved.selected_option;
  const ids = new Set([...(resolved.fact_groups?.deadlines || []), ...(resolved.fact_groups?.funding || []), ...(resolved.fact_groups?.requirements || [])]);
  const routeIds = new Set([resolved.selected_route.id, ...(resolved.selected_route.shared_policy_context_ids || [])]);
  return (resolved.facts || []).filter(row => ids.has(row.id) && row.applicability?.status !== "mismatched"
    && publishesDateRecords(resolved, row)
    && (!row.scope?.option_ids?.length || row.scope.option_ids.includes(option?.id))
    && (!row.scope?.route_ids?.length || row.scope.route_ids.some(id => routeIds.has(id))));
}

// One calendar event of an exact date record; its time shows only while the fact it comes from applies.
function recordEvent(resolved, row, record) {
  const option = resolved.selected_option;
  const source = timeSourceFact(resolved, record);
  const timeSourceUrl = source ? sourceUrlOf(resolved, source) : "";
  const time = !record.time_source || timeSourceUrl ? record.time || record.time_text || "" : "";
  const name = record.name || "";
  return { id: `${row.id}:${record.event}:${record.date}:${name}`, kind: record.event, name, title: name || option?.title || resolved.selected_route.title,
    nameId: name && record.id ? `${record.id}#/name` : "",
    deadline: record.date, time, timezone: time ? record.timezone_label || "" : "", timezoneId: time ? record.timezone || "" : "", sourceFactId: row.id,
    sourceUrl: record.source_url || sourceUrlOf(resolved, row), cycle: record.cycle || row.scope?.cycle || "",
    cycleId: record.cycle && record.id ? `${record.id}#/cycle` : (row.scope?.cycle && row.id ? `${row.id}#/scope/cycle` : ""),
    scope: [option?.title, resolved.selected_route.title].filter(Boolean).join(" · "),
    applicantCategoryLabel: (record.applicant_categories || row.scope?.applicant_categories || []).join("; "),
    applicantCategoryId: record.applicant_categories?.length && record.id ? `${record.id}#/applicant_categories` : (row.scope?.applicant_categories?.length && row.id ? `${row.id}#/scope/applicant_categories` : ""),
    publicationStatus: record.past_cycle ? "published_dated_reference" : row.publication_status, applicationCategory: record.application_category || "",
    examId: record.exam_id || "", timeSourceUrl: record.time_source ? timeSourceUrl : "" };
}

/**
 * Calendar events of the selected path: every exact date record of an applicable reviewed fact, one per round, kind
 * and applicant category (a timed copy wins), in date order.
 * @param {object|null} resolved The admissions-context response.
 * @returns {Array<object>} Events with `deadline`, `time`, `timezone` (as shown), `timezoneId` and their source.
 */
export function getReviewedDeadlineEvents(resolved) {
  if (!hasDateRecords(resolved)) return [];
  if ((!resolved.selected_option && resolved.reading_scope !== "institution_route") || !resolved.selected_route || Object.values(resolved.context_applicability || {}).includes("mismatched")) return [];
  const events = new Map();
  for (const row of calendarFacts(resolved)) {
    for (const record of factDateRecords(resolved, row.id)) {
      if (!record.date || record.calendar === false || !isPublished(row) && !REFERENCE_GROUPS.has(record.group)) continue;
      const event = recordEvent(resolved, row, record);
      const key = JSON.stringify([event.kind, event.deadline, event.name, event.applicantCategoryLabel]);
      const existing = events.get(key);
      if (!existing || (!existing.time && event.time)) events.set(key, event);
    }
  }
  return [...events.values()].sort((left, right) => left.deadline.localeCompare(right.deadline) || left.kind.localeCompare(right.kind));
}

/**
 * The next calendar occurrence of an annual yearless day on or after today (a lapsed one moves to next year).
 * @param {DateRecord} record A record with `month_day`.
 * @param {number} today Midnight UTC of today, in milliseconds.
 * @returns {{day: number, lapsed: boolean, last?: number}|null}
 */
export function nextAnnualOccurrence(record, today) {
  if (!record.month_day) return null;
  const [month, dayOfMonth] = record.month_day.split("-").map(Number);
  const year = new Date(today).getUTCFullYear();
  const at = (shift) => { const time = Date.UTC(year + shift, month - 1, dayOfMonth); return new Date(time).getUTCMonth() === month - 1 ? time : null; };
  const thisYear = at(0);
  if (thisYear === null) return null;
  return thisYear >= today ? { day: thisYear, lapsed: false } : at(1) === null ? null : { day: at(1), lapsed: true, last: thisYear };
}
