import assert from "node:assert/strict";
import test from "node:test";
import { buildDataReportUrl } from "../../frontend/javascript/pages/university/data-report.js";

const oxford = {
  universityId: "university-of-oxford-uk-oxford",
  universityName: "Оксфордский университет",
  language: "rus",
  location: "https://unisearch.web.app/universities/university-of-oxford-uk-oxford",
};

test("prefills the GitHub form for a legacy university", () => {
  const issue = new URL(buildDataReportUrl({ ...oxford, tab: "tab-general" }));
  assert.equal(issue.origin + issue.pathname, "https://github.com/mukhammedsh/unisearch/issues/new");
  assert.deepEqual(Object.fromEntries(issue.searchParams), {
    template: "data-inaccuracy.yml",
    title: "[Data] Оксфордский университет",
    university: oxford.universityName,
    university_id: oxford.universityId,
    language: "rus",
    tab: "general",
    page_url: `${oxford.location}#tab-general`,
  });
});

test("adds public program, route and selected section for a reviewed university", () => {
  const url = new URL(buildDataReportUrl({
    universityId: "mit-usa-cambridge", universityName: "Massachusetts Institute of Technology", language: "kaz",
    reviewed: true, tab: "tab-admission",
    location: "http://localhost:5510/university.html?id=mit-usa-cambridge&admission_option=mit-course-6-3-bachelor&admission_application_route=mit-first-year#tab-general",
  }));
  assert.equal(url.searchParams.get("program"), "mit-course-6-3-bachelor");
  assert.equal(url.searchParams.get("route"), "mit-first-year");
  assert.equal(url.searchParams.get("tab"), "admission");
  assert.equal(url.searchParams.get("page_url"),
    "https://unisearch.web.app/universities/mit-usa-cambridge?admission_option=mit-course-6-3-bachelor&admission_application_route=mit-first-year#tab-admission");
});

test("drops private context, arbitrary URL parameters, hashes and the current origin", () => {
  const context = {
    ...oxford,
    profile: { email: "private@example.com", gpa: "3.73" },
    legacyPrograms: new Set(["Computer Science"]),
    location: "https://private.example/university.html?profile=PRIVATE&admission_program=Computer+Science&admission_route=international&admission_cycle=2035&admission_fee=private-fee&email=private%40example.com#private-hash",
  };
  const issue = new URL(buildDataReportUrl(context));
  assert.equal(issue.searchParams.get("program"), "Computer Science");
  assert.equal(issue.searchParams.get("route"), "international");
  assert.equal(issue.searchParams.get("page_url"), `${oxford.location}?admission_program=Computer+Science&admission_route=international`);
  assert.doesNotMatch(issue.href, /private|3\.73|2035|profile/i);
  const pastedName = new URL(buildDataReportUrl({ ...context, location: `${oxford.location}?admission_program=Private+Name` }));
  assert.equal(pastedName.searchParams.get("program"), null);
});
