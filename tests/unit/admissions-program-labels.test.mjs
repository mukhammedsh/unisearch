import "./setup.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
import { contextDateRecords, readAdmissionsCatalog, readDateRecords, readMergedTranslationBundle, readPriceRecords, stripEditorialPayload } from "./admissions-catalog-fixture.mjs";
import { initTestI18n } from "./helpers/i18n-test-loader.mjs";
import { withServerApplicability } from "./helpers/server-applicability.mjs";

const catalog = await readAdmissionsCatalog();
const bundlesByLang = {
  eng: await readMergedTranslationBundle("eng"),
  rus: await readMergedTranslationBundle("rus"),
  kaz: await readMergedTranslationBundle("kaz"),
};
const i18n = await import("../../frontend/javascript/i18n.js");
const { setLanguage } = i18n;
const { initUniversityTranslations, translateAdmissionEntry, translateAdmissionSummary, translateFactSource } = await import("../../frontend/javascript/university-translations.js");
const { admissionsProgramLabel, admissionsRouteName, renderAdmissionsContext, renderAdmissionsValue, renderStudyOptionOverview, studyOptionEssentials } = await import("../../frontend/javascript/pages/university/admissions-render.js");
const { publishedTuitionQuotes, renderApplicantSection: renderSection } = await import("../../frontend/javascript/pages/university/admissions-presentation.js");
const { createDeadlineIcs } = await import("../../frontend/javascript/pages/university/deadline-calendar.js");
const { getReviewedDeadlineEvents: reviewedDeadlineEvents } = await import("../../frontend/javascript/pages/university/reviewed-dates.js");
const dateRecordsByInstitution = Object.fromEntries(await Promise.all(["imperial-college-london-uk", "mit-usa-cambridge"]
  .map(async id => [id, await readDateRecords(id)])));
/**
 * The resolved context with the date records the admissions-context response would carry for it.
 * @param {string} institutionId
 * @param {object} resolved
 * @returns {object}
 */
// Reading sections and the calendar read facts the server has already matched to the selection.
const renderApplicantSection = (resolved, ...rest) => renderSection(withServerApplicability(resolved), ...rest);
const getReviewedDeadlineEvents = resolved => reviewedDeadlineEvents(withServerApplicability(resolved));
const withDateRecords = (institutionId, resolved) => ({ ...resolved, date_records: contextDateRecords(dateRecordsByInstitution[institutionId], resolved) });
const { admissionDeadlineTitle } = await import("../../frontend/javascript/pages/university/admissions-render.js");
await initTestI18n(i18n, {
  namespaces: ["common", "university", "compare"],
  fallbackFetch: async (url) => {
    if (String(url).includes("/universities/translations?")) {
      const language = new URL(url, "https://example.test").searchParams.get("lang");
      return { ok: true, json: async () => ({ lang: language, data: bundlesByLang[language] }) };
    }
    return { ok: false, status: 404, text: async () => "", json: async () => ({}) };
  },
});

test("MIT titles explain catalog codes separately from localized program names", async () => {
  const option = catalog.institutions[0].study_options.find(option => option.id === "mit-course-6-3-bachelor");
  for (const [language, title] of [["eng", "Computer Science and Engineering"], ["rus", "Компьютерные науки и инженерия"], ["kaz", "Информатика және инженерия"]]) {
    setLanguage(language, { emit: false });
    await initUniversityTranslations();
    assert.deepEqual(admissionsProgramLabel(option), { title, officialTitle: option.title, courseCode: "6-3" });
  }
  assert.equal(option.title, "Computer Science and Engineering (Course 6-3)");
});

test("every reviewed program has a Russian and Kazakh title while retaining its official name and award", async () => {
  for (const language of ["rus", "kaz"]) {
    setLanguage(language, { emit: false });
    await initUniversityTranslations();
    for (const institution of catalog.institutions) for (const option of institution.study_options) {
      const before = structuredClone(option);
      const label = admissionsProgramLabel(option);
      assert.match(label.title, /[\u0400-\u04ff]/u, `${language}: ${option.title}`);
      assert.equal(label.officialTitle, option.title);
      assert.deepEqual(option, before);
    }
  }
});

test("NU application routes have localized UI labels without changing their published titles", () => {
  const nu = catalog.institutions.find(row => row.institution.id === "nazarbayev-university-kaz-astana");
  for (const language of ["rus", "kaz"]) {
    setLanguage(language, { emit: false });
    for (const route of nu.application_routes) {
      const before = structuredClone(route);
      assert.match(admissionsRouteName(route, { presentation: "simple" }), /[\u0400-\u04ff]/u, `${language}: ${route.id}`);
      assert.equal(admissionsRouteName(route), route.title || route.target || route.classification || route.destination);
      assert.deepEqual(route, before);
    }
  }
  setLanguage("eng", { emit: false });
});

test("NU program overviews have Kazakh translations in the university translation pack", async () => {
  const nu = catalog.institutions.find(row => row.institution.id === "nazarbayev-university-kaz-astana");
  const kazPack = bundlesByLang.kaz;
  setLanguage("kaz", { emit: false });
  await initUniversityTranslations();
  const entries = nu.study_options.flatMap(option => option.evidence_profiles
    .filter(profile => profile.attributes.description?.text)
    .map((profile, idx) => [`${option.id}#/overviews/${idx}/text`, profile.attributes.description.text]));
  entries.push(["nu-a-fact-nursing-study#/value/content", nu.facts.find(row => row.id === "nu-a-fact-nursing-study").value.content]);
  assert.equal(entries.length, 94);
  for (const [addr] of entries) {
    const translation = translateAdmissionEntry(addr);
    assert.match(translation, /[әғқңөұүһі]/iu, addr);
    assert.equal(kazPack.admissions_entries[addr], translation);
  }
  const option = nu.study_options.find(row => row.title === "NU Foundation Year Program");
  const source = option.evidence_profiles[0].attributes.description.text;
  const html = renderStudyOptionOverview({ selected_option: { ...option, overviews: [{ text: source }] }, facts: [], fact_groups: {} });
  assert.ok(html.includes(translateAdmissionEntry(`${option.id}#/overviews/0/text`)));
  assert.doesNotMatch(html, /lang="en"/);
});

test("NU source gaps and official next steps have Kazakh translations", async () => {
  const nu = catalog.institutions.find(row => row.institution.id === "nazarbayev-university-kaz-astana");
  const kazPack = bundlesByLang.kaz;
  setLanguage("kaz", { emit: false });
  await initUniversityTranslations();
  assert.equal(nu.unknowns.length, 29);
  for (const row of stripEditorialPayload(nu.unknowns)) for (const field of ["reason", "official_next_step"]) {
    if (!row[field]) continue;
    const addr = `${row.id}#/${field}`;
    const translated = translateAdmissionEntry(addr);
    assert.match(translated, /[әғқңөұүһі]/iu, addr);
    assert.equal(kazPack.admissions_entries[addr], translated);
  }
  const gap = nu.unknowns.find(row => row.id === "nu-a-gap-nuzyp-activity");
  const html = renderAdmissionsContext({ selected_option: { id: "nu-a-study-nuzyp" }, facts: [], fact_groups: {}, unknowns: [gap], sources: nu.sources }, { domains: [], includeAssessment: false, programOnly: true });
  assert.ok(html.includes(translateAdmissionEntry(`${gap.id}#/reason`)));
  assert.ok(html.includes(translateAdmissionEntry(`${gap.id}#/official_next_step`)));
});

test("Kazakh residency requirements preserve separate language and conditional rules", async () => {
  const nu = catalog.institutions.find(row => row.institution.id === "nazarbayev-university-kaz-astana");
  const fact = nu.facts.find(row => row.id === "nu-c-residency-conditional");
  setLanguage("kaz", { emit: false });
  await initUniversityTranslations();
  const html = renderAdmissionsValue(fact.value, {}, `${fact.id}#/value`);
  assert.match(html, /IFOM BSE немесе USMLE Step 1/);
  assert.match(html, /босату берілмесе, ағылшын тілі тесті/);
  assert.match(translateAdmissionEntry("nu-c-program-review-residency-in-anatomic-pathology#/value/ielts_rule"), /әр бөлімнен кемінде 5,5/);
  assert.match(translateAdmissionEntry("nu-c-program-review-residency-in-general-surgery#/value/ielts_rule"), /біреуден артық емес/);
  const details = renderAdmissionsValue({ specialty_extra_admission_criteria: "Not stated", source_year: "2025/26" });
  assert.match(details, /Мамандық бойынша қосымша қабылдау талаптары/);
  assert.match(details, /Дереккөз жылы/);
  assert.match(details, /2025\/26/);
});

test("Kazakh Finance admission keeps ALEKS exemption and committee discretion", async () => {
  const nu = catalog.institutions.find(row => row.institution.id === "nazarbayev-university-kaz-astana");
  const row = nu.facts.find(fact => fact.id === "nu-b-finance-requirements");
  setLanguage("kaz", { emit: false });
  await initUniversityTranslations();
  const html = renderAdmissionsValue(row.value, {}, `${row.id}#/value`);
  assert.match(html, /GRE\/GMAT нәтижесін ұсыну ALEKS-тен босатады/);
  assert.match(html, /Комиссия сандық тест нәтижелерін бәрібір сұрауы мүмкін/);
  assert.match(html, /3,0\/4,0/);
});

test("Kazakh joint BBA costs keep the two campuses distinct", async () => {
  const nu = catalog.institutions.find(row => row.institution.id === "nazarbayev-university-kaz-astana");
  const row = nu.facts.find(fact => fact.id === "nu-a-fact-joint-bba-costs");
  setLanguage("kaz", { emit: false });
  await initUniversityTranslations();
  const records = await readPriceRecords("nazarbayev-university-kaz-astana");
  const campuses = publishedTuitionQuotes(row, "nu-a-study-bachelor-of-business-administration-in-eurasian-business-joint-degree-with-hkust", records).map(quote => quote.campus);
  assert.ok(campuses.includes("Назарбаев университеті"));
  assert.ok(campuses.includes("HKUST"));
  assert.ok(campuses.includes("Назарбаев университеті және HKUST"));
  const mba = nu.facts.find(fact => fact.id === "nu-b-mba-tuition");
  const quotes = publishedTuitionQuotes(mba, "nu-b-study-master-of-business-administration", records);
  assert.deepEqual(quotes.map(quote => quote.feeStatus), ["Жеке төлеуші", "Компания төлеуші"]);
  assert.deepEqual(quotes.map(quote => quote.amounts[0]), ["$13,000 толық бағдарлама үшін", "$16,000 толық бағдарлама үшін"]);
});

test("NU long fact text has source-bound Kazakh translations", async () => {
  const nu = catalog.institutions.find(row => row.institution.id === "nazarbayev-university-kaz-astana");
  const kazPack = bundlesByLang.kaz;
  setLanguage("kaz", { emit: false });
  await initUniversityTranslations();
  const entries = new Map();
  const esc = s => String(s).replace(/~/g, "~0").replace(/\//g, "~1");
  function collect(value, addr) {
    if (typeof value === "string" && value.length > 35 && /[A-Za-z]{4}/.test(value)
      && !/^(?:https?:|nu-)/.test(value) && value !== "source_conflict_requires_confirmation") entries.set(addr, value);
    else if (Array.isArray(value)) value.forEach((item, idx) => collect(item, `${addr}/${idx}`));
    else if (value && typeof value === "object") for (const [key, entry] of Object.entries(value)) {
      if (!["id", "option_ids", "route_ids", "source_ids"].includes(key)) collect(entry, `${addr}/${esc(key)}`);
    }
  }
  for (const row of stripEditorialPayload(nu.facts)) for (const key of ["value", "conditions", "exceptions", "conditions_and_exceptions"]) collect(row[key], `${row.id}#/${key}`);
  assert.ok(entries.size > 600);
  for (const [addr] of entries) {
    const translated = translateAdmissionEntry(addr);
    assert.ok(translated, addr);
    assert.equal(kazPack.admissions_entries[addr], translated, addr);
  }
});

test("NU source titles and structured field labels are readable in Kazakh", async () => {
  const nu = catalog.institutions.find(row => row.institution.id === "nazarbayev-university-kaz-astana");
  setLanguage("kaz", { emit: false });
  await initUniversityTranslations();
  for (const source of nu.sources) assert.match(translateFactSource(source.title, source.title, { sourceId: source.id }), /[а-яәғқңөұүһі]/iu, source.title);
  const names = new Set(["IELTS Academic", "ECTS", "TOEFL", "GRE General Test", "CGPA", "GPA", "GRE/GMAT", "KZT", "ACT", "NUFYP", "NUET", "A-level/NIS", "IELTS WRITING", "IELTS READING", "IELTS LISTENING", "IELTS SPEAKING", "MCAT", "SAT/ACT", "SAT/AP", "ACT/AP", "SAT", "Digital SAT", "ALEKS", "Abay", "TOEFL iBT 0–120", "SCAI", "SSH", "SOE", "PhD", "NAT", "NUZYP", "HKUST", "TOEFL iBT", "toefl ibT", "GMAT (10th Edition, 200–800)", "MAR", "CBT", "PBT", "URL"]);
  for (const row of nu.facts) for (const value of [row.value, row.conditions, row.exceptions, row.conditions_and_exceptions, row.scope.additional_dimensions]) {
    const html = renderAdmissionsValue(value);
    for (const [, title] of html.matchAll(/<dt>(.*?)<\/dt>/g)) {
      if (/[a-z]{3,}/i.test(title) && !/[а-яәғқңөұүһі]/iu.test(title)) assert.ok(names.has(title), `${row.id}: ${title}`);
    }
  }
});

test("NU program format, language and campus values render in Kazakh", async () => {
  const nu = catalog.institutions.find(row => row.institution.id === "nazarbayev-university-kaz-astana");
  setLanguage("kaz", { emit: false });
  await initUniversityTranslations();
  for (const option of nu.study_options) {
    const essentials = studyOptionEssentials({ selected_option: { ...option, format: option.attributes.format }, facts: [], fact_groups: {} });
    for (const [key, value] of essentials) assert.doesNotMatch(value, /\b(?:full[ -]time|on[ -]campus|semester|research|hybrid|english|russian|current page)\b/i, `${option.id}: ${key}`);
  }
  const nursing = nu.study_options.find(row => row.title === "Bachelor in Nursing");
  const values = new Map(studyOptionEssentials({ selected_option: { ...nursing, format: nursing.attributes.format }, facts: [], fact_groups: {} }));
  assert.match(values.get("language"), /ағылшын.*орыс/i);
});

test("accepted program application explanations have Russian summaries while source records stay unchanged", async () => {
  setLanguage("rus", { emit: false });
  await initUniversityTranslations();
  const acceptedIds = new Set(["mit-usa-cambridge", "imperial-college-london-uk", "stanford-university-usa-ca"]);
  for (const institution of catalog.institutions.filter(row => acceptedIds.has(row.institution.id))) {
    const entries = institution.study_options.flatMap(option => [
      option.attributes?.application?.reason ? [`${option.id}#/application/reason`, option.attributes.application.reason] : null,
      option.attributes?.application_relationship ? [`${option.id}#/application_relationship`, option.attributes.application_relationship] : null,
      option.application_relationship ? [`${option.id}#/application_relationship`, option.application_relationship] : null,
    ].filter(Boolean));
    for (const [addr, source] of entries) {
      const translation = translateAdmissionEntry(addr);
      assert.match(translation, /[\u0400-\u04ff]/u, `${institution.institution.id}: ${addr}: ${source}`);
    }
  }
});

test("award suffixes, distinct subjects and named routes stay visible", () => {
  setLanguage("eng", { emit: false });
  assert.equal(admissionsProgramLabel({ title: "Computer Science (PhD)", awards: ["PHD"] }).title, "Computer Science (PhD)");
  assert.equal(admissionsProgramLabel({ title: "Computing (Software Engineering)", awards: ["MEng"] }).title, "Computing (Software Engineering)");
  assert.equal(admissionsProgramLabel({ title: "Master of Business Administration (Full-Time MBA)", awards: ["MBA"] }).title, "Master of Business Administration (Full-Time MBA)");
  assert.equal(admissionsProgramLabel({ id: "other-institution", title: "Example (Course 6-3)", awards: [] }).courseCode, "");
});

test("program essentials use existing localized value formatters and keep official prose", async () => {
  const resolved = { selected_option: { id: "cs", format: { mode: "On-campus", language: ["English"] } },
    fact_groups: { study: ["overview"] }, facts: [{ id: "overview", publication_status: "published", review_status: "verified",
      normalized_status: { publication: "published", review: "verified" }, scope: { option_ids: ["cs"] }, value: { duration: "4 years", description: "Official description stays available." } }] };
  const before = structuredClone(resolved);
  for (const [language, expected] of [["eng", ["4 years", "On-campus", "English"]], ["rus", ["4 года", "Очно (кампус)", "Английский"]], ["kaz", ["4 жыл", "Кампуста", "Ағылшын"]]]) {
    setLanguage(language, { emit: false });
    await initUniversityTranslations();
    const html = renderStudyOptionOverview(resolved);
    for (const value of expected) assert.ok(html.includes(value), `${language}: ${value}`);
    assert.ok(html.includes(resolved.facts[0].value.description));
  }
  assert.deepEqual(resolved, before);
});

test("all available MIT overview descriptions have complete Russian and Kazakh translations", async () => {
  const mit = catalog.institutions[0];
  const addrs = [];
  for (const option of mit.study_options) {
    const rows = mit.facts.filter(row => row.publication_status === "published" && /verified|reviewed|rechecked|carried_forward/.test(row.review_status) && row.scope.option_ids.includes(option.id) && !row.scope.route_ids.length);
    for (const row of rows) {
      const key = ["description", "course_page_programme_summary", "A3i6E", ...(row.topic === "study_content" ? ["source_content"] : [])]
        .find(k => typeof row.value?.[k] === "string" && row.value[k].trim());
      if (key) { addrs.push(`${row.id}#/value/${key}`); break; }
    }
  }
  assert.ok(addrs.length > 150);
  for (const language of ["rus", "kaz"]) {
    setLanguage(language, { emit: false });
    await initUniversityTranslations();
    for (const addr of addrs) assert.match(translateAdmissionEntry(addr), /[\u0400-\u04ff]/u, `${language}: ${addr}`);
  }
});

test("Stanford collected study overviews have source-bound summaries and honest missing states", async () => {
  const stanford = catalog.institutions.find(row => row.institution.id === "stanford-university-usa-ca");
  const descAddrs = [];
  const descriptions = new Set();
  let covered = 0;
  for (const option of stanford.study_options) {
    const facts = stanford.facts.filter(row => row.publication_status === "published" && row.scope.option_ids.includes(option.id) && !row.scope.route_ids.length);
    for (const row of facts) {
      const key = ["description", "course_page_programme_summary", "A3i6E", ...(row.topic === "study_content" ? ["source_content"] : [])]
        .find(k => typeof row.value?.[k] === "string" && row.value[k].trim());
      if (key) {
        descAddrs.push(`${row.id}#/value/${key}`);
        descriptions.add(row.value[key]);
        covered += 1;
        break;
      }
    }
  }
  assert.equal(covered, 151);
  assert.equal(descriptions.size, 149);
  const kazPack = bundlesByLang.kaz;
  for (const language of ["eng", "rus", "kaz"]) {
    setLanguage(language, { emit: false });
    await initUniversityTranslations();
    for (const addr of descAddrs) {
      const summary = translateAdmissionSummary(addr, { section: "study" });
      assert.ok(summary, `${language}: ${addr}`);
      if (language !== "eng") assert.match(summary, /[\u0400-\u04ff]/u);
      if (language === "kaz") assert.equal(kazPack.admissions_summaries[addr].study, summary);
    }
    const option = stanford.study_options.find(row => row.id === "stanford-option-cs-ms");
    const row = stanford.facts.find(row => row.id === "engineering-doerr-evidence:recheck-cs-ms-degree-completion-context");
    const html = renderStudyOptionOverview({ selected_option: option, facts: [row], fact_groups: { study: [row.id] } });
    assert.doesNotMatch(html, /data-program-original/);
    assert.match(html, /data-award-explanation/);
    if (language === "eng") assert.ok(html.includes("does not lead to the PhD"));
    assert.match(renderStudyOptionOverview({ selected_option: option, facts: [], fact_groups: {} }), /data-program-overview-missing/);
    assert.equal(translateAdmissionSummary("Changed overview", { section: "study" }), "");
  }
});

test("Stanford summaries retain international aid consequences, route-specific dates and source conflicts", async () => {
  const stanford = catalog.institutions.find(row => row.institution.id === "stanford-university-usa-ca");
  for (const language of ["eng", "rus", "kaz"]) {
    setLanguage(language, { emit: false });
    await initUniversityTranslations();
    for (const suffix of ["stanford-ug-international-financial-aid-admission", "cs-phd-funding", "gsb_mba_aid_process", "med_md_aid"]) {
      const row = stanford.facts.find(row => row.id.split(":").at(-1) === suffix);
      assert.ok(translateAdmissionSummary(row.id, { section: "funding" }));
    }
    const english = stanford.facts.find(row => row.id.endsWith(":cs-ms-tests-and-english-policy"));
    const entry = stanford.facts.find(row => row.id.endsWith(":cs-ms-entry-and-hcp"));
    const html = renderApplicantSection({ selected_option: { id: "stanford-option-cs-ms", levels: ["masters"] }, facts: [english, entry], fact_groups: { requirements: [english.id, entry.id] }, sources: stanford.sources }, ["requirements", "application"]);
    assert.doesNotMatch(html, /data-summary-conflict/);
    assert.match(html, /GRE/);
    assert.match(html, /10/);
    assert.match(html, /PhD/);
    assert.ok(html.includes(stanford.sources.find(source => source.id === english.source_ids[0]).url));
    for (const suffix of ["stanford-transfer-fee", "stanford-ug-firstyear-domestic-aid-2027-28", "stanford-ug-transfer-domestic-aid-2027-28"]) {
      const row = stanford.facts.find(row => row.id.split(":").at(-1) === suffix);
      const section = suffix === "stanford-transfer-fee" ? "costs" : "funding";
      const summary = translateAdmissionSummary(row.id, { section });
      assert.ok(summary, `${language}: ${suffix}`);
      assert.match(summary, suffix === "stanford-transfer-fee" ? /100/ : /2025/);
      if (language !== "eng") assert.match(summary, /[\u0400-\u04ff]/u);
    }
  }
});

test("accepted profile overviews extend Stanford reading without displaying catalog flags as descriptions", async () => {
  const stanford = catalog.institutions.find(row => row.institution.id === "stanford-university-usa-ca");
  for (const language of ["eng", "rus", "kaz"]) {
    setLanguage(language, { emit: false });
    await initUniversityTranslations();
    let coverage = 0;
    for (const original of stanford.study_options) {
      const overviews = original.evidence_profiles.flatMap(profile => {
        const description = profile.attributes.description;
        const text = typeof description === "object" && description ? description.text : description;
        return text ? [{ text, source_ids: profile.source_ids }] : [];
      });
      const option = { ...original, overviews };
      const facts = stanford.facts.filter(row => row.scope.option_ids.includes(option.id) && !row.scope.route_ids.length && row.topic.includes("study"));
      const html = renderStudyOptionOverview({ selected_option: option, facts, fact_groups: { study: facts.map(row => row.id) }, sources: stanford.sources });
      if (!html.includes("data-program-overview-missing")) coverage += 1;
      assert.doesNotMatch(html, /Bulletin flags:|externalAdmissions=True|programCurrentPhdOnly/);
    }
    assert.equal(coverage, stanford.study_options.length, language);
    const mba = stanford.study_options.find(row => row.id === "stanford-option-gsb-mba");
    const profile = mba.evidence_profiles[0];
    const html = renderStudyOptionOverview({ selected_option: { ...mba, overviews: [{ text: profile.attributes.description, source_ids: profile.source_ids }] }, facts: [], fact_groups: {}, sources: stanford.sources });
    assert.match(html, /data-program-overview-sources/);
    assert.doesNotMatch(html, /data-program-original/);
    const links = Array.from(html.matchAll(/\bhref="([^"]+)"/g), ([, href]) => new URL(href, "https://example.test"));
    assert.ok(links.some(url => url.hostname === "www.gsb.stanford.edu"));
    if (language === "eng") assert.ok(html.includes("Two-year, full-time MBA"));
  }
});

test("all sixteen completed Stanford overviews retain their exact official source and translations", async () => {
  const stanford = catalog.institutions.find(row => row.institution.id === "stanford-university-usa-ca");
  const completed = stanford.study_options.filter(option => option.evidence_profiles.some(profile => profile.attributes.catalog_access_description));
  assert.equal(completed.length, 16);
  const kazPack = bundlesByLang.kaz;
  for (const language of ["eng", "rus", "kaz"]) {
    setLanguage(language, { emit: false });
    await initUniversityTranslations();
    for (const original of completed) {
      const profileIndex = original.evidence_profiles.findIndex(profile => profile.attributes.catalog_access_description);
      const profile = original.evidence_profiles[profileIndex];
      assert.ok(profile.attributes.description.text, original.id);
      const addr = `${original.id}#/overviews/${profileIndex}/text`;
      const source = stanford.sources.find(source => profile.source_ids.includes(source.id) && source.checked_at === "2026-10-19" && source.url.startsWith("https://bulletin.stanford.edu/programs/"));
      assert.ok(source, original.id);
      assert.equal(decodeURIComponent(source.url).split("/").at(-1), original.catalog_code || original.attributes.catalog_code);
      const summary = translateAdmissionSummary(addr, { section: "study" });
      assert.ok(summary, `${language}: ${original.id}`);
      if (language !== "eng") assert.match(summary, /[\u0400-\u04ff]/u);
      if (language === "kaz") assert.equal(kazPack.admissions_summaries[addr].study, summary);
      const overviews = original.evidence_profiles.map(p => ({ text: p.attributes.description?.text || p.attributes.description || "", source_ids: p.source_ids }));
      const html = renderStudyOptionOverview({ selected_option: { ...original, overviews }, facts: [], fact_groups: {}, sources: stanford.sources });
      assert.match(html, /data-program-overview-sources/);
      assert.match(html, /source_and_date|Source and date|Источник и дата|Дереккөз және күні/);
      assert.doesNotMatch(html, /data-program-original/);
      assert.doesNotMatch(html, /data-program-overview-missing|Bulletin flags|externalAdmissions/);
      assert.ok(html.includes(source.url));
    }
    const structural = completed.find(option => option.id === "stanford-option-sbio-phd");
    const sIdx = structural.evidence_profiles.findIndex(profile => profile.attributes.catalog_access_description);
    const profile = structural.evidence_profiles[sIdx];
    const summary = translateAdmissionSummary(`${structural.id}#/overviews/${sIdx}/text`, { section: "study" });
    assert.match(summary, /2026/);
    assert.match(summary, /23:59:59|11:59:59/);
    assert.match(summary, /GRE/);
    assert.match(profile.attributes.description.text, /December 15/);
    assert.match(profile.attributes.description.text, /GRE general score is optional/);
  }
});

test("every available Imperial overview is translated in Russian and Kazakh packs", async () => {
  const imperial = catalog.institutions.find(row => row.institution.id === "imperial-college-london-uk");
  const kazPack = bundlesByLang.kaz;
  const rows = imperial.facts.filter(row => row.value?.course_page_programme_summary);
  assert.ok(rows.length >= 168);
  for (const language of ["rus", "kaz"]) {
    setLanguage(language, { emit: false });
    await initUniversityTranslations();
    for (const row of rows) {
      const addr = `${row.id}#/value/course_page_programme_summary`;
      assert.match(translateAdmissionEntry(addr), /[\u0400-\u04ff]/u, `${language}: ${addr}`);
      if (language === "kaz") assert.equal(kazPack.admissions_entries[addr], translateAdmissionEntry(addr));
    }
  }
});

test("every Imperial option has a source-bound study overview in all three languages", async () => {
  const imperial = catalog.institutions.find(row => row.institution.id === "imperial-college-london-uk");
  assert.equal(imperial.study_options.length, 360);
  for (const language of ["eng", "rus", "kaz"]) {
    setLanguage(language, { emit: false });
    await initUniversityTranslations();
    for (const option of imperial.study_options) {
      const facts = imperial.facts.filter(row => row.scope.option_ids.includes(option.id));
      const resolved = { selected_option: option, facts, sources: imperial.sources,
        fact_groups: { study: facts.map(row => row.id) } };
      const html = renderStudyOptionOverview(resolved);
      assert.doesNotMatch(html, /data-program-overview-missing/, `${language}: ${option.id}`);
      const description = html.match(/<p class="program-card__description"><span[^>]*>([^<]+)<\/span>/)?.[1];
      assert.ok(description, `${language}: ${option.id}`);
      if (language !== "eng") {
        assert.match(description, /[\u0400-\u04ff]/u, `${language}: ${option.id}`);
        assert.doesNotMatch(description, /перевод.*не.*готов|аудармасы.*дайын емес/i, `${language}: ${option.id}`);
      }
    }
  }
});

test("structured Imperial curricula retain source links and option scope", async () => {
  const imperial = catalog.institutions.find(row => row.institution.id === "imperial-college-london-uk");
  const option = imperial.study_options.find(row => row.id === "imperial-option-full-time-mba");
  const facts = imperial.facts.filter(row => row.scope.option_ids.includes(option.id));
  const resolved = { selected_option: option, facts, sources: imperial.sources, fact_groups: { study: facts.map(row => row.id) } };
  const before = structuredClone(resolved);
  for (const language of ["eng", "rus", "kaz"]) {
    setLanguage(language, { emit: false });
    await initUniversityTranslations();
    const html = renderStudyOptionOverview(resolved);
    assert.match(html, /data-program-overview-sources/);
    assert.doesNotMatch(html, /data-program-original|Business Analytics/);
    const links = Array.from(html.matchAll(/\bhref="([^"]+)"/g), ([, href]) => new URL(href, "https://example.test"));
    assert.ok(links.some(url => url.hostname === "www.imperial.ac.uk"));
    assert.doesNotMatch(html, /&quot;study_periods_pathways_and_components&quot;/);
    assert.doesNotMatch(html, /Selector mode|Study periods pathways and components|Section label/);
    assert.match(html, /12 (?:months|месяцев|ай)/, `${language}: duration from the published key facts`);
    if (language !== "eng") assert.doesNotMatch(html.split("<details")[0], /Core modules|Pre-study modules/);
    const mismatched = { ...resolved, facts: facts.map(row => ({ ...row, applicability: { status: "mismatched" } })) };
    assert.match(renderStudyOptionOverview(mismatched), /data-program-overview-missing/);
    assert.match(renderStudyOptionOverview({ ...resolved, selected_option: { id: "unrelated" } }), /data-program-overview-missing/);
  }
  assert.deepEqual(resolved, before);
});

test("Imperial summaries keep course requirements, costs, dates and aid tied to their original evidence", async () => {
  const imperial = catalog.institutions.find(row => row.institution.id === "imperial-college-london-uk");
  const ids = ["imperial-computing-meng-admission", "imperial-computing-meng-course-profile", "imperial-ucas-process", "imperial-ucas-2027-window", "imperial-london-living-2026", "imperial-bursary-conditions", "imperial-inspires-2027-contract"];
  const facts = imperial.facts.filter(row => ids.includes(row.id));
  const resolved = withDateRecords("imperial-college-london-uk", { selected_option: imperial.study_options.find(row => row.id === "imperial-option-computing-meng"),
    selected_route: imperial.application_routes.find(row => row.id === "procedure-computing-meng"), facts, sources: imperial.sources,
    fact_groups: { requirements: [ids[0]], application: [ids[2]], deadlines: [ids[3]], costs: [ids[1], ids[4]], funding: ids.slice(5) } });
  for (const language of ["eng", "rus", "kaz"]) {
    setLanguage(language, { emit: false });
    await initUniversityTranslations();
    const entry = renderApplicantSection(resolved, ["requirements", "application"]);
    assert.match(entry, /data-source-summary="requirements"/);
    assert.match(entry, /41/);
    assert.match(entry, /TMUA/);
    assert.match(entry, /I50/);
    const overview = renderStudyOptionOverview({ ...resolved, fact_groups: { study: [ids[1]] } });
    if (language !== "eng") assert.doesNotMatch(overview, />Full-time<|>October 2027<|>Department of Computing</);
    const finance = renderApplicantSection(resolved, ["costs", "funding"]);
    assert.match(finance, /data-course-tuition/);
    assert.match(finance, /47,800/);
    assert.match(finance, /data-living-reference/);
    assert.doesNotMatch(finance, /admissions-reading__total/);
    assert.match(finance, /data-source-summary="funding"/);
    const dates = renderApplicantSection(resolved, ["deadlines"]);
    assert.match(dates, /data-ucas-dates/);
    assert.match(dates, /2027/);
    assert.match(dates, /TMUA/);
    const admission = facts.find(row => row.id === ids[0]);
    assert.ok(translateAdmissionSummary(`${admission.id}#/value/course_specific_test_blocks/0`, { section: "requirements" }));
    assert.equal(translateAdmissionSummary("Changed official evidence", { section: "requirements" }), "");
  }
});

test("Computing PhD reading does not borrow MSc rounds and keeps yearless funding suggestions yearless", async () => {
  const imperial = catalog.institutions.find(row => row.institution.id === "imperial-college-london-uk");
  const ids = ["imperial-computing-phd-admission", "imperial-computing-funding-exceptions", "imperial-president-phd-funding"];
  const facts = imperial.facts.filter(row => ids.includes(row.id));
  const resolved = withDateRecords("imperial-college-london-uk", { selected_option: imperial.study_options.find(row => row.id === "imperial-computing-phd"),
    selected_route: imperial.application_routes.find(row => row.id === "procedure-computing-phd"), facts, sources: imperial.sources,
    fact_groups: { requirements: [ids[0]], application: [ids[0]], deadlines: [], funding: ids.slice(1) } });
  for (const language of ["eng", "rus", "kaz"]) {
    setLanguage(language, { emit: false });
    await initUniversityTranslations();
    const dates = renderApplicantSection(resolved, ["deadlines"]);
    assert.match(dates, /data-source-summary="deadlines"/);
    assert.match(dates, /2026/);
    assert.doesNotMatch(dates, /23:59|6 January|6 января|6 қаңтар/);
    const finance = renderApplicantSection(resolved, ["costs", "funding"]);
    assert.match(finance, /data-scholarship-rounds/);
    assert.match(finance, /2027/);
    assert.match(finance, /i?360|27,036|27 036/);
    const undergraduate = renderApplicantSection(withDateRecords("imperial-college-london-uk", { ...resolved, selected_option: { id: "undergraduate", levels: ["undergraduate"] } }), ["costs", "funding"]);
    assert.doesNotMatch(undergraduate, /data-scholarship-rounds|data-source-summary="funding"/);
  }
});

test("MIT aid documents are readable without disclosures and keep first-year and transfer dates separate", async () => {
  const mit = catalog.institutions[0];
  const facts = mit.facts.filter(row => ["undergraduate-aid-process-and-renewal", "undergraduate-aid-category-and-documents"].includes(row.id));
  for (const language of ["rus", "kaz"]) {
    setLanguage(language, { emit: false });
    await initUniversityTranslations();
    for (const route of ["mit-first-year", "mit-transfer", "mit_eecs_doctoral_admissions"]) {
      const resolved = withDateRecords("mit-usa-cambridge", { selected_option: mit.study_options[0], selected_route: { id: route }, facts, sources: mit.sources, unknowns: [],
        fact_groups: { funding: facts.map(row => row.id) } });
      const html = renderApplicantSection(resolved, ["costs", "funding"]);
      const highlights = html.split('<details class="admissions-reading__references motion-disclosure"')[0];
      if (route === "mit_eecs_doctoral_admissions") { assert.doesNotMatch(highlights, /data-aid-summary/); continue; }
      for (const value of ["data-aid-summary", "CSS Profile", "3514", "IDOC"]) assert.ok(highlights.includes(value), `${language} ${route}: ${value}`);
      assert.doesNotMatch(highlights, /FAFSA|data-aid-fafsa/);
      assert.doesNotMatch(highlights, /Current published policy|Need-based Aid/);
      if (route === "mit-transfer") assert.doesNotMatch(highlights, /Early Action|Regular Action/);
      else assert.match(highlights, /Early Action/);
    }
  }
});

test("every MIT study option has a translated source-bound overview, including intermediate awards", async () => {
  const mit = catalog.institutions.find(row => row.institution.id === "mit-usa-cambridge");
  for (const language of ["eng", "rus", "kaz"]) {
    setLanguage(language, { emit: false });
    await initUniversityTranslations();
    for (const option of mit.study_options) {
      const facts = mit.facts.filter(row => row.scope.option_ids.includes(option.id));
      const html = renderStudyOptionOverview({ selected_option: option, facts, sources: mit.sources, fact_groups: { study: facts.map(row => row.id) } });
      assert.match(html, /class="program-card__description"/, `${language}: ${option.id}`);
      assert.doesNotMatch(html, /data-program-overview-missing/, `${language}: ${option.id}`);
      if (language !== "eng") {
        const description = html.match(/<p class="program-card__description">([\s\S]*?)<\/p>/)?.[1];
        assert.match(description || "", /[А-Яа-яӘәҒғҚқҢңӨөҰұҮүҺһІі]/u, `${language}: ${option.id}`);
        assert.doesNotMatch(description || "", /перевод.*не|аудармасы.*жоқ/i, `${language}: ${option.id}`);
      }
    }
  }
});

test("MIT transfer dates and graduate summaries preserve applicant and funding boundaries in three languages", async () => {
  const mit = catalog.institutions.find(row => row.institution.id === "mit-usa-cambridge");
  for (const language of ["eng", "rus", "kaz"]) {
    setLanguage(language, { emit: false });
    await initUniversityTranslations();
    for (const [routeId, optionId] of [["mit-transfer", "mit-course-6-3-bachelor"], ["mit_bcs_meng_admissions", "mit-course-6-9p-meng"], ["mit_grad_dedp_admissions", "mit-dedp-masc"]]) {
      const route = mit.application_routes.find(row => row.id === routeId);
      const option = mit.study_options.find(row => row.id === optionId) || mit.study_options.find(row => row.route_ids.includes(routeId));
      const facts = mit.facts.filter(row => row.scope.route_ids.includes(routeId));
      const ids = facts.map(row => row.id);
      const resolved = withDateRecords("mit-usa-cambridge", { selected_option: option, selected_route: route, facts, sources: mit.sources, fact_groups: { requirements: ids, application: ids, deadlines: ids, costs: ids, funding: ids } });
      const html = renderApplicantSection(resolved, routeId === "mit-transfer" ? ["deadlines"] : ["requirements", "application"]);
      assert.match(html, routeId === "mit-transfer" ? /data-transfer-windows/ : /data-source-summary="requirements"/);
      if (routeId === "mit-transfer") {
        assert.match(html, /2026/);
        assert.match(html, /2027/);
        assert.match(html, { eng: /Only U.S. citizens|Only US citizens/, rus: /Только граждане США/, kaz: /Тек АҚШ азаматтары/ }[language]);
      } else if (routeId === "mit_bcs_meng_admissions") assert.match(html, /4[.,]25\/5/);
      else assert.match(html, /MicroMasters/);
    }
  }
});

test("CS MS summarizes its complete English policy once while retaining the central source record", async () => {
  const stanford = catalog.institutions.find(row => row.institution.id === "stanford-university-usa-ca");
  const policyId = "engineering-doerr-evidence:cs-ms-tests-and-english-policy";
  const sharedId = "engineering-doerr-evidence:english-proficiency";
  const facts = stanford.facts.filter(row => [policyId, sharedId].includes(row.id));
  const resolved = { selected_option: stanford.study_options.find(row => row.id === "stanford-option-cs-ms"),
    selected_route: { id: "engineering-doerr-evidence:external-graduate" }, facts, sources: stanford.sources,
    fact_groups: { requirements: facts.map(row => row.id) } };
  for (const language of ["eng", "rus", "kaz"]) {
    setLanguage(language, { emit: false });
    await initUniversityTranslations();
    const html = renderApplicantSection(resolved, ["requirements"]);
    assert.ok(html.includes(`data-summary-fact="${policyId}"`));
    assert.ok(!html.includes(`data-summary-fact="${sharedId}"`));
    assert.ok(html.includes(`data-admissions-fact="${sharedId}"`));
  }
  const unresolved = structuredClone(resolved);
  const policy = unresolved.facts.find(row => row.id === policyId);
  policy.review_status = "needs_resolution";
  policy.normalized_status = { ...policy.normalized_status, review: "needs_resolution" };
  assert.ok(renderApplicantSection(unresolved, ["requirements"]).includes(`data-summary-fact="${sharedId}"`));
});

test("all MIT application procedures have source-bound application guidance in three languages", async () => {
  const mit = catalog.institutions.find(row => row.institution.id === "mit-usa-cambridge");
  for (const language of ["eng", "rus", "kaz"]) {
    setLanguage(language, { emit: false });
    await initUniversityTranslations();
    for (const route of mit.application_routes) {
      const option = mit.study_options.find(row => row.route_ids.includes(route.id));
      assert.ok(option, route.id);
      const facts = mit.facts.filter(row => row.scope.route_ids.includes(route.id)
        || row.scope.option_ids.includes(option.id) && !row.scope.route_ids.length);
      const html = renderApplicantSection({ selected_option: option, selected_route: route, facts, sources: mit.sources,
        fact_groups: { application: facts.map(row => row.id) } }, ["application"]);
      assert.match(html, /data-source-summary="application"/, `${language}: ${route.id}`);
      assert.equal(admissionsRouteName(route), route.title);
      if (language !== "eng") assert.match(admissionsRouteName(route, { presentation: "simple" }), /[\u0400-\u04ff]/u, route.id);
    }
  }
});

test("Sloan's regular rounds stay distinct from deferred MBA Early and export the actual Eastern deadline", async () => {
  const mit = catalog.institutions.find(row => row.institution.id === "mit-usa-cambridge");
  const facts = mit.facts.filter(row => ["mit_sloan_mba_admissions-deadlines", "mba-early-2027-window-and-fee"].includes(row.id));
  const resolved = withDateRecords("mit-usa-cambridge", { selected_option: mit.study_options.find(row => row.id === "mit-sloan-mba-full-time"),
    selected_route: mit.application_routes.find(row => row.id === "mit_sloan_mba_admissions"), facts, sources: mit.sources,
    fact_groups: { deadlines: facts.map(row => row.id) } });
  const events = getReviewedDeadlineEvents(resolved);
  assert.deepEqual(events.map(event => [event.deadline, event.name]), [["2026-09-29", "Round 1"], ["2027-01-12", "Round 2"]]);
  assert.equal(events[1].time, "15:00");
  assert.equal(events[1].cycle, "2027 entry");
  assert.match(createDeadlineIcs(events[1]).replace(/\r\n /g, ""), /DTSTART:20270112T200000Z/);
  const deferred = withDateRecords("mit-usa-cambridge", { ...resolved, selected_route: mit.application_routes.find(row => row.id === "mit_sloan_mba_early_deferred") });
  const deferredEvents = getReviewedDeadlineEvents(deferred);
  assert.deepEqual(deferredEvents.map(event => [event.deadline, event.name]), [["2027-04-13", "MBA Early"]]);
  assert.equal(deferredEvents[0].time, "15:00");
  assert.match(createDeadlineIcs(deferredEvents[0]).replace(/\r\n /g, ""), /DTSTART:20270413T190000Z/);
  assert.match(deferredEvents[0].applicantCategoryLabel, /deferred/);
  // Entries added to the fact value without reviewed date records publish no dates.
  const exclusions = structuredClone(resolved);
  exclusions.facts[0].value.push(
    { date: "2027-02-01", publication_status: "unknown", program_ids: ["mit-sloan-mba-full-time"] },
    { date: "2027-02-02", publication_status: "published", program_ids: ["another-program"] },
  );
  assert.deepEqual(getReviewedDeadlineEvents(withDateRecords("mit-usa-cambridge", exclusions)).map(event => event.deadline), events.map(event => event.deadline));
  for (const language of ["eng", "rus", "kaz"]) {
    setLanguage(language, { emit: false });
    await initUniversityTranslations();
    const html = renderApplicantSection(resolved, ["deadlines"]);
    assert.match(html, /data-published-deadline-array/);
    assert.match(html, /2027/);
    assert.match(html, /15:00/);
    assert.match(admissionDeadlineTitle(deferredEvents[0]), { eng: /deferred entry/, rus: /отложенное начало/, kaz: /кейін бастау/ }[language]);
    const deferredHtml = renderApplicantSection(deferred, ["deadlines"]);
    // Regular-round records remain available as general references; the focused deferred deadlines must not show them.
    assert.doesNotMatch(deferredHtml.split("data-general-references")[0], /Round 1|Round 2/);
    assert.doesNotMatch(html, /data-summary-fact="mba-early/);
  }
});

test("dated reference deadline titles localize cycle labels by cycleId and keep year ranges formatted", async () => {
  try {
    setLanguage("rus", { emit: false });
    await initUniversityTranslations();
    const localized = admissionDeadlineTitle({
      kind: "application",
      name: "Round 1",
      cycle: "2027 entry",
      cycleId: "mit_sloan_mba_admissions-deadlines--date-1#/cycle",
      publicationStatus: "published_dated_reference",
    });
    assert.match(localized, /Ориентир прошлого цикла/);
    assert.doesNotMatch(localized, /2027 entry/);
    assert.match(localized, /2027/);

    const ranged = admissionDeadlineTitle({
      kind: "application",
      name: "grant_application",
      cycle: "2026-2027",
      cycleId: "nu-b-mpa-dates--date-1#/cycle",
      publicationStatus: "published_dated_reference",
    });
    assert.match(ranged, /Ориентир прошлого цикла, 2026–2027/);
  } finally {
    setLanguage("eng", { emit: false });
  }
});
