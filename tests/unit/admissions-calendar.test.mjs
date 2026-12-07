import "./setup.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
import { createDeadlineIcs } from "../../frontend/javascript/pages/university/deadline-calendar.js";
import { getReviewedDeadlineEvents as reviewedDeadlineEvents } from "../../frontend/javascript/pages/university/reviewed-dates.js";
import { withServerApplicability } from "./helpers/server-applicability.mjs";

// The calendar reads facts the server has already matched to the selection.
const getReviewedDeadlineEvents = resolved => reviewedDeadlineEvents(withServerApplicability(resolved));
import { contextDateRecords, readAdmissionsCatalogSync, readDateRecords } from "./admissions-catalog-fixture.mjs";

const fact = (id, value, extra = {}) => ({ id, value, publication_status: "published", review_status: "reviewed",
  normalized_status: { publication: "published", review: "verified" }, topic: "deadlines", source_ids: ["official"], scope: { option_ids: ["computing"], route_ids: [], levels: ["undergraduate"], applicant_categories: [] }, ...extra });
const context = (facts, dateRecords = []) => ({ institution_id: "university", context: { intended_entry_cycle: "2027 entry" },
  selected_option: { id: "computing", title: "Computing", awards: ["MEng"], levels: ["undergraduate"] },
  selected_route: { id: "ucas", title: "UCAS", shared_policy_context_ids: [] },
  facts, fact_groups: { deadlines: facts.map(row => row.id) }, sources: [{ id: "official", url: "https://example.edu/apply" }],
  date_records: dateRecords });

/**
 * A strict date record as the admissions-context response carries it.
 * @param {string} factId The fact that publishes the date.
 * @param {string} event The record event (application, decision, funding, test, opens, ...).
 * @param {string|undefined} date Exact date, YYYY-MM-DD; undefined for a yearless or worded date.
 * @param {object} [extra] Other record fields (name, time, timezone, group, option_ids, ...).
 * @returns {object}
 */
const dateRecord = (factId, event, date, extra = {}) => ({ id: `${factId}--${event}-${date || extra.month_day || extra.text}`, fact_id: factId, event,
  ...(date ? { date } : {}), ...extra });

const stanfordDateRecords = await readDateRecords("stanford-university-usa-ca");

const admissionsCatalog = readAdmissionsCatalogSync();

function catalogRecord(id) {
  const stack = [admissionsCatalog];
  while (stack.length) {
    const item = stack.pop();
    if (!item || typeof item !== "object") continue;
    if (item.id === id) return item;
    stack.push(...Object.values(item));
  }
  throw new Error(`Missing catalog record ${id}`);
}

test("Stanford MBA and CS coterm projections preserve real published rounds, times and term scope", () => {
  const mba = catalogRecord("professional-evidence:gsb_mba_deadlines");
  const mbaContext = { ...context([mba]), selected_option: { id: "stanford-option-gsb-mba", title: "MBA" },
    selected_route: { id: "professional-evidence:gsb_mba_admission", title: "MBA" }, sources: [{ id: mba.source_ids[0], url: "https://www.gsb.stanford.edu/programs/mba/admission/application/deadlines" }] };
  mbaContext.date_records = contextDateRecords(stanfordDateRecords, mbaContext);
  const mbaEvents = getReviewedDeadlineEvents(mbaContext);
  assert.deepEqual(mbaEvents.filter(e => e.kind === "application").map(e => [e.deadline, e.time, e.timezone]), [
    ["2026-09-09", "16:00", "America/Los_Angeles"], ["2027-01-06", "16:00", "America/Los_Angeles"], ["2027-04-07", "16:00", "America/Los_Angeles"],
  ]);
  assert.deepEqual(mbaEvents.filter(e => e.kind === "decision").map(e => e.deadline), ["2026-12-09", "2027-04-01", "2027-05-27"]);
  assert.match(createDeadlineIcs(mbaEvents[0]), /DTSTART:20260909T230000Z/);
  assert.equal(mbaEvents[0].cycle, "Fall 2027 entry");
  assert.equal(mbaEvents[0].applicantCategoryLabel, "external_applicant");
  const coterm = catalogRecord("engineering-doerr-evidence:engineering-coterm-2027-directory-details");
  const cotermContext = { ...context([coterm]), selected_option: { id: "stanford-option-cs-ms", title: "Computer Science MS" },
    selected_route: { id: "engineering-doerr-evidence:cs-coterm", title: "CS coterm", shared_policy_context_ids: ["engineering-doerr-evidence:engineering-coterm"] } };
  cotermContext.date_records = contextDateRecords(stanfordDateRecords, cotermContext);
  const events = getReviewedDeadlineEvents(cotermContext);
  assert.deepEqual(events.map(e => [e.deadline, e.cycle]), [["2026-10-06", "2026-27"], ["2027-01-08", "2026-27"], ["2027-04-30", "2027-28"]]);
  assert.equal(events[0].applicantCategoryLabel, "current_stanford_undergraduate");
  assert.ok(events.every(event => !event.time && !event.timezone));
  const policy = catalogRecord("coterm-central-evidence:stanford-coterm-central-deadline");
  const timedContext = { ...cotermContext, facts: [coterm, policy], sources: [{ id: policy.source_ids[0], url: "https://stanford.edu/coterm" }] };
  const timed = getReviewedDeadlineEvents(timedContext);
  assert.deepEqual(timed.map(event => [event.time, event.timezone]), Array(3).fill(["23:59", "America/Los_Angeles"]));
  assert.equal(timed[0].timeSourceUrl, "https://stanford.edu/coterm");
  assert.match(createDeadlineIcs(timed[0]), /DTSTART:20261007T065900Z/);
  // The time applies only while its source policy is part of the path and reviewed as published.
  const mismatched = { ...policy, applicability: { status: "mismatched" } };
  assert.ok(getReviewedDeadlineEvents({ ...timedContext, facts: [coterm, mismatched] }).every(event => !event.time && !event.timeSourceUrl));
  const unreviewed = { ...policy, normalized_status: { publication: "published", review: "needs_resolution" } };
  assert.ok(getReviewedDeadlineEvents({ ...timedContext, facts: [coterm, unreviewed] }).every(event => !event.time && !event.timezone));
  assert.deepEqual(getReviewedDeadlineEvents({ ...cotermContext, selected_route: { id: "external" } }), []);
});

test("reviewed calendar keeps Medicine and other UCAS dates separate and preserves the source timezone", () => {
  const facts = [fact("ucas", { submission_opens: "2026-09-01",
    medicine_deadline: { date: "2026-10-15", time: "18:00", timezone: "Europe/London" },
    other_course_equal_consideration: { date: "2027-01-13", time: "18:00", timezone: "Europe/London" } }, { scope: { option_ids: [], route_ids: [] } })];
  const london = { time: "18:00", timezone: "Europe/London", timezone_label: "Europe/London", group: "ucas" };
  const records = [dateRecord("ucas", "opens", "2026-09-01", { group: "ucas" }),
    dateRecord("ucas", "application", "2026-10-15", { ...london, option_ids: ["medicine"] }),
    dateRecord("ucas", "application", "2027-01-13", { ...london, exclude_option_ids: ["medicine"] })];
  const resolved = context(facts);
  resolved.date_records = contextDateRecords(records, resolved);
  const events = getReviewedDeadlineEvents(resolved);
  assert.equal(events.filter(row => row.kind === "application").length, 1);
  assert.equal(events.find(row => row.kind === "application").deadline, "2027-01-13");
  assert.equal(events.find(row => row.kind === "application").sourceUrl, "https://example.edu/apply");
  const medicineContext = { ...resolved, selected_option: { ...resolved.selected_option, id: "medicine", awards: ["MBBS"] } };
  const medicine = getReviewedDeadlineEvents({ ...medicineContext, date_records: contextDateRecords(records, medicineContext) });
  assert.equal(medicine.filter(row => row.kind === "application").length, 1);
  assert.equal(medicine.find(row => row.kind === "application").deadline, "2026-10-15");
  assert.equal(medicine.find(row => row.kind === "application").time, "18:00");
  assert.equal(medicine.find(row => row.kind === "application").timezone, "Europe/London");
});

test("calendar does not manufacture years or accept mismatched, historical or conflicted evidence", () => {
  const rows = [fact("yearless", { windows: [{ name: "Early Action", application_due: "November 1" }] }),
    fact("mismatch", { deadline: "2027-01-13" }, { applicability: { status: "mismatched" } }),
    fact("history", { deadline: "2026-01-13" }, { publication_status: "historical", normalized_status: { publication: "historical", review: "verified" } }),
    fact("conflict", { deadline: "2027-02-01" }, { review_status: "reviewed_with_source_conflict", normalized_status: { publication: "published", review: "needs_resolution" } })];
  // A yearless round keeps its day without a year; the other facts carry exact dates their status must keep off the calendar.
  const records = [dateRecord("yearless", "application", undefined, { name: "Early Action", month_day: "11-01", group: "rounds" }),
    dateRecord("mismatch", "application", "2027-01-13"), dateRecord("history", "application", "2026-01-13"), dateRecord("conflict", "application", "2027-02-01")];
  assert.deepEqual(getReviewedDeadlineEvents(context(rows, records)), []);
  assert.deepEqual(getReviewedDeadlineEvents({ ...context(rows, records), selected_route: null }), []);
});

test("institution-wide routes export exact shared dates without selecting a major", () => {
  const rows = [
    fact("shared-date", { deadline: "2027-01-13" }, { scope: { option_ids: [], route_ids: ["first-year"] } }),
    fact("other-program", { deadline: "2027-02-01" }),
    fact("other-route", { deadline: "2027-03-01" }, { scope: { option_ids: [], route_ids: ["transfer"] } }),
  ];
  const records = [dateRecord("shared-date", "application", "2027-01-13"), dateRecord("other-program", "application", "2027-02-01"),
    dateRecord("other-route", "application", "2027-03-01")];
  const resolved = { ...context(rows, records), selected_option: null, reading_scope: "institution_route",
    selected_route: { id: "first-year", title: "University-wide first-year admission" },
    context_applicability: { option: "not_required", route: "matched", level: "matched" } };
  const events = getReviewedDeadlineEvents(resolved);
  assert.deepEqual(events.map(row => row.deadline), ["2027-01-13"]);
  assert.equal(events[0].title, "University-wide first-year admission");
  assert.match(createDeadlineIcs(events[0]), /University-wide first-year admission/);
  assert.deepEqual(getReviewedDeadlineEvents({ ...resolved, reading_scope: undefined }), []);
});

test("unstructured MBA round prose stays a reference without breaking the calendar", () => {
  const rows = [fact("mba", { rounds: "January and September 2027 have separate rounds" }),
    fact("published", { deadline: "2027-01-12" })];
  // The prose has no date record, so it adds no date; the dated fact's record does.
  assert.deepEqual(getReviewedDeadlineEvents(context(rows, [dateRecord("published", "application", "2027-01-12")])).map(row => row.deadline), ["2027-01-12"]);
});

test("a transfer calendar preserves the entry and applicant restrictions on each published date", () => {
  const resolved = context([fact("transfer", { windows: [
    { entry: "Spring 2027", date: "2026-10-15", applicant_category: ["US citizen", "US permanent resident"] },
    { entry: "Fall 2027", date: "2027-03-01", applicant_category: "Domestic and international transfer applicants" },
  ] })], [
    dateRecord("transfer", "application", "2026-10-15", { name: "Spring 2027", applicant_categories: ["US citizen", "US permanent resident"], group: "entries" }),
    dateRecord("transfer", "application", "2027-03-01", { name: "Fall 2027", applicant_categories: ["Domestic and international transfer applicants"], group: "entries" }),
  ]);
  const events = getReviewedDeadlineEvents(resolved);
  assert.equal(events.length, 2);
  assert.equal(events[0].name, "Spring 2027");
  assert.match(events[0].applicantCategoryLabel, /US citizen.*US permanent resident/);
  assert.match(createDeadlineIcs(events[0]).replace(/\r\n /g, ""), /US citizen.*US permanent resident/);
});

test("only the selected program's mapped graduate deadline is included", () => {
  const resolved = context([fact("graduate", { deadlines: { cs: "2026-12-08", other: "2026-12-01" } })]);
  resolved.reference_labels = { cs: "Computing", other: "Another program" };
  resolved.date_records = contextDateRecords([
    dateRecord("graduate", "application", "2026-12-08", { option_ids: ["computing"], group: "programs" }),
    dateRecord("graduate", "application", "2026-12-01", { option_ids: ["other"], group: "programs" }),
  ], resolved);
  assert.deepEqual(getReviewedDeadlineEvents(resolved).map(row => row.deadline), ["2026-12-08"]);
});

test("funding consideration dates do not become scholarship-form deadlines or leak from other awards", () => {
  const rows = [fact("consideration", { funding_program: "Imperial Inspires", availability: "conditional_course_class",
    deadline_kind: "admissions_for_scholarship_consideration", deadlines: { computing: "2027-04-28" } }, { topic: "funding" }),
  fact("excluded", { availability: "excluded_by_published_course_rules", deadline: "2027-04-28" }, { topic: "funding" }),
  fact("other-course", { deadline: "2027-05-01" }, { scope: { option_ids: ["other"] } })];
  // The excluded award publishes no date record; the other course's record is kept off by its fact's own scope.
  const records = [dateRecord("consideration", "funding_consideration", "2027-04-28", { name: "Imperial Inspires", option_ids: ["computing"], group: "programs" }),
    dateRecord("other-course", "application", "2027-05-01")];
  const events = getReviewedDeadlineEvents(context(rows, records));
  assert.equal(events.length, 1);
  assert.equal(events[0].kind, "funding_consideration");
  assert.equal(events[0].deadline, "2027-04-28");
  assert.equal(events[0].time, "");
});

test("source-bound projections keep support test dates separate from applications and preserve dated references", () => {
  const rows = [fact("support", { original_source_text: "Application deadline remains TBA." }, { publication_status: "published_aid_categories_benefits_and_requirements_2027_28_deadlines_TBA", normalized_status: { publication: "published_with_limits", review: "verified" }, attributes: { deadline_events: [
    { date: "2026-12-05", deadline_type: "test_date", label: "Last SAT test date for financial support", exam_id: "SAT", application_category: "financial_support", cycle: "2027/28", publication_status: "published" },
    { date: "2026-11-28", deadline_type: "test_submission", time: "23:59", timezone: "Asia/Almaty", cycle: "2026/27", publication_status: "published_dated_reference" },
    { date: "2027-01-01", deadline_type: "application", publication_status: "conflicting" },
    { date: "December 5", deadline_type: "application", publication_status: "published" },
  ] } })];
  // Only the published entries have records: the conflicting and yearless ones publish no calendar date.
  const records = [
    dateRecord("support", "test", "2026-12-05", { name: "Last SAT test date for financial support", exam_id: "SAT", application_category: "financial_support", cycle: "2027/28", group: "events" }),
    dateRecord("support", "test_submission", "2026-11-28", { time: "23:59", timezone: "Asia/Almaty", timezone_label: "Asia/Almaty", cycle: "2026/27", past_cycle: true, group: "events" }),
  ];
  const events = getReviewedDeadlineEvents(context(rows, records));
  assert.equal(events.length, 2);
  assert.equal(events.filter(row => row.kind === "application").length, 0);
  const support = events.find(row => row.kind === "test");
  assert.equal(support.applicationCategory, "financial_support");
  assert.equal(support.examId, "SAT");
  assert.equal(support.cycle, "2027/28");
  assert.equal(support.time, "");
  assert.equal(support.timezone, "");
  assert.equal(support.sourceFactId, "support");
  const reference = events.find(row => row.kind === "test_submission");
  assert.equal(reference.publicationStatus, "published_dated_reference");
  assert.match(createDeadlineIcs(reference), /DTSTART:20261128T185900Z/);
});

test("labelled Imperial application rounds retain exact dates without importing an inapplicable round", () => {
  const text = "Apply by 23.59 (UK time). Round 1 Business School courses only. Round 2 Applications open on Wednesday 30 September 2026 Applications close on Wednesday 6 January 2027 Decision by Wednesday 3 March 2027 Round 3 Applications open on Thursday 7 January 2027 Applications close on Wednesday 10 March 2027 Decision by Wednesday 5 May 2027";
  // Round 1 belongs to other courses and has no record for this one.
  const london = { time: "23:59", timezone: "Europe/London", timezone_label: "Europe/London", group: "rounds" };
  const records = [dateRecord("rounds", "application", "2027-01-06", { ...london, name: "Round 2" }), dateRecord("rounds", "decision", "2027-03-03", { name: "Round 2", group: "rounds" }),
    dateRecord("rounds", "application", "2027-03-10", { ...london, name: "Round 3" }), dateRecord("rounds", "decision", "2027-05-05", { name: "Round 3", group: "rounds" })];
  const events = getReviewedDeadlineEvents(context([fact("rounds", { course_page_application_rounds_and_deadlines: text })], records));
  const deadlines = events.filter(row => row.kind === "application");
  assert.deepEqual(deadlines.map(row => [row.name, row.deadline, row.time, row.timezone]), [
    ["Round 2", "2027-01-06", "23:59", "Europe/London"], ["Round 3", "2027-03-10", "23:59", "Europe/London"],
  ]);
});

test("precise ICS deadlines convert source timezones to UTC across daylight saving", () => {
  const january = createDeadlineIcs({ title: "UCAS", deadline: "2027-01-13", time: "18:00", timezone: "Europe/London" });
  assert.match(january, /DTSTART:20270113T180000Z/);
  const october = createDeadlineIcs({ title: "Medicine", deadline: "2026-10-15", time: "18:00", timezone: "Europe/London" });
  assert.match(october, /DTSTART:20261015T170000Z/);
  assert.doesNotMatch(october, /DTSTART;VALUE=DATE/);
  assert.match(october, /18:00 Europe\/London/);
  assert.equal(createDeadlineIcs({ deadline: "2027-03-28", time: "01:30", timezone: "Europe/London" }), null);
  assert.equal(createDeadlineIcs({ deadline: "2027-10-31", time: "01:30", timezone: "Europe/London" }), null);
  assert.equal(createDeadlineIcs({ deadline: "2027-01-13", time: "18:00", timezone: "unknown" }), null);
});

test("course-specific TMUA booking dates are distinct from test windows and unrelated exam inventories", () => {
  const text = "Admissions test (TMUA) You must sit TMUA. Test window: 4–8 January 2027. Booking windows (all candidates) Test window 2 Booking opens: 26 October 2026 at 15.00 (UK time) Booking closes: 21 December 2026 at 18.00 (UK time) How to book a test Other dates 1 July 2026";
  // The unrelated inventory block publishes no booking records.
  const uk = time => ({ name: "TMUA", time, timezone: "Europe/London", timezone_label: "UK time" });
  const resolved = context([fact("tmua", { course_specific_test_blocks: [text, text.replace(/^Admissions test \(TMUA\)/, "Available test inventory")] })],
    [dateRecord("tmua", "booking_open", "2026-10-26", uk("15:00")), dateRecord("tmua", "booking", "2026-12-21", uk("18:00"))]);
  const events = getReviewedDeadlineEvents(resolved);
  assert.deepEqual(events.map(row => [row.kind, row.deadline, row.name]), [
    ["booking_open", "2026-10-26", "TMUA"], ["booking", "2026-12-21", "TMUA"],
  ]);
  assert.equal(events[1].time, "18:00");
});

test("records without an exact date or kept off the calendar never become calendar events", () => {
  const rows = [fact("rounds", { windows: [] }), fact("reference", { application_deadline: "2026-03-01" })];
  const records = [
    dateRecord("rounds", "application", undefined, { name: "Regular Action", month_day: "01-05", annual: true, group: "rounds" }),
    dateRecord("rounds", "application", undefined, { name: "Spring", text: "Early spring", group: "rounds" }),
    dateRecord("reference", "application", "2026-03-01", { calendar: false, group: "dated_reference" }),
    dateRecord("rounds", "decision", "2027-03-14", { name: "Regular Action", group: "rounds" }),
  ];
  assert.deepEqual(getReviewedDeadlineEvents(context(rows, records)).map(row => [row.kind, row.deadline]), [["decision", "2027-03-14"]]);
});

test("an older response without date records exports no calendar events", () => {
  const resolved = context([fact("published", { deadline: "2027-01-12" })]);
  delete resolved.date_records;
  assert.deepEqual(getReviewedDeadlineEvents(resolved), []);
  assert.deepEqual(getReviewedDeadlineEvents({ ...resolved, date_records: null }), []);
});

test("a coterm time borrowed from a policy fact shows only while that fact is present, applicable and reviewed", () => {
  const term = fact("term", { winter: "2026-10-06" });
  const policy = fact("policy", { time: "23:59", timezone: "America/Los_Angeles" }, { source_ids: ["policy-source"], scope: { option_ids: [], route_ids: [] } });
  const record = dateRecord("term", "application", "2026-10-06", { name: "Winter 2026-27", time: "23:59", timezone: "America/Los_Angeles",
    timezone_label: "Pacific Time", time_source: { fact_id: "policy" } });
  const base = { ...context([term]), sources: [{ id: "official", url: "https://example.edu/term" }, { id: "policy-source", url: "https://example.edu/policy" }], date_records: [record] };
  const shown = event => [event.deadline, event.time, event.timezone, event.timezoneId, event.timeSourceUrl];
  assert.deepEqual(getReviewedDeadlineEvents(base).map(shown), [["2026-10-06", "", "", "", ""]]);
  const withPolicy = { ...base, facts: [term, policy] };
  assert.deepEqual(getReviewedDeadlineEvents(withPolicy).map(shown), [["2026-10-06", "23:59", "Pacific Time", "America/Los_Angeles", "https://example.edu/policy"]]);
  assert.match(createDeadlineIcs(getReviewedDeadlineEvents(withPolicy)[0]), /DTSTART:20261007T065900Z/);
  for (const limited of [{ applicability: { status: "mismatched" } }, { normalized_status: { publication: "published_with_limits", review: "verified" } },
    { normalized_status: { publication: "published", review: "needs_resolution" } }]) {
    assert.deepEqual(getReviewedDeadlineEvents({ ...withPolicy, facts: [term, { ...policy, ...limited }] }).map(shown), [["2026-10-06", "", "", "", ""]]);
  }
});

test("ICS export fixes the instant with the time zone ID while the event shows the published label", () => {
  const item = { title: "Early Action", deadline: "2026-11-01", time: "23:59", timezone: "EST", timezoneId: "Etc/GMT+5" };
  assert.match(createDeadlineIcs(item), /DTSTART:20261102T045900Z/);
  assert.match(createDeadlineIcs(item), /23:59 EST/);
  const worded = { ...item, timezone: "Eastern Standard Time" };
  assert.match(createDeadlineIcs(worded), /DTSTART:20261102T045900Z/);
  // Without an ID a worded label cannot fix the instant, so no timed event is exported.
  assert.equal(createDeadlineIcs({ ...worded, timezoneId: "" }), null);
});
