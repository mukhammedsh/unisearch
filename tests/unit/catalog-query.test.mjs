import "./setup.mjs";
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { createCatalogQuery } from "../../frontend/javascript/pages/universities/catalog-query.js";

describe("createCatalogQuery", () => {
  test("commitFilterChange applies patch, clears focus, persists, debounces refetch, resets page=1, and clears scroll", async () => {
    const state = { country: "", city: "", page: 4 };
    const events = [];
    const savedSnapshots = [];

    const query = createCatalogQuery({
      state,
      debounceMs: 15,
      save: (snapshot) => {
        savedSnapshots.push({ ...snapshot });
        events.push("save");
      },
      onClearFocus: () => events.push("clearFocus"),
      onClearScroll: () => events.push("clearScroll"),
      onBeforeFetch: () => events.push("beforeFetch"),
      onFetch: () => events.push(`fetch:p${state.page}:${state.country}:${state.city}`),
    });

    try {
      query.commitFilterChange({ country: "USA" });
      assert.equal(state.country, "USA");
      assert.equal(state.page, 4, "debounced commit waits until timer fires to reset page");

      // Second rapid change coalesces into a single debounced fetch.
      query.commitFilterChange((draft) => {
        draft.city = "Boston";
      });
      assert.equal(state.city, "Boston");
      assert.equal(events.filter((e) => e.startsWith("fetch:")).length, 0);

      await new Promise((resolve) => setTimeout(resolve, 40));

      assert.equal(state.page, 1);
      assert.deepEqual(events.filter((e) => e.startsWith("fetch:")), ["fetch:p1:USA:Boston"]);
      assert.equal(events.filter((e) => e === "clearFocus").length, 2);
      assert.equal(events.filter((e) => e === "clearScroll").length, 1);
      assert.equal(events.filter((e) => e === "beforeFetch").length, 1);
      assert.equal(savedSnapshots.length, 3);
      assert.equal(savedSnapshots.at(-1).page, 1);
    } finally {
      query.dispose();
    }
  });

  test("isMobileEditing suppresses persist and refetch until forced or applied immediately", async () => {
    const state = { country: "", page: 3 };
    let mobileEditing = true;
    let focusCleared = 0;
    let scrollCleared = 0;
    let beforeFetch = 0;
    let saves = 0;
    const fetches = [];

    const query = createCatalogQuery({
      state,
      debounceMs: 10,
      isMobileEditing: () => mobileEditing,
      save: () => { saves += 1; },
      onClearFocus: () => { focusCleared += 1; },
      onClearScroll: () => { scrollCleared += 1; },
      onBeforeFetch: () => { beforeFetch += 1; },
      onFetch: (opts) => { fetches.push({ page: state.page, country: state.country, opts }); },
    });

    try {
      query.commitFilterChange({ country: "Japan" });
      assert.equal(state.country, "Japan", "draft state still updates inside mobile editor");
      assert.equal(state.page, 3);
      assert.equal(focusCleared, 0);
      assert.equal(saves, 0);

      await new Promise((resolve) => setTimeout(resolve, 25));
      assert.equal(fetches.length, 0);

      // Apply with { immediate: true, force: true } even while mobileEditing flag is still true.
      query.commitFilterChange(null, { immediate: true, force: true, fetchOptions: { source: "mobile" } });
      assert.equal(state.page, 1);
      assert.equal(focusCleared, 1);
      assert.equal(scrollCleared, 1);
      assert.equal(beforeFetch, 1);
      assert.equal(saves, 1);
      assert.deepEqual(fetches, [{ page: 1, country: "Japan", opts: { source: "mobile" } }]);

      mobileEditing = false;
      query.commitFilterChange({ country: "Canada" }, { immediate: true });
      assert.equal(fetches.length, 2);
      assert.equal(fetches[1].country, "Canada");
    } finally {
      query.dispose();
    }
  });

  test("setPage updates state.page (clamped >= 1), cancels pending debounce, clears scroll, and fetches without resetting to 1", async () => {
    const state = { country: "USA", page: 1 };
    let scrollCleared = 0;
    const fetchedPages = [];

    const query = createCatalogQuery({
      state,
      debounceMs: 20,
      save: () => {},
      onClearScroll: () => { scrollCleared += 1; },
      onFetch: () => { fetchedPages.push(state.page); },
    });

    try {
      // Queue a debounced filter change, then change page before it fires.
      query.commitFilterChange({ country: "UK" });
      query.setPage(3);
      assert.equal(state.page, 3);
      assert.equal(scrollCleared, 1);
      assert.deepEqual(fetchedPages, [3]);

      await new Promise((resolve) => setTimeout(resolve, 40));
      assert.equal(state.page, 3, "pending debounced timer must not reset page back to 1");
      assert.deepEqual(fetchedPages, [3]);

      query.setPage(0, { fetch: false });
      assert.equal(state.page, 1);
      assert.deepEqual(fetchedPages, [3]);

      query.setPage(4.8);
      assert.equal(state.page, 4);
      assert.deepEqual(fetchedPages, [3, 4]);
    } finally {
      query.dispose();
    }
  });

  test("resetAndFetch resets page to 1, clears scroll, persists, and triggers immediate fetch with options", async () => {
    const state = { q: "", page: 5 };
    const order = [];

    const query = createCatalogQuery({
      state,
      debounceMs: 20,
      save: () => order.push(`save:p${state.page}`),
      onClearScroll: () => order.push("clearScroll"),
      onFetch: (opts) => order.push(`fetch:p${state.page}:${Boolean(opts?.preserveVisibleResults)}`),
    });

    try {
      query.commitFilterChange({ q: "stale" });
      order.length = 0;

      query.resetAndFetch({ preserveVisibleResults: true });
      assert.equal(state.page, 1);
      assert.deepEqual(order, ["clearScroll", "save:p1", "fetch:p1:true"]);

      await new Promise((resolve) => setTimeout(resolve, 40));
      assert.deepEqual(order, ["clearScroll", "save:p1", "fetch:p1:true"], "debounced refetch was cancelled");
    } finally {
      query.dispose();
    }
  });

  test("dispose cancels pending debounced refetch and blocks further fetches; isActive gates inactive sessions", async () => {
    const state = { country: "", page: 2 };
    let active = false;
    let fetchCount = 0;

    const inactiveQuery = createCatalogQuery({
      state,
      debounceMs: 10,
      isActive: () => active,
      save: () => {},
      onFetch: () => { fetchCount += 1; },
    });

    try {
      inactiveQuery.commitFilterChange({ country: "Germany" });
      await new Promise((resolve) => setTimeout(resolve, 25));
      assert.equal(fetchCount, 0, "inactive session skips fetch when timer fires");

      active = true;
      inactiveQuery.commitFilterChange({ country: "France" });
      inactiveQuery.dispose();
      await new Promise((resolve) => setTimeout(resolve, 25));
      assert.equal(fetchCount, 0, "disposed query cancels pending timer and never fetches");

      inactiveQuery.setPage(3);
      inactiveQuery.resetAndFetch();
      assert.equal(fetchCount, 0, "disposed query ignores subsequent transitions");
    } finally {
      inactiveQuery.dispose();
    }
  });
});
