import "./setup.mjs";
import { initTestI18n } from "./helpers/i18n-test-loader.mjs";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

global.fetch = async (url) => ({
  ok: true,
  text: () => readFile(new URL(`../../frontend/${String(url).split("?")[0]}`, import.meta.url), "utf8"),
});

const i18n = await import("../../frontend/javascript/i18n.js");
const { setLanguage } = i18n;
await initTestI18n(i18n);

const { buildCostBreakdown, renderCostProgressBar } = await import(
  "../../frontend/javascript/pages/university/cost-breakdown.js"
);
const { renderFinanceSection } = await import(
  "../../frontend/javascript/pages/university/finance-section.js"
);
const { renderApplicantSection } = await import(
  "../../frontend/javascript/pages/university/admissions-presentation.js"
);
const { loadProfile, saveProfile } = await import("../../frontend/javascript/utils.js");

test("buildCostBreakdown falls back to the sum of items when annual total is a range (undefined)", () => {
  const result = buildCostBreakdown(
    [
      { label: "Tuition", value: 62226 },
      { label: "Mandatory Fees", value: 6216 },
      { label: "Housing", value: 14250 },
      { label: "Food", value: 8942 },
      { label: "Books", value: 1000 },
      { label: "Personal Expenses", value: 2500 },
    ],
    { total: undefined },
  );

  assert.equal(result.total, 95134);
  assert.equal(result.items.length, 6);
  assert.equal(result.segments.length, 6);
  const sumPct = result.segments.reduce((acc, s) => acc + s.percent, 0);
  assert.ok(Math.abs(sumPct - 100) < 1e-6);

  // Top 5 largest get distinct palette colors in display order; smallest (Books) gets cost-color-other.
  assert.deepEqual(
    result.items.map((item) => [item.label, item.colorClass]),
    [
      ["Tuition", "cost-color-1"],
      ["Mandatory Fees", "cost-color-2"],
      ["Housing", "cost-color-3"],
      ["Food", "cost-color-4"],
      ["Books", "cost-color-other"],
      ["Personal Expenses", "cost-color-5"],
    ],
  );
  assert.equal(result.segments.at(-1).colorClass, "cost-color-other");
});

test("buildCostBreakdown groups all smaller items beyond top 5 into one trailing bar segment while keeping all rows", () => {
  const entries = [
    { label: "Tuition", value: 50000 },
    { label: "Housing", value: 15000 },
    { label: "Food", value: 8000 },
    { label: "Insurance", value: 4000 },
    { label: "Mandatory Fees", value: 3000 },
    ...Array.from({ length: 10 }, (_, idx) => ({ label: `Small fee ${idx + 1}`, value: 2000 })),
  ];
  const result = buildCostBreakdown(entries, { total: 100000 });

  assert.equal(result.items.length, 15);
  assert.equal(result.segments.length, 6);
  assert.deepEqual(
    result.segments.map((segment) => segment.colorClass),
    ["cost-color-1", "cost-color-2", "cost-color-3", "cost-color-4", "cost-color-5", "cost-color-other"],
  );
  assert.ok(Math.abs(result.segments.at(-1).percent - 20) < 1e-6);
  assert.equal(result.items.filter((item) => item.grouped).length, 10);
});

test("renderCostProgressBar omits bar when fewer than 2 segments exist", () => {
  assert.equal(renderCostProgressBar([]), "");
  assert.equal(renderCostProgressBar([{ colorClass: "cost-color-1", percent: 100 }]), "");
});

test("legacy renderFinanceSection renders non-zero bar widths and localized Books for range-priced universities", () => {
  const previousProfile = loadProfile();
  const previousSearch = window.location.search;
  window.location.search = "";
  setLanguage("rus", { emit: false });

  const segments = [];
  const container = {
    innerHTML: "",
    querySelectorAll(selector) {
      if (selector !== "[data-width-pct]") return [];
      const matches = [...this.innerHTML.matchAll(/data-width-pct="([^"]+)"/g)];
      segments.length = 0;
      return matches.map((match) => {
        const properties = {};
        const node = {
          properties,
          getAttribute: (name) => (name === "data-width-pct" ? match[1] : null),
          style: {
            setProperty(name, value) {
              properties[name] = value;
            },
          },
        };
        segments.push(node);
        return node;
      });
    },
  };

  try {
    renderFinanceSection({
      annualCostForTrack: () => null,
      container,
      university: {
        id: "range-breakdown-test",
        finance: {
          total_cost_year_min: 95134,
          total_cost_year_max: 100134,
          costs_breakdown_year_usd: {
            Tuition: 62226,
            Mandatory_Fees: 6216,
            Housing: 14250,
            Food: 8942,
            Books: 1000,
            Personal_Expenses: 2500,
          },
        },
        admission_categories: [
          {
            id: "undergraduate",
            label: "Undergraduate",
            study_level: "Bachelor",
            requirement_profiles: [{
              id: "general",
              label: "General",
              funding_options: [{ id: "paid", label: "Self-funded", funding_type: "paid" }],
            }],
          },
        ],
      },
    });

    assert.equal(segments.length, 6);
    assert.ok(segments.every((node) => parseFloat(node.properties["--fill-width"]) > 0));
    assert.match(container.innerHTML, /cost-color-other/);
    assert.match(container.innerHTML, />Книги</);
  } finally {
    saveProfile(previousProfile);
    window.location.search = previousSearch;
    setLanguage("eng", { emit: false });
  }
});

test("reviewed admissions finance section renders a stacked bar for multi-item budgets and skips it for single-item budgets", () => {
  setLanguage("eng", { emit: false });
  const makeContext = (value) => ({
    selected_option: { id: "ug", title: "Undergraduate" },
    selected_route: { id: "first-year", shared_policy_context_ids: [] },
    facts: [
      {
        id: "budget-fact",
        topic: "costs",
        value,
        period: { label: "2026-27" },
        scope: { route_ids: ["first-year"] },
        source_ids: ["src-1"],
        applicability: { status: "matched", route: "matched" },
        normalized_status: { publication: "published", review: "verified" },
      },
    ],
    fact_groups: { costs: ["budget-fact"] },
    sources: [{ id: "src-1", title: "Cost of attendance", url: "https://example.edu/costs" }],
    unknowns: [],
    assessment: {},
    history: {},
    price_records: [],
    date_records: [],
    requirement_records: [],
  });

  const multiHtml = renderApplicantSection(
    makeContext({
      currency: "USD",
      tuition: 66720,
      student_life_fee: 420,
      housing_estimate: 14090,
      food_estimate: 8104,
      materials_estimate: 930,
      personal_estimate: 2496,
      total_before_aid: 92760,
    }),
    ["costs"],
  );
  assert.match(multiHtml, /class="cost-progress-bar" aria-hidden="true"/);
  assert.equal((multiHtml.match(/class="cost-progress-segment /g) || []).length, 6);
  assert.match(multiHtml, /cost-color-other/);
  assert.match(multiHtml, /class="cost-legend-dot cost-color-1"/);

  const singleHtml = renderApplicantSection(
    makeContext({
      currency: "USD",
      tuition: 67731,
      total_before_aid: 93000,
    }),
    ["costs"],
  );
  assert.doesNotMatch(singleHtml, /cost-progress-bar/);
  assert.doesNotMatch(singleHtml, /cost-legend-dot/);
});
