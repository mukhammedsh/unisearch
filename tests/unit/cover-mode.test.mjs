import assert from "node:assert/strict";
import test from "node:test";
import {
  DEFAULT_COVER_PRIORITY,
  normalizeCoverPriority,
  resolveCoverMode,
  resolveExpectedDetailCoverMode,
} from "../../frontend/javascript/utils/cover-mode.js";
import { SETTING_PREFERRED_COVER } from "../../frontend/javascript/settings.js";
import { APP_EVENTS, emitAppEvent } from "../../frontend/javascript/utils/app-events.js";

globalThis.window = new EventTarget();
const { createCoverModeController } = await import("../../frontend/javascript/pages/university/cover-mode-controller.js");

test("normalizes legacy settings and completes partial orders", () => {
  assert.deepEqual(normalizeCoverPriority(null), DEFAULT_COVER_PRIORITY);
  assert.deepEqual(normalizeCoverPriority("map"), ["map", "photo", "video"]);
  assert.deepEqual(normalizeCoverPriority(["video", " video ", "unknown", "map"]), ["video", "map", "photo"]);
});

test("gallery and transition share the cover decision when video availability is known", () => {
  const cases = [
    [{}, "photo"],
    [{ savedMode: "photo", priority: ["map"], hasCoordinates: true }, "photo"],
    [{ savedMode: "map", hasCoordinates: false }, "photo"],
    [{ priority: ["video", "map"], hasCoordinates: true }, "map"],
    [{ coverAvailable: false, hasCoordinates: true }, "map"],
    [{ coverAvailable: false, hasVideos: true }, "video"],
    [{ coverAvailable: false }, "empty"],
  ];
  for (const [options, expected] of cases) {
    assert.equal(resolveCoverMode(options), expected);
    assert.equal(resolveExpectedDetailCoverMode({
      ...options,
      hasPhoto: options.coverAvailable ?? true,
      hasCoordinates: options.hasCoordinates ?? false,
      videosLoaded: true,
    }), expected === "photo" || expected === "map" ? expected : null);
  }
});

test("a potential video winner suppresses the morph until video availability is known", () => {
  for (const options of [{ priority: ["video"] }, { savedMode: "video" }]) {
    const common = { ...options, hasPhoto: true };
    assert.equal(resolveExpectedDetailCoverMode({ ...common, videosLoaded: false }), null);
    assert.equal(resolveExpectedDetailCoverMode({ ...common, videosLoaded: true }), "photo");
    assert.equal(resolveExpectedDetailCoverMode({ ...common, videosLoaded: true, hasVideos: true }), null);
  }
  assert.equal(resolveExpectedDetailCoverMode({ hasPhoto: true, videosLoaded: false }), "photo");
});

const universityId = "example-university";
const videos = [{ id: "abcdefghijk", title: "Tour", languages: ["en"], category: "", channel: "" }];

function deferred() {
  let resolve;
  const promise = new Promise((res) => { resolve = res; });
  return { promise, resolve };
}

function setup(t, options = {}) {
  const scope = new AbortController();
  t.after(() => scope.abort());
  let priority = ["video", "photo", "map"];
  const { promise, resolve } = deferred();
  const changes = [];
  const writes = [];
  const controller = createCoverModeController({
    universityId,
    coverAvailable: true,
    hasCoordinates: true,
    signal: scope.signal,
    onModeChange: (mode, { reason }) => changes.push([reason, mode]),
    onVideosAvailable: (entries) => changes.push(["videos", entries]),
    loadVideos: () => promise,
    getPriority: () => priority,
    readSavedMode: () => null,
    writeSavedMode: (id, mode) => writes.push([id, mode]),
    ...options,
  });
  return {
    controller,
    changes,
    writes,
    abort: () => scope.abort(),
    async deliverVideos() {
      resolve({ [universityId]: videos });
      await promise;
    },
    setPriority(nextPriority, key = SETTING_PREFERRED_COVER) {
      priority = nextPriority;
      emitAppEvent(APP_EVENTS.settingsChanged, { key });
    },
  };
}

test("late video upgrades the initial cover without persisting an override", async (t) => {
  const { controller, changes, writes, deliverVideos } = setup(t);
  assert.equal(controller.getMode(), "photo");
  assert.equal(controller.hasVideos(), false);
  await deliverVideos();
  assert.equal(controller.getMode(), "video");
  assert.equal(controller.hasVideos(), true);
  assert.deepEqual(controller.getVideos(), videos);
  assert.deepEqual(changes, [["videos", videos], ["late-video", "video"]]);
  assert.deepEqual(writes, []);
});

test("late video does not overwrite a manual choice", async (t) => {
  const { controller, changes, writes, deliverVideos } = setup(t);
  controller.pickMode("map");
  controller.pickMode("map");
  await deliverVideos();
  assert.equal(controller.getMode(), "map");
  assert.deepEqual(writes, [[universityId, "map"]]);
  assert.deepEqual(changes, [["user", "map"], ["videos", videos]]);
});

test("the placeholder switches to video when neither photo nor coordinates are available", async (t) => {
  const { controller, changes, deliverVideos } = setup(t, {
    coverAvailable: false,
    hasCoordinates: false,
    getPriority: () => DEFAULT_COVER_PRIORITY,
  });
  assert.equal(controller.getMode(), "empty");
  await deliverVideos();
  assert.equal(controller.getMode(), "video");
  assert.deepEqual(changes, [["videos", videos], ["late-video", "video"]]);
});

test("cover settings bypass a saved mode and reset uses the default priority", async (t) => {
  const { controller, changes, writes, setPriority, deliverVideos, abort } = setup(t, {
    readSavedMode: () => "map",
  });
  assert.equal(controller.getMode(), "map");
  await deliverVideos();
  assert.equal(controller.getMode(), "map");
  setPriority(["photo"], "unrelated");
  assert.equal(controller.getMode(), "map");
  setPriority(["video"]);
  assert.equal(controller.getMode(), "video");
  setPriority(DEFAULT_COVER_PRIORITY, "reset");
  assert.equal(controller.getMode(), "photo");
  abort();
  setPriority(["map"]);
  controller.pickMode("map");
  assert.equal(controller.getMode(), "photo");
  assert.deepEqual(changes, [["videos", videos], ["setting", "video"], ["setting", "photo"]]);
  assert.deepEqual(writes, []);
});

test("video arrival after abort does not update state or notify the gallery", async (t) => {
  const { controller, changes, deliverVideos, abort } = setup(t);
  abort();
  await deliverVideos();
  assert.equal(controller.getMode(), "photo");
  assert.equal(controller.hasVideos(), false);
  assert.deepEqual(changes, []);
});
