import "./setup.mjs";
import { initTestI18n } from "./helpers/i18n-test-loader.mjs";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { contextDateRecords, readAdmissionsCatalog } from "./admissions-catalog-fixture.mjs";

global.fetch = async url => ({ ok: true, text: () => readFile(new URL(`../../frontend/${String(url).split("?")[0]}`, import.meta.url), "utf8") });
const i18n = await import("../../frontend/javascript/i18n.js");
const { setLanguage, t } = i18n;
const { formatPublishedDate, publishedTuitionQuotes, renderApplicantSection, sourceDistinguishingHints } = await import("../../frontend/javascript/pages/university/admissions-presentation.js");
const { renderAdmissionsKeyFacts, requirementsCheckDetails } = await import("../../frontend/javascript/pages/university/admissions-key-facts.js");
const { getReviewedDeadlineEvents } = await import("../../frontend/javascript/pages/university/reviewed-dates.js");
const { admissionsCycleLabel, admissionsRouteName, admissionDeadlineTitle, renderStudyOptionOverview, renderAdmissionsAssessment, renderAdmissionsValue } = await import("../../frontend/javascript/pages/university/admissions-render.js");
await initTestI18n(i18n);

test("integrated undergraduate MEng explanations never apply to MIT internal master's options", () => {
  setLanguage("eng", { emit: false });
  const resolved = context([], {});
  resolved.selected_option.awards = ["MEng"];
  assert.match(renderStudyOptionOverview(resolved), /Master of Engineering/);
  assert.doesNotMatch(renderStudyOptionOverview(resolved), /undergraduate entry/);
  resolved.selected_option.catalog_classification = "ucas_course_choice";
  assert.match(renderStudyOptionOverview(resolved), /undergraduate entry/);
});

test("readable route labels retain the official source title for references", () => {
  setLanguage("rus", { emit: false });
  const route = { id: "undergraduate-shared-evidence:stanford-first-year", title: "University-wide first-year undergraduate admission" };
  assert.equal(admissionsRouteName(route, { presentation: "simple" }), "Первый курс после школы");
  assert.equal(admissionsRouteName(route), route.title);
  assert.match(admissionsCycleLabel("2027-28 entry"), /^Набор 2027[-‑–]28$/);
});

test("Stanford internal and external route labels explain their access without rewriting official titles", () => {
  for (const language of ["eng", "rus", "kaz"]) {
    setLanguage(language, { emit: false });
    const route = { classification: "Computer Science coterm application" };
    const title = admissionsRouteName(route, { presentation: "simple" });
    assert.match(title, /Stanford/);
    if (language !== "eng") assert.match(title, /[\u0400-\u04ff]/u);
    assert.equal(admissionsRouteName({ ...route, title: "Official CS title" }, { presentation: "simple" }), "Official CS title");
  }
});

function context(rows, groups, dateRecords = [], requirementRecords = []) {
  return { selected_option: { id: "cs", title: "Computer Science" }, selected_route: { id: "first-year", shared_policy_context_ids: [] },
    facts: rows, fact_groups: groups, sources: [{ id: "official", title: "Official policy", url: "https://example.edu/admissions" }],
    unknowns: [], assessment: {}, history: {}, date_records: dateRecords, requirement_records: requirementRecords };
}

/**
 * A strict date record of one fact, as the admissions-context response carries it.
 * @param {string} factId
 * @param {object} fields The record fields (event, name, date or month_day or text, group, option_ids, ...).
 * @returns {object}
 */
const dateRecord = (factId, fields) => ({ id: `${factId}--${fields.event}-${fields.name || ""}-${fields.date || fields.month_day || fields.text || ""}`, fact_id: factId, ...fields });

test("key facts carry the single requirements-match summary and the Sources disclosure keeps how each check was made", () => {
  setLanguage("eng", { emit: false });
  const resolved = context([], {});
  resolved.assessment = { chancePercent: 100, activeChoice: { details: { checks: [{ kind: "scoped_gpa", measurable: true, status: "met" }] } } };
  const keyFacts = renderAdmissionsKeyFacts(resolved, { now: new Date("2026-11-12T00:00:00Z") });
  assert.equal((keyFacts.match(/data-requirements-match/g) || []).length, 1);
  assert.match(keyFacts, /1 of 1 measurable minimums met \(100%\)/);
  assert.ok(keyFacts.includes(t("university.admissions.catalog.assessment_limits")));
  // The answer leads; the check records are not part of the key facts.
  assert.doesNotMatch(keyFacts, /admissions-catalog__assessment-detail/);
  assert.ok(keyFacts.indexOf('data-key-fact="requirements"') < keyFacts.indexOf('data-key-fact="deadline"'));
  const reading = renderApplicantSection(resolved, ["requirements", "application"], { checkDetails: requirementsCheckDetails(resolved) });
  const sources = reading.split("<details class=\"admissions-reading__references admissions-reading__provenance motion-disclosure\" data-all-records>")[1];
  assert.ok(sources, "the check details open a closed Sources disclosure even without source pages");
  const detail = sources.split('<details class="admissions-catalog__assessment-detail motion-disclosure">')[1];
  assert.match(detail, /not an admission probability/);
  assert.doesNotMatch(detail, /<strong>100%|evaluated numeric minimum checks met/);
  assert.doesNotMatch(reading.split("data-all-records")[0], /data-requirements-match|100%/);
});

test("missing evidence and unassessed rules give distinct localized next steps without repeating the result", () => {
  for (const language of ["eng", "rus", "kaz"]) {
    setLanguage(language, { emit: false });
    const resolved = context([], {});
    resolved.assessment = { chancePercent: null, reason: "missing_evidence", activeChoice: { details: { checks: [
      { kind: "academic_requirement", status: "missing", numericMinimum: true }, { kind: "published_rule", status: "unassessed" },
    ] } } };
    const summary = renderAdmissionsKeyFacts(resolved);
    const detail = requirementsCheckDetails(resolved);
    const missing = t("university.admissions.catalog.check_next_missing");
    const manual = t("university.admissions.catalog.check_next_unassessed");
    const reason = t("university.admissions.catalog.reason.missing_evidence");
    assert.ok(missing && manual && missing !== manual);
    assert.ok(summary.includes(reason));
    assert.match(summary, /href="\/profile.html"/);
    assert.ok(!detail.includes(reason), language);
    assert.ok(detail.includes(t("university.admissions.catalog.assessment_next_missing")));
    assert.ok(detail.includes(missing));
    assert.ok(detail.includes(manual));
    resolved.assessment.reason = "unassessed_minimums";
    assert.ok(requirementsCheckDetails(resolved).includes(t("university.admissions.catalog.assessment_next_unassessed")));
  }
});

test("excerpts cite numbered sources that match one de-duplicated list with real titles", () => {
  setLanguage("rus", { emit: false });
  const rows = [fact("tests", {}, { source_ids: ["a", "b"] }),
    fact("docs", {}, { source_ids: ["b", "c", "unsafe"] })];
  const reqRecords = [
    { id: "tests-req", category: "exam_presence", fact_id: "tests", presence: "required", presence_kind: "required", alternatives: ["SAT", "ACT"] },
    { id: "docs-req", category: "exam_presence", fact_id: "docs", presence: "required", presence_kind: "required", alternatives: ["IELTS"] },
  ];
  const resolved = { ...context(rows, { requirements: rows.map(row => row.id) }, [], reqRecords), sources: [
    { id: "a", title: "Testing policy", url: "https://example.edu/tests", checked_at: "2026-10-01" },
    { id: "b", title: "Application", url: "https://example.edu/apply" },
    { id: "c", title: "Application copy", url: "https://example.edu/apply" },
    { id: "unsafe", title: "Unsafe", url: "https://user:pass@example.edu/private" },
  ] };
  const html = renderApplicantSection(resolved, ["requirements"]).split('<details class="admissions-reading__references motion-disclosure"')[0];
  assert.ok(!html.includes(`>${t("university.admissions.reading.official_source")}<`));
  assert.doesNotMatch(html, /data-source-ref|"admissions-reading__ref"/);
  assert.match(html, /target="_blank" rel="noopener noreferrer"/);
  assert.equal((html.match(/data-reading-sources/g) || []).length, 1);
  const list = html.split("data-reading-sources")[1];
  assert.match(list, /<li value="1" data-source-number="1"><a href="https:\/\/example.edu\/tests"[^>]*>Testing policy<\/a><span class="admissions-reading__note" data-source-checked>Последняя проверка: 2026[-‑–]10-01/);
  assert.match(list, /<li value="2" data-source-number="2"><a href="https:\/\/example.edu\/apply"[^>]*>Application · Application copy<\/a>/);
  assert.doesNotMatch(html, /user:pass|private/);
  // A check date shared by every listed source is stated once for the list, not on each line.
  const sameDate = { ...resolved, sources: resolved.sources.map(source => ({ ...source, checked_at: "2026-10-01" })) };
  const sharedList = renderApplicantSection(sameDate, ["requirements"]).split('<details class="admissions-reading__references motion-disclosure"')[0].split("data-reading-sources")[1];
  assert.equal((sharedList.match(/data-source-checked/g) || []).length, 1);
  assert.match(sharedList, /<\/h3><span class="admissions-reading__note" data-source-checked>Последняя проверка: 2026[-‑–]10-01<\/span><ol/);
  setLanguage("eng", { emit: false });
});

test("source lists fall back to a fact check date and identify an unrecorded date", () => {
  setLanguage("eng", { emit: false });
  const render = checkedAt => {
    const row = fact("test-policy", {}, { source_ids: ["sat-policy"], checked_at: checkedAt });
    const resolved = context([row], { requirements: [row.id] }, [], [
      { id: "test-policy-req", category: "exam_presence", fact_id: "test-policy", presence: "required", presence_kind: "required", alternatives: ["SAT"] },
    ]);
    resolved.sources = [{ id: "sat-policy", title: "SAT policy", url: "https://example.edu/tests" }];
    return renderApplicantSection(resolved, ["requirements"]).split('<details class="admissions-reading__references motion-disclosure"')[0];
  };
  assert.match(render("2026-10-01"), /Last checked: 2026[-‑–]10-01/);
  assert.match(render(undefined), /Check date not recorded/);
});

test("reading summaries disclose a carried-forward source review", () => {
  setLanguage("eng", { emit: false });
  const row = fact("carried-policy", { presence: "required", alternatives: ["SAT"] }, {
    review_status: "carried_forward_review",
    normalized_status: { publication: "published", review: "carried_forward" },
  });
  const html = renderApplicantSection(context([row], { requirements: [row.id] }), ["requirements"]);
  assert.ok(html.includes(t("university.admissions.catalog.review.carried_forward_review")));
});

test("official pages that share a title get a short URL hint in the numbered list, unique titles stay unchanged", () => {
  setLanguage("eng", { emit: false });
  const page = "Application and Essays | Stanford Undergraduate Admission";
  const rows = [fact("first", {}, { source_ids: ["first", "transfer", "other", "same-host"] })];
  const reqRecords = [{ id: "first-req", category: "exam_presence", fact_id: "first", presence: "required", presence_kind: "required", alternatives: ["SAT"] }];
  const resolved = { ...context(rows, { requirements: ["first"] }, [], reqRecords), sources: [
    { id: "first", title: page, url: "https://admission.stanford.edu/apply/first-year/apply.html" },
    { id: "transfer", title: page, url: "https://admission.stanford.edu/apply/transfer/apply.html" },
    { id: "other", title: "Financial aid", url: "https://example.edu/aid" },
    { id: "same-host", title: "Financial aid", url: "https://aid.example.edu/aid?year=2027" },
  ] };
  const html = renderApplicantSection(resolved, ["requirements"]).split('<details class="admissions-reading__references motion-disclosure"')[0];
  const list = html.split("data-reading-sources")[1];
  const item = number => list.match(new RegExp(`<li value="${number}" data-source-number="${number}">.*?</li>`))[0];
  assert.match(item(1), /Stanford Undergraduate Admission<\/a><span class="admissions-reading__note" data-source-hint>first-year<\/span>/);
  assert.match(item(2), /<span class="admissions-reading__note" data-source-hint>transfer<\/span>/);
  assert.match(item(3), /<span class="admissions-reading__note" data-source-hint>example\.edu aid<\/span>/);
  assert.match(item(4), /<span class="admissions-reading__note" data-source-hint>aid\.example\.edu aid \?year=2027<\/span>/);

  const entry = (title, url) => ({ number: 1, url, titles: new Set([title]), dates: new Set() });
  const unique = [entry("Admission", "https://example.edu/a"), entry("Deadlines", "https://example.edu/b")];
  assert.equal(sourceDistinguishingHints(unique).size, 0);
  const differsByQuery = [entry("Courses", "https://example.edu/course?id=1"), entry("Courses", "https://example.edu/course?id=2")];
  assert.deepEqual([...sourceDistinguishingHints(differsByQuery).values()], ["course ?id=1", "course ?id=2"]);
});

test("periods are plain text: an entry year is stated once when shared, beside excerpts that differ, and a missing year is not shown", async () => {
  setLanguage("eng", { emit: false });
  const { loadUniversityTranslationsForLanguage } = await import("../../frontend/javascript/university-translations.js");
  const originalFetch = global.fetch;
  global.fetch = async () => ({ ok: true, json: async () => ({ lang: "eng", data: { admissions_summaries: { a: { requirements: "Rule A" }, b: { requirements: "Rule B" } } } }) });
  try { await loadUniversityTranslationsForLanguage("eng", true); } finally { global.fetch = originalFetch; }
  const same = [fact("a", "Rule A", { period: { label: "Current published policy; year not stated" } }), fact("b", "Rule B", { period: { label: "Current published policy; year not stated" } })];
  const shared = renderApplicantSection(context(same, { requirements: ["a", "b"] }), ["requirements"]).split('<details class="admissions-reading__references')[0];
  assert.doesNotMatch(shared, /<details/);
  // That a page names no entry year is research scope; it stays in the full records, not beside the answer.
  assert.doesNotMatch(shared, /Published policy; entry year not specified|Current published policy|data-section-period|data-source-period/);
  const sameYear = [fact("a", "Rule A", { period: { label: "2027 entry" } }), fact("b", "Rule B", { period: { label: "2027 entry" } })];
  const once = renderApplicantSection(context(sameYear, { requirements: ["a", "b"] }), ["requirements"]).split('<details class="admissions-reading__references')[0];
  assert.match(once, /data-section-period/);
  assert.equal((once.match(/2027 entry/g) || []).length, 1);
  const differ = [fact("a", "Rule A", { period: { label: "2026 entry" } }), fact("b", "Rule B", { period: { label: "2027 entry" } })];
  const separate = renderApplicantSection(context(differ, { requirements: ["a", "b"] }), ["requirements"]).split('<details class="admissions-reading__references')[0];
  assert.doesNotMatch(separate, /data-section-period/);
  assert.match(separate, /2026 entry[\s\S]*2027 entry/);
});

test("official sources, full records, additional references and unresolved information sit behind one closed Sources disclosure", () => {
  setLanguage("eng", { emit: false });
  const rows = [fact("tests", {}), fact("internal", "Graduate residence policy", { scope: { option_ids: [], route_ids: [] }, topic: "funding" })];
  const reqRecords = [{ id: "tests-req", category: "exam_presence", fact_id: "tests", presence: "required", presence_kind: "required", alternatives: ["SAT", "ACT"] }];
  const resolved = { ...context(rows, { requirements: ["tests", "internal"] }, [], reqRecords), unknowns: [{ id: "gap", reason: "Interview policy is not published.", scope: {}, source_ids: ["official"] }] };
  const html = renderApplicantSection(resolved, ["requirements"]);
  const disclosures = html.split('<details class="admissions-reading__references admissions-reading__provenance motion-disclosure" data-all-records');
  assert.equal(disclosures.length, 2);
  // Closed, named for its official pages, with no record count; the full records are one level further in.
  assert.match(disclosures[1], /^><summary><span>Sources(?: \(\d+\))?<\/span><svg[\s\S]*?<\/svg><\/summary>/);
  assert.match(disclosures[1], /data-full-records><summary><span>Full records in the source language<\/span><svg[\s\S]*?<\/svg><\/summary>/);
  for (const part of ["data-reading-sources", 'data-admissions-fact="tests"', "data-general-references", "Interview policy is not published.", "admissions-catalog__unknowns"]) assert.ok(disclosures[1].includes(part), part);
  assert.equal(html.split(t("university.admissions.reading.reference_scope_note")).length - 1, 1);
});

function fact(id, value, extra = {}) {
  return { id, value, topic: "academic_tests", scope: { option_ids: [], route_ids: ["first-year"], applicant_categories: [] },
    source_ids: ["official"], publication_status: "published", review_status: "verified",
    normalized_status: { publication: "published", review: "verified" }, applicability: { status: "conditional" }, ...extra };
}

test("normalized tuition keeps campus-specific whole-program and credit prices in localized primary reading", () => {
  const row = fact("joint-cost", "The published price applies to its named campus and billing period.", { topic: "costs", publication_status: "published_reference_amounts_year_unspecified", normalized_status: { publication: "published_with_limits", review: "verified" } });
  const resolved = { ...context([row], { costs: [row.id] }), price_records: [
    { fact_id: row.id, basis: "tuition", amount: 24000, currency: "USD", period_label: "2025-26", billing_period: "whole_program", campus: "Astana", study_years: [1, 2], reference_only: true },
    { fact_id: row.id, basis: "tuition", amount: 500, currency: "HKD", period_label: "2025-26", billing_period: "per_credit", campus: "Hong Kong" },
  ] };
  for (const [language, totalLabel] of [["eng", "for the whole program"], ["rus", "за всю программу"], ["kaz", "толық бағдарлама үшін"]]) {
    setLanguage(language, { emit: false });
    const primary = renderApplicantSection(resolved, ["costs"]).split('<details class="admissions-reading__references motion-disclosure"')[0];
    for (const text of [totalLabel, "$24,000", "≈ $", "Astana", "Hong Kong", "2025", 'href="https://example.edu/admissions"']) assert.ok(primary.includes(text), `${language}: ${text}`);
    assert.ok(primary.includes({ eng: "Years of study: 1, 2", rus: "Годы обучения: 1, 2", kaz: "Оқу жылдары: 1, 2" }[language]), language);
    assert.match(primary, /<th scope="row"[^>]*>Astana/);
    assert.doesNotMatch(primary, /Imperial|Home and Overseas|24,000.*per year/);
  }
  setLanguage("eng", { emit: false });
});

test("the tuition table reads price records but leaves published budgets and per-term prices to the cost answer", () => {
  setLanguage("eng", { emit: false });
  const budget = fact("budget", { currency: "USD", tuition: 66720, total_before_aid: 92760 }, { topic: "costs" });
  const term = fact("term", { quarterly: 23239 }, { topic: "costs" });
  const records = [
    { fact_id: "budget", basis: "tuition", amount: 66720, currency: "USD", billing_period: "academic_year", period_label: "2026-2027" },
    { fact_id: "budget", basis: "annual_total", amount: 92760, currency: "USD", billing_period: "academic_year", period_label: "2026-2027" },
    { fact_id: "term", basis: "tuition", amount: 23239, currency: "USD", billing_period: "term", terms_per_year: 3, period_label: "2026-27" },
  ];
  assert.deepEqual(publishedTuitionQuotes(budget, undefined, records), []);
  assert.deepEqual(publishedTuitionQuotes(term, undefined, records), []);
  const primary = renderApplicantSection({ ...context([budget, term], { costs: ["budget", "term"] }), price_records: records }, ["costs"])
    .split('<details class="admissions-reading__references')[0];
  assert.doesNotMatch(primary, /data-course-tuition|23,239/);
  assert.match(primary, /data-budget-total/);
});

test("an undated whole-program quote never gains an invented entry or source year", () => {
  setLanguage("eng", { emit: false });
  const row = fact("finance-price", "The source gives no price year.", { topic: "costs" });
  const resolved = { ...context([row], { costs: [row.id] }), price_records: [
    { fact_id: row.id, basis: "tuition", amount: 14000, currency: "USD", period_label: "Whole program", billing_period: "whole_program" },
  ] };
  const primary = renderApplicantSection(resolved, ["costs"]).split('<details class="admissions-reading__references motion-disclosure"')[0];
  assert.match(primary, /\$14,000 for the whole program/);
  assert.match(primary, /data-label="Source period and wording">Not stated here/);
  assert.doesNotMatch(primary, /Whole program|2026|2027|per year/);
});

test("assessment result metadata and unsupported funding state are localized without translating source prose", () => {
  const resolved = context([], {});
  resolved.assessment = { chancePercent: null, reason: "funding_selection_separate", activeChoice: { details: { checks: [{
    kind: "manual_minimum", status: "unassessed", provided: { exam: "NUET", score: 120, details: { components: [{ exam: "NUET_MATH", score: 70 }] } },
    sourceRule: fact("prior-degree", "The original source requires a qualifying degree."),
  }] } } };
  for (const [language, score, funding] of [["eng", "Reported score", "Funding selection is separate"], ["rus", "Указанный балл", "Отбор на финансирование"], ["kaz", "Көрсетілген балл", "Қаржыландыруға іріктеу"]]) {
    setLanguage(language, { emit: false });
    const html = renderAdmissionsAssessment(resolved);
    for (const text of [score, funding, "The original source requires a qualifying degree."]) assert.ok(html.includes(text), `${language}: ${text}`);
    assert.doesNotMatch(html, /manual_minimum|funding_selection_separate|<strong>0%/);
  }
  setLanguage("eng", { emit: false });
});

test("published support test projections appear in dates even when the original fact belongs to funding", () => {
  const row = fact("support-date", "The support application deadline remains TBA.", { publication_status: "published_aid_categories_deadlines_TBA", normalized_status: { publication: "published_with_limits", review: "verified" }, topic: "funding", attributes: { deadline_events: [
    { date: "2026-12-05", deadline_type: "test_date", exam_id: "SAT", application_category: "financial_support", publication_status: "published", cycle: "2027/28" },
  ] } });
  const resolved = context([row], { funding: [row.id] }, [dateRecord(row.id, { event: "test", name: "2027/28", date: "2026-12-05", exam_id: "SAT",
    application_category: "financial_support", cycle: "2027/28", group: "events" })]);
  for (const [language, text] of [["eng", "Last SAT test date for funding consideration"], ["rus", "Последняя дата сдачи SAT для отбора на финансирование"], ["kaz", "Қаржыландыруға іріктеу үшін SAT тапсырудың соңғы күні"]]) {
    setLanguage(language, { emit: false });
    const primary = renderApplicantSection(resolved, ["deadlines"]).split('<details class="admissions-reading__references motion-disclosure"')[0];
    assert.ok(primary.includes(text), language);
    assert.match(primary, /2026/);
    assert.ok(primary.includes('href="https://example.edu/admissions"'));
  }
  setLanguage("eng", { emit: false });
});

test("shared institutional facts remain primary reading content without a selected major", () => {
  setLanguage("eng", { emit: false });
  const row = fact("shared-dates", { windows: [{ name: "Regular Action", application_due: "January 5" }] }, { topic: "application_windows", scope: { option_ids: [], route_ids: [], levels: ["undergraduate"] } });
  const resolved = { ...context([row], { deadlines: [row.id] }, [dateRecord(row.id, { event: "application", name: "Regular Action", month_day: "01-05", group: "rounds" })]),
    selected_option: null, reading_scope: "institution_route" };
  const html = renderApplicantSection(resolved, ["deadlines"]);
  assert.match(html.split('<details class="admissions-reading__references motion-disclosure"')[0], /January 5/);
  assert.doesNotMatch(html, /data-general-references/);
  assert.ok(html.includes('href="https://example.edu/admissions"'));
});

test("program-keyed dates require a resolved exact program label and do not borrow another degree's date", () => {
  setLanguage("eng", { emit: false });
  const row = fact("dates", { deadlines: { "source-ms": "2026-12-08", "source-phd": "2026-12-01" } }, { topic: "application_deadlines" });
  // Each program date names the study option it belongs to; the response keeps only the selected option's dates.
  const records = [dateRecord(row.id, { event: "application", date: "2026-12-08", option_ids: ["cs-ms"], group: "programs" }),
    dateRecord(row.id, { event: "application", date: "2026-12-01", option_ids: ["cs-phd"], group: "programs" })];
  const base = { ...context([row], { deadlines: [row.id] }), selected_option: { id: "cs-ms", title: "Computer Science (MS)" },
    reference_labels: { "source-ms": "Computer Science (MS)", "source-phd": "Computer Science (PhD)" } };
  const resolved = { ...base, date_records: contextDateRecords(records, base) };
  const html = renderApplicantSection(resolved, ["deadlines"]);
  assert.match(html, /data-program-deadlines/);
  assert.match(html.split('<details class="admissions-reading__references motion-disclosure"')[0], /December 8, 2026/);
  assert.doesNotMatch(html.split('<details class="admissions-reading__references motion-disclosure"')[0], /December 1, 2026/);
  // An option no program date is mapped to gets no program table and borrows no other degree's date.
  const unmapped = { ...base, selected_option: { id: "cs-meng", title: "Computer Science (MEng)" }, reference_labels: {} };
  const unmappedHtml = renderApplicantSection({ ...unmapped, date_records: contextDateRecords(records, unmapped) }, ["deadlines"]);
  assert.doesNotMatch(unmappedHtml, /data-program-deadlines/);
  assert.doesNotMatch(unmappedHtml.split('<details class="admissions-reading__references motion-disclosure"')[0], /December [18], 2026/);
});

test("yearless deadlines are localized without inventing a year and keep their source", () => {
  const records = [dateRecord("dates", { event: "application", name: "Early Action", month_day: "11-01", group: "rounds" }),
    dateRecord("dates", { event: "funding", name: "Early Action", month_day: "11-30", group: "rounds" }),
    dateRecord("dates", { event: "decision", name: "Early Action", text: "mid-December", group: "rounds" })];
  const resolved = context([fact("dates", { windows: [{ name: "Early Action", application_due: "November 1", aid_due: "November 30", decision: "mid-December" }] }, { topic: "application_windows" })], { deadlines: ["dates"] }, records);
  for (const [language, month, approximate] of [["eng", "November", "Mid-December"], ["rus", "ноября", "Середина декабря"], ["kaz", "қараша", "желтоқсан айының ортасы"]]) {
    setLanguage(language, { emit: false });
    const html = renderApplicantSection(resolved, ["deadlines"]);
    const primary = html.split('<details class="admissions-reading__references')[0];
    assert.ok(primary.includes(month), language);
    assert.ok(primary.includes(formatPublishedDate("November 30")), language);
    assert.ok(primary.toLowerCase().includes(approximate.toLowerCase()), `${language}: ${approximate}`);
    assert.doesNotMatch(primary.match(/<table[\s\S]*?<\/table>/)[0], /20\d\d/);
    assert.match(html, /<caption>.+<\/caption>/);
    assert.ok([...html.matchAll(/\shref="([^"]*)"/g)].some(([, href]) => href === "https://example.edu/admissions"));
    assert.doesNotMatch(formatPublishedDate("November 1"), /2000|2027/);
    assert.equal(formatPublishedDate("February 31"), "February 31");
  }
  // Approximate published dates read in the interface language.
  setLanguage("rus", { emit: false });
  assert.equal(formatPublishedDate("early April"), "Начало апреля");
  assert.equal(formatPublishedDate("mid-December"), "Середина декабря");
  setLanguage("eng", { emit: false });
  assert.equal(formatPublishedDate("early April"), "Early April");
});

test("a selected route without deadline records explains the empty section", () => {
  setLanguage("eng", { emit: false });
  const html = renderApplicantSection(context([], { deadlines: [] }), ["deadlines"]);
  assert.match(html, /No source records are catalogued for this selection/);
});

test("a known NU dates announcement replaces the generic empty state and retains its source and cycle", async () => {
  setLanguage("eng", { emit: false });
  const catalog = await readAdmissionsCatalog();
  const stack = [catalog];
  let unknown;
  while (stack.length && !unknown) {
    const item = stack.pop();
    if (!item || typeof item !== "object") continue;
    if (item.id === "nu-b-gap-future-central-dates") unknown = item;
    else stack.push(...Object.values(item));
  }
  assert.ok(unknown);
  const resolved = { ...context([], { deadlines: [] }), selected_option: { id: "nu-a-study-master-of-science-in-robotics", levels: ["masters"] },
    unknowns: [unknown], sources: [{ id: "nu-b-src-master-regular", url: "https://nu.edu.kz/admissions/masters" }, { id: "nu-b-src-doctoral-regular", url: "https://nu.edu.kz/admissions/phd" }] };
  const html = renderApplicantSection(resolved, ["deadlines"]);
  assert.match(html, /data-dates-tba/);
  assert.match(html, /2027[-‑–]2028/);
  assert.ok(html.includes('href="https://nu.edu.kz/admissions/masters"'));
  assert.doesNotMatch(html, /No source records are catalogued|admissions\/phd/);
  assert.doesNotMatch(renderApplicantSection({ ...resolved, selected_route: null }, ["deadlines"]), /data-dates-tba/);
});

test("scholarship consideration dates are not labelled general application dates", () => {
  setLanguage("eng", { emit: false });
  const row = fact("scholarship", { deadline_kind: "admissions_for_scholarship_consideration", deadlines: { source: "2027-04-28" } }, { topic: "funding" });
  const resolved = { ...context([row], { deadlines: [row.id] }, [dateRecord(row.id, { event: "funding_consideration", date: "2027-04-28", option_ids: ["cs"], group: "programs" })]),
    reference_labels: { source: "Computer Science" } };
  const primary = renderApplicantSection(resolved, ["deadlines"]).split('<details class="admissions-reading__references motion-disclosure"')[0];
  assert.match(primary, /Application deadline for scholarship consideration/);
  assert.match(primary, /April 28, 2027/);
  assert.doesNotMatch(primary, /Application dates/);
});

test("yearless dates stay clean in primary dates while full records retain recurring scope", () => {
  const rows = ["one", "two"].map(id => fact(id, { windows: [{ name: id, application_due: "November 1" }], enrollment_reply: "May 1" },
    { topic: "application_windows", period: { label: "Recurring first-year dates; page does not specify entry year" } }));
  for (const language of ["eng", "rus", "kaz"]) {
    setLanguage(language, { emit: false });
    const records = rows.flatMap(row => [dateRecord(row.id, { event: "application", name: row.id, month_day: "11-01", annual: true, group: "rounds" }),
      dateRecord(row.id, { event: "reply", month_day: "05-01", group: "rounds" })]);
    const html = renderApplicantSection(context(rows, { deadlines: rows.map(row => row.id) }, records), ["deadlines"]);
    const primary = html.split('<details class="admissions-reading__references')[0];
    assert.doesNotMatch(primary, new RegExp(t("university.admissions.reading.yearless_period")));
    assert.ok(primary.includes(formatPublishedDate("November 1")));
    assert.ok(primary.includes(formatPublishedDate("May 1")));
    assert.match(html, /Recurring first-year dates; page does not specify entry year/);
    assert.doesNotMatch(primary, /2027|2000/);
  }
});

test("identical source versions share a summary without losing scope, conditions or records", async () => {
  setLanguage("eng", { emit: false });
  const { loadUniversityTranslationsForLanguage } = await import("../../frontend/javascript/university-translations.js");
  const originalFetch = global.fetch;
  global.fetch = async () => ({ ok: true, json: async () => ({ lang: "eng", data: { admissions_summaries: { one: { requirements: "Published rule" }, two: { requirements: "Published rule" }, condition: { requirements: "Published rule" }, period: { requirements: "Published rule" } } } }) });
  try { await loadUniversityTranslationsForLanguage("eng", true); } finally { global.fetch = originalFetch; }
  const rows = [fact("one", "Published rule", { source_ids: ["a"], checked_at: "2026-01-01" }),
    fact("two", "Published rule", { source_ids: ["b"], checked_at: "2026-02-01" }),
    fact("condition", "Published rule", { source_ids: ["b"], conditions: [{ when: "Special applicant" }] }),
    fact("period", "Published rule", { source_ids: ["b"], period: { label: "2027 entry" } })];
  const resolved = { ...context(rows, { requirements: rows.map(row => row.id) }), sources: [
    { id: "a", url: "https://example.edu/policy" }, { id: "b", url: "https://example.edu/policy" },
  ] };
  const html = renderApplicantSection(resolved, ["requirements"]);
  const summary = html.split('<details class="admissions-reading__references motion-disclosure"')[0];
  // Identical visible excerpts (same text, source URL, period and status) print once; a different period stays separate.
  assert.equal((summary.match(/data-summary-fact=/g) || []).length, 2);
  assert.match(summary, /data-summary-fact="one"/);
  assert.match(summary, /data-summary-fact="period"/);
  assert.match(html, /data-admissions-fact="condition"/);
  assert.match(html, /data-admissions-fact="one"/);
  assert.match(html, /data-admissions-fact="two"/);
  assert.match(html, /2026[-‑–]01-01/);
  assert.match(html, /2026[-‑–]02-01/);
  assert.match(html, /Special applicant/);
});

test("Kazakh deadlines remain readable without browser locale data", () => {
  setLanguage("kaz", { emit: false });
  const original = Intl.DateTimeFormat;
  Intl.DateTimeFormat = class { constructor() { throw new RangeError("Locale data unavailable"); } };
  try {
    assert.equal(formatPublishedDate("November 1"), "1 қараша");
    assert.equal(formatPublishedDate("January 4"), "4 қаңтар");
    assert.equal(formatPublishedDate("mid-December"), "желтоқсан айының ортасы");
    assert.equal(formatPublishedDate("February 31"), "February 31");
  } finally {
    Intl.DateTimeFormat = original;
  }
});

test("displayed cycles translate without changing stored or unknown source labels", () => {
  setLanguage("rus", { emit: false });
  assert.equal(admissionsCycleLabel("Fall 2027"), "Осенний набор 2027");
  assert.equal(admissionsCycleLabel("2027 entry"), "Набор 2027");
  assert.equal(admissionsCycleLabel("2026-2027 academic year"), "2026-2027 academic year");
  setLanguage("kaz", { emit: false });
  assert.equal(admissionsCycleLabel("Spring 2027 entry"), "2027 жылғы көктемгі қабылдау");
});

test("transfer calendar titles localize the entry term and retain its published month", () => {
  const event = { kind: "application", name: "Fall 2027 (September)" };
  setLanguage("rus", { emit: false });
  assert.match(admissionDeadlineTitle(event), /Осенний набор 2027 \(сентябрь\)/);
  setLanguage("kaz", { emit: false });
  assert.match(admissionDeadlineTitle(event), /2027 жылғы күзгі қабылдау \(қыркүйек\)/);
  assert.equal(event.name, "Fall 2027 (September)");
});

test("published ISO dates retain the stated year and do not normalize invalid calendar dates", () => {
  setLanguage("rus", { emit: false });
  // Published dates read like the deadline calendar and the other dates on the page.
  assert.equal(formatPublishedDate("2027-01-13"), "13 января 2027 г.");
  assert.equal(formatPublishedDate("2027-02-29"), "2027-02-29");
  assert.equal(formatPublishedDate("January 13"), "13 января");
  assert.equal(admissionsCycleLabel("October 2027"), "октябрь 2027");
  setLanguage("kaz", { emit: false });
  assert.equal(formatPublishedDate("2027-01-13"), "2027 жылғы 13 қаңтар");
  assert.equal(formatPublishedDate("January 13"), "13 қаңтар");
  setLanguage("rus", { emit: false });
});

test("UCAS Medicine and other courses retain separate published deadlines", () => {
  setLanguage("eng", { emit: false });
  const row = fact("ucas", { medicine_deadline: { date: "2026-10-15", time: "18:00", timezone: "Europe/London" },
    other_course_equal_consideration: { date: "2027-01-13", time: "18:00", timezone: "Europe/London" } });
  const london = { time: "18:00", timezone: "Europe/London", timezone_label: "Europe/London", group: "ucas" };
  const records = [dateRecord(row.id, { event: "application", date: "2026-10-15", option_ids: ["imperial-option-medicine"], ...london }),
    dateRecord(row.id, { event: "application", date: "2027-01-13", exclude_option_ids: ["imperial-option-medicine"], ...london })];
  for (const [id, date, other] of [["cs", "January 13, 2027", "October 15, 2026"], ["imperial-option-medicine", "October 15, 2026", "January 13, 2027"]]) {
    const resolved = context([row], { deadlines: [row.id] });
    resolved.selected_option.id = id;
    resolved.date_records = contextDateRecords(records, resolved);
    const html = renderApplicantSection(resolved, ["deadlines"]);
    const summary = html.split('<details class="admissions-reading__references motion-disclosure"')[0];
    assert.ok(summary.includes(date));
    assert.ok(!summary.includes(other));
    assert.match(summary, /Europe\/London/);
  }
});

test("requirements distinguish required alternatives from conditional language recommendations", () => {
  setLanguage("rus", { emit: false });
  const rows = [fact("sat", {}), fact("english", {}, { topic: "language_tests" })];
  const reqRecords = [
    { id: "sat-req", category: "exam_presence", fact_id: "sat", presence: "required", presence_kind: "required", alternatives: ["SAT", "ACT"], no_numeric_cutoff: true },
    { id: "english-req", category: "language_recommendation", fact_id: "english", presence: "strongly_recommended", non_native_english_only: true,
      exams: [{ exam_id: "IELTS", label: "IELTS Academic", minimum: 7, recommended: 7.5 }] },
  ];
  const html = renderApplicantSection(context(rows, { requirements: ["sat", "english"] }, [], reqRecords), ["requirements"]);
  assert.match(html, /SAT или ACT/);
  assert.match(html, /Проходного балла нет/);
  assert.match(html, /Настоятельно рекомендуется/);
  assert.match(html, /менее пяти лет/);
  assert.match(html, /IELTS Academic/);
  assert.match(html, /7,5/);
  // Without requirement_records (legacy API payload) reading degrades safely without throwing.
  const degraded = renderApplicantSection({ ...context(rows, { requirements: ["sat", "english"] }), requirement_records: undefined }, ["requirements"]);
  assert.ok(degraded.includes("admissions-reading"));
});

test("covered requirement fact ids skip duplicate reading blocks while keeping sources and filtering test-only documents", () => {
  setLanguage("eng", { emit: false });
  const rows = [
    fact("sat", {}, { source_ids: ["official"] }),
    fact("english", {}, { topic: "language_tests", source_ids: ["official"] }),
    fact("docs", { required: ["MIT application including essays/activities/academics", "SAT or ACT"] }, { topic: "documents", source_ids: ["official"] }),
  ];
  const reqRecords = [
    { id: "sat-req", category: "exam_presence", fact_id: "sat", presence: "required", presence_kind: "required", alternatives: ["SAT", "ACT"], no_numeric_cutoff: true },
    { id: "english-req", category: "language_recommendation", fact_id: "english", presence: "strongly_recommended", non_native_english_only: true,
      exams: [{ exam_id: "IELTS", label: "IELTS Academic", minimum: 7, recommended: 7.5 }] },
  ];
  const html = renderApplicantSection(context(rows, { requirements: ["sat", "english", "docs"] }, [], reqRecords), ["requirements"], { coveredFactIds: new Set(["sat", "english"]) });
  const visible = html.split('<details class="admissions-reading__references')[0];
  assert.doesNotMatch(visible, /<h3>Academic tests<\/h3>/);
  assert.doesNotMatch(visible, /Strongly recommended|not speak it at home or at school/);
  assert.match(visible, /<h3>English proficiency<\/h3>/);
  assert.match(visible, /IELTS Academic/);
  assert.match(visible, /MIT application with essays/);
  assert.doesNotMatch(visible, /SAT or ACT/);
  assert.match(html, /data-reading-sources/);
});

test("unlinked special rules remain in additional references rather than the selected requirements", () => {
  setLanguage("eng", { emit: false });
  const rows = [fact("tests", { presence: "required", alternatives: ["SAT", "ACT"] }), fact("internal", "Graduate residence policy", { scope: { option_ids: [], route_ids: [] }, topic: "funding" })];
  const html = renderApplicantSection(context(rows, { requirements: ["tests", "internal"] }), ["requirements"]);
  assert.match(html, /data-general-references/);
  const referenceStart = html.indexOf("data-general-references");
  assert.ok(html.indexOf("Graduate residence policy") > referenceStart);
  assert.ok(html.indexOf("SAT or ACT") < referenceStart);
  assert.match(html, /applicability to this selection is unresolved/);
});

test("reference budgets keep zero, period and currency and funding is summarized once", () => {
  setLanguage("eng", { emit: false });
  const rows = [fact("budget", { currency: "USD", total_before_aid: 100, tuition: 0, housing_estimate: 100 }, { topic: "costs", period: { kind: "academic_year", label: "2026-27" } }),
    fact("sat-aid", { funding_type: "grant", funding_program: "Need-based Aid", description: "SAT source record" }, { topic: "funding" }),
    fact("act-aid", { funding_type: "grant", funding_program: "Need-based Aid", description: "ACT source record" }, { topic: "funding" })];
  const html = renderApplicantSection(context(rows, { costs: ["budget"], funding: ["sat-aid", "act-aid"] }), ["costs", "funding"]);
  assert.match(html, /<dd>\$0<\/dd>/);
  assert.match(html, /2026[-‑–]27/);
  assert.match(html, /data-budget-total[\s\S]*\$100/);
  assert.equal((html.match(/<h3>Need-based financial aid<\/h3>/g) || []).length, 1);
  assert.match(html, /SAT source record/);
  assert.match(html, /ACT source record/);
  const noBudget = renderApplicantSection(context(rows.slice(1), { funding: ["sat-aid", "act-aid"] }), ["costs", "funding"]);
  // The tab's cost answer says what is known; the reading adds no research note about a missing budget.
  assert.doesNotMatch(noBudget, /No comparable budget is confirmed/);
});

test("a prose budget's price records expose its dated budget while the original prose stays", () => {
  setLanguage("eng", { emit: false });
  const row = fact("budget", "Official source prose and conditional fees remain available.", { topic: "cost_of_attendance" });
  const common = { fact_id: row.id, currency: "USD", billing_period: "academic_year", period_label: "2026-2027" };
  const resolved = { ...context([row], { costs: [row.id] }), price_records: [
    { ...common, basis: "tuition", amount: 67731 },
    { ...common, basis: "annual_total", amount: 97545, exclusions: ["insurance", "one_time_fees"] },
  ] };
  const html = renderApplicantSection(resolved, ["costs"]);
  assert.match(html, /\$97,545/);
  assert.match(html, /2026[-‑–]2027/);
  assert.match(html, /Insurance is additional/);
  assert.match(html, /Official source prose and conditional fees remain available/);
  assert.match(html, /data-budget-total/);
  assert.match(html, /One-time charges are additional/);
});

test("scholarship exclusions and unconfirmed awards are distinct from potential aid", () => {
  setLanguage("eng", { emit: false });
  for (const [availability, expected] of [["excluded_by_published_course_rules", "excluded from this scholarship"], ["not_established", "not confirmed for this award"]]) {
    const row = fact("ineligible", { funding_program: "Imperial Inspires", availability }, { topic: "funding" });
    const html = renderApplicantSection(context([row], { funding: [row.id] }), ["costs", "funding"]);
    assert.ok(html.includes(expected), availability);
    assert.match(html, /Imperial Inspires/);
  }
});

test("UCAS date record fields are localized and a glued entry cycle keeps its spacing", () => {
  const value = { search_opens: "2026-04-28", medicine_deadline: { date: "2026-10-15", time: "18:00", timezone: "Europe/London", scope: ["MBBS Medicine"] }, other_course_equal_consideration: { date: "2027-01-13" } };
  for (const [language, labels] of [["eng", ["Course search opens", "Medicine application deadline", "Equal consideration deadline for other courses", "Time zone", "Applies to"]],
    ["rus", ["Открывается поиск программ", "Срок подачи заявки на медицину", "Срок равного рассмотрения для остальных программ", "Часовой пояс", "Относится к"]]]) {
    setLanguage(language, { emit: false });
    const html = renderAdmissionsValue(value);
    for (const text of labels) assert.ok(html.includes(`<dt>${text}</dt>`), `${language}: ${text}`);
    assert.ok(html.includes("MBBS Medicine"));
    assert.doesNotMatch(html, /Search opens|Medicine deadline|Other course equal/);
  }
  setLanguage("eng", { emit: false });
  assert.equal(admissionsCycleLabel("2027/28entry"), "2027/28 entry");
  assert.equal(admissionsCycleLabel("2027 entry"), "2027 entry");
});

test("period labels read as an entry cycle, an academic year or a plain year-not-stated note", async () => {
  setLanguage("eng", { emit: false });
  const { plainPeriodLabel } = await import("../../frontend/javascript/pages/university/admissions-presentation.js");
  assert.equal(plainPeriodLabel("Catalog 2026-2027"), "2026-2027");
  assert.equal(plainPeriodLabel("2026-2027 housing rates; current residence policy"), "2026-2027");
  assert.match(plainPeriodLabel("Fall 2027 entry"), /2027/);
  assert.match(plainPeriodLabel("Effective Spring 2027"), /2027/);
  assert.equal(plainPeriodLabel("Current published instructions; yearless deadlines are recurring, not assigned an invented entry year"), "Recurring dates; entry year not specified");
  assert.equal(plainPeriodLabel("Earlier published policy; cycle not specified"), "Published policy; entry year not specified");
  assert.equal(plainPeriodLabel("Opens October 1; deadline December 1 at 11:59 PM ET; year not stated"), "Published policy; entry year not specified");
  // Research process notes are not shown to applicants; the full source records keep them.
  assert.equal(plainPeriodLabel("Department deadlines differ; dual deadline unknown."), "");
  assert.equal(plainPeriodLabel("Official program guidance reviewed 2026-10-20"), "");
  assert.equal(plainPeriodLabel(""), "");
});

test("a monthly living estimate published by two facts is shown once with both sources and their own conditions", () => {
  setLanguage("eng", { emit: false });
  const living = (id, source, levels) => fact(id, { amount: 400, currency: "USD", period: "month" }, { topic: "living_cost_estimate",
    source_ids: [source], conditions: [`${id} condition`], scope: { option_ids: [], route_ids: [], levels, applicant_categories: [] } });
  const rows = [living("campus-living", "official", []), living("graduate-living", "graduate-source", ["masters"])];
  const records = rows.map(row => ({ fact_id: row.id, basis: "living", amount: 400, currency: "USD", billing_period: "month" }));
  const base = context(rows, { costs: rows.map(row => row.id) });
  const sources = [...base.sources, { id: "graduate-source", url: "https://example.edu/graduate" }];
  const masters = renderApplicantSection({ ...base, sources, price_records: records, selected_option: { id: "msc", title: "MSc", levels: ["masters"] } }, ["costs"]);
  assert.equal((masters.match(/data-living-monthly/g) || []).length, 1);
  assert.match(masters, /campus-living condition/);
  assert.match(masters, /graduate-living condition/);
  const bachelor = renderApplicantSection({ ...base, sources, price_records: records, selected_option: { id: "bsc", title: "BSc", levels: ["undergraduate"] } }, ["costs"])
    .split('<details class="admissions-reading__references')[0];
  assert.match(bachelor, /campus-living condition/);
  assert.doesNotMatch(bachelor, /graduate-living condition/, "a graduate estimate does not apply to a bachelor's choice");
  assert.doesNotMatch(bachelor + masters, /3,600/);
});

test("a dated reference kept off the calendar is listed in the Dates table and never becomes a calendar event", () => {
  setLanguage("eng", { emit: false });
  // Filed with requirements, yet its dated reference belongs on the Dates tab.
  const row = fact("reference", { application_deadline: "2026-03-01", expected_start: "September 2026" }, { topic: "admissions_overview" });
  const records = [dateRecord(row.id, { event: "application", date: "2026-03-01", calendar: false, group: "dated_reference" }),
    dateRecord(row.id, { event: "start", text: "September 2026", group: "dated_reference" })];
  const resolved = { ...context([row], { requirements: [row.id] }, records), selected_route: { id: "first-year", title: "First-year", shared_policy_context_ids: [] } };
  const primary = renderApplicantSection(resolved, ["deadlines"]).split('<details class="admissions-reading__references motion-disclosure"')[0];
  assert.match(primary, /data-dated-source-reference/);
  assert.match(primary, /March 1, 2026/);
  assert.match(primary, /September 2026/);
  assert.deepEqual(getReviewedDeadlineEvents(resolved), []);
  // The same record on the calendar would be an event, so the exclusion comes from `calendar: false` alone.
  const onCalendar = { ...resolved, date_records: [{ ...records[0], calendar: undefined }, records[1]] };
  assert.deepEqual(getReviewedDeadlineEvents(onCalendar).map(event => event.deadline), ["2026-03-01"]);
});
