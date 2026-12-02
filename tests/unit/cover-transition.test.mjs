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
  getCatalogMapTransitionBridge,
  registerCatalogMapTransitionBridge,
  resolveExpectedDetailCoverMode,
  shouldMorphForwardCover,
} = await import("../../frontend/javascript/components/cover-transition-map.js");
const {
  queueReverseMapTransitionRestore,
} = await import("../../frontend/javascript/components/cover-transition-snapshot.js");
const { buildCardMapPreviewData, buildMapTileGrid } = await import("../../frontend/javascript/pages/universities/card-map-preview.js");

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
