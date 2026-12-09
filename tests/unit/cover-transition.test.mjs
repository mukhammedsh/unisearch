import assert from "node:assert/strict";
import test from "node:test";

globalThis.window = globalThis.window || {
  location: { protocol: "http:", hostname: "127.0.0.1" },
  setTimeout,
  clearTimeout,
};
globalThis.document = globalThis.document || {
  documentElement: { setAttribute() {} },
};
if (!globalThis.navigator?.languages) {
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: { languages: ["en-US"], language: "en-US" },
  });
}
globalThis.localStorage = globalThis.localStorage || {
  getItem() { return null; },
  setItem() {},
};

const {
  clearPendingCatalogRestore,
  computeCoveredImageBox,
  consumePendingCatalogMapState,
  consumePendingCatalogScrollY,
  setPendingCatalogRestore,
  takeReverseCoverHandoff,
} = await import("../../frontend/javascript/components/cover-transition.js");
const {
  computeMapMorphGridSize,
  createMapCoverStandIn,
  getCatalogMapTransitionBridge,
  mountPhotoCoverMorph,
  registerCatalogMapTransitionBridge,
} = await import("../../frontend/javascript/components/cover-transition-map.js");
const { resolveExpectedDetailCoverMode, shouldMorphForwardCover } = await import("../../frontend/javascript/utils/cover-mode.js");
const {
  mountMapPopupStandIn,
  queueReverseMapTransitionRestore,
} = await import("../../frontend/javascript/components/cover-transition-snapshot.js");
const { buildCardMapPreviewData, buildMapTileGrid } = await import("../../frontend/javascript/pages/universities/card-map-preview.js");
const {
  clearUniversitySeed,
  peekUniversitySeed,
  rememberUniversitySeed,
} = await import("../../frontend/javascript/pages/university/seed-preview.js");
const { hasInstantUniversityDetail } = await import("../../frontend/javascript/pages/shared/cache.js");
const {
  loadStaticAdmissionsTranslations,
  loadStaticSnapshotManifest,
  loadStaticUniversityDetail,
  resetStaticSnapshotCache,
} = await import("../../frontend/javascript/utils/static-snapshot.js");
const {
  initUniversityTranslations,
  loadAdmissionsTranslationsForUniversity,
  resetAdmissionsTranslationsCache,
} = await import("../../frontend/javascript/university-translations.js");
const {
  PARKED_VIEW_CLASS,
  evictParkedCatalog,
  getParkedCatalogRecord,
  getParkedCatalogReturnHref,
  hasMatchingParkedCatalog,
  isNodeInParkedCatalog,
  parkCurrentCatalog,
  registerCatalogLifecycle,
  resumeParkedCatalog,
  unregisterCatalogLifecycle,
} = await import("../../frontend/javascript/components/catalog-keep-alive.js");
const { clearAdmissionsContextCache } = await import("../../frontend/javascript/pages/university/admissions-controller.js");

test("computeCoveredImageBox preserves natural aspect ratio and vertical focal offset across card and cover", () => {
  const cardBox = computeCoveredImageBox(
    { left: 500, top: 200, width: 426, height: 160 },
    1600,
    900,
    "50% 60%",
  );
  // Wide card clamps by width (1600 -> 426, height = 239.625); overflow is 160 - 239.625 = -79.625.
  assert.ok(Math.abs(cardBox.width - 426) < 1e-6);
  assert.ok(Math.abs(cardBox.height - 239.625) < 1e-6);
  assert.ok(Math.abs(cardBox.width / cardBox.height - 1600 / 900) < 1e-6);
  assert.ok(Math.abs(cardBox.left - 500) < 1e-6);
  assert.ok(Math.abs(cardBox.top - (200 - 79.625 * 0.6)) < 1e-6);

  const coverBox = computeCoveredImageBox(
    { left: 74, top: 90, width: 1132, height: 382 },
    1600,
    900,
    "50% 50%",
  );
  assert.ok(Math.abs(coverBox.width - 1132) < 1e-6);
  assert.ok(Math.abs(coverBox.height - 636.75) < 1e-6);
  assert.ok(Math.abs(coverBox.width / coverBox.height - 1600 / 900) < 1e-6);
  assert.ok(Math.abs(coverBox.left - 74) < 1e-6);
  assert.ok(Math.abs(coverBox.top - (90 - 254.75 * 0.5)) < 1e-6);
});

test("computeCoveredImageBox centers horizontally when container is narrower than image aspect", () => {
  const rect = { left: 20, top: 40, width: 260, height: 160 };
  const box = computeCoveredImageBox(rect, 1600, 900, "50% 60%");
  const expectedWidth = 160 * (1600 / 900);
  assert.ok(Math.abs(box.height - 160) < 1e-6);
  assert.ok(Math.abs(box.width - expectedWidth) < 1e-6);
  assert.ok(Math.abs(box.top - 40) < 1e-6);
  assert.ok(Math.abs(box.left - (20 + (260 - expectedWidth) * 0.5)) < 1e-6);
});

test("computeCoveredImageBox handles pixel offsets and always covers the full container rect", () => {
  const rect = { left: 100, top: 80, width: 400, height: 150 };
  const box = computeCoveredImageBox(rect, 1200, 900, "left -12px");
  assert.ok(Math.abs(box.left - 100) < 1e-6);
  assert.ok(Math.abs(box.top - 68) < 1e-6);
  assert.ok(box.left <= rect.left);
  assert.ok(box.top <= rect.top);
  assert.ok(box.left + box.width >= rect.left + rect.width);
  assert.ok(box.top + box.height >= rect.top + rect.height);
});

test("shouldMorphForwardCover runs only when the catalog card cover matches the expected detail cover mode", () => {
  assert.equal(shouldMorphForwardCover({
    cardKind: "photo",
    priority: ["photo", "map", "video"],
    hasCoordinates: true,
  }), true);

  assert.equal(shouldMorphForwardCover({
    cardKind: "map",
    priority: ["photo", "map", "video"],
    hasCoordinates: true,
  }), true);

  assert.equal(shouldMorphForwardCover({
    cardKind: "photo",
    savedMode: "map",
    priority: ["photo", "map", "video"],
    hasCoordinates: true,
  }), false);

  assert.equal(shouldMorphForwardCover({
    cardKind: "photo",
    priority: ["map", "photo", "video"],
    hasCoordinates: true,
  }), false);

  assert.equal(shouldMorphForwardCover({
    cardKind: "photo",
    priority: ["map", "photo", "video"],
    hasCoordinates: false,
  }), true);

  assert.equal(shouldMorphForwardCover({
    cardKind: "photo",
    priority: ["video", "photo", "map"],
    videosLoaded: false,
  }), false);

  assert.equal(shouldMorphForwardCover({
    cardKind: "photo",
    priority: ["video", "photo", "map"],
    videosLoaded: true,
    hasVideos: false,
  }), true);

  assert.equal(shouldMorphForwardCover({
    cardKind: "map",
    savedMode: "video",
    priority: ["photo", "map", "video"],
    videosLoaded: true,
    hasVideos: true,
  }), false);

  assert.equal(shouldMorphForwardCover({
    cardKind: "map",
    savedMode: "video",
    priority: ["photo", "map", "video"],
    videosLoaded: true,
    hasVideos: false,
  }), true);
});

test("computeMapMorphGridSize and buildMapTileGrid scale tile grids cleanly while preserving campus center alignment", () => {
  const wide = computeMapMorphGridSize(1132, 382);
  assert.equal(wide.cols % 2, 1);
  assert.ok(wide.cols * 256 >= 1132 + 256);
  assert.ok(wide.rows * 256 >= 382 + 256);

  const coords = { lat: 43.2414, lon: 76.9554 };
  const cardPreview = buildCardMapPreviewData(coords);
  const morphGrid = buildMapTileGrid(coords, { cols: 5, rows: 3, zoom: 15 });
  assert.ok(cardPreview && morphGrid);
  assert.equal(morphGrid.tiles.length, 15);
  // Every tile from the 3x2 card preview must appear inside the centered 5x3 morph grid.
  for (const tile of cardPreview.tiles) {
    assert.ok(morphGrid.tiles.includes(tile), `expected card tile ${tile} inside 5x3 morph grid`);
  }
});

test("resolveExpectedDetailCoverMode resolves photo, map fallback, map priority, and video skip for catalog map transitions", () => {
  assert.equal(resolveExpectedDetailCoverMode({
    hasPhoto: true,
    hasCoordinates: true,
    priority: ["photo", "map", "video"],
  }), "photo");

  // Universities without a campus photo fall back to map cover on the detail page.
  assert.equal(resolveExpectedDetailCoverMode({
    hasPhoto: false,
    hasCoordinates: true,
    priority: ["photo", "map", "video"],
  }), "map");

  assert.equal(resolveExpectedDetailCoverMode({
    hasPhoto: true,
    hasCoordinates: true,
    priority: ["map", "photo", "video"],
  }), "map");

  assert.equal(resolveExpectedDetailCoverMode({
    hasPhoto: true,
    hasCoordinates: true,
    savedMode: "map",
    priority: ["photo", "map", "video"],
  }), "map");

  assert.equal(resolveExpectedDetailCoverMode({
    hasPhoto: true,
    hasCoordinates: true,
    priority: ["video", "photo", "map"],
    videosLoaded: true,
    hasVideos: true,
  }), null);

  const bridge = {
    getMapContainer: () => null,
    getUniversityCoordinates: () => null,
    getUniversityHasPhoto: () => false,
    getOpenPopupCard: () => null,
    prepareForCoverTransition: async () => true,
  };
  registerCatalogMapTransitionBridge(bridge);
  assert.equal(getCatalogMapTransitionBridge(), bridge);
  registerCatalogMapTransitionBridge(null);
  assert.equal(getCatalogMapTransitionBridge(), null);
});

test("pending catalog restore state is one-shot and clears cleanly on fresh forward navigation", () => {
  setPendingCatalogRestore({
    scrollY: 420.6,
    mapState: { center: [42.36, -71.09], zoom: 15, activeUniId: "mit", popupOpen: true, railScrollTop: 180 },
  });
  assert.equal(consumePendingCatalogScrollY(), 421);
  assert.equal(consumePendingCatalogScrollY(), null);

  const restoredMap = consumePendingCatalogMapState();
  assert.deepEqual(restoredMap, { center: [42.36, -71.09], zoom: 15, activeUniId: "mit", popupOpen: true, railScrollTop: 180 });
  assert.equal(consumePendingCatalogMapState(), null);

  setPendingCatalogRestore({ scrollY: 300, mapState: { center: [51.09, 71.4], zoom: 14, activeUniId: "nu", popupOpen: false, railScrollTop: 0 } });
  clearPendingCatalogRestore();
  assert.equal(consumePendingCatalogScrollY(), null);
  assert.equal(consumePendingCatalogMapState(), null);
});

test("queueReverseMapTransitionRestore preserves saved map camera alongside the zoom-15 morph frame", () => {
  queueReverseMapTransitionRestore({
    snap: {
      scrollY: 120,
      mapState: { center: [48.85, 2.35], zoom: 6, activeUniId: "mit", popupOpen: true, railScrollTop: 240 },
    },
    mapCoords: { lat: 42.36, lon: -71.09 },
    universityId: "mit",
  });
  assert.equal(consumePendingCatalogScrollY(), 120);
  assert.deepEqual(consumePendingCatalogMapState(), {
    center: [48.85, 2.35],
    zoom: 6,
    morphCenter: [42.36, -71.09],
    morphZoom: 15,
    activeUniId: "mit",
    popupOpen: true,
    railScrollTop: 240,
  });

  // Direct "Show on map" without snapshot starts at campus zoom 15 without opening a duplicate popup.
  queueReverseMapTransitionRestore({
    snap: null,
    mapCoords: { lat: 42.36, lon: -71.09 },
    universityId: "mit",
  });
  assert.equal(consumePendingCatalogScrollY(), 0);
  assert.deepEqual(consumePendingCatalogMapState(), {
    center: [42.36, -71.09],
    zoom: 15,
    activeUniId: "mit",
    popupOpen: false,
    railScrollTop: 0,
  });
});

test("takeReverseCoverHandoff ignores non-university forward navigations without consuming pending catalog state", () => {
  const prevBody = globalThis.document.body;
  globalThis.document.body = { dataset: { page: "universities" } };
  try {
    const result = takeReverseCoverHandoff(
      new URL("http://127.0.0.1/index.html?page=2&view=list"),
      new URL("http://127.0.0.1/university.html?id=mit"),
    );
    assert.equal(result, null);
  } finally {
    globalThis.document.body = prevBody;
  }
});

test("createMapCoverStandIn supports custom saved camera zoom without a centered campus pin", () => {
  const prevCreate = globalThis.document.createElement;
  const makeNode = (tag) => {
    const attrs = new Map();
    const styles = new Map();
    return {
      tagName: tag.toUpperCase(),
      className: "",
      children: [],
      style: { setProperty(k, v) { styles.set(k, v); }, getPropertyValue(k) { return styles.get(k) || ""; } },
      setAttribute(k, v) { attrs.set(k, String(v)); },
      getAttribute(k) { return attrs.get(k) ?? null; },
      append(...nodes) { this.children.push(...nodes); },
    };
  };
  globalThis.document.createElement = makeNode;
  try {
    const standIn = createMapCoverStandIn(
      { lat: 1.2966, lon: 103.7764 },
      { width: 640, height: 420, zoom: 12, showPin: false },
      "d-cover-handoff",
    );
    assert.ok(standIn);
    assert.equal(standIn.children.length, 1);
    const tiles = standIn.children[0].children;
    assert.ok(tiles.length > 0);
    assert.ok(tiles.every((img) => String(img.src).includes("/12/")));
  } finally {
    globalThis.document.createElement = prevCreate;
  }
});

test("mountMapPopupStandIn skips mounting when the map container was resized and mounts when matching", () => {
  const prevCreate = globalThis.document.createElement;
  const prevHTMLElement = globalThis.HTMLElement;
  const prevHTMLImageElement = globalThis.HTMLImageElement;
  class FakeElement {
    constructor(tag = "div") {
      this.tagName = tag.toUpperCase();
      this.className = "";
      this.children = [];
      this.removed = false;
    }
    setAttribute() {}
    append(...nodes) { this.children.push(...nodes); }
    remove() { this.removed = true; }
    getBoundingClientRect() { return this._rect; }
    querySelector(sel) {
      if (sel === "img.uni-media-img") return this._img || this.children[0]?._img || null;
      return null;
    }
  }
  class FakeImage extends FakeElement {
    constructor() { super("img"); }
  }
  globalThis.HTMLElement = FakeElement;
  globalThis.HTMLImageElement = FakeImage;
  globalThis.document.createElement = (tag) => new FakeElement(tag);
  try {
    const mapContainer = new FakeElement("div");
    mapContainer._rect = { width: 900, height: 560 };
    const popupNode = new FakeElement("div");
    popupNode._img = new FakeImage();

    assert.equal(
      mountMapPopupStandIn(mapContainer, { popupNode, mapWidth: 640, mapHeight: 560 }, "d-cover-handoff"),
      null,
    );
    const mounted = mountMapPopupStandIn(
      mapContainer,
      { popupNode, mapWidth: 900, mapHeight: 560 },
      "d-cover-handoff",
    );
    assert.ok(mounted);
    assert.equal(mounted.targetImg, popupNode._img);
    assert.match(mounted.host.className, /d-cover-handoff--map-popup/);
    assert.match(mounted.host.className, /leaflet-container/);
  } finally {
    globalThis.document.createElement = prevCreate;
    globalThis.HTMLElement = prevHTMLElement;
    globalThis.HTMLImageElement = prevHTMLImageElement;
  }
});

test("rememberUniversitySeed / peekUniversitySeed / clearUniversitySeed manages one-shot card seeds", () => {
  clearUniversitySeed();
  const sample = { id: "mit-usa-cambridge", name: "MIT" };
  rememberUniversitySeed(sample, "http://127.0.0.1/universities/mit-usa-cambridge");
  assert.deepEqual(peekUniversitySeed("mit-usa-cambridge", "http://127.0.0.1/universities/mit-usa-cambridge"), sample);
  assert.equal(peekUniversitySeed("mit-usa-cambridge", "http://127.0.0.1/universities/mit-usa-cambridge?tab=programs"), null);
  assert.equal(peekUniversitySeed("other-uni", "http://127.0.0.1/universities/other-uni"), null);
  clearUniversitySeed();
  assert.equal(peekUniversitySeed("mit-usa-cambridge", "http://127.0.0.1/universities/mit-usa-cambridge"), null);
  assert.equal(typeof clearAdmissionsContextCache, "function");
  clearAdmissionsContextCache();
});

test("hasInstantUniversityDetail returns true for preloaded static-snapshot reviewed universities", async () => {
  const prevFetch = globalThis.fetch;
  const prevSnapshotFlag = globalThis.window.APP_STATIC_SNAPSHOT;
  resetStaticSnapshotCache();
  resetAdmissionsTranslationsCache();
  globalThis.window.APP_STATIC_SNAPSHOT = true;
  globalThis.fetch = async (url) => {
    const target = String(url);
    if (target.endsWith("snapshot/manifest.json")) {
      return new Response(JSON.stringify({
        schema_version: "static-snapshot-1.1",
        reviewed_ids: ["mit-usa-cambridge"],
      }), { status: 200, headers: { "Content-Type": "application/json" } });
    }
    if (target.endsWith("snapshot/translations/eng.json")) {
      return new Response(JSON.stringify({ lang: "eng", data: { university_names: {} } }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    if (target.endsWith("snapshot/universities/eng/mit-usa-cambridge.json")) {
      return new Response(JSON.stringify({
        id: "mit-usa-cambridge",
        admissions_catalog: { availability: "reviewed" },
      }), { status: 200, headers: { "Content-Type": "application/json" } });
    }
    if (target.endsWith("snapshot/admissions/mit-usa-cambridge/translations/eng.json")) {
      return new Response(JSON.stringify({ lang: "eng", data: { admissions_entries: {} } }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    return new Response(null, { status: 404 });
  };
  try {
    await loadStaticSnapshotManifest();
    await initUniversityTranslations(true);
    assert.equal(hasInstantUniversityDetail("mit-usa-cambridge", "eng"), false);
    await loadStaticUniversityDetail("mit-usa-cambridge", "eng");
    assert.equal(hasInstantUniversityDetail("mit-usa-cambridge", "eng"), false);
    await loadStaticAdmissionsTranslations("mit-usa-cambridge", "eng");
    assert.equal(hasInstantUniversityDetail("mit-usa-cambridge", "eng"), true);
    await loadAdmissionsTranslationsForUniversity("mit-usa-cambridge", "eng");
    assert.equal(hasInstantUniversityDetail("mit-usa-cambridge", "eng"), true);
  } finally {
    resetStaticSnapshotCache();
    resetAdmissionsTranslationsCache();
    globalThis.fetch = prevFetch;
    globalThis.window.APP_STATIC_SNAPSHOT = prevSnapshotFlag;
  }
});

test("catalog-keep-alive parks, matches, resumes exact DOM node, and enforces LRU(1) eviction", () => {
  const prevDocument = globalThis.document;
  const prevHTMLElement = globalThis.HTMLElement;
  const prevTitle = prevDocument.title;

  class FakeClassList {
    constructor() {
      this._set = new Set();
    }
    add(...names) {
      names.forEach((n) => this._set.add(n));
    }
    remove(...names) {
      names.forEach((n) => this._set.delete(n));
    }
    contains(name) {
      return this._set.has(name);
    }
  }

  class FakeHTMLElement {
    constructor(tagName, id = "") {
      this.tagName = String(tagName).toUpperCase();
      this.id = id;
      this.classList = new FakeClassList();
      this.attrs = new Map();
      this.children = [];
      this.parentNode = null;
      this.inert = false;
      this.dataset = {};
    }
    get isConnected() {
      let cur = this;
      while (cur) {
        if (cur === fakeBody) return true;
        cur = cur.parentNode;
      }
      return false;
    }
    setAttribute(name, value) {
      this.attrs.set(name, String(value));
    }
    getAttribute(name) {
      return this.attrs.has(name) ? this.attrs.get(name) : null;
    }
    removeAttribute(name) {
      if (name === "id") this.id = "";
      this.attrs.delete(name);
    }
    append(...nodes) {
      for (const node of nodes) {
        if (node.parentNode) node.remove();
        node.parentNode = this;
        this.children.push(node);
      }
    }
    prepend(...nodes) {
      for (const node of [...nodes].reverse()) {
        if (node.parentNode) node.remove();
        node.parentNode = this;
        this.children.unshift(node);
      }
    }
    remove() {
      if (!this.parentNode) return;
      this.parentNode.children = this.parentNode.children.filter((c) => c !== this);
      this.parentNode = null;
    }
    replaceWith(nextNode) {
      if (!this.parentNode) return;
      if (nextNode.parentNode && nextNode !== this) nextNode.remove();
      const idx = this.parentNode.children.indexOf(this);
      if (idx >= 0) {
        nextNode.parentNode = this.parentNode;
        this.parentNode.children.splice(idx, 1, nextNode);
        this.parentNode = null;
      }
    }
    contains(target) {
      if (!target) return false;
      if (target === this) return true;
      return this.children.some((child) => child.contains(target));
    }
    querySelector(selector) {
      const listMatch = selector === "#universitiesList";
      const stack = [...this.children];
      while (stack.length) {
        const node = stack.shift();
        if (listMatch && node.id === "universitiesList") return node;
        stack.push(...node.children);
      }
      return null;
    }
  }

  const fakeBody = new FakeHTMLElement("body");
  const buildCatalogTree = () => {
    const main = new FakeHTMLElement("main", "mainContent");
    const list = new FakeHTMLElement("div", "universitiesList");
    const cardChild = new FakeHTMLElement("a");
    list.append(cardChild);
    main.append(list);
    const footer = new FakeHTMLElement("footer");
    footer.classList.add("site-footer");
    return { main, list, cardChild, footer };
  };

  globalThis.HTMLElement = FakeHTMLElement;
  globalThis.document = {
    title: "Catalog — UniSearch",
    body: fakeBody,
    querySelector(selector) {
      if (selector === `main:not(.${PARKED_VIEW_CLASS})`) {
        return fakeBody.children.find((n) => n.tagName === "MAIN" && !n.classList.contains(PARKED_VIEW_CLASS)) || null;
      }
      if (selector === "footer.site-footer") {
        return fakeBody.children.find((n) => n.tagName === "FOOTER" && n.classList.contains("site-footer")) || null;
      }
      return null;
    },
  };

  try {
    evictParkedCatalog();
    unregisterCatalogLifecycle(null);

    const first = buildCatalogTree();
    fakeBody.append(first.main, first.footer);

    let pauseCalls = 0;
    let resumePayloads = [];
    let disposeCalls = 0;
    const hooks1 = {
      pause: () => { pauseCalls += 1; },
      resume: (payload) => { resumePayloads.push(payload); },
      dispose: () => { disposeCalls += 1; },
    };
    registerCatalogLifecycle(hooks1);

    const catalogUrl = new URL("http://127.0.0.1/index.html?q=mit");
    const detailUrl = new URL("http://127.0.0.1/universities/mit-usa-cambridge");
    const parked = parkCurrentCatalog({
      currentUrl: catalogUrl,
      targetUrl: detailUrl,
      scrollY: 420,
      mode: "map",
      onlySaved: true,
      mapState: { center: [42.36, -71.09], zoom: 13 },
    });

    assert.equal(parked, true);
    assert.equal(pauseCalls, 1);
    assert.equal(first.main.classList.contains(PARKED_VIEW_CLASS), true);
    assert.equal(first.main.getAttribute("aria-hidden"), "true");
    assert.equal(first.main.inert, true);
    assert.equal(first.main.id, "");
    assert.equal(first.footer.isConnected, false);
    assert.equal(isNodeInParkedCatalog(first.cardChild), true);
    assert.equal(hasMatchingParkedCatalog(catalogUrl), true);
    assert.equal(hasMatchingParkedCatalog(new URL("http://127.0.0.1/index.html?q=other")), false);
    assert.equal(getParkedCatalogReturnHref(detailUrl.href), catalogUrl.href);
    assert.equal(getParkedCatalogReturnHref("http://127.0.0.1/universities/stanford-usa-stanford"), null);

    const record = getParkedCatalogRecord();
    assert.equal(record?.mainEl, first.main);
    assert.equal(record?.scrollY, 420);
    assert.equal(record?.mode, "map");

    // Mount active university <main> alongside parked catalog, then resume exact DOM node.
    const uniMain = new FakeHTMLElement("main", "mainContent");
    const uniFooter = new FakeHTMLElement("footer");
    uniFooter.classList.add("site-footer");
    fakeBody.prepend(uniMain);
    fakeBody.append(uniFooter);
    globalThis.document.title = "MIT — UniSearch";
    globalThis.document.body.dataset.page = "university";

    const resumed = resumeParkedCatalog({
      restoreScroll: true,
      targetUniversityId: "mit-usa-cambridge",
      snapToCoords: { lat: 42.36, lon: -71.09 },
    });

    assert.deepEqual(resumed, {
      scrollY: 420,
      mode: "map",
      mapState: { center: [42.36, -71.09], zoom: 13 },
    });
    assert.equal(globalThis.document.querySelector(`main:not(.${PARKED_VIEW_CLASS})`), first.main);
    assert.equal(first.main.id, "mainContent");
    assert.equal(first.main.classList.contains(PARKED_VIEW_CLASS), false);
    assert.equal(first.main.getAttribute("aria-hidden"), null);
    assert.equal(first.main.inert, false);
    assert.equal(first.footer.isConnected, true);
    assert.equal(uniMain.isConnected, false);
    assert.equal(globalThis.document.title, "Catalog — UniSearch");
    assert.equal(globalThis.document.body.dataset.page, "universities");
    assert.equal(resumePayloads.length, 1);
    assert.equal(resumePayloads[0].scrollY, 420);

    // Re-parking a second catalog must evict the first parked instance (LRU cap = 1).
    assert.equal(parkCurrentCatalog({ currentUrl: catalogUrl, targetUrl: detailUrl, scrollY: 100 }), true);
    const second = buildCatalogTree();
    let secondDisposed = 0;
    const hooks2 = { pause() {}, resume() {}, dispose: () => { secondDisposed += 1; } };
    registerCatalogLifecycle(hooks2);
    fakeBody.prepend(second.main);
    assert.equal(
      parkCurrentCatalog({
        currentUrl: new URL("http://127.0.0.1/index.html?q=stanford"),
        targetUrl: new URL("http://127.0.0.1/universities/stanford-usa-stanford"),
        scrollY: 55,
      }),
      true,
    );
    assert.equal(disposeCalls, 1);
    assert.equal(first.main.isConnected, false);
    assert.equal(getParkedCatalogRecord()?.mainEl, second.main);

    evictParkedCatalog();
    assert.equal(secondDisposed, 1);
    assert.equal(second.main.isConnected, false);
    assert.equal(getParkedCatalogRecord(), null);
  } finally {
    evictParkedCatalog();
    unregisterCatalogLifecycle(null);
    globalThis.document = prevDocument;
    if (prevDocument) prevDocument.title = prevTitle;
    globalThis.HTMLElement = prevHTMLElement;
  }
});

test("mountPhotoCoverMorph interpolates the card bottom vignette scrim smoothly in both directions", () => {
  const prevDocument = globalThis.document;
  const animationsLog = [];
  const createNode = (tag) => {
    const node = {
      tagName: tag.toUpperCase(),
      className: "",
      alt: "",
      decoding: "",
      src: "",
      style: {},
      attributes: new Map(),
      children: [],
      setAttribute(k, v) { this.attributes.set(k, v); },
      append(...items) { this.children.push(...items); },
      remove() { this.removed = true; },
      animate(keyframes, options) {
        const entry = { node, keyframes, options, played: false, paused: false, cancelled: false };
        animationsLog.push(entry);
        return {
          pause() { entry.paused = true; },
          play() { entry.played = true; },
          cancel() { entry.cancelled = true; },
        };
      },
    };
    return node;
  };
  const body = createNode("body");
  globalThis.document = {
    body,
    createElement: createNode,
  };

  try {
    const fromState = {
      rect: { left: 100, top: 200, right: 400, bottom: 360, width: 300, height: 160 },
      natW: 1600,
      natH: 900,
      objectPosition: "50% 60%",
      radius: "16px 16px 0px 0px",
      src: "/cover.jpg",
    };
    const toState = {
      rect: { left: 40, top: 80, right: 1040, bottom: 480, width: 1000, height: 400 },
      objectPosition: "50% 50%",
      radius: "16px 16px 0px 0px",
    };

    const forward = mountPhotoCoverMorph({
      fromState,
      toState,
      direction: "forward",
      cw: 1280,
      ch: 800,
      duration: 240,
      easing: "ease",
      stageClass: "vt-uni-cover-stage",
      nameClass: "vt-uni-cover",
      clipClass: "vt-uni-cover-clip",
      imgClass: "vt-uni-cover-img",
    });
    assert.ok(forward);
    assert.equal(forward.animations.length, 3);
    const forwardScrimAnim = animationsLog.find((entry) => entry.node.className === "vt-uni-cover-scrim");
    assert.ok(forwardScrimAnim);
    assert.equal(forwardScrimAnim.keyframes[0].opacity, 1);
    assert.equal(forwardScrimAnim.keyframes[1].opacity, 0);
    assert.equal(forwardScrimAnim.paused, true);
    forward.play();
    assert.equal(forwardScrimAnim.played, true);
    forward.dispose();
    assert.equal(forwardScrimAnim.cancelled, true);

    animationsLog.length = 0;
    const reverse = mountPhotoCoverMorph({
      fromState: { ...fromState, rect: toState.rect },
      toState: { ...toState, rect: fromState.rect },
      direction: "reverse",
      cw: 1280,
      ch: 800,
      duration: 240,
      easing: "ease",
      stageClass: "vt-uni-cover-stage",
      nameClass: "vt-uni-cover",
      clipClass: "vt-uni-cover-clip",
      imgClass: "vt-uni-cover-img",
    });
    assert.ok(reverse);
    const reverseScrimAnim = animationsLog.find((entry) => entry.node.className === "vt-uni-cover-scrim");
    assert.ok(reverseScrimAnim);
    assert.equal(reverseScrimAnim.keyframes[0].opacity, 0);
    assert.equal(reverseScrimAnim.keyframes[1].opacity, 1);
    reverse.dispose();
  } finally {
    globalThis.document = prevDocument;
  }
});
