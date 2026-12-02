import "./setup.mjs";
import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { getFilterLimits } from "../../frontend/javascript/currency.js";
import * as i18n from "../../frontend/javascript/i18n.js";
import { setLanguage } from "../../frontend/javascript/i18n.js";
import { initTestI18n } from "./helpers/i18n-test-loader.mjs";
import { saveProfile } from "../../frontend/javascript/utils/persistence.js";
import {
  applyUrlParamsToState,
  buildCatalogAiSortPayload,
  buildCatalogParams,
  buildFallbackListParams,
  buildSectionUrlParams,
  clampPercent,
  clampTuition,
  clearRemainingFocusBlockingFilters,
  formatTuitionInput,
  parseTuitionInput,
  countActiveFilters,
  createInitialCatalogState,
  hasProfileEvidence,
  hasProfileForRanking,
  hasUrlCatalogFilters,
  normalizeCompareIdList,
  parseCompareIds,
  readPageParams,
  reconcileFiltersForFocusedUniversity,
} from "../../frontend/javascript/pages/universities/query-state.js";

const previousFetch = global.fetch;
await initTestI18n(i18n, { languages: ["eng"], namespaces: ["common", "catalog"] });
global.fetch = previousFetch;

let savedLocalStorage;
let savedWindowLocalStorage;
let savedWindowLocation;
let storageMap;

beforeEach(() => {
  savedLocalStorage = global.localStorage;
  savedWindowLocalStorage = global.window.localStorage;
  savedWindowLocation = global.window.location;
  storageMap = new Map();
  global.localStorage = {
    getItem: (key) => (storageMap.has(key) ? storageMap.get(key) : null),
    setItem: (key, value) => storageMap.set(key, String(value)),
    removeItem: (key) => storageMap.delete(key),
  };
  global.window.localStorage = global.localStorage;
  global.window.location = { protocol: "http:", hostname: "localhost", pathname: "/", search: "", href: "http://localhost/" };
  setLanguage("eng", { persist: false, emit: false });
});

afterEach(() => {
  global.localStorage = savedLocalStorage;
  global.window.localStorage = savedWindowLocalStorage;
  global.window.location = savedWindowLocation;
});

test("clampPercent, clampTuition, hasProfileEvidence, and compare ID list helpers enforce bounds and deduplication", () => {
  assert.equal(clampPercent(120), 100);
  assert.equal(clampPercent(-5), 0);
  assert.equal(clampPercent("not-a-number", 42), 42);
  assert.equal(clampPercent(37.6), 38);

  const limits = getFilterLimits("USD");
  assert.equal(clampTuition(-100, limits), limits.min);
  assert.equal(clampTuition(limits.max + 5000, limits), limits.max);
  assert.equal(clampTuition("abc", limits, 12000), 12000);

  assert.equal(hasProfileEvidence({ exams: [], languages: [] }), false);
  assert.equal(hasProfileEvidence({ exams: [{ id: "SAT", score: 1500 }], languages: [] }), true);
  assert.equal(hasProfileEvidence({ exams: [], languages: [{ code: "en", level: "C1" }] }), true);

  assert.equal(hasProfileForRanking({ exams: [], languages: [], studyLevel: "Any", studyMode: "Any" }), false);
  assert.equal(hasProfileForRanking({ major: "Computer Science", exams: [], languages: [] }), true);
  assert.equal(hasProfileForRanking({ budget: 12000, exams: [], languages: [] }), true);
  assert.equal(hasProfileForRanking({ gpa: "3.8", exams: [], languages: [] }), true);

  assert.deepEqual(normalizeCompareIdList([" mit ", "", "mit", "stanford", "harvard"]), ["mit", "stanford"]);
  assert.deepEqual(parseCompareIds(" mit, ,oxford , mit, cambridge "), ["mit", "oxford"]);
});

test("createInitialCatalogState resolves defaults, query-triggered relevance sort, saved currency bounds, and minRangeGap", () => {
  const usdLimits = getFilterLimits("USD");
  saveProfile({ studyLevel: "Master", exams: [{ id: "SAT", score: 1450 }] });

  const withProfile = createInitialCatalogState({
    pageParams: new URLSearchParams(""),
    savedState: { funding_type: "grant" },
    currentCurrency: "USD",
    currentLimits: usdLimits,
  });
  assert.equal(withProfile.defaultSortMode, "uni_ai");
  assert.equal(withProfile.state.sort, "uni_ai");
  // Funding is a stored catalog filter; the profile level fills the empty level filter.
  assert.equal(withProfile.state.funding_type, "grant");
  assert.equal(withProfile.state.study_level, "master");
  assert.equal(withProfile.state.profile_level_seed, "master");
  assert.equal(withProfile.state.min_tuition, usdLimits.min);
  assert.equal(withProfile.state.max_tuition, usdLimits.max);

  const kztLimits = getFilterLimits("KZT");
  const withSearchAndConvertedBounds = createInitialCatalogState({
    pageParams: new URLSearchParams("?q=%20MIT%20&tab=compare&ids=mit,stanford"),
    savedState: {
      currency: "USD",
      min_tuition: 10000,
      max_tuition: 999999,
      sort: "name_asc",
      only_saved: "1",
    },
    currentCurrency: "KZT",
    currentLimits: kztLimits,
  });
  assert.deepEqual(withSearchAndConvertedBounds.initialCompareIds, ["mit", "stanford"]);
  assert.equal(withSearchAndConvertedBounds.state.activeTab, "compare");
  assert.equal(withSearchAndConvertedBounds.state.q, "MIT");
  assert.equal(withSearchAndConvertedBounds.state.sort, "relevance");
  // A stored "saved only" flag from an older version no longer filters the catalog.
  assert.equal(withSearchAndConvertedBounds.state.only_saved, false);
  assert.equal(withSearchAndConvertedBounds.state.saved_view, false);
  assert.equal(withSearchAndConvertedBounds.state.max_tuition, kztLimits.max);
  assert.ok(withSearchAndConvertedBounds.state.min_tuition >= kztLimits.min);
  assert.ok(withSearchAndConvertedBounds.state.max_tuition >= withSearchAndConvertedBounds.state.min_tuition + kztLimits.step);
});

test("the saved view ignores the stored catalog filters but keeps sort, view mode, and UniFit preferences", () => {
  const usdLimits = getFilterLimits("USD");
  const storedState = {
    q: "MIT",
    country: "Kazakhstan",
    city: "Almaty",
    study_level: "bachelor",
    min_tuition: 5000,
    only_reviewed: true,
    sort: "rank_asc",
    viewMode: "map",
    practice_vs_science: 80,
  };
  for (const search of ["?saved=1", "?only_saved=1"]) {
    const { state } = createInitialCatalogState({
      pageParams: new URLSearchParams(search),
      savedState: storedState,
      currentCurrency: "USD",
      currentLimits: usdLimits,
    });
    assert.equal(state.saved_view, true, search);
    assert.equal(state.only_saved, true, search);
    assert.equal(state.q, "");
    assert.equal(state.country, "");
    assert.equal(state.city, "");
    assert.equal(state.study_level, "");
    assert.equal(state.only_reviewed, false);
    assert.equal(state.min_tuition, usdLimits.min);
    assert.equal(state.sort, "rank_asc");
    assert.equal(state.viewMode, "map");
    assert.equal(state.practice_vs_science, 80);
  }

  const { state: catalog } = createInitialCatalogState({
    pageParams: new URLSearchParams(""),
    savedState: storedState,
    currentCurrency: "USD",
    currentLimits: usdLimits,
  });
  assert.equal(catalog.saved_view, false);
  assert.equal(catalog.country, "Kazakhstan");
});

test("countActiveFilters, buildCatalogParams, buildSectionUrlParams, buildCatalogAiSortPayload, and buildFallbackListParams match API and URL contracts", () => {
  const limits = getFilterLimits("USD");
  saveProfile({ fundingType: "any", interests: "artificial intelligence", budget: 25000 });

  const defaultState = {
    q: "",
    country: "",
    region: "",
    city: "",
    study_level: "",
    funding_type: "any",
    min_tuition: limits.min,
    max_tuition: limits.max,
    cost_basis: "annual_total",
    sort: "name_asc",
    only_saved: false,
    practice_vs_science: 50,
    social_vs_hardcore: 50,
    budget_vs_prestige: 50,
    city_vs_campus: 50,
    activeTab: "catalog",
    viewMode: "list",
    page: 2,
    limit: 24,
  };
  assert.equal(countActiveFilters(defaultState, limits), 0);

  const searchRelevanceState = { ...defaultState, q: "MIT", sort: "relevance" };
  assert.equal(countActiveFilters(searchRelevanceState, limits), 1);

  const aiState = {
    ...defaultState,
    q: "Robotics",
    country: "United States",
    region: "Massachusetts",
    city: "Cambridge",
    min_tuition: 5000,
    max_tuition: 50000,
    cost_basis: "tuition",
    sort: "uni_ai",
    activeTab: "compare",
    saved_view: true,
    only_saved: true,
    only_reviewed: true,
  };
  // The saved view is a separate list, not a filter, so it does not add to the count.
  assert.equal(countActiveFilters(aiState, limits), 7);

  const apiParams = buildCatalogParams(aiState, {
    forApi: true,
    currentCurrency: "USD",
    currentLimits: limits,
    focusUniId: "mit-usa-cambridge",
  });
  assert.equal(apiParams.get("fields"), "card");
  assert.equal(apiParams.get("sort"), "name_asc");
  assert.equal(apiParams.get("limit"), "2000");
  assert.equal(apiParams.get("page"), "1");
  assert.equal(apiParams.get("cost_basis"), "tuition");
  assert.equal(apiParams.get("focus_uni"), null);

  const fallbackParams = buildFallbackListParams(apiParams, { ...aiState, q: "", only_saved: false, only_reviewed: false, page: 3, limit: 24 });
  assert.equal(fallbackParams.get("sort"), "name_asc");
  assert.equal(fallbackParams.get("page"), "3");
  assert.equal(fallbackParams.get("limit"), "24");

  const sectionParams = buildSectionUrlParams(aiState, {
    currentCurrency: "USD",
    currentLimits: limits,
    focusUniId: "mit-usa-cambridge",
  });
  assert.equal(sectionParams.get("tab"), "compare");
  assert.equal(sectionParams.get("sort"), "uni_ai");
  assert.equal(sectionParams.get("saved"), "1");
  assert.equal(sectionParams.get("only_saved"), null);
  assert.equal(sectionParams.get("only_reviewed"), "1");
  assert.equal(sectionParams.get("focus_uni"), "mit-usa-cambridge");
  assert.equal(sectionParams.get("compare"), null);
  assert.equal(sectionParams.get("ids"), null);

  let debugStage = "";
  const aiPayload = buildCatalogAiSortPayload(
    { ...aiState, only_saved: false, only_reviewed: false, viewMode: "map" },
    {
      currentCurrency: "USD",
      currentLimits: limits,
      logTranslationDebug: (stage) => {
        debugStage = stage;
      },
    },
  );
  assert.equal(debugStage, "ai-sort payload");
  assert.equal(aiPayload.limit, 200);
  assert.equal(aiPayload.page, 1);
  assert.equal(aiPayload.cost_basis, "tuition");
  assert.equal(aiPayload.min_tuition, 4999);
  assert.equal(aiPayload.max_tuition, 50001);
});

test("readPageParams and applyUrlParamsToState hydrate URL parameters and focus_uni safely", () => {
  const limits = getFilterLimits("USD");
  global.window.location = {
    protocol: "http:",
    hostname: "localhost",
    pathname: "/",
    search: "?q=Oxford&view=map&page=4&only_saved=true&focus_uni=oxford-uk",
    href: "http://localhost/?q=Oxford&view=map&page=4&only_saved=true&focus_uni=oxford-uk&min_tuition=10000&max_tuition=50000&cost_basis=tuition",
  };

  assert.equal(readPageParams().get("focus_uni"), "oxford-uk");
  const state = {
    q: "",
    sort: "name_asc",
    country: "",
    region: "",
    city: "",
    study_level: "",
    cost_basis: "annual_total",
    min_tuition: limits.min,
    max_tuition: limits.max,
    only_saved: false,
    page: 1,
    viewMode: "list",
  };
  const { focusUniId } = applyUrlParamsToState(state, {
    currentCurrency: "USD",
    currentLimits: limits,
  });
  assert.equal(focusUniId, "oxford-uk");
  assert.equal(state.q, "Oxford");
  assert.equal(state.sort, "relevance");
  assert.equal(state.viewMode, "map");
  assert.equal(state.page, 4);
  // The saved view is chosen when the state is created, not by a later URL pass.
  assert.equal(state.only_saved, false);
  assert.equal(state.cost_basis, "tuition");
  assert.equal(state.min_tuition, 10000);
  assert.equal(state.max_tuition, 50000);
});

test("price fields show grouped digits and read them back as whole amounts", () => {
  const previousLang = document.documentElement.lang;
  try {
    document.documentElement.lang = "ru";
    const grouped = formatTuitionInput(46000000);
    assert.match(grouped, /^46\D000\D000$/);
    assert.equal(parseTuitionInput(grouped), 46000000);
    document.documentElement.lang = "en";
    assert.equal(formatTuitionInput(1500000), "1,500,000");
    assert.equal(parseTuitionInput("1,500,000"), 1500000);
  } finally {
    document.documentElement.lang = previousLang;
  }
  assert.equal(parseTuitionInput("  2 500 000 "), 2500000);
  assert.ok(Number.isNaN(parseTuitionInput("")));
  assert.ok(Number.isNaN(parseTuitionInput("12abc")));
  assert.equal(formatTuitionInput("not a number"), "");
});

test("shared catalog filter URLs ignore stored local filters and skip profile level seeding", () => {
  const usdLimits = getFilterLimits("USD");
  saveProfile({ studyLevel: "Master", exams: [], languages: [] });

  assert.equal(hasUrlCatalogFilters(new URLSearchParams("")), false);
  assert.equal(hasUrlCatalogFilters(new URLSearchParams("?sort=rank_asc&view=list")), false);
  assert.equal(hasUrlCatalogFilters(new URLSearchParams("?country=United+States")), true);
  assert.equal(hasUrlCatalogFilters(new URLSearchParams("?funding_type=grant")), true);

  const storedState = {
    q: "NU",
    country: "Kazakhstan",
    region: "Almaty",
    city: "Almaty",
    study_level: "bachelor",
    funding_type: "grant",
    min_tuition: 5000,
    max_tuition: 15000,
    cost_basis: "tuition",
    only_reviewed: true,
    sort: "uni_ai",
    viewMode: "list",
  };
  const sharedSearch = "?country=United+States&sort=rank_asc";
  global.window.location = {
    protocol: "http:",
    hostname: "localhost",
    pathname: "/",
    search: sharedSearch,
    href: `http://localhost/${sharedSearch}`,
  };

  const { state } = createInitialCatalogState({
    pageParams: new URLSearchParams(sharedSearch),
    savedState: storedState,
    currentCurrency: "USD",
    currentLimits: usdLimits,
  });
  applyUrlParamsToState(state, { currentCurrency: "USD", currentLimits: usdLimits });

  assert.equal(state.country, "United States");
  assert.equal(state.region, "");
  assert.equal(state.city, "");
  assert.equal(state.q, "");
  assert.equal(state.study_level, "");
  assert.equal(state.funding_type, "");
  assert.equal(state.cost_basis, "annual_total");
  assert.equal(state.only_reviewed, false);
  assert.equal(state.min_tuition, usdLimits.min);
  assert.equal(state.max_tuition, usdLimits.max);
  assert.equal(state.sort, "rank_asc");
});

test("reconcileFiltersForFocusedUniversity clears mismatched country/region/city and stale search without dropping matching filters", () => {
  const imperial = {
    id: "imperial-college-london-uk",
    location: { country: "UK", city: "London", state: "" },
    admissions_catalog: { availability: "reviewed" },
  };
  const stateWithMismatch = {
    q: "Nazarbayev",
    country: "Kazakhstan",
    region: "",
    city: "Astana",
    only_reviewed: true,
    sort: "relevance",
    page: 3,
  };
  assert.equal(
    reconcileFiltersForFocusedUniversity(stateWithMismatch, imperial, {
      defaultSortMode: "name_asc",
      explicitUrlParams: new URLSearchParams("?view=map&focus_uni=imperial-college-london-uk"),
    }),
    true,
  );
  assert.equal(stateWithMismatch.country, "");
  assert.equal(stateWithMismatch.region, "");
  assert.equal(stateWithMismatch.city, "");
  assert.equal(stateWithMismatch.q, "");
  assert.equal(stateWithMismatch.sort, "name_asc");
  assert.equal(stateWithMismatch.only_reviewed, true);
  assert.equal(stateWithMismatch.page, 1);

  const stateWithMatchingCountry = {
    q: "Imperial",
    country: "UK",
    region: "",
    city: "Oxford",
    only_reviewed: true,
    sort: "relevance",
    page: 2,
  };
  assert.equal(
    reconcileFiltersForFocusedUniversity(stateWithMatchingCountry, imperial, {
      defaultSortMode: "name_asc",
      explicitUrlParams: new URLSearchParams("?q=Imperial&view=map&focus_uni=imperial-college-london-uk"),
    }),
    true,
  );
  assert.equal(stateWithMatchingCountry.country, "UK");
  assert.equal(stateWithMatchingCountry.city, "");
  assert.equal(stateWithMatchingCountry.q, "Imperial");
  assert.equal(stateWithMatchingCountry.sort, "relevance");

  const mit = {
    id: "mit-usa-cambridge",
    location: { country: "USA", city: "Cambridge", state: "Massachusetts" },
    admissions_catalog: { availability: "reviewed" },
  };
  const alreadyMatching = {
    q: "",
    country: "USA",
    region: "Massachusetts",
    city: "Cambridge",
    only_reviewed: true,
    sort: "rank_asc",
    page: 1,
  };
  assert.equal(
    reconcileFiltersForFocusedUniversity(alreadyMatching, mit, {
      explicitUrlParams: new URLSearchParams("?view=map&focus_uni=mit-usa-cambridge"),
    }),
    false,
  );

  const unreviewed = {
    id: "oxford-uk",
    location: { country: "UK", city: "Oxford", state: "" },
    admissions_catalog: { availability: "legacy_unreviewed" },
  };
  const reviewedFilterState = { q: "", country: "UK", region: "", city: "", only_reviewed: true, sort: "name_asc", page: 1 };
  assert.equal(reconcileFiltersForFocusedUniversity(reviewedFilterState, unreviewed), true);
  assert.equal(reviewedFilterState.country, "UK");
  assert.equal(reviewedFilterState.only_reviewed, false);
});

test("clearRemainingFocusBlockingFilters preserves matching country while clearing filters that hide focused university", () => {
  const limits = getFilterLimits("USD");
  const state = {
    q: "NU",
    country: "UK",
    region: "",
    city: "London",
    study_level: "preparation",
    funding_type: "grant",
    only_reviewed: true,
    min_tuition: limits.min + limits.step,
    max_tuition: limits.min + limits.step * 2,
    sort: "relevance",
    page: 4,
  };
  assert.equal(clearRemainingFocusBlockingFilters(state, { currentLimits: limits, defaultSortMode: "uni_ai" }), true);
  assert.equal(state.country, "UK");
  assert.equal(state.city, "London");
  assert.equal(state.q, "");
  assert.equal(state.sort, "uni_ai");
  assert.equal(state.study_level, "");
  assert.equal(state.funding_type, "");
  assert.equal(state.only_reviewed, false);
  assert.equal(state.min_tuition, limits.min);
  assert.equal(state.max_tuition, limits.max);
  assert.equal(state.page, 1);
  assert.equal(clearRemainingFocusBlockingFilters(state, { currentLimits: limits, defaultSortMode: "uni_ai" }), false);
});
