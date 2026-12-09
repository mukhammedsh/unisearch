import "./setup.mjs";
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  buildTradeoffViewState,
  computeFilterBadgeCounts,
  countActiveTradeoffs,
  renderSelectOptionsHtml,
  resolveLocationOptions,
  TRADEOFF_CONFIGS,
} from "../../frontend/javascript/pages/universities/filter-state-ui.js";
import { createFilterControls, snapTradeoffPointerValue } from "../../frontend/javascript/pages/universities/filter-controls.js";
import { createCatalogQuery } from "../../frontend/javascript/pages/universities/catalog-query.js";

describe("filter-state-ui pure helpers", () => {
  test("countActiveTradeoffs counts only sliders moved away from neutral 50", () => {
    assert.equal(countActiveTradeoffs({
      practice_vs_science: 50,
      social_vs_hardcore: 50,
      budget_vs_prestige: 50,
      city_vs_campus: 50,
    }), 0);

    assert.equal(countActiveTradeoffs({
      practice_vs_science: 20,
      social_vs_hardcore: "50",
      budget_vs_prestige: 85,
      city_vs_campus: "not-a-number",
    }), 2);
  });

  test("computeFilterBadgeCounts combines active filter count and active tradeoff count", () => {
    const counts = computeFilterBadgeCounts(
      {
        q: "MIT",
        country: "USA",
        region: "",
        city: "",
        min_tuition: 0,
        max_tuition: 50000,
        sort: "uni_ai",
        study_level: "bachelor",
        funding_type: "grant",
        only_reviewed: true,
        practice_vs_science: 75,
        social_vs_hardcore: 50,
        budget_vs_prestige: 25,
        city_vs_campus: 50,
      },
      { min: 0, max: 100000 }
    );
    assert.equal(counts.activeFilters, 7);
    assert.equal(counts.activeTradeoffs, 2);
  });

  test("buildTradeoffViewState computes fill bounds and captions for neutral, left, and right positions", () => {
    const config = TRADEOFF_CONFIGS[0];
    const translate = (_key, fallback) => fallback;
    const translateFormat = (_key, { side, level, percent }) => `${side}:${level}:${percent}`;

    const neutral = buildTradeoffViewState(50, config, { translate, translateFormat });
    assert.equal(neutral.value, 50);
    assert.equal(neutral.fillStart, "50.00%");
    assert.equal(neutral.fillEnd, "50.00%");
    assert.equal(neutral.text, "Doesn't matter");

    const left = buildTradeoffViewState(20, config, { translate, translateFormat });
    assert.equal(left.value, 20);
    assert.equal(left.fillStart, "calc(20.00% + 5.40px)");
    assert.equal(left.fillEnd, "50.00%");
    assert.ok(left.text.startsWith("Career & Practice:"));

    const right = buildTradeoffViewState(120, config, { translate, translateFormat });
    assert.equal(right.value, 100);
    assert.equal(right.fillStart, "50.00%");
    assert.equal(right.fillEnd, "calc(100.00% - 9.00px)");
    assert.ok(right.text.startsWith("Science & Research:"));
  });

  test("snapTradeoffPointerValue gently snaps near-center pointer values to 50 without locking outer steps", () => {
    assert.equal(snapTradeoffPointerValue(47), 50);
    assert.equal(snapTradeoffPointerValue(50), 50);
    assert.equal(snapTradeoffPointerValue(53), 50);
    assert.equal(snapTradeoffPointerValue(46), 46);
    assert.equal(snapTradeoffPointerValue(54), 54);
  });

  test("resolveLocationOptions handles empty, flat-array, and state-grouped country catalogs", () => {
    const catalog = {
      Kazakhstan: ["Astana", "Almaty"],
      USA: {
        Massachusetts: ["Cambridge", "Boston"],
        California: ["Stanford", "Boston"],
      },
    };

    assert.deepEqual(resolveLocationOptions("", "", catalog), { hasStates: false, states: [], cities: [] });
    assert.deepEqual(resolveLocationOptions("Unknown", "", catalog), { hasStates: false, states: [], cities: [] });
    assert.deepEqual(resolveLocationOptions("Kazakhstan", "", catalog), {
      hasStates: false,
      states: [],
      cities: ["Almaty", "Astana"],
    });
    assert.deepEqual(resolveLocationOptions("USA", "", catalog), {
      hasStates: true,
      states: ["California", "Massachusetts"],
      cities: ["Boston", "Cambridge", "Stanford"],
    });
    assert.deepEqual(resolveLocationOptions("USA", "Massachusetts", catalog), {
      hasStates: true,
      states: ["California", "Massachusetts"],
      cities: ["Boston", "Cambridge"],
    });
  });

  test("renderSelectOptionsHtml escapes attribute values and text and marks selected item", () => {
    const markup = renderSelectOptionsHtml({
      placeholderLabel: 'All <cities> & "regions"',
      items: [
        { value: "Almaty", label: "Almaty" },
        { value: 'A"B', label: "A <B>" },
      ],
      selectedValue: 'A"B',
    }).toString();

    assert.ok(markup.includes('<option value="">All &lt;cities&gt; &amp; &quot;regions&quot;</option>'));
    assert.ok(markup.includes('<option value="Almaty">Almaty</option>'));
    assert.ok(markup.includes('<option value="A&quot;B" selected>A &lt;B&gt;</option>'));
  });
});

describe("createFilterControls coordinator lifecycle", () => {
  test("binds and disposes window citiesLoaded listener and resets/clears price filters cleanly", () => {
    const winListeners = [];
    const originalAdd = global.window.addEventListener;
    const originalRemove = global.window.removeEventListener;
    const originalGetComputedStyle = global.getComputedStyle;
    const originalGetElementById = global.document.getElementById;

    global.window.addEventListener = (type, fn, opts) => {
      const entry = { type, fn };
      winListeners.push(entry);
      if (opts?.signal) {
        opts.signal.addEventListener("abort", () => {
          const idx = winListeners.indexOf(entry);
          if (idx >= 0) winListeners.splice(idx, 1);
        }, { once: true });
      }
    };
    global.window.removeEventListener = (type, fn) => {
      const idx = winListeners.findIndex((item) => item.type === type && item.fn === fn);
      if (idx >= 0) winListeners.splice(idx, 1);
    };
    global.getComputedStyle = () => ({ getPropertyValue: () => "#000" });
    global.document.getElementById = () => null;

    let currency = "USD";
    let limits = { min: 0, max: 100000, step: 100 };
    let clearedScroll = 0;
    let fetched = 0;
    let summaryUpdates = 0;

    const state = {
      q: "MIT",
      country: "USA",
      region: "Massachusetts",
      city: "Cambridge",
      study_level: "bachelor",
      funding_type: "grant",
      min_tuition: 10000,
      max_tuition: 60000,
      cost_basis: "annual_total",
      sort: "uni_ai",
      practice_vs_science: 80,
      social_vs_hardcore: 50,
      budget_vs_prestige: 50,
      city_vs_campus: 50,
      only_saved: false,
      only_reviewed: true,
      saved_view: false,
      page: 3,
    };

    const el = {
      mobileFilterCount: { hidden: true, textContent: "" },
      unifitPrefsCount: { hidden: true, textContent: "" },
      sliderContainer: { style: { display: "" } },
      minCostLabel: { textContent: "" },
      maxCostLabel: { textContent: "" },
    };

    const catalogQuery = createCatalogQuery({
      state,
      save: () => {},
      onClearScroll: () => { clearedScroll += 1; },
      onFetch: () => { fetched += 1; },
    });

    const controls = createFilterControls({
      el,
      state,
      catalogQuery,
      defaultSortMode: "name_asc",
      getCurrentCurrency: () => currency,
      setCurrentCurrency: (next) => { currency = next; },
      getCurrentLimits: () => limits,
      setCurrentLimits: (next) => { limits = next; },
      syncSearchClearButton: () => {},
      syncSavedFilterButtons: () => {},
      onFilterSummaryChange: () => { summaryUpdates += 1; },
    });

    try {
      controls.bindEvents();
      assert.equal(winListeners.filter((item) => item.type === "citiesLoaded").length, 1);

      controls.handleClearPriceFilter();
      assert.equal(state.min_tuition, 0);
      assert.equal(state.max_tuition, 100000);
      assert.equal(state.page, 1);
      assert.equal(state.country, "USA");
      assert.equal(fetched, 1);

      controls.handleResetAllFilters();
      assert.equal(state.q, "");
      assert.equal(state.country, "");
      assert.equal(state.only_reviewed, false);
      assert.equal(el.unifitPrefsCount.textContent, "1");
      assert.equal(el.sliderContainer.style.display, "block");
      assert.equal(fetched, 2);
      assert.ok(clearedScroll >= 2);
      assert.ok(summaryUpdates >= 2);

      controls.dispose();
      assert.equal(winListeners.filter((item) => item.type === "citiesLoaded").length, 0);
    } finally {
      controls.dispose();
      catalogQuery.dispose();
      global.window.addEventListener = originalAdd;
      global.window.removeEventListener = originalRemove;
      global.getComputedStyle = originalGetComputedStyle;
      global.document.getElementById = originalGetElementById;
    }
  });
});
