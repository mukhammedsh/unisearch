import "./setup.mjs";
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  computeMapSkeletonCardCount,
  computeSkeletonCardCount,
  createCatalogListView,
  filterAndPaginateCatalogItems,
  hashCardMarkup,
  reconcileCatalogCards,
  renderCatalogStateHtml,
  renderLanguageCardSkeletonHtml,
  renderListSkeletonHtml,
  renderMapLoadingSkeletonHtml,
  resolveMlWarningText,
  selectedFilterOptionLabel,
} from "../../frontend/javascript/pages/universities/catalog-list-view.js";
import { createCatalogDataFlow } from "../../frontend/javascript/pages/universities/catalog-data-flow.js";
import { createCatalogQuery } from "../../frontend/javascript/pages/universities/catalog-query.js";
import { createRecentlyViewedController, formatRecentVisitDate } from "../../frontend/javascript/pages/universities/recently-viewed.js";
import { RECENT_UNIVERSITIES_KEY, rememberRecentUniversity, writeIdListStorage } from "../../frontend/javascript/pages/shared/cache.js";
import { resetStaticSnapshotCache } from "../../frontend/javascript/utils/static-snapshot.js";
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
      catalogQuery: { state, commitFilterChange: () => { refetchCalls += 1; }, persist: () => {} },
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

function createMockCardDomEnv() {
  class FakeCardNode {
    constructor(markup) {
      this.markup = markup;
      this.dataset = {};
      this.parent = null;
      this.style = { animationDelay: "" };
      this._classes = new Set(["uni-card"]);
      this.classList = {
        add: (...names) => names.forEach((n) => this._classes.add(n)),
        remove: (...names) => names.forEach((n) => this._classes.delete(n)),
        contains: (n) => this._classes.has(n),
      };
      this.idMatch = String(markup).match(/data-uni-id="([^"]+)"/)?.[1] || "";
    }
    getAttribute(name) {
      return name === "data-uni-id" ? this.idMatch : null;
    }
    addEventListener() {}
    replaceWith(nextNode) {
      if (!this.parent) return;
      const idx = this.parent.children.indexOf(this);
      if (idx >= 0) {
        nextNode.parent = this.parent;
        this.parent.children[idx] = nextNode;
        this.parent.replaceWithCalls += 1;
        this.parent = null;
      }
    }
  }

  const listEl = {
    children: [],
    replaceChildrenCalls: 0,
    replaceWithCalls: 0,
    style: {},
    classList: { add() {}, remove() {}, contains: () => false },
    replaceChildren(...nodes) {
      this.replaceChildrenCalls += 1;
      this.children = nodes.map((node) => {
        node.parent = this;
        return node;
      });
    },
    querySelectorAll(sel) {
      if (sel === ".uni-card") return [...this.children];
      return [];
    },
    querySelector(sel) {
      return this.querySelectorAll(sel)[0] || null;
    },
  };

  const originalCreateElement = global.document.createElement;
  global.document.createElement = (tag) => {
    if (tag === "template") {
      return {
        _innerHTML: "",
        content: { firstElementChild: null },
        set innerHTML(val) {
          this._innerHTML = String(val || "");
          this.content.firstElementChild = this._innerHTML ? new FakeCardNode(this._innerHTML) : null;
        },
        get innerHTML() {
          return this._innerHTML;
        },
      };
    }
    return originalCreateElement ? originalCreateElement.call(global.document, tag) : {};
  };

  return {
    listEl,
    FakeCardNode,
    restore() {
      global.document.createElement = originalCreateElement;
    },
  };
}

describe("reconcileCatalogCards and quiet background catalog refreshes", () => {
  test("reconcileCatalogCards skips unchanged DOM, patches single changed card in place, and reuses nodes on reorder", () => {
    const env = createMockCardDomEnv();
    try {
      const cardA = { id: "mit", markup: '<article class="uni-card" data-uni-id="mit">$90,000</article>' };
      const cardB = { id: "nu", markup: '<article class="uni-card" data-uni-id="nu">$20,000</article>' };

      const first = reconcileCatalogCards(env.listEl, [cardA, cardB]);
      assert.deepEqual(first, { changed: true, structureChanged: true, replacedCount: 2 });
      assert.equal(env.listEl.replaceChildrenCalls, 1);
      const mitNode = env.listEl.children[0];
      const nuNode = env.listEl.children[1];
      assert.equal(mitNode.dataset.cardSig, hashCardMarkup(cardA.markup));

      // Identical payload touches neither replaceChildren nor replaceWith.
      const second = reconcileCatalogCards(env.listEl, [cardA, cardB]);
      assert.deepEqual(second, { changed: false, structureChanged: false, replacedCount: 0 });
      assert.equal(env.listEl.replaceChildrenCalls, 1);
      assert.equal(env.listEl.replaceWithCalls, 0);
      assert.equal(env.listEl.children[0], mitNode);
      assert.equal(env.listEl.children[1], nuNode);

      // Same order with one updated price patches only that card.
      const cardBUpdated = { id: "nu", markup: '<article class="uni-card" data-uni-id="nu">$21,500</article>' };
      const third = reconcileCatalogCards(env.listEl, [cardA, cardBUpdated]);
      assert.deepEqual(third, { changed: true, structureChanged: false, replacedCount: 1 });
      assert.equal(env.listEl.replaceChildrenCalls, 1);
      assert.equal(env.listEl.replaceWithCalls, 1);
      assert.equal(env.listEl.children[0], mitNode);
      assert.notEqual(env.listEl.children[1], nuNode);
      const updatedNuNode = env.listEl.children[1];

      // Reordering reuses identical nodes atomically via replaceChildren.
      const fourth = reconcileCatalogCards(env.listEl, [cardBUpdated, cardA]);
      assert.deepEqual(fourth, { changed: true, structureChanged: true, replacedCount: 0 });
      assert.equal(env.listEl.replaceChildrenCalls, 2);
      assert.equal(env.listEl.children[0], updatedNuNode);
      assert.equal(env.listEl.children[1], mitNode);
    } finally {
      env.restore();
    }
  });

  test("createCatalogDataFlow keeps unchanged cards untouched after stale/rates refreshes and ignores healthy reconnects", async () => {
    const env = createMockCardDomEnv();
    const originalFetch = global.fetch;
    const originalMatchMedia = global.window.matchMedia;
    const originalHtmlElement = global.HTMLElement;
    const originalStaticFlag = global.window.APP_STATIC_SNAPSHOT;
    const originalLocation = global.window.location;
    const originalHistory = global.window.history;
    const originalLocalStorage = global.localStorage;

    const storageMap = new Map();
    global.localStorage = {
      getItem: (k) => (storageMap.has(k) ? storageMap.get(k) : null),
      setItem: (k, v) => { storageMap.set(k, String(v)); },
      removeItem: (k) => { storageMap.delete(k); },
    };
    global.window.APP_STATIC_SNAPSHOT = false;
    global.window.location = { href: "http://localhost/", protocol: "http:", hostname: "localhost", pathname: "/", search: "" };
    global.window.history = { replaceState() {}, pushState() {} };
    global.HTMLElement = env.FakeCardNode;
    global.window.matchMedia = () => ({ matches: false });

    const loadingCalls = [];
    const windowHandlers = new Map();
    let fetchCalls = 0;
    let currentPrice = "$90,000";
    let failNextFetch = false;

    global.fetch = async () => {
      fetchCalls += 1;
      if (failNextFetch) throw new Error("Network down");
      return {
        ok: true,
        status: 200,
        async json() {
          return {
            items: [
              { id: "mit", name: "MIT", price: currentPrice },
              { id: "nu", name: "NU", price: "$20,000" },
            ],
            total: 2,
          };
        },
      };
    };

    const el = {
      list: env.listEl,
      pagination: { children: [], replaceChildren() { this.children = []; }, querySelectorAll: () => [], style: {} },
      total: { textContent: "0", animate: () => ({ finished: Promise.resolve() }) },
      state: { textContent: "" },
    };
    const state = {
      viewMode: "list",
      sort: "rank_asc",
      page: 1,
      limit: 12,
      only_saved: false,
      only_reviewed: false,
      saved_view: false,
      lastCatalogTotal: 0,
    };
    const apiState = {
      cacheTtlMs: 0,
      universitiesFetchCache: new Map(),
      profiledEndpointUnavailableUntil: 0,
      legacyPricesWarningShown: false,
      lastAiFetchKey: "",
      lastAiFetchPayload: null,
      lastAiFetchAt: 0,
      listFetchController: null,
      aiFetchController: null,
    };
    let initialPainted = false;

    const catalogQuery = createCatalogQuery({
      state,
      save: () => {},
      onFetch: (options) => dataFlow.fetchAndRender(options),
    });

    const dataFlow = createCatalogDataFlow({
      el,
      state,
      catalogQuery,
      apiState,
      listView: {
        hasInitialPaint: () => initialPainted,
        markInitialPaint: () => { initialPainted = true; },
        setLoading: (loading, opts = {}) => { loadingCalls.push({ loading, opts }); },
        renderState: () => {},
        buildCatalogEmptyState: () => "",
        showLanguageCardSkeletons: () => {},
        clearLanguageCardSkeletons: () => {},
      },
      viewState: {
        sectionUrlParams: () => new URLSearchParams("sort=rank_asc"),
        buildParams: () => new URLSearchParams("sort=rank_asc&page=1&limit=12"),
        buildAiSortPayload: () => ({}),
        setViewModesReady: () => {},
        syncViewModeControls: () => {},
        restoreInitialScrollOnce: () => {},
        maybeScheduleFirstVisitTour: () => {},
        syncSectionVisibility: async () => {},
      },
      getMapController: () => ({ warmMapMode: () => {} }),
      compareController: {
        getSavedUniversityIds: () => new Set(),
        renderCompareTray: () => {},
        syncCardActionState: () => {},
      },
      filterControls: {
        applyToForm: () => {},
        refreshLocationFilterLabels: () => {},
        updateTradeoffLabels: () => {},
        updateMobileFilterUi: () => {},
        handleCurrencyChanged: () => {},
      },
      layoutSync: { clearSavedScrollPosition: () => {}, scheduleSyncWorkspaceDepth: () => {} },
      unifitBanner: { update: () => {}, applyAISortOptionLabel: () => {} },
      renderRecentlyViewedBar: () => {},
      quickFilters: { render: () => {}, sync: () => {} },
      logTranslationDebug: () => {},
      isCurrentCatalog: () => true,
      renderCard: (u) => `<article class="uni-card" data-uni-id="${u.id}">${u.price}</article>`,
    });

    dataFlow.bindWindowEvents({
      on(_target, names, handler) {
        for (const type of Array.isArray(names) ? names : [names]) windowHandlers.set(type, handler);
      },
    });

    try {
      // Initial fetch mounts cards and animates once.
      await dataFlow.fetchAndRender();
      assert.equal(fetchCalls, 1);
      const replaceChildrenAfterInitial = env.listEl.replaceChildrenCalls;
      assert.equal(env.listEl.children.length, 2);
      assert.equal(env.listEl.children[0].classList.contains("motion-list-item-enter"), true);
      env.listEl.children.forEach((node) => node.classList.remove("motion-list-item-enter"));

      // Healthy app:online-reconnect does not refetch or touch cards.
      windowHandlers.get("app:online-reconnect")();
      await new Promise((resolve) => setTimeout(resolve, 10));
      assert.equal(fetchCalls, 1);

      // Late currencyRatesUpdated with unchanged prices preserves visible results and skips DOM writes.
      loadingCalls.length = 0;
      windowHandlers.get("currencyRatesUpdated")();
      await new Promise((resolve) => setTimeout(resolve, 10));
      assert.equal(fetchCalls, 2);
      assert.equal(loadingCalls[0]?.opts?.preserveResults, true);
      assert.equal(env.listEl.replaceChildrenCalls, replaceChildrenAfterInitial);
      assert.equal(env.listEl.replaceWithCalls, 0);
      assert.equal(env.listEl.children[0].classList.contains("motion-list-item-enter"), false);

      // Late currencyRatesUpdated with one changed price patches only that card without re-animating.
      currentPrice = "$92,000";
      const nuBefore = env.listEl.children[1];
      windowHandlers.get("currencyRatesUpdated")();
      await new Promise((resolve) => setTimeout(resolve, 10));
      assert.equal(fetchCalls, 3);
      assert.equal(env.listEl.replaceChildrenCalls, replaceChildrenAfterInitial);
      assert.equal(env.listEl.replaceWithCalls, 1);
      assert.equal(env.listEl.children[1], nuBefore);
      assert.equal(env.listEl.children[0].classList.contains("motion-list-item-enter"), false);

      // After a failed fetch, app:online-reconnect triggers recovery without animation.
      failNextFetch = true;
      await dataFlow.fetchAndRender();
      failNextFetch = false;
      windowHandlers.get("app:online-reconnect")();
      await new Promise((resolve) => setTimeout(resolve, 10));
      assert.equal(fetchCalls, 5);
    } finally {
      global.fetch = originalFetch;
      global.window.matchMedia = originalMatchMedia;
      global.HTMLElement = originalHtmlElement;
      global.window.APP_STATIC_SNAPSHOT = originalStaticFlag;
      global.window.location = originalLocation;
      global.window.history = originalHistory;
      global.localStorage = originalLocalStorage;
      env.restore();
    }
  });

  test("createCatalogDataFlow does not rewrite or re-animate when backend response matches static snapshot shown via onStale", async () => {
    const env = createMockCardDomEnv();
    const originalFetch = global.fetch;
    const originalMatchMedia = global.window.matchMedia;
    const originalHtmlElement = global.HTMLElement;
    const originalStaticFlag = global.window.APP_STATIC_SNAPSHOT;
    const originalLocation = global.window.location;
    const originalHistory = global.window.history;
    const originalLocalStorage = global.localStorage;

    const storageMap = new Map([
      ["unisearch_profile", JSON.stringify({ studyLevel: "undergraduate" })],
    ]);
    global.localStorage = {
      getItem: (k) => (storageMap.has(k) ? storageMap.get(k) : null),
      setItem: (k, v) => { storageMap.set(k, String(v)); },
      removeItem: (k) => { storageMap.delete(k); },
    };
    resetStaticSnapshotCache();
    global.window.APP_STATIC_SNAPSHOT = true;
    global.window.location = { href: "http://localhost/", protocol: "http:", hostname: "localhost", pathname: "/", search: "" };
    global.window.history = { replaceState() {}, pushState() {} };
    global.HTMLElement = env.FakeCardNode;
    global.window.matchMedia = () => ({ matches: false });

    const mitCard = { id: "mit", name: "MIT", rank: 1, catalog_costs: {} };
    let resolveBackend;
    const backendGate = new Promise((resolve) => { resolveBackend = resolve; });

    global.fetch = async (url) => {
      const target = String(url);
      if (target.includes("snapshot/manifest.json")) {
        return {
          ok: true,
          headers: { get: () => "application/json" },
          async json() { return { schema_version: "static-snapshot-1.1", reviewed_ids: ["mit"] }; },
        };
      }
      if (target.includes("snapshot/catalog/")) {
        return {
          ok: true,
          headers: { get: () => "application/json" },
          async json() {
            return {
              schema_version: "static-snapshot-1.1",
              items: [{ card: mitCard, meta: { study_levels: ["undergraduate"] } }],
            };
          },
        };
      }
      await backendGate;
      return {
        ok: true,
        status: 200,
        async json() {
          return { items: [mitCard], total: 1 };
        },
      };
    };

    const el = {
      list: env.listEl,
      pagination: { children: [], replaceChildren() { this.children = []; }, querySelectorAll: () => [], style: {} },
      total: { textContent: "0", animate: () => ({ finished: Promise.resolve() }) },
      state: { textContent: "" },
    };
    const state = {
      viewMode: "list",
      sort: "rank_asc",
      page: 1,
      limit: 12,
      only_saved: false,
      only_reviewed: false,
      saved_view: false,
      lastCatalogTotal: 0,
    };
    const apiState = {
      cacheTtlMs: 0,
      universitiesFetchCache: new Map(),
      profiledEndpointUnavailableUntil: 0,
      legacyPricesWarningShown: false,
      lastAiFetchKey: "",
      lastAiFetchPayload: null,
      lastAiFetchAt: 0,
      listFetchController: null,
      aiFetchController: null,
    };
    let initialPainted = false;

    const catalogQuery = createCatalogQuery({
      state,
      save: () => {},
      onFetch: (options) => dataFlow.fetchAndRender(options),
    });

    const dataFlow = createCatalogDataFlow({
      el,
      state,
      catalogQuery,
      apiState,
      listView: {
        hasInitialPaint: () => initialPainted,
        markInitialPaint: () => { initialPainted = true; },
        setLoading: () => {},
        renderState: () => {},
        buildCatalogEmptyState: () => "",
        showLanguageCardSkeletons: () => {},
        clearLanguageCardSkeletons: () => {},
      },
      viewState: {
        sectionUrlParams: () => new URLSearchParams("sort=rank_asc"),
        buildParams: () => new URLSearchParams("lang=eng&sort=rank_asc&page=1&limit=12"),
        buildAiSortPayload: () => ({}),
        setViewModesReady: () => {},
        syncViewModeControls: () => {},
        restoreInitialScrollOnce: () => {},
        maybeScheduleFirstVisitTour: () => {},
        syncSectionVisibility: async () => {},
      },
      getMapController: () => ({ warmMapMode: () => {} }),
      compareController: {
        getSavedUniversityIds: () => new Set(),
        renderCompareTray: () => {},
        syncCardActionState: () => {},
      },
      filterControls: {
        applyToForm: () => {},
        refreshLocationFilterLabels: () => {},
        updateTradeoffLabels: () => {},
        updateMobileFilterUi: () => {},
        handleCurrencyChanged: () => {},
      },
      layoutSync: { clearSavedScrollPosition: () => {}, scheduleSyncWorkspaceDepth: () => {} },
      unifitBanner: { update: () => {}, applyAISortOptionLabel: () => {} },
      renderRecentlyViewedBar: () => {},
      quickFilters: { render: () => {}, sync: () => {} },
      logTranslationDebug: () => {},
      isCurrentCatalog: () => true,
      renderCard: (u) => `<article class="uni-card" data-uni-id="${u.id}">${u.name}</article>`,
    });

    try {
      const pending = dataFlow.fetchAndRender();
      for (let tick = 0; tick < 20 && env.listEl.children.length === 0; tick += 1) {
        await new Promise((resolve) => setTimeout(resolve, 2));
      }
      assert.equal(env.listEl.children.length, 1, "snapshot card renders immediately via onStale");
      const snapshotNode = env.listEl.children[0];
      const replaceChildrenAfterSnapshot = env.listEl.replaceChildrenCalls;

      resolveBackend();
      await pending;

      assert.equal(env.listEl.children[0], snapshotNode, "identical backend response keeps existing DOM node");
      assert.equal(env.listEl.replaceChildrenCalls, replaceChildrenAfterSnapshot);
      assert.equal(env.listEl.replaceWithCalls, 0);
      assert.equal(snapshotNode.classList.contains("motion-list-item-enter"), false);
    } finally {
      resetStaticSnapshotCache();
      global.fetch = originalFetch;
      global.window.matchMedia = originalMatchMedia;
      global.HTMLElement = originalHtmlElement;
      global.window.APP_STATIC_SNAPSHOT = originalStaticFlag;
      global.window.location = originalLocation;
      global.window.history = originalHistory;
      global.localStorage = originalLocalStorage;
      env.restore();
    }
  });

  test("createRecentlyViewedController skips rewriting identical markup on repeat renders", () => {
    const originalLocalStorage = global.localStorage;
    const storageMap = new Map();
    global.localStorage = {
      getItem: (k) => (storageMap.has(k) ? storageMap.get(k) : null),
      setItem: (k, v) => { storageMap.set(k, String(v)); },
      removeItem: (k) => { storageMap.delete(k); },
    };

    writeIdListStorage(RECENT_UNIVERSITIES_KEY, ["mit"]);
    let innerHtmlWrites = 0;
    const container = {
      hidden: true,
      _html: "",
      get innerHTML() { return this._html; },
      set innerHTML(val) {
        innerHtmlWrites += 1;
        this._html = String(val || "");
      },
      replaceChildren() { this._html = ""; },
      querySelector(sel) {
        if (sel === "#recentlyViewedBtn" && this._html.includes("recentlyViewedBtn")) {
          return { setAttribute() {}, classList: { toggle() {}, remove() {} }, addEventListener() {} };
        }
        if (sel === "#recentlyViewedPopover" && this._html.includes("recentlyViewedPopover")) {
          return { matches: () => false, classList: { contains: () => false, remove() {}, add() {}, toggle() {} }, addEventListener() {} };
        }
        return null;
      },
      querySelectorAll: () => [],
    };

    const controller = createRecentlyViewedController({
      container,
      getUniversityDisplayNameById: (id) => (id === "mit" ? "MIT" : ""),
      universityLinkAttrs: () => "",
      scheduleSyncWorkspaceDepth: () => {},
    });

    try {
      controller.render();
      controller.render();
      assert.equal(innerHtmlWrites, 1);

      writeIdListStorage(RECENT_UNIVERSITIES_KEY, ["mit", "nu"]);
      controller.render();
      assert.equal(innerHtmlWrites, 1, "unresolvable ID produces same rendered rows and skips rewrite");

      writeIdListStorage(RECENT_UNIVERSITIES_KEY, []);
      controller.render();
      assert.equal(container.hidden, true);
    } finally {
      controller.dispose();
      global.localStorage = originalLocalStorage;
    }
  });

  test("createRecentlyViewedController renders all stored universities beyond 6 with visit timestamps", () => {
    const originalLocalStorage = global.localStorage;
    const storageMap = new Map();
    global.localStorage = {
      getItem: (k) => (storageMap.has(k) ? storageMap.get(k) : null),
      setItem: (k, v) => { storageMap.set(k, String(v)); },
      removeItem: (k) => { storageMap.delete(k); },
    };

    const now = Date.now();
    for (let i = 0; i < 10; i += 1) {
      rememberRecentUniversity(`u-${i}`, now - (9 - i) * 60_000);
    }

    const container = {
      hidden: true,
      _html: "",
      get innerHTML() { return this._html; },
      set innerHTML(val) { this._html = String(val || ""); },
      replaceChildren() { this._html = ""; },
      querySelector(sel) {
        if (sel === "#recentlyViewedBtn" && this._html.includes("recentlyViewedBtn")) {
          return { setAttribute() {}, classList: { toggle() {}, remove() {} }, addEventListener() {} };
        }
        if (sel === "#recentlyViewedPopover" && this._html.includes("recentlyViewedPopover")) {
          return { matches: () => false, classList: { contains: () => false, remove() {}, add() {}, toggle() {} }, addEventListener() {} };
        }
        return null;
      },
      querySelectorAll: () => [],
    };

    const controller = createRecentlyViewedController({
      container,
      getUniversityDisplayNameById: (id) => `University ${id}`,
      universityLinkAttrs: () => "",
      scheduleSyncWorkspaceDepth: () => {},
    });

    try {
      controller.render();
      assert.equal(container.hidden, false);
      const chipMatches = container.innerHTML.match(/class="u-recent__chip"/g) || [];
      assert.equal(chipMatches.length, 10);
      assert.match(container.innerHTML, /<time class="u-recent__date"/);
      assert.ok(container.innerHTML.indexOf("University u-9") < container.innerHTML.indexOf("University u-0"));

      writeIdListStorage(RECENT_UNIVERSITIES_KEY, ["legacy-only"]);
      controller.render();
      assert.doesNotMatch(container.innerHTML, /<time class="u-recent__date"/);
    } finally {
      controller.dispose();
      global.localStorage = originalLocalStorage;
    }
  });

  test("formatRecentVisitDate formats today, yesterday, same-year, and prior-year visits", () => {
    const now = new Date(2026, 11, 2, 16, 0, 0);
    const todayTs = new Date(2026, 11, 2, 14, 20, 0).getTime();
    const yesterdayTs = new Date(2026, 11, 1, 9, 15, 0).getTime();
    const sameYearTs = new Date(2026, 10, 28, 12, 0, 0).getTime();
    const prevYearTs = new Date(2025, 4, 10, 12, 0, 0).getTime();

    assert.deepEqual(formatRecentVisitDate(null, { lang: "eng", now }), { label: "", title: "", iso: "" });
    assert.match(formatRecentVisitDate(todayTs, { lang: "eng", now }).label, /^Today, /);
    assert.match(formatRecentVisitDate(yesterdayTs, { lang: "eng", now }).label, /^Yesterday, /);
    assert.equal(formatRecentVisitDate(sameYearTs, { lang: "eng", now }).label.includes("2026"), false);
    assert.equal(formatRecentVisitDate(prevYearTs, { lang: "eng", now }).label.includes("2025"), true);
    assert.ok(formatRecentVisitDate(todayTs, { lang: "rus", now }).iso.endsWith("Z"));
  });
});
