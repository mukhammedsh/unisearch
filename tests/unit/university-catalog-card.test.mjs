import "./setup.mjs";
import { initTestI18n } from "./helpers/i18n-test-loader.mjs";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

global.fetch = async url => ({ ok: true, text: () => readFile(new URL(`../../frontend/${String(url).split("?")[0]}`, import.meta.url), "utf8") });
const i18n = await import("../../frontend/javascript/i18n.js");
const { setLanguage } = i18n;
const { universityCardPriceInfo, renderUniversityCardCosts, buildRankSourceTooltip, reviewedCardIndicators } = await import("../../frontend/javascript/pages/universities.js");
const { renderUniversityCard } = await import("../../frontend/javascript/pages/universities/card-renderer.js");
await initTestI18n(i18n);

test("reviewed admissions cards do not reuse legacy finance or match prices", () => {
  const price = universityCardPriceInfo({
    admissions_catalog: { availability: "reviewed" },
    finance: { total_cost_year_usd: 80_000 },
    matchData: { finalPriceUSD: 70_000 },
  });

  assert.equal(price.amount, null);
  assert.equal(price.amountUSD, null);
});

test("legacy catalog cards keep their existing price resolution", () => {
  const price = universityCardPriceInfo({ finance: { total_cost_year_usd: 42_000 } });

  assert.equal(price.amount, 42_000);
  assert.equal(price.amountUSD, 42_000);
});

test("card uses the selected published reference price", () => {
  setLanguage("eng", { emit: false });
  const university = { admissions_catalog: { availability: "reviewed" }, catalog_costs: { reference: true,
    annual_total: { min: 92760, max: 92760, currency: "USD", period: "2026-2027", study_level: "undergraduate", exclusions: ["insurance"] },
    tuition: { min: 66720, max: 66720, currency: "USD", period: "2026-2027", study_level: "undergraduate" } } };
  assert.equal(universityCardPriceInfo(university).amount, 92760);
  assert.equal(universityCardPriceInfo(university).basis, "annual_total");
  assert.equal(universityCardPriceInfo(university, "tuition").amount, 66720);
  assert.equal(universityCardPriceInfo(university, "tuition").basis, "tuition");
  const tuition = renderUniversityCardCosts(university, "tuition");
  assert.match(tuition, /66,720/);
  assert.doesNotMatch(tuition, /92,760/);
  assert.match(tuition, /data-cost-basis="tuition"/);
  assert.match(tuition, /role="tooltip"/);
  assert.match(tuition, /2026[-‑–]2027/);
  const annual = renderUniversityCardCosts(university);
  assert.match(annual, /92,760/);
  assert.doesNotMatch(annual, /66,720/);
  assert.match(annual, /Insurance is additional/);
});

test("card keeps an unavailable budget separate from a published tuition range", () => {
  const university = { admissions_catalog: { availability: "reviewed" }, catalog_costs: { tuition: { min: 10050, max: 47800, currency: "GBP", fee_statuses: ["Home fee", "Overseas fee"], fee_codes: ["home", "overseas"] } } };
  assert.equal(universityCardPriceInfo(university).amount, null);
  const html = renderUniversityCardCosts(university);
  assert.match(html, /data-cost-basis="tuition"/);
  assert.match(html, /class="uni-cost-meta__label">Tuition<\/span>/);
  assert.match(html, /class="uni-price-val">≈ \$13,000 <span class="uni-price-range-end">– \$63,000<\/span><\/span>/);
  assert.match(html, /No comparable full budget/);
  assert.doesNotMatch(html, /data-cost-basis="annual_total"/);
  const price = universityCardPriceInfo(university, "tuition");
  assert.equal(price.basis, "tuition");
  assert.equal(price.amount, 10050);
  assert.equal(price.min, 10050);
  assert.equal(price.max, 47800);
  assert.ok(Number.isFinite(price.amountUSD) && price.amountUSD > 0);
});

test("verified zero remains a price while missing values do not become free", () => {
  assert.equal(universityCardPriceInfo({ catalog_costs: { tuition: { min: 0, max: 0, currency: "USD" } } }, "tuition").amount, 0);
  assert.equal(universityCardPriceInfo({ catalog_costs: { tuition: { min: null, max: null, currency: "USD" } } }, "tuition").amount, null);
  assert.match(renderUniversityCardCosts({ catalog_costs: { tuition: { min: 0, max: 0, currency: "USD" } } }, "tuition"), /\$0/);
});

test("catalog price quotes keep level, source period and unresolved fee or cycle scope visible", () => {
  setLanguage("eng", { emit: false });
  const university = { admissions_catalog: { availability: "reviewed" }, catalog_costs: {
    tuition: { min: 10050, max: 47800, currency: "GBP", period: "2026-27", levels: ["undergraduate", "masters"],
      fee_statuses: ["Overseas fee"], fee_codes: ["overseas"], cycle_status: "dated_reference", fee_status_match: "unknown", filter_match: "partial" },
  } };
  const html = renderUniversityCardCosts(university, "tuition");
  assert.match(html, /2026[-‑–]27/);
  assert.match(html, /Undergraduate, Master/);
  const context = html.match(/<span class="uni-cost-context" data-cost-context>([^<]+)<\/span>/)?.[1] || "";
  assert.equal((html.match(/data-cost-context/g) || []).length, 1);
  assert.match(context, /Undergraduate, Master&#039;s · 2026[-‑–]27 · Overseas fee · Dated reference; cycle unconfirmed · Fee category unconfirmed · Partial price match/);
  assert.doesNotMatch(html, /self-reported fee category|Only part of this published range/);
});

test("whole-program and per-credit tuition never claim to be an annual price", () => {
  setLanguage("eng", { emit: false });
  for (const [billingPeriod, expected] of [["whole_program", "for the whole program"], ["per_credit", "/ credit"]]) {
    const university = { catalog_costs: { tuition: { min: 24000, max: 24000, currency: "USD", period: "2025-26", billing_period: billingPeriod,
      annual_comparable: false, campuses: ["Astana"], source_year: "2025-26" } } };
    const html = renderUniversityCardCosts(university, "tuition");
    assert.ok(html.includes(expected), billingPeriod);
    assert.ok(html.match(/aria-label="([^"]+)"/)[1].includes(expected), billingPeriod);
    assert.match(html, /Astana/);
    assert.doesNotMatch(html, /class="uni-price-period">\/ year/);
    assert.doesNotMatch(html, /yearly price/);
  }
});

test("UniFit explains reference-only and tuition-only budget comparisons without claiming total affordability", () => {
  const university = { admissions_catalog: { availability: "reviewed" }, matchData: {
    budgetAssessment: { status: "over_budget", evidence: "dated_reference", basis: "tuition", full_budget: false },
  } };
  for (const [language, referenceText, tuitionText] of [
    ["eng", "This reference is above budget", "Tuition only"],
    ["rus", "Этот ориентир выше бюджета", "Только обучение"],
    ["kaz", "Бұл бағдар бюджеттен жоғары", "Тек оқу ақысы"],
  ]) {
    setLanguage(language, { emit: false });
    const html = renderUniversityCardCosts(university);
    assert.ok(html.includes(referenceText), language);
    assert.ok(html.includes(tuitionText), language);
  }
  university.matchData.budgetAssessment.status = "unknown_cost";
  setLanguage("eng", { emit: false });
  assert.doesNotMatch(renderUniversityCardCosts(university), /This reference is above budget/);
});

test("two currencies describe one price, with complete ranges grouped by currency", () => {
  setLanguage("eng", { emit: false });
  const originalStorage = global.localStorage;
  global.localStorage = { getItem: key => key === "unisearch_settings_cache_v1" ? JSON.stringify([
    { key: "preferred_currency", value: "USD" }, { key: "currency_display_mode", value: "both" },
  ]) : null };
  try {
    const html = renderUniversityCardCosts({ catalog_costs: { tuition: { min: 10050, max: 47800, currency: "GBP" } } }, "tuition");
    assert.equal((html.match(/data-cost-basis=/g) || []).length, 1);
    assert.match(html, /≈ \$[\d,]+ – \$[\d,]+/);
    assert.match(html, /class="uni-cost-secondary">\(£10,050 – £47,800\)/);
    assert.equal((html.match(/class="uni-cost-secondary"/g) || []).length, 1);
  } finally {
    global.localStorage = originalStorage;
  }
});

test("large converted card amounts use compact local notation without changing the source price", () => {
  const originalStorage = global.localStorage;
  global.localStorage = { getItem: key => key === "unisearch_settings_cache_v1" ? JSON.stringify([
    { key: "preferred_currency", value: "KZT" }, { key: "currency_display_mode", value: "both" },
  ]) : null };
  try {
    for (const [language, compactUnit] of [["eng", "M"], ["rus", "млн"], ["kaz", "млн"]]) {
      setLanguage(language, { emit: false });
      const html = renderUniversityCardCosts({ catalog_costs: { tuition: { min: 66720, max: 66720, currency: "USD" } } }, "tuition");
      assert.ok(html.includes(compactUnit), language);
      assert.match(html, /₸/);
      assert.match(html, /\(\$66,720\)/);
      assert.doesNotMatch(html, /30,000,000/);
      assert.doesNotMatch(html, /data-cost-original/);
    }
  } finally {
    global.localStorage = originalStorage;
  }
});

test("preferred mode keeps cards single-currency and discloses the original price in the tooltip", () => {
  const originalStorage = global.localStorage;
  global.localStorage = { getItem: key => key === "unisearch_settings_cache_v1" ? JSON.stringify([
    { key: "preferred_currency", value: "KZT" }, { key: "currency_display_mode", value: "preferred" },
  ]) : null };
  try {
    for (const [language, prefix] of [
      ["eng", "In original currency: £10,050 – £47,800"],
      ["rus", "В оригинальной валюте: £10,050 – £47,800"],
      ["kaz", "Бастапқы валютада: £10,050 – £47,800"],
    ]) {
      setLanguage(language, { emit: false });
      const html = renderUniversityCardCosts({ catalog_costs: { tuition: { min: 10050, max: 47800, currency: "GBP" } } }, "tuition");
      assert.doesNotMatch(html, /class="uni-cost-secondary"/, language);
      assert.ok(html.includes(`data-cost-original>${prefix}<`), language);
    }
    setLanguage("eng", { emit: false });
    const sameCurrency = renderUniversityCardCosts({ catalog_costs: { tuition: { min: 1900000, max: 1900000, currency: "KZT" } } }, "tuition");
    assert.doesNotMatch(sameCurrency, /data-cost-original/);
  } finally {
    global.localStorage = originalStorage;
  }
});

test("reviewed UniFit indicators describe only the saved route and measurable checks", () => {
  setLanguage("eng", { emit: false });
  const match = { finalScore: 0.2, preferenceMismatch: 0.1, selectedByUser: true,
    admissionsSelection: { option: { title: "Computer Science" }, route: { title: "First-year admission" } },
    admissionsContext: { application_route_id: "first-year", study_level: "undergraduate", intended_entry_cycle: "Fall 2027" },
    requirementsFitPercent: 50, requirementChecks: [
      { measurable: true, status: "met" }, { measurable: true, status: "unmet" },
      { measurable: false, status: "unassessed" },
    ],
    budgetAssessment: { status: "over_budget", evidence: "dated_reference", basis: "tuition" },
    costQuote: { minUSD: 40000, maxUSD: 50000 }, affordabilityGap: 0.2,
  };
  const indicators = reviewedCardIndicators(match, 30000, "Focus: 40/100.");
  assert.equal(indicators.length, 3);
  assert.doesNotMatch(indicators.map(item => item.detail).join(" "), /40\/100|UniFit penalty|affects UniFit|Assessment context|Saved selection/);
  assert.match(indicators[0].label, /50%/);
  assert.equal(indicators[0].value, "50%");
  assert.match(indicators[0].detail, /1 of 2/);
  assert.equal(indicators[0].tone, "warning");
  assert.match(indicators[0].detail, /other requirements/i);
  assert.match(indicators[1].detail, /^\$40,000 – \$50,000 a year, \$10,000 more than your budget\./);
  assert.match(indicators[1].detail, /Financial aid is not deducted/);
  assert.match(indicators[1].detail, /Tuition only: living costs are extra/);
  assert.doesNotMatch(indicators[1].detail, /affects UniFit/i);
  assert.doesNotMatch(indicators.map(item => item.label + item.detail).join(" "), /requirements met|probability|award/i);
});

test("reviewed discovery avoids claiming a missing catalog subject is not offered", () => {
  setLanguage("eng", { emit: false });
  const match = { finalScore: 0.3, preferenceMismatch: 0.3, subjectMatch: { status: "missing" },
    requirementsFitPercent: null, requirementChecks: [{ measurable: true, status: "missing" }],
    budgetAssessment: { status: "unknown_cost" } };
  const indicators = reviewedCardIndicators(match, 20000);
  assert.match(indicators[0].label, /subject was not found/i);
  assert.match(indicators[0].detail, /our catalog/i);
  assert.equal(indicators.length, 1);
  assert.doesNotMatch(indicators.map(item => item.label + item.detail).join(" "), /required exam|does not offer/i);
  assert.deepEqual(reviewedCardIndicators({}, 20000), []);
});

test("a saved program subject mismatch does not claim that the catalog lacks the subject", () => {
  setLanguage("eng", { emit: false });
  const indicators = reviewedCardIndicators({ finalScore: 0.5, selectedByUser: true,
    admissionsContext: { study_option_id: "chemistry-bs", study_level: "undergraduate" },
    admissionsSelection: { option: { id: "chemistry-bs", title: "Chemistry (BS)" } },
    subjectMatch: { status: "missing" },
  }, 20000);
  assert.equal(indicators.length, 1);
  assert.match(indicators[0].label, /Different subject selected/);
  assert.match(indicators[0].detail, /saved program differs/i);
  assert.doesNotMatch(indicators[0].label, /not found in this catalog/i);
});


test("a real zero requirements match remains visible without internal ranking scales", () => {
  setLanguage("eng", { emit: false });
  const indicators = reviewedCardIndicators({ finalScore: 0.6, preferenceMismatch: 0.9,
    requirementsFitPercent: 0, requirementChecks: [{ measurable: true, status: "unmet" }],
  }, null, "University indicator: 99/100");
  assert.equal(indicators.length, 1);
  assert.equal(indicators[0].value, "0%");
  assert.match(indicators[0].detail, /0 of 1/);
  assert.doesNotMatch(JSON.stringify(indicators), /99|ranking|preference comparison/i);
});

test("reviewed indicators name the legend meaning of each icon", () => {
  setLanguage("eng", { emit: false });
  const indicators = reviewedCardIndicators({ finalScore: 0.4, preferenceMismatch: 0.1, subjectMatch: { status: "matched" },
    requirementsFitPercent: 100, requirementChecks: [{ measurable: true, status: "met" }],
    budgetAssessment: { status: "within_budget", evidence: "applicable", basis: "annual_total" }, costQuote: { minUSD: 1, maxUSD: 2 } }, 5000);
  assert.deepEqual(indicators.map(item => item.legend).sort(), ["requirements_met", "subject_matched", "vibe", "within_budget"]);
  const below = reviewedCardIndicators({ finalScore: 0.4, requirementsFitPercent: 50,
    requirementChecks: [{ measurable: true, status: "met" }, { measurable: true, status: "unmet" }] }, null);
  assert.deepEqual(below.map(item => item.legend), ["requirements_below"]);
});

test("an over-budget reviewed card says by how much the lowest published price exceeds the budget", () => {
  setLanguage("eng", { emit: false });
  const over = reviewedCardIndicators({ finalScore: 0.4, budgetAssessment: { status: "over_budget", evidence: "applicable", basis: "annual_total" },
    costQuote: { minUSD: 40000, maxUSD: 50000 } }, 30000);
  assert.equal(over[0].legend, "over_budget");
  assert.match(over[0].detail, /^\$40,000 – \$50,000 a year, \$10,000 more than your budget\./);
});

test("reviewed cards name what to add, how many programs match and which preferences are close", () => {
  setLanguage("eng", { emit: false });
  const indicators = reviewedCardIndicators({ finalScore: 0.4, preferenceMismatch: 0.1,
    userPreferences: { practice_vs_science: 0.7, city_vs_campus: 0.9 }, factors: { practice_vs_science: 0.75, city_vs_campus: 0.3 },
    subjectMatch: { status: "matched", option_ids: ["a", "b", "c"] },
    requirementsFitPercent: null, requirementChecks: [
      { status: "missing", missingInputs: [{ exam: "SAT", needs: ["result"] }, { exam: "ACT", needs: ["result"] }] },
      { status: "unassessed" },
    ] }, 30000);
  assert.deepEqual(indicators.map(item => item.legend), ["exam_needed", "subject_matched", "vibe"]);
  assert.match(indicators[0].detail, /^To check the requirements, add to your profile: .*SAT.* or .*ACT.*\.$/);
  assert.match(indicators[1].detail, /^3 matching programs/);
  assert.equal(indicators[2].icon, "heart");
  assert.equal(indicators[2].detail, "Close to your settings: focus.");
});

test("a price that depends on fee status or study level asks to narrow scope instead of hiding the budget", () => {
  setLanguage("eng", { emit: false });
  const [check] = reviewedCardIndicators({ finalScore: 0.4,
    budgetAssessment: { status: "unknown_cost", evidence: "fee_status_unknown", basis: "tuition" },
    costQuote: { minUSD: 13000, maxUSD: 63000 } }, 30000);
  assert.equal(check.legend, "budget_check");
  assert.match(check.detail, /^\$13,000–\$63,000\/yr depending on fee status\. Set it on the university page\./);
  const [levelCheck] = reviewedCardIndicators({ finalScore: 0.4,
    budgetAssessment: { status: "unknown_cost", evidence: "scope_unknown", basis: "annual_total" },
    costQuote: { minUSD: 9600, maxUSD: 33600 } }, 30000);
  assert.equal(levelCheck.legend, "budget_check");
  assert.match(levelCheck.detail, /^\$9,600 – \$33,600\/yr depending on study level\. Pick a study level to compare\./);
  // Without a price or a fee-status/study-level reason there is still nothing to compare.
  assert.deepEqual(reviewedCardIndicators({ finalScore: 0.4, budgetAssessment: { status: "unknown_cost" } }, 30000), []);
});

test("annual total displays min-max range without profile and narrows when specified", () => {
  setLanguage("eng", { emit: false });
  const broad = {
    admissions_catalog: { availability: "reviewed" },
    catalog_costs: {
      annual_total: {
        min: 26442, max: 69342, currency: "USD", period: "",
        calculation: "tuition_plus_living_range", billing_period: "academic_year",
        living_reference: "2026 estimate",
        levels: ["undergraduate", "masters"], fee_statuses: ["Home fee", "Overseas fee"], fee_codes: ["home", "overseas"]
      }
    }
  };
  const broadHtml = renderUniversityCardCosts(broad, "annual_total");
  assert.match(broadHtml, /\$26,442 – \$69,342/);
  assert.match(broadHtml, /Tuition plus living-cost estimate, before aid/);
  assert.match(broadHtml, /Living-cost estimate: 2026/);
  assert.match(broadHtml, /Home\/Overseas category is set by the university/);
  assert.doesNotMatch(broadHtml, /aria-describedby=/);
  assert.doesNotMatch(broadHtml, /price filter/i);

  const filteredHtml = renderUniversityCardCosts(broad, "annual_total", "catalog", { priceFilterActive: true });
  assert.match(filteredHtml, /price filter/i);

  setLanguage("rus", { emit: false });
  const broadRu = renderUniversityCardCosts(broad, "annual_total");
  assert.match(broadRu, /Обучение плюс оценка проживания, до финпомощи/);
  assert.match(broadRu, /Оценка проживания на 2026 год/);
  assert.match(broadRu, /тариф Home \(местный\), тариф Overseas \(международный\)/);

  const exact = {
    admissions_catalog: { availability: "reviewed" },
    catalog_costs: {
      annual_total: {
        min: 64192, max: 64192, currency: "USD", period: "2027 entry",
        billing_period: "academic_year", levels: ["undergraduate"], fee_statuses: ["Overseas fee"], fee_codes: ["overseas"]
      }
    }
  };
  const exactRu = renderUniversityCardCosts(exact, "annual_total");
  assert.match(exactRu, /\$64,192/);
  assert.doesNotMatch(exactRu, /–/);
});

test("card price tooltip collapses broad level lists, translates resident fee tiers and hides redundant cycle/filter noise", () => {
  setLanguage("rus", { emit: false });
  const nu = {
    id: "nazarbayev-university-kaz-astana",
    admissions_catalog: { availability: "reviewed" },
    catalog_costs: {
      annual_total: {
        min: 9600, max: 33600, currency: "USD", period: "2026-2027",
        calculation: "tuition_plus_living_range", billing_period: "academic_year",
        cycle_status: "unspecified", fee_status_match: "not_required",
        levels: ["doctorate", "masters", "preparatory", "professional", "residency", "undergraduate"],
        fee_statuses: ["non-resident", "resident"], fee_codes: [],
        exclusions: ["travel"],
      },
    },
  };
  const html = renderUniversityCardCosts(nu, "annual_total");
  assert.match(html, /Все уровни/);
  assert.doesNotMatch(html, /Докторантура, Магистратура/);
  assert.match(html, /нерезидент, резидент/);
  assert.doesNotMatch(html, /non-resident|Home — местный|Home\/Overseas|Цикл не указан|Категория оплаты не подтверждена|Фильтр проверяет/);
  assert.match(html, /Проезд отдельно/);
});

test("card rank tooltip names the ranking source and check date without a redundant Official ranking type", () => {
  setLanguage("eng", { emit: false });
  const ranked = buildRankSourceTooltip({
    rank: 1,
    rank_meta: { source: "QS World University Rankings 2026", status: "official", verified_at: "2026-04-09" },
  });
  assert.match(ranked, /^QS World University Rankings 2026 · Checked: 2026[-‑–]04-09$/);
  assert.doesNotMatch(ranked, /Official ranking|Type:/i);

  const unranked = buildRankSourceTooltip({
    rank: null,
    rank_meta: { source: "QS World University Rankings 2026", status: "not_published", verified_at: "2026-04-09" },
  });
  assert.match(unranked, /^No position in QS World University Rankings 2026 · Checked: 2026[-‑–]04-09$/);

  setLanguage("rus", { emit: false });
  assert.match(
    buildRankSourceTooltip({ rank: 1, rank_meta: { source: "QS World University Rankings 2026", status: "official", verified_at: "2026-04-09" } }),
    /^QS World University Rankings 2026 · Проверено: 2026[-‑–]04-09$/,
  );
  assert.match(
    buildRankSourceTooltip({ rank: null, rank_meta: { source: "QS World University Rankings 2026", status: "not_published", verified_at: "2026-04-09" } }),
    /^Нет позиции \(QS World University Rankings 2026\) · Проверено: 2026[-‑–]04-09$/,
  );
});

test("catalog card hides global rank row when university has no published rank", () => {
  setLanguage("eng", { emit: false });
  const unrankedHtml = renderUniversityCard({
    id: "astana-medical-university-kaz-astana",
    name: "Astana Medical University",
    location: { city: "Astana", country: "Kazakhstan" },
    rank: null,
    rank_meta: { source: "QS World University Rankings 2026", status: "not_published" },
    finance: { total_cost_year_usd: 4500, currency: "KZT" },
  }, 0);
  assert.doesNotMatch(unrankedHtml, /uni-metrics|Global Rank|N\/A/);

  const rankedHtml = renderUniversityCard({
    id: "mit-usa-cambridge",
    name: "MIT",
    location: { city: "Cambridge", country: "USA" },
    rank: 1,
    rank_meta: { source: "QS World University Rankings 2026", status: "official", verified_at: "2026-04-09" },
    finance: { total_cost_year_usd: 80000, currency: "USD" },
  }, 0);
  assert.match(rankedHtml, /uni-metrics/);
  assert.match(rankedHtml, /#1/);
});

test("catalog card renders a calm icon-only placeholder when cover_available is false", () => {
  setLanguage("eng", { emit: false });
  const html = renderUniversityCard({
    id: "kimep-university-kaz-almaty",
    name: "KIMEP University",
    location: { city: "Almaty", country: "Kazakhstan" },
    cover_available: false,
    finance: { total_cost_year_usd: 8000, currency: "KZT" },
  }, 0);
  assert.doesNotMatch(html, /<img class="uni-media-img"/);
  assert.match(html, /class="uni-media-empty" aria-hidden="true"/);
  assert.match(html, /<svg/);
  assert.doesNotMatch(html, /Campus photo unavailable|photo_unavailable/);
});

test("a card tooltip marks tuition multiplied from a per-term price as a calculation", () => {
  setLanguage("eng", { emit: false });
  const university = { id: "stanford", admissions_catalog: { availability: "reviewed" }, catalog_costs: { annual_total: {
    min: 118833, max: 118833, currency: "USD", period: "2026-27", billing_period: "academic_year", calculation: "tuition_plus_living_range",
    levels: ["masters"], term_calculations: [{ tuition: 69717, per_term: 23239, terms: 3, currency: "USD" }] } } };
  assert.match(renderUniversityCardCosts(university, "annual_total"), /Tuition \$69,717 = \$23,239 × 3 terms, our calculation/);
});

test("legacy detail payloads with admission_categories do not show UniFit status badges outside UniFit sort", () => {
  setLanguage("eng", { emit: false });
  const legacyDetail = {
    id: "national-university-of-singapore-sg-singapore",
    name: "National University of Singapore",
    location: { city: "Singapore", country: "Singapore" },
    rank: 8,
    admissions_catalog: { availability: "legacy_unreviewed" },
    finance: { total_cost_year_usd: 20000, currency: "SGD" },
    admission_categories: [
      { id: "grant", is_grant: true, type: "grant", name: "ASEAN Undergraduate Scholarship" },
    ],
  };
  const nonUnifitHtml = renderUniversityCard(legacyDetail, 10000);
  assert.doesNotMatch(nonUnifitHtml, /uni-card-statuses|data-legend="aid"|data-legend="over_budget/);

  const unifitHtml = renderUniversityCard({
    ...legacyDetail,
    matchData: { aidAny: true, uiBadgeHints: { budgetAid: "aid_available" } },
  }, 50000);
  assert.match(unifitHtml, /data-legend="aid"/);
});
