import "./setup.mjs";
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  bindMapResultsPanelClicks,
  buildMapPopupOptions,
  buildMapResultsOrder,
  buildUniversityMarker,
  enhanceMapPopupCloseButton,
  filterUniqueMapItems,
  hydrateMapMarkerPopup,
  refreshMapResultsFooterView,
  renderFullMapPopupHtml,
  renderMapAttributionHtml,
  renderMapClusterIconHtml,
  renderMapMarkerIconHtml,
  renderMapPointPopupHtml,
  renderMapResultsEmptyHtml,
  renderMapResultsFooterHtml,
  renderMapResultsFooterInnerHtml,
  renderMapResultsLoadFailedHtml,
  renderMapResultsPanelView,
  resolveMapClusterLabel,
  resolvePreferredActiveMapId,
  updateMapResultsSelectionDom,
} from "../../frontend/javascript/pages/universities/map-results-view.js";
import {
  MAP_FLY_DURATION_S,
  MAP_MIN_ZOOM,
  MAP_NORTH_LATITUDE,
  MAP_OVERVIEW_CENTER,
  MAP_SOUTH_LATITUDE,
  clampMapPointsBounds,
  computeMapFrameAction,
  computePopupPanOffset,
  createMapCameraController,
  extractClampedMapCoordinates,
  isPointInsideBounds,
} from "../../frontend/javascript/pages/universities/map-camera.js";
import {
  buildMapPointsParams,
  buildProfiledMapPointsPayload,
  createMapResultsLoader,
} from "../../frontend/javascript/pages/universities/map-data-loader.js";
import { createUniversitiesMapController } from "../../frontend/javascript/pages/universities/map-controller.js";

describe("map-results-view pure logic and HTML rendering", () => {
  test("buildMapResultsOrder and resolveMapClusterLabel pick the highest-ordered university label", () => {
    const order = buildMapResultsOrder([{ id: "nu" }, { id: "mit" }, { id: "kaznu" }]);
    assert.equal(order.get("nu"), 0);
    assert.equal(order.get("mit"), 1);

    const markers = [
      { options: { uniId: "kaznu", mapLabel: "KazNU", mapRank: 0 } },
      { options: { uniId: "mit", mapLabel: "MIT", mapRank: 5 } },
      { options: { uniId: "unknown", mapLabel: "Other", mapRank: 1 } },
    ];
    assert.deepEqual(resolveMapClusterLabel(markers, order), { text: "MIT", count: "+2" });

    // Falls back to mapRank when neither marker is in the results rail order map.
    const unranked = [
      { options: { uniId: "x1", mapLabel: "B", mapRank: 4 } },
      { options: { uniId: "x2", mapLabel: "A", mapRank: 2 } },
    ];
    assert.deepEqual(resolveMapClusterLabel(unranked, new Map()), { text: "A", count: "+1" });

    assert.equal(resolveMapClusterLabel([{ options: { uniId: "x", mapLabel: "" } }], order), null);
  });

  test("filterUniqueMapItems applies saved/reviewed filters and deduplicates existing and batch items", () => {
    const raw = [
      { id: "mit", admissions_catalog: { availability: "reviewed" } },
      { id: "nu", admissions_catalog: { availability: "reviewed" } },
      { id: "nu", admissions_catalog: { availability: "reviewed" } },
      { id: "other", admissions_catalog: { availability: "legacy" } },
      { id: "" },
    ];
    const filtered = filterUniqueMapItems(raw, {
      existingItems: [{ id: "mit" }],
      onlySaved: true,
      onlyReviewed: true,
      savedUniversityIds: new Set(["mit", "nu", "other"]),
    });
    assert.deepEqual(filtered.map((u) => u.id), ["nu"]);
  });

  test("resolvePreferredActiveMapId preserves active selection before focus fallback", () => {
    const items = [{ id: "mit" }, { id: "nu" }];
    assert.equal(resolvePreferredActiveMapId(items, "nu", "mit"), "nu");
    assert.equal(resolvePreferredActiveMapId(items, "missing", "mit"), "mit");
    assert.equal(resolvePreferredActiveMapId(items, "missing", "also-missing"), "");
  });

  test("footer, empty, load-failed, marker, cluster, attribution, and popup HTML templates render safely", () => {
    const loadingFooter = renderMapResultsFooterHtml({
      shown: 100, total: 250, hasMore: true, loadingMore: true, loadFailed: false,
    }).toString();
    assert.ok(loadingFooter.includes('data-map-results-footer'));
    assert.ok(loadingFooter.includes('disabled'));
    assert.ok(loadingFooter.includes("ui-spinner ui-spinner--xs"));

    const retryFooter = renderMapResultsFooterInnerHtml({
      shown: 100, total: 250, hasMore: true, loadingMore: false, loadFailed: true,
    }).toString();
    assert.ok(retryFooter.includes('data-action="load-more-map-results"'));
    assert.ok(!retryFooter.includes("disabled"));

    const completeFooter = renderMapResultsFooterInnerHtml({
      shown: 42, total: 42, hasMore: false, loadingMore: false, loadFailed: false,
    }).toString();
    assert.ok(completeFooter.includes("u-map-results-complete"));

    const savedEmpty = renderMapResultsEmptyHtml({ isSavedView: true, savedCount: 0 }).toString();
    const catalogEmpty = renderMapResultsEmptyHtml({ isSavedView: false, savedCount: 0 }).toString();
    assert.ok(savedEmpty.includes("u-map-results-empty"));
    assert.notEqual(savedEmpty, catalogEmpty);

    const failedMarkup = renderMapResultsLoadFailedHtml({
      shown: 0, total: 0, hasMore: true, loadingMore: false, loadFailed: true,
    }).toString();
    assert.ok(failedMarkup.includes('role="alert"'));
    assert.ok(failedMarkup.includes("data-map-results-footer"));

    const loadingPopup = renderMapPointPopupHtml(
      { id: 'u"1', name: 'Test <Uni>', location: { city: "Boston", country: "USA" } },
      { stateName: "loading", linkAttrs: ' target="_blank" rel="noopener noreferrer"' }
    ).toString();
    assert.ok(loadingPopup.includes('data-uni-id="u&quot;1"'));
    assert.ok(loadingPopup.includes("Test &lt;Uni&gt;"));
    assert.ok(loadingPopup.includes("ui-spinner ui-spinner--xs"));
    assert.ok(loadingPopup.includes('target="_blank"'));

    const failedPopup = renderMapPointPopupHtml({ id: "u1", name: "Uni" }, { stateName: "failed" }).toString();
    assert.ok(!failedPopup.includes("ui-spinner"));

    const fullPopup = renderFullMapPopupHtml(
      { id: "mit" },
      { userBudget: 30000, renderCard: (item, budget) => `<article data-id="${item.id}" data-budget="${budget}"></article>` }
    ).toString();
    assert.equal(fullPopup, '<div class="map-card-wrapper"><article data-id="mit" data-budget="30000"></article></div>');

    const labeledMarker = renderMapMarkerIconHtml("MIT <1>").toString();
    assert.ok(labeledMarker.includes("map-university-marker__icon"));
    assert.ok(labeledMarker.includes("MIT &lt;1&gt;"));
    const unlabeledMarker = renderMapMarkerIconHtml("").toString();
    assert.ok(unlabeledMarker.includes("map-university-marker__icon"));
    assert.ok(!unlabeledMarker.includes("map-university-marker__label"));

    const pillCluster = renderMapClusterIconHtml({ text: "KazNU", count: "+3" }, 4).toString();
    assert.ok(pillCluster.includes("map-cluster-pill"));
    assert.ok(pillCluster.includes("map-university-marker__icon"));
    assert.ok(pillCluster.includes("+3"));
    const countCluster = renderMapClusterIconHtml(null, 7).toString();
    assert.ok(countCluster.includes("map-cluster-count"));
    assert.ok(countCluster.includes("map-university-marker__icon"));
    assert.ok(countCluster.includes("7"));

    const attr = renderMapAttributionHtml().toString();
    const attrHref = attr.match(/href="([^"]+)"/)?.[1];
    assert.equal(attrHref, "https://www.openstreetmap.org/copyright");
  });

  test("renderMapResultsPanelView, refreshMapResultsFooterView, updateMapResultsSelectionDom, and buildMapPopupOptions", () => {
    const insertedFragments = [];
    const footerEl = {
      innerHTML: "",
      before(node) { insertedFragments.push(node); },
    };
    const cards = [
      { getAttribute: () => "mit", classList: { active: false, toggle(_c, v) { this.active = v; } } },
      { getAttribute: () => "nu", classList: { active: false, toggle(_c, v) { this.active = v; } } },
    ];
    const listEl = {
      querySelector: (sel) => (sel === "[data-map-results-footer]" ? footerEl : null),
    };
    const container = {
      innerHTML: "",
      querySelector: (sel) => {
        if (sel === ".u-map-results-list") return listEl;
        if (sel === "[data-map-results-footer]") return footerEl;
        return null;
      },
      querySelectorAll: () => cards,
    };

    const origCreate = global.document.createElement;
    global.document.createElement = (tag) => ({ tagName: tag.toUpperCase(), innerHTML: "", get content() { return this.innerHTML; } });
    try {
      const renderCard = (u) => `<div class="uni-card" data-uni-id="${u.id}"></div>`;
      const footerState = { shown: 1, total: 2, hasMore: true, loadingMore: false, loadFailed: false };

      renderMapResultsPanelView({
        container, items: [], allItems: [], append: false,
        activeMapUniId: "", focusUniId: "", footerState, userBudget: 0, renderCard, isSavedView: false, savedCount: 0,
      });
      assert.ok(container.innerHTML.includes("u-map-results-empty"));

      const first = renderMapResultsPanelView({
        container, items: [{ id: "mit" }], allItems: [{ id: "mit" }], append: false,
        activeMapUniId: "", focusUniId: "mit", footerState, userBudget: 0, renderCard, isSavedView: false, savedCount: 0,
      });
      assert.equal(first.activeMapUniId, "mit");
      assert.equal(first.changed, true);
      assert.ok(container.innerHTML.includes('data-uni-id="mit"'));

      // Repeating an identical non-append panel render skips rewriting DOM when dataset signature matches.
      const trackedContainer = {
        ...container,
        dataset: {},
        writes: 0,
        _html: "",
        get innerHTML() { return this._html; },
        set innerHTML(val) { this.writes += 1; this._html = val; },
      };
      const pass1 = renderMapResultsPanelView({
        container: trackedContainer, items: [{ id: "mit" }], allItems: [{ id: "mit" }], append: false,
        activeMapUniId: "", focusUniId: "mit", footerState, userBudget: 0, renderCard, isSavedView: false, savedCount: 0,
      });
      const pass2 = renderMapResultsPanelView({
        container: trackedContainer, items: [{ id: "mit" }], allItems: [{ id: "mit" }], append: false,
        activeMapUniId: "", focusUniId: "mit", footerState, userBudget: 0, renderCard, isSavedView: false, savedCount: 0,
      });
      assert.equal(pass1.changed, true);
      assert.equal(pass2.changed, false);
      assert.equal(trackedContainer.writes, 1);

      renderMapResultsPanelView({
        container, items: [{ id: "nu" }], allItems: [{ id: "mit" }, { id: "nu" }], append: true,
        activeMapUniId: "mit", focusUniId: "", footerState: { ...footerState, shown: 2, hasMore: false },
        userBudget: 0, renderCard, isSavedView: false, savedCount: 0,
      });
      assert.equal(insertedFragments.length, 1);
      assert.ok(String(insertedFragments[0]).includes('data-uni-id="nu"'));
      assert.ok(footerEl.innerHTML.includes("u-map-results-complete"));

      assert.equal(refreshMapResultsFooterView(container, footerState), true);
      assert.equal(refreshMapResultsFooterView(null, footerState), false);

      updateMapResultsSelectionDom(container, "nu");
      assert.equal(cards[0].classList.active, false);
      assert.equal(cards[1].classList.active, true);
    } finally {
      global.document.createElement = origCreate;
    }

    const fakeL = { point: (x, y) => [x, y] };
    assert.equal(buildMapPopupOptions(fakeL, true).minWidth, 220);
    assert.equal(buildMapPopupOptions(fakeL, false).minWidth, 320);
  });

  test("buildUniversityMarker uses aria-label without native title and wires full-opacity tooltip with Escape dismissal", () => {
    const markerEvents = new Map();
    const domEvents = new Map();
    const attrs = new Map();
    const iconEl = {
      dataset: {},
      setAttribute: (k, v) => attrs.set(k, v),
      addEventListener: (type, fn) => {
        const list = domEvents.get(type) || [];
        list.push(fn);
        domEvents.set(type, list);
      },
    };
    let markerOpts = null;
    let tooltipCall = null;
    let tooltipOpen = true;
    const fakeMarker = {
      bindTooltip(content, opts) { tooltipCall = { content, opts }; return this; },
      bindPopup() { return this; },
      on(type, fn) { markerEvents.set(type, fn); return this; },
      getElement: () => iconEl,
      closeTooltip: () => { tooltipOpen = false; },
      isTooltipOpen: () => tooltipOpen,
    };
    const fakeL = {
      divIcon: (opts) => opts,
      marker: (_coords, opts) => { markerOpts = opts; return fakeMarker; },
    };

    const created = buildUniversityMarker(
      fakeL,
      { id: "mit", name: "Massachusetts Institute of Technology", map_label: "MIT", coordinates: { lat: 42.36, lon: -71.09 } },
      0,
      {
        popupOptions: {},
        findLoadedCard: () => null,
        renderCard: () => "",
        universityLinkAttrs: () => "",
        getActiveMapUniId: () => "",
        onPopupOpen: () => {},
        onFlyToMarker: () => {},
      }
    );

    assert.equal(created?.uniId, "mit");
    assert.equal("title" in markerOpts, false);
    assert.equal(tooltipCall?.opts?.opacity, 1);
    assert.deepEqual(tooltipCall?.opts?.offset, [0, -24]);
    assert.equal(tooltipCall?.opts?.className, "map-university-tooltip");

    markerEvents.get("add")();
    markerEvents.get("add")();
    assert.equal(attrs.get("aria-label"), "MIT — Massachusetts Institute of Technology");
    assert.equal(domEvents.get("keydown")?.length, 1);

    let stopped = false;
    domEvents.get("keydown")[0]({ key: "Escape", stopPropagation: () => { stopped = true; } });
    assert.equal(tooltipOpen, false);
    assert.equal(stopped, true);
  });

  test("buildUniversityMarker suppresses hover tooltips while its popup card is open", () => {
    const markerEvents = new Map();
    let popupOpen = false;
    let tooltipOpen = false;
    let popupOpenCalls = 0;
    const fakeMarker = {
      bindTooltip() { return this; },
      bindPopup() { return this; },
      on(type, fn) { markerEvents.set(type, fn); return this; },
      getElement: () => null,
      closeTooltip: () => { tooltipOpen = false; },
      isTooltipOpen: () => tooltipOpen,
      isPopupOpen: () => popupOpen,
    };
    const fakeL = {
      divIcon: (opts) => opts,
      marker: () => fakeMarker,
    };

    buildUniversityMarker(
      fakeL,
      { id: "mit", name: "MIT", map_label: "MIT", coordinates: { lat: 42.36, lon: -71.09 } },
      0,
      {
        popupOptions: {},
        findLoadedCard: () => null,
        renderCard: () => "",
        universityLinkAttrs: () => "",
        getActiveMapUniId: () => "",
        onPopupOpen: () => { popupOpenCalls += 1; },
        onFlyToMarker: () => {},
      }
    );

    // When popup is closed, opening tooltip stays open.
    tooltipOpen = true;
    markerEvents.get("tooltipopen")();
    assert.equal(tooltipOpen, true);

    // Opening popup closes any active tooltip and forwards to onPopupOpen.
    popupOpen = true;
    markerEvents.get("popupopen")();
    assert.equal(tooltipOpen, false);
    assert.equal(popupOpenCalls, 1);

    // Re-hovering marker while popup is open immediately closes tooltip.
    tooltipOpen = true;
    markerEvents.get("tooltipopen")();
    assert.equal(tooltipOpen, false);

    // Once popup closes, tooltip is allowed again.
    popupOpen = false;
    tooltipOpen = true;
    markerEvents.get("tooltipopen")();
    assert.equal(tooltipOpen, true);
  });
});

describe("map-camera pure geometry and camera controller", () => {
  test("extractClampedMapCoordinates ignores invalid points and clamps latitude into [-55, 70]", () => {
    const coords = extractClampedMapCoordinates([
      { coordinates: { lat: 85, lon: 10 } },
      { coordinates: { lat: -80, lon: -20 } },
      { coordinates: { lat: "", lon: 10 } },
      { coordinates: { lat: "bad", lon: 10 } },
      { coordinates: null },
    ]);
    assert.deepEqual(coords, [[70, 10], [-55, -20]]);
  });

  test("computeMapFrameAction selects none, single, bounds, or overview appropriately", () => {
    assert.deepEqual(computeMapFrameAction([]), { type: "none" });
    assert.deepEqual(computeMapFrameAction([[42.36, -71.09]]), { type: "single", center: [42.36, -71.09], zoom: 11 });

    const fewWide = [[40, -120], [50, 120]];
    assert.equal(computeMapFrameAction(fewWide).type, "bounds");

    const manyNarrow = Array.from({ length: 15 }, (_, i) => [40 + i * 0.1, 10 + i]);
    assert.equal(computeMapFrameAction(manyNarrow).type, "bounds");

    const manyWide = Array.from({ length: 15 }, (_, i) => [40, -100 + i * 15]);
    assert.deepEqual(computeMapFrameAction(manyWide), {
      type: "overview", center: MAP_OVERVIEW_CENTER, zoom: MAP_MIN_ZOOM,
    });
  });

  test("computePopupPanOffset, clampMapPointsBounds, and isPointInsideBounds handle edges and antimeridian wrap", () => {
    const mapRect = { left: 0, right: 400, top: 0, bottom: 300 };
    assert.deepEqual(computePopupPanOffset({ left: 40, right: 200, top: 30, bottom: 200 }, mapRect, 20), [0, 0]);
    assert.deepEqual(computePopupPanOffset({ left: 5, right: 150, top: 10, bottom: 100 }, mapRect, 20), [-15, -10]);
    assert.deepEqual(computePopupPanOffset({ left: 250, right: 410, top: 200, bottom: 315 }, mapRect, 20), [30, 35]);

    const clamped = clampMapPointsBounds({
      getWest: () => -240, getSouth: () => -85, getEast: () => 240, getNorth: () => 89,
    });
    assert.deepEqual(clamped, {
      west: -180, south: MAP_SOUTH_LATITUDE, east: 180, north: MAP_NORTH_LATITUDE,
    });

    assert.equal(isPointInsideBounds({ coordinates: { lat: 40, lon: 10 } }, { west: 0, east: 20, south: 30, north: 50 }), true);
    assert.equal(isPointInsideBounds({ coordinates: { lat: 40, lon: 25 } }, { west: 0, east: 20, south: 30, north: 50 }), false);
    assert.equal(isPointInsideBounds({ coordinates: { lat: 40, lon: 175 } }, { west: 170, east: -170, south: 30, north: 50 }), true);
    assert.equal(isPointInsideBounds({ coordinates: { lat: 40, lon: -175 } }, { west: 170, east: -170, south: 30, north: 50 }), true);
    assert.equal(isPointInsideBounds({ coordinates: { lat: 40, lon: 0 } }, { west: 170, east: -170, south: 30, north: 50 }), false);
  });

  test("createMapCameraController frames, flies, pans popups, and detaches listeners/timers on dispose", () => {
    const events = [];
    let panStopped = 0;
    const moveEndHandlers = new Set();
    const mapInstance = {
      _panAnim: { stop() { panStopped += 1; } },
      invalidateSize: () => events.push("invalidate"),
      setView: (c, z) => events.push(["setView", c, z]),
      fitBounds: () => events.push("fitBounds"),
      closePopup: () => events.push("closePopup"),
      flyTo: (latLng, zoom) => events.push(["flyTo", latLng, zoom]),
      panTo: (latLng) => events.push(["panTo", latLng]),
      panBy: (delta) => events.push(["panBy", delta]),
      getCenter: () => [42.36, -71.09],
      distance: () => 5,
      on: (type, fn) => { if (type === "moveend") moveEndHandlers.add(fn); },
      off: (type, fn) => { if (type === "moveend") moveEndHandlers.delete(fn); },
      once: (type, fn) => { if (type === "moveend") fn(); },
    };
    let popupOpened = 0;
    const marker = {
      getLatLng: () => [42.36, -71.09],
      setZIndexOffset: () => {},
      openPopup: () => { popupOpened += 1; },
      getPopup: () => ({
        isOpen: () => false,
        getElement: () => ({ getBoundingClientRect: () => ({ left: 5, right: 120, top: 5, bottom: 100 }) }),
      }),
    };
    const origL = global.window.L;
    global.window.L = { latLngBounds: (c) => c };
    const selected = [];
    const markers = new Map([["mit", marker]]);
    let focusDone = false;

    try {
      const camera = createMapCameraController({
        getMapInstance: () => mapInstance,
        getMapContainer: () => ({ getBoundingClientRect: () => ({ left: 0, right: 400, top: 0, bottom: 300 }) }),
        getMarkersByUniId: () => markers,
        getMapResultsItems: () => [{ id: "nu", coordinates: { lat: 51.09, lon: 71.4 } }],
        getActiveMapUniId: () => "",
        updateSelection: (id) => selected.push(id),
        isMapMode: () => true,
        isDisposed: () => false,
        setSuppressCloseClear: () => {},
      });

      camera.frameToVisibleResults([{ coordinates: { lat: 42.36, lon: -71.09 } }]);
      assert.ok(events.some((e) => Array.isArray(e) && e[0] === "setView"));

      camera.focusUniversity("nu", { fly: true, zoom: 14 });
      assert.equal(camera.hasPendingFocus(), true);
      assert.ok(panStopped >= 1);

      camera.focusUniversity("mit", { fly: false, openPopup: true });
      assert.equal(popupOpened, 1);

      camera.flyToUniversity("mit", [42.36, -71.09], { openPopup: true, zoom: 16 });
      assert.equal(moveEndHandlers.size, 1);
      camera.dispose();
      assert.equal(moveEndHandlers.size, 0);

      camera.ensurePopupFitsInMap(marker);
      assert.ok(events.some((e) => Array.isArray(e) && e[0] === "panBy"));

      markers.set("nu", marker);
      camera.applyPostUpdateFocus({
        focusUniId: "mit",
        isFocusDone: () => focusDone,
        setFocusDone: (v) => { focusDone = v; },
      });
      assert.equal(focusDone, true);
      assert.ok(selected.includes("mit"));
      assert.equal(camera.hasPendingFocus(), false);
      assert.equal(popupOpened, 3);
    } finally {
      global.window.L = origL;
    }
  });
});

describe("map-data-loader pure params & map-controller disposal", () => {
  test("buildMapPointsParams strips paging/sort/ai keys, drops major under uni_ai, and clamps bounds", () => {
    const base = new URLSearchParams("country=USA&major=CS&page=2&limit=24&sort=uni_ai&view=map&fields=card");
    const { params, rect } = buildMapPointsParams(
      base,
      { getWest: () => -200, getSouth: () => -70, getEast: () => 190, getNorth: () => 88 },
      { sort: "uni_ai" }
    );
    assert.equal(params.get("country"), "USA");
    assert.equal(params.has("major"), false);
    assert.equal(params.has("page"), false);
    assert.equal(params.has("fields"), false);
    assert.equal(rect.west, -180);
    assert.equal(rect.south, MAP_SOUTH_LATITUDE);

    const payload = buildProfiledMapPointsPayload(Object.fromEntries(params), { budget: 20000 });
    assert.equal(payload.fields, "map");
    assert.equal(payload.limit, 2000);
    assert.equal("west" in payload, false);
  });

  test("createUniversitiesMapController binds delegated clicks and releases listeners and state on dispose", () => {
    const listeners = [];
    const mapResults = {
      innerHTML: "",
      querySelector: () => null,
      querySelectorAll: () => [],
      addEventListener(type, fn, opts) {
        const rec = { type, fn, signal: opts?.signal };
        if (rec.signal) {
          rec.signal.addEventListener("abort", () => {
            const idx = listeners.indexOf(rec);
            if (idx >= 0) listeners.splice(idx, 1);
          }, { once: true });
        }
        listeners.push(rec);
      },
    };
    const state = { viewMode: "list", lastCatalogTotal: 5, saved_view: false };
    const totalEl = { textContent: "5" };
    let persistCalls = 0;
    let sectionUrlSyncs = 0;
    const controller = createUniversitiesMapController({
      el: { mapResults, total: totalEl, list: { style: {} }, pagination: { style: {} }, mapStage: { style: {} } },
      query: { state, persist: () => { persistCalls += 1; } },
      apiState: { profiledEndpointUnavailableUntil: 0, cacheTtlMs: 60000 },
      focus: { getId: () => "", isDone: () => false, setDone: () => {} },
      view: {
        setViewModesReady: () => {},
        syncViewModeControls: () => {},
        setSectionUrl: () => { sectionUrlSyncs += 1; },
        buildParams: () => new URLSearchParams(),
        buildAiSortPayload: () => ({}),
      },
      compare: {
        getSavedUniversityIds: () => new Set(),
        renderCompareTray: () => {},
        syncCardActionState: () => {},
        isCompareSelectionMode: () => false,
        toggleCompareUniversity: () => false,
        openUniversityDetail: () => {},
        universityLinkAttrs: () => "",
      },
      dataFlow: {
        setLastRenderedItems: () => {},
        getLastRenderedItems: () => [],
        fetchUniversities: async () => ({ items: [], total: 0 }),
        fetchAiSort: async () => ({ items: [], total: 0 }),
        fetchAndRender: () => {},
      },
      layoutSync: { scheduleSyncWorkspaceDepth: () => {} },
      unifitBanner: { update: () => {} },
      renderCard: () => "",
      renderRecentlyViewedBar: () => {},
      updateMobileFilterUi: () => {},
    });

    assert.equal(listeners.length, 1);
    controller.resetForEmptySaved();
    assert.equal(totalEl.textContent, "0");
    assert.equal(controller.getMapResultsCount(), 0);
    assert.equal(controller.hasMapInstance(), false);

    controller.switchView("list", false);
    assert.equal(persistCalls, 1);
    assert.equal(sectionUrlSyncs, 0);

    controller.dispose();
    assert.equal(listeners.length, 0);
  });

  test("map rail selects on first click, opens detail on second click, uses fast fly duration, and enhances popup close icon", () => {
    assert.equal(MAP_FLY_DURATION_S, 0.55);

    // Test two-step click behavior on map results rail: first click focuses, second click opens detail.
    let clickHandler = null;
    const container = {
      addEventListener(type, fn) {
        if (type === "click") clickHandler = fn;
      },
    };
    const focused = [];
    const opened = [];
    let activeId = "";
    const abortController = new AbortController();
    bindMapResultsPanelClicks(container, abortController.signal, {
      onLoadMore: () => {},
      isCompareSelectionMode: () => false,
      toggleCompareUniversity: () => {},
      getActiveMapUniId: () => activeId,
      openUniversityDetail: (id) => opened.push(id),
      focusUniversity: (id) => {
        focused.push(id);
        activeId = id;
      },
    });

    class FakeElement {}
    const origElement = global.Element;
    global.Element = FakeElement;
    try {
      const card = Object.assign(new FakeElement(), {
        getAttribute: (name) => (name === "data-uni-id" ? "mit" : null),
        classList: { contains: () => false },
        closest(sel) {
          if (sel === ".u-map-results-list .uni-card[data-uni-id]") return card;
          return null;
        },
      });
      clickHandler({ target: card, preventDefault() {} });
      assert.deepEqual(focused, ["mit"]);
      assert.deepEqual(opened, []);

      clickHandler({ target: card, preventDefault() {} });
      assert.deepEqual(focused, ["mit"]);
      assert.deepEqual(opened, ["mit"]);

      // Popup close button enhancement replaces raw text with Heroicon SVG and localized aria-label.
      const attrs = new Map();
      const closeBtn = Object.assign(new FakeElement(), {
        dataset: {},
        innerHTML: "×",
        setAttribute: (k, v) => attrs.set(k, v),
      });
      enhanceMapPopupCloseButton({ _closeButton: closeBtn });
      assert.ok(closeBtn.innerHTML.includes("<svg"));
      assert.ok(attrs.get("aria-label"));
    } finally {
      global.Element = origElement;
    }
  });

  test("createMapResultsLoader invokes onPanelRendered after rendering loaded map rail items", async () => {
    let renderedCallbacks = 0;
    const mapResultsEl = {
      dataset: {},
      innerHTML: "",
      querySelector: () => null,
      querySelectorAll: () => [],
    };
    const loader = createMapResultsLoader({
      el: { mapResults: mapResultsEl, total: { textContent: "" } },
      query: { state: { viewMode: "map", sort: "rank_asc", only_saved: false, only_reviewed: false, saved_view: false } },
      focus: { getId: () => "" },
      view: {
        buildParams: () => new URLSearchParams("lang=eng&sort=rank_asc"),
        buildAiSortPayload: () => ({}),
      },
      compare: {
        getSavedUniversityIds: () => new Set(),
        renderCompareTray: () => {},
        syncCardActionState: () => {},
      },
      dataFlow: {
        setLastRenderedItems: () => {},
        getLastRenderedItems: () => [],
        fetchUniversities: async () => ({ items: [{ id: "mit" }], total: 1 }),
        fetchAiSort: async () => ({ items: [], total: 0 }),
      },
      layoutSync: { scheduleSyncWorkspaceDepth: () => {} },
      unifitBanner: { update: () => {} },
      getActiveMapUniId: () => "",
      setActiveMapUniId: () => {},
      renderRecentlyViewedBar: () => {},
      updateMobileFilterUi: () => {},
      renderCard: (u) => `<article class="uni-card" data-uni-id="${u.id}"></article>`,
      onOrderChanged: () => {},
      onInitialFrameReady: () => {},
      onPanelRendered: () => { renderedCallbacks += 1; },
      isDisposed: () => false,
    });
    await loader.loadNext({ reset: true, animateResults: false });
    assert.equal(renderedCallbacks, 1);
    loader.dispose();
  });

  test("hydrateMapMarkerPopup updates content without panning when the popup closed during fetch", async () => {
    const contents = [];
    let ensureFitsCalls = 0;
    let syncActionCalls = 0;
    let hydratedId = "";
    const marker = {
      setPopupContent: (markup) => contents.push(markup),
      getPopup: () => ({ isOpen: () => false, update: () => {} }),
    };
    const popupLoads = new Map([
      ["eng:mit-usa-cambridge", Promise.resolve({ id: "mit-usa-cambridge", name: "MIT", location: { city: "Cambridge", country: "USA" } })],
    ]);
    await hydrateMapMarkerPopup(
      marker,
      { id: "mit-usa-cambridge", name: "MIT" },
      {
        isDisposed: () => false,
        isCurrentMarker: (id, target) => id === "mit-usa-cambridge" && target === marker,
        findLoadedCard: () => null,
        popupLoads,
        renderCard: (item) => `<article class="uni-card" data-uni-id="${item.id}">${item.name}</article>`,
        universityLinkAttrs: () => "",
        ensurePopupFitsInMap: () => { ensureFitsCalls += 1; },
        syncCardActionState: () => { syncActionCalls += 1; },
        onHydrated: (id) => { hydratedId = id; },
      },
    );
    assert.equal(contents.length, 2);
    assert.ok(contents[1].includes("MIT"));
    assert.equal(ensureFitsCalls, 0);
    assert.equal(syncActionCalls, 1);
    assert.equal(hydratedId, "mit-usa-cambridge");
  });
});
