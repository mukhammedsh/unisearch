import "./setup.mjs";
import { initTestI18n } from "./helpers/i18n-test-loader.mjs";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { contextDateRecords, readAdmissionsCatalog, readDateRecords } from "./admissions-catalog-fixture.mjs";

global.fetch = async url => ({ ok: true, text: () => readFile(new URL(`../../frontend/${String(url).split("?")[0]}`, import.meta.url), "utf8") });
const i18n = await import("../../frontend/javascript/i18n.js");
const { setLanguage } = i18n;
await initTestI18n(i18n);
const { getReviewedDeadlineEvents } = await import("../../frontend/javascript/pages/university/reviewed-dates.js");
const { renderApplicantSection } = await import("../../frontend/javascript/pages/university/admissions-presentation.js");
const { costFact, deadlineFact } = await import("../../frontend/javascript/pages/university/admissions-key-facts.js");
const { renderDeadlineCalendar } = await import("../../frontend/javascript/pages/university/deadline-calendar-view.js");
const { readAdmissionContext } = await import("../../frontend/javascript/pages/university/admissions-context.js");

const catalog = await readAdmissionsCatalog();
const institution = id => catalog.institutions.find(row => row.institution.id === id);
const NU = "nazarbayev-university-kaz-astana";
const records = { [NU]: await readDateRecords(NU), "mit-usa-cambridge": await readDateRecords("mit-usa-cambridge") };

// A context shaped like the admissions-context response: the path's facts, all in the deadline group.
function context(institutionId, optionId, routeId) {
  const data = institution(institutionId);
  const option = optionId ? data.study_options.find(row => row.id === optionId) : null;
  const facts = data.facts.filter(row => (!row.scope.option_ids.length || row.scope.option_ids.includes(optionId))
    && (!row.scope.route_ids.length || row.scope.route_ids.includes(routeId))).map(row => ({ ...row, applicability: { status: "conditional" } }));
  const resolved = { selected_option: option, selected_route: data.application_routes.find(row => row.id === routeId), sources: data.sources, facts,
    fact_groups: { deadlines: facts.map(row => row.id) }, context_applicability: { option: "matched", route: "matched", level: "matched" },
    unknowns: [], history: {}, assessment: {}, reading_scope: optionId ? "" : "institution_route" };
  return { ...resolved, date_records: contextDateRecords(records[institutionId], resolved) };
}

test("NU past-cycle master's dates show only where NU's central announcements confirm them", () => {
  setLanguage("eng", { emit: false });
  const events = route => getReviewedDeadlineEvents(context(NU, ...route));
  const msbm = events(["nu-b-study-master-of-science-in-biomedicine", "nu-b-route-master-of-science-in-biomedicine"]);
  assert.deepEqual(msbm.map(event => event.deadline), ["2026-03-17", "2026-03-17", "2026-06-01", "2026-07-24"]);
  assert.ok(msbm.every(event => event.publicationStatus === "published_dated_reference" && event.cycle === "2026-2027"));
  assert.equal(events(["nu-b-study-master-of-public-health", "nu-b-route-master-of-public-health"]).length, 5);
  assert.deepEqual(events(["nu-b-study-doctor-of-medicine", "nu-b-route-doctor-of-medicine"]).map(event => event.deadline), ["2026-02-13", "2026-06-01", "2026-07-24"]);
  // The MSN date is no longer published by its page: it stays off the calendar.
  assert.deepEqual(events(["nu-b-study-master-of-science-in-nursing", "nu-b-route-master-of-science-in-nursing"]), []);
  // A past-cycle date is never the next deadline.
  const md = context(NU, "nu-b-study-doctor-of-medicine", "nu-b-route-doctor-of-medicine");
  assert.notEqual(deadlineFact(md, new Date("2026-01-10T12:00:00Z")).status, "upcoming");
});

test("past-cycle dates show their cycle in the dates tab and offer no calendar file", () => {
  for (const [lang, label, raw] of [["eng", "Past-cycle reference, 2026–2027", "paid_prior_visa"], ["rus", "Ориентир прошлого цикла, 2026–2027", "paid_prior_visa"],
    ["kaz", "Өткен циклдің бағдары, 2026–2027", "paid_prior_visa"]]) {
    setLanguage(lang, { emit: false });
    const resolved = context(NU, "nu-b-study-master-of-science-in-biomedicine", "nu-b-route-master-of-science-in-biomedicine");
    const primary = renderApplicantSection(resolved, ["deadlines"]).split('<details class="admissions-reading__references motion-disclosure"')[0];
    assert.ok(primary.includes(label), lang);
    assert.ok(!primary.includes(raw), `${lang}: no research key in the dates table`);
    const html = renderDeadlineCalendar(getReviewedDeadlineEvents(resolved), { monthKey: "2026-06" });
    assert.ok(html.includes("2026-06-01"));
    assert.doesNotMatch(html, /data-calendar-export/);
  }
  setLanguage("eng", { emit: false });
  const current = renderDeadlineCalendar([{ id: "a", kind: "application", deadline: "2027-01-15", name: "", title: "DEDP", sourceFactId: "x", sourceUrl: "https://example.edu" }],
    { monthKey: "2027-01" });
  assert.match(current, /data-calendar-export/, "a current date keeps its calendar file");
});

test("the MSN table shows its date and time instead of the raw source text", () => {
  setLanguage("eng", { emit: false });
  const html = renderApplicantSection(context(NU, "nu-b-study-master-of-science-in-nursing", "nu-b-route-master-of-science-in-nursing"), ["deadlines"]);
  const table = html.match(/<section class="admissions-reading__section" data-dated-source-reference>.*?<\/section>/s)[0];
  assert.match(table, /June 19, 2026/);
  assert.match(table, /23:59 · Asia\/Almaty/);
  assert.match(table, /Past-cycle reference, 2026–2027/);
  assert.doesNotMatch(table, /2026-06-19 23:59 Astana/);
});

test("NU undergraduate keeps its rolling period as the answer and adds the 2027 IELTS/TOEFL deadline", () => {
  setLanguage("eng", { emit: false });
  const resolved = context(NU, "nu-a-study-bachelor-of-science-in-computer-science", "nu-a-route-regular-foundation-undergraduate");
  const fact = deadlineFact(resolved, new Date("2026-12-01T12:00:00Z"));
  assert.equal(fact.status, "period");
  assert.ok(fact.notes.some(note => /IELTS\/TOEFL.*June 1, 2027/.test(note)), fact.notes.join(" | "));
  // The funding route keeps its own test-date countdown: the period answers only when its own fact adds test dates alone.
  const funding = context(NU, "nu-a-study-bachelor-of-science-in-computer-science", "nu-a-route-financial-support");
  const next = deadlineFact(funding, new Date("2026-11-30T12:00:00Z"));
  assert.equal(next.status, "upcoming");
  assert.match(next.text, /SAT/);
});

test("MIT transfer windows show when admitted students reply", () => {
  for (const [lang, spring, fall] of [["eng", "Mid-December", "Late May"], ["rus", "Середина декабря", "Конец мая"], ["kaz", "желтоқсан айының ортасы", "мамыр айының соңы"]]) {
    setLanguage(lang, { emit: false });
    const html = renderApplicantSection(context("mit-usa-cambridge", null, "mit-transfer"), ["deadlines"]);
    const table = html.match(/data-transfer-windows>.*?<\/section>/s)[0];
    assert.ok(table.includes(spring) && table.includes(fall), `${lang}: ${table.slice(0, 400)}`);
  }
  setLanguage("eng", { emit: false });
});

test("MFC CDT rounds filed under funding still answer the dates, without an invented year", async () => {
  setLanguage("eng", { emit: false });
  const imperial = "imperial-college-london-uk";
  records[imperial] = await readDateRecords(imperial);
  const resolved = context(imperial, "imperial-math-future-climate", "procedure-math-future-climate");
  // As in the API response, the scheme fact is an application and funding fact, not a deadline fact.
  resolved.fact_groups = { application: ["imperial-mfc-current-application-process"], funding: ["imperial-mfc-current-application-process"] };
  const fact = deadlineFact(resolved, new Date("2026-12-01T12:00:00Z"));
  assert.equal(fact.status, "yearless");
  assert.match(fact.text, /First Application Deadline: November 8; Second Application Deadline: January 10; Final Application Deadline: March 7/);
  const html = renderApplicantSection(resolved, ["deadlines"]);
  assert.match(html, /First Application Deadline/);
  assert.doesNotMatch(html.split('<details class="admissions-reading__references motion-disclosure"')[0], /November 8, 2026|2026-11-08/);
});

test("a link to another program does not inherit the saved route, level or cycle; the saved fee status stays", () => {
  const saved = { selectedAdmissionChoices: { [NU]: { studyOptionId: "nu-a-study-bachelor-of-science-in-computer-science", applicationRouteId: "nu-a-route-regular-foundation-undergraduate",
    studyLevel: "undergraduate", intendedEntryCycle: "Fall 2027", feeStatusContext: "self_reported_international_overseas" } } };
  const other = readAdmissionContext(new URL("https://example.test/university.html?id=nu&admission_option=nu-b-study-doctor-of-medicine"), saved, NU);
  assert.deepEqual(other, { study_option_id: "nu-b-study-doctor-of-medicine", application_route_id: "", study_level: "", intended_entry_cycle: "",
    fee_status_context: "self_reported_international_overseas" });
  // Parameters the link names itself are kept, even when they do not fit together.
  const explicit = readAdmissionContext(new URL("https://example.test/u?admission_option=nu-b-study-doctor-of-medicine&admission_level=undergraduate"), saved, NU);
  assert.equal(explicit.study_level, "undergraduate");
  // Opening the saved choice (or the same program) works as before.
  const same = readAdmissionContext(new URL("https://example.test/u?admission_option=nu-a-study-bachelor-of-science-in-computer-science"), saved, NU);
  assert.equal(same.application_route_id, "nu-a-route-regular-foundation-undergraduate");
  assert.equal(readAdmissionContext(new URL("https://example.test/u"), saved, NU).study_level, "undergraduate");
});

test("an incompatible combination says so instead of an unpublished price", () => {
  for (const [lang, pattern] of [["eng", /do not go together/], ["rus", /не сочетаются/], ["kaz", /сәйкес келмейді/]]) {
    setLanguage(lang, { emit: false });
    const mismatched = costFact({ selected_costs: {}, context_applicability: { option: "matched", route: "mismatched", level: "mismatched" } }, 0);
    assert.equal(mismatched.status, "mismatched");
    assert.match(mismatched.text, pattern);
    assert.equal(costFact({ selected_costs: {}, context_applicability: { option: "matched", route: "matched" } }, 0).status, "unknown");
  }
  setLanguage("eng", { emit: false });
});
