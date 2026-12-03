import "./setup.mjs";
import { initTestI18n } from "./helpers/i18n-test-loader.mjs";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

global.fetch = async url => ({ ok: true, text: () => readFile(new URL(`../../frontend/${String(url).split("?")[0]}`, import.meta.url), "utf8") });
const i18n = await import("../../frontend/javascript/i18n.js");
const { setLanguage } = i18n;
const { readForSinglePublishedCycle } = await import("../../frontend/javascript/pages/university/admissions-cycle.js");
const { englishRequirementItems } = await import("../../frontend/javascript/pages/university/admissions-english.js");
const { applicationFeeText, fundingKeyLines } = await import("../../frontend/javascript/pages/university/admissions-funding-lines.js");
const { sectionMinimumsText } = await import("../../frontend/javascript/pages/university/admissions-minimums.js");
const { glossaryTerms, termsForRoute } = await import("../../frontend/javascript/pages/university/admissions-glossary.js");
const { costFact, deadlineFact, fundingFact, minimumChecklist, renderAdmissionsKeyFacts } = await import("../../frontend/javascript/pages/university/admissions-key-facts.js");
const { checklistItems, costCard, deadlineCard } = await import("../../frontend/javascript/pages/university/overview-summary.js");
const { clearProfile, formatSavedBudget, loadProfileForApi, saveProfile } = await import("../../frontend/javascript/utils/persistence.js");
await initTestI18n(i18n);
setLanguage("eng", { emit: false });

const published = { publication: "published", review: "verified" };
const fact = (id, topic, value, extra = {}) => ({ id, topic, value, normalized_status: published, applicability: { status: "conditional" }, scope: {}, ...extra });
const resolvedWith = (facts, extra = {}) => ({ selected_route: { id: "route", title: "Route", shared_policy_context_ids: [] }, facts, sources: [], available_routes: [],
  fact_groups: { requirements: facts.map(row => row.id), funding: facts.map(row => row.id), costs: facts.map(row => row.id) }, assessment: { activeChoice: { details: { checks: [] } } }, ...extra });

test("a path that publishes one entry cycle is read again for that cycle, and a cycle the reader set is kept", async () => {
  const calls = [];
  const read = async context => {
    calls.push(context.intended_entry_cycle);
    return context.intended_entry_cycle ? { assessment: { reason: "missing_evidence" } }
      : { assessment: { reason: "entry_cycle_required" }, fact_groups: { requirements: ["a"] }, facts: [{ id: "a", scope: { cycle: "Fall 2027" } }] };
  };
  const first = await readForSinglePublishedCycle(read, { intended_entry_cycle: "" });
  assert.deepEqual(calls, ["", "Fall 2027"]);
  assert.equal(first.cycle, "Fall 2027");
  assert.equal(first.resolved.assessment.reason, "missing_evidence");
  calls.length = 0;
  assert.equal((await readForSinglePublishedCycle(read, { intended_entry_cycle: "Fall 2028" })).cycle, "");
  assert.deepEqual(calls, ["Fall 2028"]);
});

test("section minimums stand beside the total: the Writing band, other sections and the UNT literacy scores", () => {
  assert.equal(sectionMinimumsText({ exam_id: "IELTS", component_minimums: { IELTS_WRITING: 6, IELTS_READING: 5.5, IELTS_LISTENING: 5.5, IELTS_SPEAKING: 5.5 } }),
    "Writing at least 6.0, other sections at least 5.5");
  assert.equal(sectionMinimumsText({ exam_id: "IELTS", component_minimums: { IELTS_WRITING: 6, IELTS_READING: 6, IELTS_LISTENING: 6, IELTS_SPEAKING: 6 } }), "every section at least 6.0");
  assert.equal(sectionMinimumsText({ exam_id: "UNT", component_minimums: { UNT_MATHEMATICAL_LITERACY: 8, UNT_READING_LITERACY: 8 } }), "mathematical literacy and reading literacy at least 8");
  assert.equal(sectionMinimumsText({ exam_id: "IELTS" }), "");
});

const ntu = { kind: "language_requirement", factId: "english", status: "missing", measurable: true,
  rule: { alternatives: [{ exam_id: "IELTS", minimum: 6, component_minimums: { IELTS_WRITING: 6, IELTS_READING: 5.5, IELTS_LISTENING: 5.5, IELTS_SPEAKING: 5.5 } }] },
  provided: { exam: "IELTS", score: 6.5, minimum_checks: [{ exam: "IELTS", status: "met" }, { exam: "IELTS_WRITING", status: "missing" }] },
  missingInputs: [{ exam: "IELTS", needs: ["components", "taken_on"] }] };
const unt = { kind: "academic_requirement", factId: "academic", status: "missing", measurable: true,
  rule: { alternatives: [{ exam_id: "UNT", minimum: 85, component_minimums: { UNT_MATHEMATICAL_LITERACY: 8, UNT_READING_LITERACY: 8 } }] },
  provided: { exam: "UNT", score: 110, minimum_checks: [{ exam: "UNT", status: "met" }, { exam: "UNT_READING_LITERACY", status: "missing" }] },
  missingInputs: [{ exam: "UNT", needs: ["components"] }] };

test("a total that meets the minimum while section scores are missing is partly checked, with the section minimums and what to add", () => {
  const items = minimumChecklist(resolvedWith([], { assessment: { activeChoice: { details: { checks: [ntu, unt] } } } }));
  assert.deepEqual(items.map(item => item.mark), ["partial", "partial"]);
  assert.equal(items[0].text, "English: IELTS Academic 6.0 (Writing at least 6.0, other sections at least 5.5)");
  assert.match(items[0].note, /^Partly checked\. You have: IELTS Academic 6\.5; the overall score meets the minimum\./);
  assert.equal(items[1].text, "Academic result: UNT (Kazakhstan) 85 (mathematical literacy and reading literacy at least 8)");
  assert.match(items[1].note, /add: UNT \(Kazakhstan\): scores for mathematical literacy and reading literacy$/);
  // The Overview carries the same state; a missing total never becomes met or below.
  assert.deepEqual(checklistItems(resolvedWith([], { assessment: { activeChoice: { details: { checks: [ntu] } } } })).map(item => item.mark), ["partial"]);
  const unknown = { ...ntu, provided: { exam: "IELTS", score: 6.5, minimum_checks: [] } };
  assert.equal(minimumChecklist(resolvedWith([], { assessment: { activeChoice: { details: { checks: [unknown] } } } }))[0].mark, "todo");
});

test("a recommendation is not listed as still to prepare and keeps its condition on the Overview", () => {
  const english = fact("english", "language_tests", {});
  const rec = {
    id: "english-guidance",
    category: "language_recommendation",
    fact_id: "english",
    presence: "strongly_recommended",
    non_native_english_only: true,
    exams: [{ exam_id: "IELTS", label: "IELTS Academic", minimum: 7, recommended: 7.5 }],
  };
  const [plain] = checklistItems(resolvedWith([english], { requirement_records: [rec] }));
  assert.equal(plain.mark, "recommended");
  assert.match(plain.text, /strongly recommended.*if English is not your first language/);
  const [withProfile] = checklistItems(resolvedWith([english], { requirement_records: [rec] }), { languages: [] });
  assert.match(withProfile.text, /IELTS Academic — minimum 7\.0, recommended 7\.5, if English is not your first language/);
  const [notNative] = checklistItems(resolvedWith([english], { requirement_records: [rec] }), { languages: [{ code: "ru", kind: "native" }] });
  assert.doesNotMatch(notNative.text, /first language/);
  // Without requirement_records (older API response) it degrades safely without throwing.
  assert.deepEqual(checklistItems(resolvedWith([english]), { languages: [] }), []);
});

test("the English requirement is visible: no test required (Stanford) and the course's IELTS level with section minimum (Imperial)", () => {
  const stanford = fact("review", "international_applicant_treatment", "Citizenship does not change the route.");
  const stanfordRec = { id: "review-guidance", category: "english_not_required", fact_id: "review" };
  const [none] = englishRequirementItems(resolvedWith([stanford], { requirement_records: [stanfordRec] }));
  assert.equal(none.mark, "note");
  assert.match(none.text, /^English test: not required\./);
  // Missing requirement_records (older API response) or mismatched/unreviewed facts degrade safely to [].
  assert.deepEqual(englishRequirementItems(resolvedWith([stanford])), []);
  assert.deepEqual(englishRequirementItems(resolvedWith([fact("x", "language_tests", "Conditional", { applicability: { status: "mismatched" } })], {
    requirement_records: [{ id: "x-guidance", category: "english_not_required", fact_id: "x" }],
  })), []);
  const ielts = fact("imperial-english-ielts-academic", "language_tests", {});
  const ieltsRec = { id: "ielts-guidance", category: "ielts_levels", fact_id: "imperial-english-ielts-academic", standard: { overall: 6.5, section: 6 }, higher: { overall: 7, section: 6.5 } };
  const course = fact("course", "course_specific_academic_requirements_and_selection", {});
  const courseStdRec = { id: "course-level", category: "course_english_level", fact_id: "course", level: "standard" };
  const [standard] = englishRequirementItems(resolvedWith([ielts, course], { requirement_records: [ieltsRec, courseStdRec] }));
  assert.equal(standard.text, "English, Standard level for this course: IELTS 6.5, at least 6.0 in every section");
  assert.match(standard.note, /Other accepted tests/);
  const [both] = englishRequirementItems(resolvedWith([ielts], { requirement_records: [ieltsRec] }));
  assert.match(both.text, /Standard — IELTS 6\.5, at least 6\.0 in every section; Higher — IELTS 7\.0, at least 6\.5 in every section/);
  // A measured language check replaces these lines on the Overview.
  assert.equal(checklistItems(resolvedWith([ielts, course], { requirement_records: [ieltsRec, courseStdRec] }))[0].text, standard.text);
  assert.match(renderAdmissionsKeyFacts(resolvedWith([ielts, course], { requirement_records: [ieltsRec, courseStdRec] }), { now: new Date(2026, 10, 1) }), /IELTS 6\.5, at least 6\.0 in every section/);
});

test("funding shows award, coverage and deadline lines, and never points to records that say nothing", () => {
  const inspires = fact("inspires", "funding", { funding_program: "Imperial Inspires (2027/28)", funding_type: "competitive_scholarship", availability: "conditional",
    value: "£15,000 per year of the course; 150 awards are listed for undergraduate applicants.", deadline: { date: "2027-02-05", time: "23:59", timezone: "Europe/London" },
    outcome: "Notification no later than 30 April 2027." });
  // The award deadline comes from its reviewed date record, never from the fact value.
  const award = { id: "inspires--date-1", fact_id: "inspires", event: "funding", date: "2027-02-05", time: "23:59", timezone: "Europe/London", timezone_label: "Europe/London", group: "award" };
  const lines = fundingKeyLines([inspires], [award]);
  assert.equal(lines.length, 3);
  assert.match(lines[0], /^Imperial Inspires \(2027\/28\): £15,000 per year/);
  assert.equal(lines[1], "Apply by February 5, 2027, 23:59 Europe/London");
  assert.equal(fundingKeyLines([inspires], [{ ...award, timezone_label: "UK time" }])[1], "Apply by February 5, 2027, 23:59 UK time");
  // Without the record, or with a record of another layout or fact, no deadline line is shown.
  for (const records of [[], undefined, null, [{ ...award, group: "scholarship" }], [{ ...award, fact_id: "other" }]]) {
    const withoutDeadline = fundingKeyLines([inspires], records);
    assert.equal(withoutDeadline.length, 2);
    assert.ok(withoutDeadline.every(line => !/Apply by/.test(line)));
  }
  const discounts = fact("discounts", "funding_reference", { published_tuition_coverage_percent: { socially_vulnerable_Kazakhstan_categories: 75, second_and_later_fee_paying_sibling: 25, full_annual_tuition_single_payment: 5 } });
  assert.deepEqual(fundingKeyLines([discounts]).map(line => line.split(":")[0]), ["75% of tuition", "25% of tuition", "5% of tuition"]);
  const grants = fact("grants", "financial_support_eligibility", { process: "Separate application after a regular admission offer. 2027/28 deadlines are TBA.",
    published_tuition_coverage_options: [{ coverage_percent: 75, scope: "citizens of Kazakhstan in listed vulnerable categories: orphan" }, { coverage_percent: 5, scope: "one-time payment; payment discount, not a need/merit award" }] });
  assert.deepEqual(fundingKeyLines([grants]), ["Separate application after a regular admission offer. 2027/28 deadlines are TBA.", "75% of tuition: citizens of Kazakhstan in listed vulnerable categories"]);
  assert.deepEqual(fundingKeyLines([fact("prose", "financial_aid", "Aid is need-based.")]), []);
  const withLines = fundingFact(resolvedWith([inspires], { date_records: [award] }));
  assert.match(withLines.text, /^Published funding options/);
  assert.equal(withLines.lines.length, 3);
  assert.ok(withLines.lines.includes("Apply by February 5, 2027, 23:59 Europe/London"));
  // Without a summarisable record the text points to the sources, not to a description "below".
  assert.doesNotMatch(fundingFact(resolvedWith([fact("prose", "financial_aid", "Aid is need-based.")]), { onCostsTab: true }).text, /described below/);
  assert.match(renderAdmissionsKeyFacts(resolvedWith([inspires], { date_records: [award] }), { now: new Date(2026, 10, 1) }), /<ul class="admissions-key-facts__lines"><li>Imperial Inspires/);
});

test("the application fee is shown from the published amount with its late fee", () => {
  const fee = fact("fee", "application_fee", { amount: 10000, currency: "KZT", late_fee: 30000, late_window: "last two weeks before approved deadline or extension" });
  assert.match(applicationFeeText(resolvedWith([fee])), /^≈ \$23 The application fee rises to ≈ \$68 if you apply in the last two weeks before the deadline\.$/);
  assert.equal(applicationFeeText(resolvedWith([fact("prose", "application_fee", "Application fee is USD 100.")])), "");
  assert.match(renderAdmissionsKeyFacts(resolvedWith([fee]), { now: new Date(2026, 10, 1) }), /data-key-fact="application_fee"/);
});

test("a dated price reference is visible without a budget verdict", () => {
  const resolved = resolvedWith([], {
    selected_costs: { annual_total: {
      min: 92760, max: 92760, currency: "USD", period: "2026–2027", annual_comparable: true,
      cycle_status: "dated_reference", usd: { min: 92760, max: 92760 },
    } },
  });
  const fact = costFact(resolved, 23000);
  assert.equal(fact.status, "dated_reference");
  assert.equal(fact.flag, undefined);
  assert.ok(costCard(fact).lines.some(line => line.includes("cost for your entry year is unconfirmed")));
  assert.match(renderAdmissionsKeyFacts(resolved, { budgetUsd: 23000 }), /Reference price/);
});

test("an annual date without a stated year is shown without one, and a rolling application period says so", () => {
  const rounds = fact("rounds", "application_windows", { windows: [{ name: "Regular Action", application_due: "January 4" }] },
    { period: { kind: "yearless_policy", label: "Recurring first-year dates; page does not state entry year" } });
  const resolved = resolvedWith([rounds], { fact_groups: { deadlines: ["rounds"] },
    date_records: [{ id: "rounds--date-1", fact_id: "rounds", event: "application", name: "Regular Action", month_day: "01-04", annual: true, group: "rounds" }] });
  const card = deadlineCard(deadlineFact(resolved, new Date(2026, 10, 13, 12, 0)));
  assert.doesNotMatch(card.headline, /2027/);
  assert.match(card.headline, /year/);
  const period = fact("window", "application_window", { application_period: "October 2026–August 2027", submission: "rolling basis", other_international_applicants: "to be announced later" },
    { normalized_status: published });
  const periodRecord = { id: "window--date-1", fact_id: "window", event: "application", text: "October 2026–August 2027", rolling: true, international_dates_pending: true, group: "period" };
  const nu = deadlineFact(resolvedWith([period], { fact_groups: { deadlines: ["window"] }, date_records: [periodRecord] }), new Date(2026, 10, 13, 12, 0));
  assert.equal(nu.status, "period");
  assert.deepEqual(nu.notes, ["Applications are accepted on a rolling basis, as they arrive.", "Dates for some other international applicants are not published yet."]);
  assert.deepEqual(deadlineCard(nu).lines, nu.notes);
  // The notes follow the record's flags, not the fact's wording.
  const plain = deadlineFact(resolvedWith([period], { fact_groups: { deadlines: ["window"] }, date_records: [{ ...periodRecord, rolling: false, international_dates_pending: false }] }), new Date(2026, 10, 13, 12, 0));
  assert.deepEqual(plain.notes, []);
});

test("a price that depends on the fee status offers a button to the field, and transfer paths drop first-year round terms", () => {
  const quote = { min: 47800, max: 47800, currency: "GBP", period: "2027", billing_period: "academic_year", annual_comparable: true,
    fee_statuses: ["Home fee", "Overseas fee"], fee_codes: ["home", "overseas"], fee_status_match: "unknown", usd: { min: 60000, max: 60000 } };
  const cost = costFact({ selected_costs: { annual_total: quote }, facts: [], sources: [] }, 40000);
  assert.equal(cost.feeStatusAction, true);
  assert.ok(cost.notes.includes("Depends on fee status (Home or Overseas)"));
  const html = renderAdmissionsKeyFacts(resolvedWith([], { selected_costs: { annual_total: quote } }), { now: new Date(2026, 10, 1) });
  assert.match(html, /<button type="button" class="admissions-key-facts__link" data-key-facts-fee-status>Set your fee status<\/button>/);
  const terms = glossaryTerms("first-year REA November 15; RD February 15; transfer March 15");
  assert.deepEqual(termsForRoute(terms, { applicant_route: "transfer" }), []);
  assert.deepEqual(termsForRoute(terms, { applicant_route: "first_year" }), terms);
  assert.deepEqual(termsForRoute(terms, null), terms);
});

test("the Russian budget comparison shows the saved amount and currency while calculating in USD", () => {
  setLanguage("rus", { emit: false });
  try {
    saveProfile({ budget: 23000, budgetCurrency: "KZT" });
    const budgetUsd = loadProfileForApi().budget;
    assert.ok(budgetUsd > 0 && budgetUsd < 23000);
    const quote = { min: 40000, max: 40000, currency: "USD", period: "2027", billing_period: "academic_year", annual_comparable: true,
      fee_statuses: [], fee_status_match: "not_required", usd: { min: 40000, max: 40000 } };
    const resolved = { selected_costs: { annual_total: quote } };
    const result = costFact(resolved, budgetUsd, { budgetLabel: formatSavedBudget() });
    assert.equal(result.status, "over");
    assert.match(result.flag.text, /^Дороже вашего бюджета \(23[,\s]000\s₸\)$/);
  } finally {
    clearProfile();
    setLanguage("eng", { emit: false });
  }
});
