import "./setup.mjs";
import { initTestI18n } from "./helpers/i18n-test-loader.mjs";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { contextDateRecords, readAdmissionsCatalog, readDateRecords, readMergedTranslationBundle, readPriceRecords, stripEditorialPayload } from "./admissions-catalog-fixture.mjs";

global.fetch = async url => ({ ok: true, text: () => readFile(new URL(`../../frontend/${String(url).split("?")[0]}`, import.meta.url), "utf8") });
const i18n = await import("../../frontend/javascript/i18n.js");
const { setLanguage } = i18n;
const { publishedTuitionQuotes, renderApplicantSection } = await import("../../frontend/javascript/pages/university/admissions-presentation.js");
const { admissionDeadlineTitle, renderAdmissionsContext, renderAdmissionsValue, renderStudyOptionOverview } = await import("../../frontend/javascript/pages/university/admissions-render.js");
const { translateFactSource } = await import("../../frontend/javascript/university-translations.js");
const { deadlineFact } = await import("../../frontend/javascript/pages/university/admissions-key-facts.js");
await initTestI18n(i18n);
window.location.href = "http://127.0.0.1/compare.html";
const catalog = await readAdmissionsCatalog();
const nu = catalog.institutions.find(row => row.institution.id === "nazarbayev-university-kaz-astana");
const nuDateRecords = await readDateRecords("nazarbayev-university-kaz-astana");

function context(optionId, routeId, domains) {
  const option = nu.study_options.find(row => row.id === optionId);
  // As on the server: a record of a whole shared path lists no programs and is scoped by its path and level instead.
  const forOption = row => row.scope.option_ids.length ? row.scope.option_ids.includes(optionId)
    : row.scope.route_ids.includes(routeId) && (!row.scope.levels.length || row.scope.levels.some(level => option.levels.includes(level)));
  const facts = nu.facts.filter(row => forOption(row) && (!row.scope.route_ids.length || row.scope.route_ids.includes(routeId)))
    .map(row => ({ ...row, applicability: { status: "conditional" } }));
  const resolved = { selected_option: { ...option, format: option.attributes.format, overviews: [{ text: option.attributes.study_detail || "", source_ids: option.source_ids }] },
    selected_route: nu.application_routes.find(row => row.id === routeId), sources: nu.sources, facts,
    fact_groups: Object.fromEntries(Object.entries(domains).map(([key, ids]) => [key, ids])), unknowns: [], history: {}, assessment: {} };
  return { ...resolved, date_records: contextDateRecords(nuDateRecords, resolved) };
}

test("NU Foundation and undergraduate tuition keep their own quote in primary reading", async () => {
  setLanguage("eng", { emit: false });
  const row = nu.facts.find(row => row.id === "nu-a-fact-admission-fees");
  const foundation = "nu-a-study-nu-foundation-year-program";
  const cs = "nu-a-study-bachelor-of-science-in-computer-science";
  const records = await readPriceRecords("nazarbayev-university-kaz-astana");
  assert.deepEqual(publishedTuitionQuotes(row, foundation, records).map(quote => quote.amounts[0]), ["$12,000 / year"]);
  assert.deepEqual(publishedTuitionQuotes(row, cs, records).map(quote => quote.amounts[0]), ["$15,000 / year"]);
  assert.deepEqual(publishedTuitionQuotes(row, cs), [], "a response without price records shows no tuition table");
  const resolved = { ...context(foundation, "nu-a-route-regular-foundation-undergraduate", { costs: [row.id] }), price_records: records };
  const primary = renderApplicantSection(resolved, ["costs"]).split('<details class="admissions-reading__references motion-disclosure"')[0];
  assert.match(primary, /12,000/);
  assert.doesNotMatch(primary, /15,000/);
});

test("a reviewed untranslated NU study description remains visible with its official source", () => {
  const resolved = context("nu-a-study-bachelor-in-nursing", "nu-a-route-nursing", { study: ["nu-a-fact-nursing-study"] });
  for (const language of ["eng", "rus", "kaz"]) {
    setLanguage(language, { emit: false });
    const html = renderStudyOptionOverview(resolved);
    assert.match(html, /Professional completion program for practicing nurses/);
    assert.doesNotMatch(html, /data-program-overview-missing/);
    assert.ok(html.includes('href="https://nusom.nu.edu.kz/bn"'));
    assert.match(html, /English on central A-Z card; Nursing program page says Russian/);
  }
  setLanguage("eng", { emit: false });
});

test("Russian NU Foundation translations render while English keeps the original facts", async () => {
  const pack = await readMergedTranslationBundle("rus");
  const { loadUniversityTranslationsForLanguage } = await import("../../frontend/javascript/university-translations.js");
  const previousFetch = global.fetch;
  global.fetch = async () => ({ ok: true, json: async () => ({ lang: "rus", data: pack }) });
  try {
    await loadUniversityTranslationsForLanguage("rus", true);
  } finally {
    global.fetch = previousFetch;
  }
  const resolved = context("nu-a-study-nu-foundation-year-program", "nu-a-route-regular-foundation-undergraduate", {
    study: ["nu-a-fact-nufyp-program"], requirements: ["nu-a-fact-fyp-academic"],
  });
  setLanguage("rus", { emit: false });
  assert.match(renderStudyOptionOverview(resolved), /Годичная очная подготовительная программа/);
  const requirements = renderAdmissionsContext(resolved, { domains: ["requirements"], presentation: "simple", includeAssessment: false });
  assert.match(requirements, /общий балл не ниже 120 из 240/);
  assert.match(requirements, /не порог для приёма на бакалавриат/);
  setLanguage("eng", { emit: false });
  assert.match(renderStudyOptionOverview(resolved), /One-academic-year, full-time preparation/);
});

test("all available NU overview descriptions and unknowns have Russian translations", async () => {
  const pack = await readMergedTranslationBundle("rus");
  const overviewEntries = nu.study_options.flatMap(option => option.evidence_profiles
    .filter(profile => profile.attributes.description?.text)
    .map((profile, idx) => [`${option.id}#/overviews/${idx}/text`, profile.attributes.description.text]));
  overviewEntries.push(["nu-a-fact-nursing-study#/value/content", nu.facts.find(row => row.id === "nu-a-fact-nursing-study").value.content]);
  assert.equal(overviewEntries.length, 94);
  for (const [addr] of overviewEntries) {
    assert.match(pack.admissions_entries[addr] || "", /[а-яё]/iu, addr);
  }
  for (const row of stripEditorialPayload(nu.unknowns)) {
    if (row.reason) assert.match(pack.admissions_entries[`${row.id}#/reason`] || "", /[а-яё]/iu, row.id);
    if (row.official_next_step) assert.match(pack.admissions_entries[`${row.id}#/official_next_step`] || "", /[а-яё]/iu, row.id);
  }
});

test("NU unknown records show translated reason and next step while preserving English and escaping fallback", () => {
  const resolved = context("nu-a-study-nuzyp", null, {});
  resolved.unknowns = [nu.unknowns.find(row => row.id === "nu-a-gap-nuzyp-activity"), { reason: "<untranslated>", scope: { option_ids: ["nu-a-study-nuzyp"], route_ids: [] }, source_ids: [] }];
  setLanguage("rus", { emit: false });
  const html = renderAdmissionsContext(resolved, { domains: [], programOnly: true, includeAssessment: false });
  assert.match(html, /не указаны текущий цикл набора, общие требования к поступлению, стоимость обучения или условия финансирования/);
  assert.match(html, /Проверьте актуальную страницу приёма в магистратуру выбранной школы/);
  assert.match(html, /Подготовительная программа нулевого года для магистратуры и докторантуры \(ZYGP\)/);
  assert.match(html, /Уточнение области применения/);
  assert.match(html, /&lt;untranslated&gt;/);
  setLanguage("eng", { emit: false });
  assert.match(renderAdmissionsContext(resolved, { domains: [], programOnly: true }), /They do not list a current intake cycle/);
});

test("source-specific field labels translate without changing values or English", () => {
  setLanguage("rus", { emit: false });
  const html = renderAdmissionsValue({ campus: "Astana, Kazakhstan", curriculum_summary: "Untranslated source", section_minimum: 50, program: "Master of Science in Data Science" });
  assert.match(html, /Кампус/);
  assert.match(html, /Обзор учебного плана/);
  assert.match(html, /Минимальный балл раздела/);
  assert.match(html, /<dd>50<\/dd>/);
  assert.match(html, /Магистратура.*наук.*данных/i);
  assert.match(html, /Untranslated source/);
  setLanguage("eng", { emit: false });
  assert.match(renderAdmissionsValue({ curriculum_summary: "Source" }), /Curriculum summary/);
});

test("Russian NU source facts render their available narrative translations", () => {
  const originals = new Set(["TOEFL iBT Home Edition", "IELTS Indicator", "TOEFL Home Edition", "Academic IELTS"]);
  const entries = new Map();
  const esc = s => String(s).replace(/~/g, "~0").replace(/\//g, "~1");
  const collect = (value, addr) => {
    if (typeof value === "string" && value.length > 12 && value.includes(" ") && !/^(?:https?:|nu-)/.test(value) && !originals.has(value)) entries.set(addr, value);
    else if (Array.isArray(value)) value.forEach((item, idx) => collect(item, `${addr}/${idx}`));
    else if (value && typeof value === "object") Object.entries(value).forEach(([k, item]) => collect(item, `${addr}/${esc(k)}`));
  };
  for (const fact of stripEditorialPayload(nu.facts)) for (const key of ["value", "conditions", "conditions_and_exceptions", "exceptions"]) collect(fact[key], `${fact.id}#/${key}`);
  setLanguage("rus", { emit: false });
  const missing = [...entries].filter(([addr, text]) => !/[а-яё]/iu.test(renderAdmissionsValue(text, {}, addr)));
  const missingSources = nu.sources.filter(source => !/[а-яё]/iu.test(translateFactSource(source.title, source.title, { sourceId: source.id }))).map(s => s.title);
  setLanguage("eng", { emit: false });
  assert.deepEqual(missing, []);
  assert.deepEqual(missingSources, []);
});

test("Russian NU structured fact labels remain readable", () => {
  const keys = new Set();
  const collect = value => {
    if (Array.isArray(value)) value.forEach(collect);
    else if (value && typeof value === "object") Object.entries(value).forEach(([key, entry]) => { keys.add(key); collect(entry); });
  };
  for (const fact of nu.facts) for (const key of ["value", "conditions", "conditions_and_exceptions", "exceptions"]) collect(fact[key]);
  for (const row of [...nu.facts, ...nu.unknowns]) collect(row.scope?.additional_dimensions);
  setLanguage("rus", { emit: false });
  const officialLabels = new Set(["A_level_NIS", "A_Level_NIS", "TOEFL_iBT", "toefl_ibT", "TOEFL_iBT_0_120", "gre", "GRE", "GMAT", "PhD"]);
  const missing = [...keys].filter(key => {
    const label = renderAdmissionsValue({ [key]: 1 }).match(/<dt>(.*?)<\/dt>/)?.[1];
    return label && !officialLabels.has(key) && !/[а-яё]/iu.test(label) && !/^(?:[A-Z\d/ .+-]+|IELTS Academic)$/u.test(label);
  });
  setLanguage("eng", { emit: false });
  assert.deepEqual(missing, []);
});

test("Russian NU scope descriptions render without English fallback", () => {
  const entries = new Map();
  const esc = s => String(s).replace(/~/g, "~0").replace(/\//g, "~1");
  const collect = (value, addr) => {
    if (typeof value === "string" && value.length > 12 && value.includes(" ") && !/^(?:https?:|nu-)/.test(value)) entries.set(addr, value);
    else if (Array.isArray(value)) value.forEach((item, idx) => collect(item, `${addr}/${idx}`));
    else if (value && typeof value === "object") Object.entries(value).filter(([key]) => !/(?:^|_)(?:ids?|refs?)$/.test(key)).forEach(([key, entry]) => collect(entry, `${addr}/${esc(key)}`));
  };
  for (const row of [...nu.facts, ...nu.unknowns]) collect(row.scope?.additional_dimensions, `${row.id}#/scope/additional_dimensions`);
  setLanguage("rus", { emit: false });
  const missing = [...entries].filter(([addr, text]) => !/[а-яё]/iu.test(renderAdmissionsValue(text, {}, addr)));
  setLanguage("eng", { emit: false });
  assert.deepEqual(missing, []);
});

test("NU deadline event names read as applicant categories in every language, never as research keys", () => {
  const names = new Set(nuDateRecords.filter(record => record.group === "events" && record.name).map(record => record.name));
  assert.ok(names.size > 20, "NU's listed dated events keep their names in date records");
  const expected = {
    eng: [/^Application deadline · Fee-paying, international applicants who need a visa before arrival$/, /Grants, all applicants/, /Test-result submission deadline · Fee-paying, all other applicants · MCAT/],
    rus: [/^Срок подачи заявления · Платное обучение, иностранцы, которым виза нужна до приезда$/, /Гранты, все кандидаты/, /Платное обучение, остальные кандидаты · MCAT/],
    kaz: [/^Өтініш беру мерзімі · Ақылы оқу, келгенге дейін виза алуы керек шетелдік үміткерлер$/, /Гранттар, барлық үміткерлер/, /Ақылы оқу, қалған үміткерлер · MCAT/],
  };
  try {
    for (const [lang, [visa, grant, mcat]] of Object.entries(expected)) {
      setLanguage(lang, { emit: false });
      for (const name of names) {
        const title = admissionDeadlineTitle({ kind: "application", name });
        assert.doesNotMatch(title, /[a-z]+_[a-z_]+| \/ /, `${lang}: ${name} -> ${title}`);
      }
      // MPA's "paid_international" is NU's June 1 category: international applicants who need a visa before arrival.
      assert.match(admissionDeadlineTitle({ kind: "application", name: "paid_international" }), visa);
      assert.match(admissionDeadlineTitle({ kind: "application", name: "grant_application" }), grant);
      assert.match(admissionDeadlineTitle({ kind: "test_submission", name: "paid_other / MCAT" }), mcat);
    }
    setLanguage("eng", { emit: false });
    assert.equal(admissionDeadlineTitle({ kind: "application", name: "grant_application", cycle: "2026-2027", publicationStatus: "published_dated_reference" }),
      "Application deadline · Grants, all applicants · Past-cycle reference, 2026–2027");
  } finally {
    setLanguage("eng", { emit: false });
  }
});

test("pure NU study facts remain readable before choosing an application route", () => {
  const resolved = context("nu-a-study-bachelor-in-nursing", "nu-a-route-nursing", { study: ["nu-a-fact-nursing-study"] });
  resolved.selected_route = null;
  const html = renderAdmissionsContext(resolved, { domains: ["study"], presentation: "simple", programOnly: true });
  assert.match(html, /Professional completion program for practicing nurses/);
  assert.match(html, /240/);
  assert.doesNotMatch(html, /nursing diploma or equivalent|minimum_gpa/);
});

test("NUZYP distinguishes a structured study record from a missing overview", () => {
  setLanguage("eng", { emit: false });
  const resolved = context("nu-a-study-nuzyp", null, { study: ["nu-a-fact-nuzyp-current-status"] });
  assert.match(renderStudyOptionOverview(resolved), /published study details below/);
  resolved.facts = resolved.facts.map(row => ({ ...row, applicability: { status: "mismatched" } }));
  assert.match(renderStudyOptionOverview(resolved), /study overview has not been collected/);
});

test("NU requirement disclosures distinguish English, academic alternatives and NAT", () => {
  setLanguage("eng", { emit: false });
  const resolved = context("nu-a-study-nu-foundation-year-program", "nu-a-route-regular-foundation-undergraduate", {
    requirements: ["nu-a-fact-fyp-english", "nu-a-fact-fyp-academic", "nu-a-fact-test-categories"],
  });
  const html = renderAdmissionsContext(resolved, { domains: ["requirements"], presentation: "simple", includeAssessment: false });
  const headings = [...html.matchAll(/<summary class="admissions-catalog__heading"><span>([^<]+)/g)].map(match => match[1]);
  assert.ok(headings.includes("Language requirements"), headings.join("; "));
  assert.ok(headings.includes("Academic qualifications"), headings.join("; "));
  assert.ok(!headings.includes("Application process"));
  const nursing = context("nu-a-study-bachelor-in-nursing", "nu-a-route-nursing", { requirements: ["nu-a-fact-nursing-entry"] });
  assert.match(renderAdmissionsContext(nursing, { domains: ["requirements"], presentation: "simple", includeAssessment: false }), /<span>Academic qualifications · NAT<\/span>/);
});

test("School policy comparisons stay in additional references with their complete source wording", () => {
  setLanguage("eng", { emit: false });
  const row = nu.facts.find(row => row.id === "nu-c-phd-requirements");
  const resolved = { selected_option: { id: "chemistry" }, selected_route: { id: "nu-c-phd-route" }, facts: [row],
    fact_groups: { reference: [row.id] }, sources: nu.sources, unknowns: [], history: {}, assessment: {} };
  const html = renderApplicantSection(resolved, ["requirements"]);
  assert.doesNotMatch(html.split("data-general-references")[0], /committee_may_consider_cgpa|highly ranked university/);
  assert.match(html, /highly ranked university/);
  assert.match(html, /School groups are not a universal PhD rule/);
});

test("a source-conflict assessment status uses plain language instead of a classifier", () => {
  setLanguage("eng", { emit: false });
  const resolved = context("nu-c-study-residency-in-neurology", "nu-residency-unconditional", {});
  const row = { id: "conflict", value: { assessment_state: "source_conflict_requires_confirmation" }, scope: {}, publication_status: "published", source_ids: [] };
  resolved.facts = [row];
  resolved.fact_groups = { requirements: [row.id] };
  const html = renderAdmissionsContext(resolved, { domains: ["requirements"], presentation: "simple", includeAssessment: false });
  assert.match(html, /Conflicting official sources/);
  assert.doesNotMatch(html, /source_conflict_requires_confirmation|Assessment state/);
});

test("a dated micro-credential source stays findable in Dates without becoming a current deadline", () => {
  setLanguage("eng", { emit: false });
  // As in the API response, the fact is both a cost and a requirement of the path.
  const resolved = context("nu-a-study-mining-microcredential", "nu-a-route-mining-microcredential", { costs: ["nu-a-fact-microcredential-entry-cost-cycle"], requirements: ["nu-a-fact-microcredential-entry-cost-cycle"] });
  const primary = renderApplicantSection(resolved, ["deadlines"]).split('<details class="admissions-reading__references motion-disclosure"')[0];
  assert.match(primary, /Past-cycle reference/);
  assert.match(primary, /July 30, 2026/);
  assert.match(primary, /2026[-‑]08/);
  assert.doesNotMatch(primary, /4,806|267|USD|2027/);
  // The 2026 intake deadline (rechecked on the official page) is on the calendar as a passed date, never as the next one.
  const reference = resolved.date_records.find(record => record.fact_id === "nu-a-fact-microcredential-entry-cost-cycle" && record.event === "application");
  assert.equal(reference.calendar, undefined);
  assert.equal(deadlineFact(resolved, new Date("2026-12-01T12:00:00Z")).status, "passed");
  const row = resolved.facts.find(row => row.id === "nu-a-fact-microcredential-entry-cost-cycle");
  row.publication_status = "published";
  row.value = { application_deadline: "2027-02-01" };
  // A changed fact value alone is never read for a date: the reviewed record still supplies it.
  const unchanged = renderApplicantSection(resolved, ["deadlines"]).split('<details class="admissions-reading__references motion-disclosure"')[0];
  assert.match(unchanged, /July 30, 2026/);
  assert.doesNotMatch(unchanged, /February 1, 2027/);
  const future = renderApplicantSection({ ...resolved, date_records: resolved.date_records.map(record => record === reference ? { ...record, date: "2027-02-01" } : record) }, ["deadlines"]);
  assert.match(future, /February 1, 2027/);
  assert.doesNotMatch(future, /Past-cycle reference/);
});
