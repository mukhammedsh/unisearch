import "./setup.mjs";
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  computeMapSkeletonCardCount,
  computeSkeletonCardCount,
  createCatalogListView,
  filterAndPaginateCatalogItems,
  renderCatalogStateHtml,
  renderLanguageCardSkeletonHtml,
  renderListSkeletonHtml,
  renderMapLoadingSkeletonHtml,
  resolveMlWarningText,
  selectedFilterOptionLabel,
} from "../../frontend/javascript/pages/universities/catalog-list-view.js";
import {
  createCatalogViewState,
  resolveCompareRedirectUrl,
  resolveSortAfterSearchChange,
  shouldOpenFirstVisitTour,
} from "../../frontend/javascript/pages/universities/catalog-view-state.js";

describe("catalog-list-view pure helpers", () => {
  test("computeSkeletonCardCount uses rendered columns, container width, viewport width, and caps by limit", () => {
    assert.equal(computeSkeletonCardCount({ renderedColumns: 4, limit: 24 }), 12);
    assert.equal(computeSkeletonCardCount({ renderedColumns: 4, limit: 6 }), 6);
    assert.equal(computeSkeletonCardCount({ renderedColumns: 0, containerWidth: 920, viewportWidth: 1440, limit: 24 }), 9);
    assert.equal(computeSkeletonCardCount({ renderedColumns: 0, containerWidth: 0, viewportWidth: 620, limit: 24 }), 6);
    assert.equal(computeSkeletonCardCount({ renderedColumns: 0, containerWidth: 200, viewportWidth: 320, limit: 24 }), 3);
  });

  test("computeMapSkeletonCardCount clamps between 3 and 5 cards", () => {
    assert.equal(computeMapSkeletonCardCount(360), 3);
    assert.equal(computeMapSkeletonCardCount(1120), 4);
    assert.equal(computeMapSkeletonCardCount(1920), 5);
  });

  test("skeleton renderers output expected card counts and escape aria labels", () => {
    const langMarkup = renderLanguageCardSkeletonHtml().toString();
    assert.ok(langMarkup.includes('class="u-language-text-skeleton"'));

    const listMarkup = renderListSkeletonHtml(3).toString();
    assert.equal((listMarkup.match(/class="uni-card u-skeleton-card is-skeleton"/g) || []).length, 3);

    const mapMarkup = renderMapLoadingSkeletonHtml(4, 'Loading "A" & <B>').toString();
    assert.equal((mapMarkup.match(/class="uni-card uni-card--no-media u-skeleton-card is-skeleton"/g) || []).length, 4);
    assert.ok(mapMarkup.includes('aria-label="Loading &quot;A&quot; &amp; &lt;B&gt;"'));
  });

  test("renderCatalogStateHtml renders escaped warnings/empty text and preserves trusted emptyHtml", () => {
    assert.equal(renderCatalogStateHtml({}), null);

    const warningOnly = renderCatalogStateHtml({
      warningTitle: "Interests <unavailable>",
      warningText: 'ML "offline"',
    }).toString();
    assert.ok(warningOnly.includes("u-state-card--warning"));
    assert.ok(warningOnly.includes("Interests &lt;unavailable&gt;"));
    assert.ok(warningOnly.includes("ML &quot;offline&quot;"));

    const emptyTextOnly = renderCatalogStateHtml({
      emptyTitle: "No results",
      emptyText: "Try <clearing> filters",
    }).toString();
    assert.ok(emptyTextOnly.includes("u-state-card--empty"));
    assert.ok(emptyTextOnly.includes("Try &lt;clearing&gt; filters"));

    const combined = renderCatalogStateHtml({
      warningTitle: "Warn",
      warningText: "Body",
      emptyHtml: '<div class="u-state-card"><button data-action="reset-filters">Reset</button></div>',
      emptyText: "Should be ignored when emptyHtml is provided",
    }).toString();
    assert.ok(combined.includes("u-state-card--warning"));
    assert.ok(combined.includes('data-action="reset-filters"'));
    assert.ok(!combined.includes("Should be ignored"));
  });

  test("filterAndPaginateCatalogItems applies saved/reviewed filters and slices only in list mode", () => {
    const rawItems = [
      { id: "mit", admissions_catalog: { availability: "reviewed" } },
      { id: "nu", admissions_catalog: { availability: "reviewed" } },
      { id: "other", admissions_catalog: { availability: "legacy" } },
    ];

    const passthrough = filterAndPaginateCatalogItems(rawItems, {
      total: 42,
      onlySaved: false,
      onlyReviewed: false,
      savedIds: [],
      viewMode: "list",
      page: 1,
      limit: 2,
    });
    assert.equal(passthrough.total, 42);
    assert.equal(passthrough.items.length, 3);

    const savedAndReviewedPage2 = filterAndPaginateCatalogItems(rawItems, {
      total: 42,
      onlySaved: true,
      onlyReviewed: true,
      savedIds: ["mit", "nu", "other"],
      viewMode: "list",
      page: 2,
      limit: 1,
    });
    assert.equal(savedAndReviewedPage2.total, 2);
    assert.deepEqual(savedAndReviewedPage2.items.map((u) => u.id), ["nu"]);
    assert.deepEqual(savedAndReviewedPage2.lastRenderedItems.map((u) => u.id), ["mit", "nu"]);

    const mapMode = filterAndPaginateCatalogItems(rawItems, {
      total: 42,
      onlySaved: false,
      onlyReviewed: true,
      savedIds: [],
      viewMode: "map",
      page: 2,
      limit: 1,
    });
    assert.deepEqual(mapMode.items.map((u) => u.id), ["mit", "nu"]);
  });

  test("resolveMlWarningText returns message only for uni_ai when ML unavailable warning is present", () => {
    assert.equal(resolveMlWarningText(["Machine learning unavailable"], "uni_ai", "Fallback msg"), "Fallback msg");
    assert.equal(resolveMlWarningText(["Machine learning unavailable"], "name_asc", "Fallback msg"), "");
    assert.equal(resolveMlWarningText(["Other warning"], "uni_ai", "Fallback msg"), "");
  });

  test("selectedFilterOptionLabel reads matching select option text or falls back to raw value", () => {
    const originalGetElementById = global.document.getElementById;
    global.document.getElementById = (id) => (id === "countrySelect"
      ? { options: [{ value: "USA", textContent: " United States " }] }
      : null);
    try {
      assert.equal(selectedFilterOptionLabel("country", "USA"), "United States");
      assert.equal(selectedFilterOptionLabel("country", "Kazakhstan"), "Kazakhstan");
      assert.equal(selectedFilterOptionLabel("city", "Almaty"), "Almaty");
    } finally {
      global.document.getElementById = originalGetElementById;
    }
  });
});

describe("catalog-view-state pure helpers", () => {
  test("resolveCompareRedirectUrl detects valid legacy compare URLs and ignores invalid ones", () => {
    const configure = resolveCompareRedirectUrl(new URLSearchParams("ids=mit,nu&compare=configure"));
    assert.ok(configure && configure.includes("ids=mit%2Cnu") && configure.includes("stage=configure"));

    const resultsWithChoices = resolveCompareRedirectUrl(new URLSearchParams("ids=mit,nu&compare=results&choices=cs,math"));
    assert.ok(resultsWithChoices && resultsWithChoices.includes("choices=cs%2Cmath") && !resultsWithChoices.includes("stage=configure"));

    const resultsWithoutChoices = resolveCompareRedirectUrl(new URLSearchParams("ids=mit,nu&compare=results"));
    assert.ok(resultsWithoutChoices && resultsWithoutChoices.includes("stage=configure"));

    assert.equal(resolveCompareRedirectUrl(new URLSearchParams("ids=mit&compare=configure")), null);
    assert.equal(resolveCompareRedirectUrl(new URLSearchParams("ids=mit,nu&compare=unknown")), null);
  });

  test("resolveSortAfterSearchChange toggles between name_asc and relevance only on query presence boundary", () => {
    assert.deepEqual(
      resolveSortAfterSearchChange({ prevQuery: "", nextQuery: "MIT", currentSort: "name_asc" }),
      { sort: "relevance", syncRelevance: true }
    );
    assert.deepEqual(
      resolveSortAfterSearchChange({ prevQuery: "", nextQuery: "MIT", currentSort: "uni_ai" }),
      { sort: "uni_ai", syncRelevance: true }
    );
    assert.deepEqual(
      resolveSortAfterSearchChange({ prevQuery: "MIT", nextQuery: "", currentSort: "relevance" }),
      { sort: "name_asc", syncRelevance: true }
    );
    assert.deepEqual(
      resolveSortAfterSearchChange({ prevQuery: "MI", nextQuery: "MIT", currentSort: "relevance" }),
      { sort: "relevance", syncRelevance: false }
    );
  });

  test("shouldOpenFirstVisitTour enforces clean first-visit criteria unless explicitly requested", () => {
    const cleanState = { q: "", country: "", region: "", city: "", study_level: "", only_saved: false, only_reviewed: false };
    assert.equal(shouldOpenFirstVisitTour({
      tourOpenRequested: false,
      firstVisitTourPending: true,
      hasSeenTour: false,
      isCompareMode: false,
      state: cleanState,
      hasProfile: false,
    }), true);

    assert.equal(shouldOpenFirstVisitTour({
      tourOpenRequested: false,
      firstVisitTourPending: true,
      hasSeenTour: false,
      isCompareMode: false,
      state: { ...cleanState, country: "USA" },
      hasProfile: false,
    }), false);

    assert.equal(shouldOpenFirstVisitTour({
      tourOpenRequested: false,
      firstVisitTourPending: true,
      hasSeenTour: false,
      isCompareMode: false,
      state: cleanState,
      hasProfile: true,
    }), false);

    assert.equal(shouldOpenFirstVisitTour({
      tourOpenRequested: true,
      firstVisitTourPending: false,
      hasSeenTour: true,
      isCompareMode: true,
      state: { ...cleanState, q: "MIT" },
      hasProfile: true,
    }), true);
  });
});

describe("createCatalogListView loading skeletons and timer disposal", () => {
  test("manages list/map skeletons and clears pending timers on dispose", () => {
    const originalGetComputedStyle = global.getComputedStyle;
    const originalSetTimeout = global.window.setTimeout;
    const originalClearTimeout = global.clearTimeout;

    const timers = new Map();
    let nextTimerId = 1;
    global.getComputedStyle = () => ({ gridTemplateColumns: "1fr 1fr 1fr" });
    global.window.setTimeout = (cb) => {
      const id = nextTimerId++;
      timers.set(id, cb);
      return id;
    };
    global.clearTimeout = (id) => { timers.delete(id); };

    const makeClassList = () => {
      const set = new Set();
      return {
        add: (c) => set.add(c),
        remove: (c) => set.delete(c),
        contains: (c) => set.has(c),
        toggle: (c, force) => (force ? set.add(c) : set.delete(c)),
      };
    };

    const el = {
      content: { attrs: new Map(), setAttribute(k, v) { this.attrs.set(k, v); } },
      mapStage: { classList: makeClassList() },
      mapResults: { innerHTML: "", attrs: new Map(), setAttribute(k, v) { this.attrs.set(k, v); } },
      skeleton: {
        innerHTML: "",
        dataset: {},
        style: {},
        classList: makeClassList(),
        attrs: new Map(),
        setAttribute(k, v) { this.attrs.set(k, v); },
      },
      list: {
        clientWidth: 960,
        children: [],
        style: {},
        classList: makeClassList(),
      },
      pagination: { style: {} },
      state: {
        innerHTML: "",
        replaced: false,
        replaceChildren() { this.innerHTML = ""; this.replaced = true; },
      },
    };
    const state = { viewMode: "list", limit: 24, only_saved: false };

    const listView = createCatalogListView({
      el,
      state,
      hydratedFromSnapshot: false,
      getCurrentCurrency: () => "USD",
      getCurrentLimits: () => ({ min: 0, max: 100000 }),
    });

    try {
      // First load renders skeleton immediately.
      listView.setLoading(true);
      assert.equal(el.skeleton.style.display, "grid");
      assert.equal(el.skeleton.dataset.count, "9");
      assert.equal(el.list.style.visibility, "hidden");

      // Finishing load starts fade timer; dispose clears it.
      listView.setLoading(false);
      assert.equal(el.skeleton.classList.contains("is-fading-out"), true);
      assert.equal(timers.size, 1);

      listView.dispose();
      assert.equal(timers.size, 0);

      // Map mode renders map rail skeletons and hides list skeleton.
      state.viewMode = "map";
      listView.setLoading(true);
      assert.equal(el.skeleton.style.display, "none");
      assert.ok(el.mapResults.innerHTML.includes("u-map-results-loading"));

      // State rendering clears when empty and populates when warning exists.
      listView.renderState({});
      assert.equal(el.state.replaced, true);
      listView.renderState({ warningText: "ML unavailable" });
      assert.ok(el.state.innerHTML.includes("u-state-card--warning"));
    } finally {
      listView.dispose();
      global.getComputedStyle = originalGetComputedStyle;
      global.window.setTimeout = originalSetTimeout;
      global.clearTimeout = originalClearTimeout;
    }
  });
});

describe("createCatalogViewState controls, search, and disposal", () => {
  test("syncs view/saved/search controls, updates sort on search input, and disposes listeners and timers", () => {
    const originalSetTimeout = global.window.setTimeout;
    const originalClearTimeout = global.clearTimeout;
    const timers = new Map();
    let nextTimerId = 1;
    global.window.setTimeout = (cb) => {
      const id = nextTimerId++;
      timers.set(id, cb);
      return id;
    };
    global.clearTimeout = (id) => { timers.delete(id); };

    const makeEl = (extra = {}) => {
      const listeners = new Map();
      const attrs = new Map();
      const classes = new Set();
      return {
        hidden: false,
        disabled: false,
        value: "",
        focusCalls: 0,
        focus() { this.focusCalls += 1; },
        setAttribute(k, v) { attrs.set(k, String(v)); },
        getAttribute(k) { return attrs.get(k) ?? null; },
        classList: {
          toggle: (c, force) => (force ? classes.add(c) : classes.delete(c)),
          contains: (c) => classes.has(c),
        },
        addEventListener(type, fn, opts) {
          const list = listeners.get(type) || [];
          const entry = { fn };
          list.push(entry);
          listeners.set(type, list);
          opts?.signal?.addEventListener("abort", () => {
            const cur = listeners.get(type) || [];
            const idx = cur.indexOf(entry);
            if (idx >= 0) cur.splice(idx, 1);
          }, { once: true });
        },
        dispatch(type, event = {}) {
          for (const entry of [...(listeners.get(type) || [])]) entry.fn(event);
        },
        listenerCount(type) {
          return (listeners.get(type) || []).length;
        },
        ...extra,
      };
    };

    const savedAll = makeEl();
    savedAll.setAttribute("data-saved-filter", "all");
    const savedFav = makeEl();
    savedFav.setAttribute("data-saved-filter", "favorites");
    const el = {
      qInput: makeEl({ value: "" }),
      searchClearBtn: makeEl({ hidden: true }),
      sortSelect: makeEl({ value: "name_asc" }),
      btnList: makeEl(),
      btnMap: makeEl(),
      state: makeEl(),
      list: makeEl(),
      savedFilterButtons: [savedAll, savedFav],
    };
    const state = {
      q: "",
      sort: "name_asc",
      viewMode: "list",
      activeTab: "catalog",
      only_saved: false,
      saved_view: false,
    };

    let syncRelevanceCalls = 0;
    let refetchCalls = 0;
    let restoreScrollCalls = 0;
    let switchedMode = "";

    const viewState = createCatalogViewState({
      el,
      state,
      getCurrentCurrency: () => "USD",
      getCurrentLimits: () => ({ min: 0, max: 100000, step: 100 }),
      getFocusUniId: () => "",
      isCurrentCatalog: () => true,
      getCompareController: () => ({ isCompareSelectionMode: () => false }),
      getFilterControls: () => ({
        syncRelevanceSortOption: () => { syncRelevanceCalls += 1; },
        updateSliderVisibility: () => {},
        updateMobileFilterUi: () => {},
      }),
      getLayoutSync: () => ({ restoreScrollPosition: () => { restoreScrollCalls += 1; } }),
      getUnifitBanner: () => ({ update: () => {} }),
      switchView: async (mode) => { switchedMode = mode; },
      refetch: () => { refetchCalls += 1; },
      fetchAndRender: async () => {},
    });

    try {
      viewState.syncViewModeControls();
      assert.equal(el.btnList.disabled, true);
      assert.equal(el.btnList.getAttribute("aria-pressed"), "true");
      assert.equal(el.btnMap.getAttribute("aria-pressed"), "false");

      viewState.setViewModesReady(true);
      state.viewMode = "map";
      viewState.syncViewModeControls();
      assert.equal(el.btnMap.disabled, false);
      assert.equal(el.btnMap.getAttribute("aria-pressed"), "true");

      state.only_saved = true;
      viewState.syncSavedFilterButtons();
      assert.equal(savedFav.getAttribute("aria-pressed"), "true");
      assert.equal(savedAll.getAttribute("aria-pressed"), "false");

      viewState.bindInteractionEvents();
      el.qInput.value = "MIT";
      el.qInput.dispatch("input");
      assert.equal(state.q, "MIT");
      assert.equal(state.sort, "relevance");
      assert.equal(el.searchClearBtn.hidden, false);
      assert.equal(syncRelevanceCalls, 1);
      assert.equal(refetchCalls, 1);

      el.qInput.dispatch("blur");
      assert.equal(timers.size, 1);

      el.searchClearBtn.dispatch("click");
      assert.equal(state.q, "");
      assert.equal(state.sort, "name_asc");
      assert.equal(el.searchClearBtn.hidden, true);
      assert.equal(el.qInput.focusCalls, 1);
      assert.equal(refetchCalls, 2);

      el.btnMap.dispatch("click");
      assert.equal(switchedMode, "map");

      viewState.restoreInitialScrollOnce();
      viewState.restoreInitialScrollOnce();
      assert.equal(restoreScrollCalls, 1);

      viewState.dispose();
      assert.equal(timers.size, 0);
      assert.equal(el.qInput.listenerCount("input"), 0);
      assert.equal(el.btnMap.listenerCount("click"), 0);
      assert.equal(savedAll.listenerCount("click"), 0);
    } finally {
      viewState.dispose();
      global.window.setTimeout = originalSetTimeout;
      global.clearTimeout = originalClearTimeout;
    }
  });
});
