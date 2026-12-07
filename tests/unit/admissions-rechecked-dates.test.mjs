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
const { calendarFileTitle, renderDeadlineCalendar } = await import("../../frontend/javascript/pages/university/deadline-calendar-view.js");
const { createDeadlineIcs } = await import("../../frontend/javascript/pages/university/deadline-calendar.js");
const { applicantCategoryText } = await import("../../frontend/javascript/pages/university/deadline-names.js");
const { admissionContextFromPage } = await import("../../frontend/javascript/pages/university/admissions-context.js");

const catalog = await readAdmissionsCatalog();
const institution = id => catalog.institutions.find(row => row.institution.id === id);
const NU = "nazarbayev-university-kaz-astana";
const records = { [NU]: await readDateRecords(NU), "mit-usa-cambridge": await readDateRecords("mit-usa-cambridge") };

// A context shaped like the admissions-context response: the path's facts, all in the deadline group.
function context(institutionId, optionId, routeId) {
  const data = institution(institutionId);
  const option = optionId ? data.study_options.find(row => row.id === optionId) : null;
  const facts = data.facts.filter(row => (!row.scope.option_ids.length || row.scope.option_ids.includes(optionId))
    && (!row.scope.route_ids.length || row.scope.route_ids.includes(routeId))).map(row => ({ ...row, applicability: {
    option: row.scope.option_ids.length ? "matched" : "unknown", route: row.scope.route_ids.length ? "matched" : "unknown", status: "conditional" } }));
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

test("unconfirmed NU dates stay out of the calendar and the dates tables; the confirmed MPA and MPP dates stay", () => {
  setLanguage("eng", { emit: false });
  const msn = renderApplicantSection(context(NU, "nu-b-study-master-of-science-in-nursing", "nu-b-route-master-of-science-in-nursing"), ["deadlines"]);
  // The date stays only in the full source record of the fact; no dates table shows it.
  assert.doesNotMatch(msn, /data-dated-source-reference/);
  assert.ok(!getReviewedDeadlineEvents(context(NU, "nu-b-study-master-of-science-in-nursing", "nu-b-route-master-of-science-in-nursing")).length);
  const mpa = context(NU, "nu-b-study-master-in-public-administration", "nu-b-route-master-in-public-administration");
  assert.deepEqual(getReviewedDeadlineEvents(mpa).map(event => event.deadline), ["2026-06-01", "2026-07-24"]);
  assert.doesNotMatch(renderApplicantSection(mpa, ["deadlines"]).split('<details class="admissions-reading__references motion-disclosure"')[0], /March 3, 2026|March 5, 2026/);
  const mpp = context(NU, "nu-b-study-master-in-public-policy", "nu-b-route-master-in-public-policy");
  assert.deepEqual(getReviewedDeadlineEvents(mpp).map(event => event.deadline), ["2026-02-13", "2026-06-01", "2026-07-24"]);
});

test("calendar files read the local time of EST, PST and GMT labels in winter and summer", () => {
  const mit = getReviewedDeadlineEvents(context("mit-usa-cambridge", "mit-mit-sloan-evening-mba-program-mba-mit-grad-mit-sloan-evening-mba-program", "mit_sloan_evening_mba_admissions"));
  const start = deadline => createDeadlineIcs(mit.find(event => event.deadline === deadline)).match(/DTSTART:(\w+)/)[1];
  // 3:00 p.m. EST: 20:00 UTC in winter (EST), 19:00 UTC after the spring change (EDT).
  assert.deepEqual(["2026-11-03", "2027-02-02", "2027-04-02", "2027-06-01"].map(start), ["20261103T200000Z", "20270202T200000Z", "20270402T190000Z", "20270601T190000Z"]);
  assert.ok(mit.every(event => event.timezone === "EST" && event.timezoneId === "America/New_York"));
  const arch = getReviewedDeadlineEvents(context("mit-usa-cambridge", "mit-architecture-march-mit-grad-architecture", "mit_grad_architecture_admissions"));
  const ics = deadline => createDeadlineIcs(arch.find(event => event.deadline === deadline))?.match(/DTSTART:(\w+)/)?.[1];
  assert.equal(ics("2027-01-07"), "20270108T045900Z", "11:59 p.m. EST in January");
  assert.equal(ics("2027-04-15"), "20270415T210000Z", "5 p.m. EST in April is 5 p.m. local (EDT)");
  // PST and GMT follow their local zones too.
  assert.match(createDeadlineIcs({ title: "x", deadline: "2026-12-01", time: "23:59", timezone: "PST", timezoneId: "America/Los_Angeles" }), /DTSTART:20261202T075900Z/);
  assert.match(createDeadlineIcs({ title: "x", deadline: "2027-07-01", time: "23:59", timezone: "PST", timezoneId: "America/Los_Angeles" }), /DTSTART:20270702T065900Z/);
  assert.match(createDeadlineIcs({ title: "x", deadline: "2026-11-11", time: "12:00", timezone: "GMT", timezoneId: "Europe/London" }), /DTSTART:20261111T120000Z/);
  assert.match(createDeadlineIcs({ title: "x", deadline: "2027-06-01", time: "12:00", timezone: "BST", timezoneId: "Europe/London" }), /DTSTART:20270601T110000Z/);
});

test("a calendar file names a round or test once, and the program only when the date has no name", () => {
  setLanguage("eng", { emit: false });
  assert.equal(calendarFileTitle({ kind: "application", name: "Round 1", title: "Round 1" }), "Application deadline · Round 1");
  assert.equal(calendarFileTitle({ kind: "test_submission", name: "IELTS/TOEFL", title: "IELTS/TOEFL" }), "Test-result submission deadline · IELTS/TOEFL");
  assert.equal(calendarFileTitle({ kind: "application", name: "", title: "Computer Science (MS)" }), "Application deadline · Computer Science (MS)");
  assert.equal(calendarFileTitle({ title: "Legacy deadline" }), "Legacy deadline");
});

test("Stanford's external applicants read as applicants who are not current Stanford students", () => {
  for (const [lang, text] of [["eng", "Applicants who are not current Stanford students"], ["rus", "Поступающие, которые сейчас не учатся в Stanford"],
    ["kaz", "Қазір Stanford-та оқымайтын үміткерлер"]]) {
    setLanguage(lang, { emit: false });
    const html = renderDeadlineCalendar([{ id: "cs", kind: "application", deadline: "2026-12-08", name: "", title: "Computer Science (MS)", sourceFactId: "f",
      sourceUrl: "https://applygrad.stanford.edu", applicantCategoryLabel: "external_applicant" }], { monthKey: "2026-12" });
    assert.ok(html.includes(text), lang);
    assert.ok(!html.includes("external_applicant"), lang);
  }
  setLanguage("eng", { emit: false });
  assert.equal(applicantCategoryText("US citizen; US permanent resident", { translateWording: false }), "US citizen; US permanent resident");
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
  const other = admissionContextFromPage(new URL("https://example.test/university.html?id=nu&admission_option=nu-b-study-doctor-of-medicine"), saved, NU);
  assert.deepEqual(other, { study_option_id: "nu-b-study-doctor-of-medicine", application_route_id: "", study_level: "", intended_entry_cycle: "",
    fee_status_context: "self_reported_international_overseas" });
  // Parameters the link names itself are kept, even when they do not fit together.
  const explicit = admissionContextFromPage(new URL("https://example.test/u?admission_option=nu-b-study-doctor-of-medicine&admission_level=undergraduate"), saved, NU);
  assert.equal(explicit.study_level, "undergraduate");
  // Opening the saved choice (or the same program) works as before.
  const same = admissionContextFromPage(new URL("https://example.test/u?admission_option=nu-a-study-bachelor-of-science-in-computer-science"), saved, NU);
  assert.equal(same.application_route_id, "nu-a-route-regular-foundation-undergraduate");
  assert.equal(admissionContextFromPage(new URL("https://example.test/u"), saved, NU).study_level, "undergraduate");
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

test("every coded applicant category in MIT and Stanford dates reads as plain text in three languages", async () => {
  const codes = new Set();
  for (const id of ["mit-usa-cambridge", "stanford-university-usa-ca"]) {
    const catalog = JSON.parse(await readFile(new URL(`../../backend/data/admissions/institutions/${id}.json`, import.meta.url), "utf8"));
    const facts = new Map(catalog.facts.map(row => [row.id, row]));
    const { records } = JSON.parse(await readFile(new URL(`../../backend/data/admissions/structured/${id}.json`, import.meta.url), "utf8"));
    for (const record of records.filter(row => row.kind === "date")) {
      for (const category of record.applicant_categories || facts.get(record.fact_id)?.scope?.applicant_categories || []) {
        if (/^[a-z0-9_]+$/.test(category) && !["first_year", "transfer"].includes(category)) codes.add(category);
      }
    }
  }
  assert.ok(codes.has("partner_or_affiliate_school_student_or_graduate") && codes.has("current_stanford_undergraduate"));
  for (const lang of ["eng", "rus", "kaz"]) {
    setLanguage(lang, { emit: false });
    for (const code of codes) {
      const text = applicantCategoryText(code);
      assert.ok(text && text !== code && !/_/.test(text), `${lang}: ${code} -> ${text}`);
      if (lang !== "eng") assert.match(text, /[А-Яа-яЁёӘәҒғҚқҢңӨөҰұҮүҺһІі]/, `${lang}: ${code}`);
      // The comparison PDF keeps published wording untranslated but still replaces a code.
      assert.equal(applicantCategoryText(code, { translateWording: false }), text);
    }
  }
  setLanguage("eng", { emit: false });
  assert.equal(applicantCategoryText("transfer_applicant; US citizen"), "Transfer applicants; US citizen");
  assert.equal(applicantCategoryText("current_mit_course_18_or_18_c_undergraduate"), "Current MIT undergraduates majoring in mathematics (Course 18 or 18-C)");
});
