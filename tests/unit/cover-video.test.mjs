import "./setup.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";

const {
  buildYouTubeEmbedUrl,
  buildYouTubePlaylistIds,
  buildYouTubePosterUrl,
  buildYouTubeWatchUrl,
  extractYouTubeId,
  filterVideos,
  formatVideoLanguageLabel,
  normalizeUniversityVideosMap,
  normalizeVideoEntry,
  pickDefaultVideoLanguage,
  resolveAvailableCategories,
  resolveAvailableLanguages,
  resolveVideoTitle,
  uiLangToIso,
} = await import("../../frontend/javascript/pages/university/cover-video-data.js");

const {
  buildDocumentPipUrl,
  bindYouTubeMessageBridge,
  createDocumentPipController,
  createScrollMiniPlayer,
  isDocumentPipSupported,
} = await import("../../frontend/javascript/pages/university/cover-video-pip.js");

const {
  categoryIconName,
} = await import("../../frontend/javascript/pages/university/cover-video-view.js");

const {
  clearVideoProgress,
  formatTimecode,
  readUniversityCoverMode,
  readUniversityVideoState,
  readVideoProgress,
  recordScopedVideoSelection,
  resolveRememberedVideoIndex,
  writeUniversityCoverMode,
  writeUniversityVideoState,
  writeVideoProgress,
} = await import("../../frontend/javascript/pages/university/cover-video-storage.js");

const { resolveCoverMode } = await import("../../frontend/javascript/utils/cover-mode.js");

test("YouTube message bridge rejects empty and untrusted origins", () => {
  const previousAddEventListener = global.window.addEventListener;
  let onMessage = null;
  global.window.addEventListener = (type, handler) => {
    if (type === "message") onMessage = handler;
  };
  const iframeWindow = {};
  const ready = [];
  const times = [];
  const controller = new AbortController();
  try {
    bindYouTubeMessageBridge({
      getIframe: () => ({ contentWindow: iframeWindow }),
      onReady: () => ready.push(true),
      onTimeUpdate: (seconds) => times.push(seconds),
      onStateChange: () => {},
      signal: controller.signal,
    });
    const data = JSON.stringify({ event: "infoDelivery", info: { currentTime: 12 } });
    onMessage({ source: iframeWindow, origin: "", data });
    onMessage({ source: iframeWindow, origin: "https://attacker.example", data });
    assert.deepEqual(ready, []);
    assert.deepEqual(times, []);

    onMessage({ source: iframeWindow, origin: "https://www.youtube-nocookie.com", data });
    assert.deepEqual(ready, [true]);
    assert.deepEqual(times, [12]);
  } finally {
    controller.abort();
    global.window.addEventListener = previousAddEventListener;
  }
});

const {
  buildCardMapPreviewData,
  renderCardMapPreviewHtml,
} = await import("../../frontend/javascript/pages/universities/card-map-preview.js");

const {
  SETTING_PREFERRED_COVER,
  getPreferredCoverPriority,
  getPreferredCoverSetting,
  setSettingValue,
  resetSettingsToDefaults,
} = await import("../../frontend/javascript/settings.js");

test("extractYouTubeId validates raw IDs and extracts IDs from standard YouTube URLs", () => {
  assert.equal(extractYouTubeId("dQw4w9WgXcQ"), "dQw4w9WgXcQ");
  assert.equal(extractYouTubeId("https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=42s"), "dQw4w9WgXcQ");
  assert.equal(extractYouTubeId("https://youtu.be/dQw4w9WgXcQ"), "dQw4w9WgXcQ");
  assert.equal(extractYouTubeId("https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ"), "dQw4w9WgXcQ");
  assert.equal(extractYouTubeId("https://youtube.com/shorts/dQw4w9WgXcQ"), "dQw4w9WgXcQ");
  assert.equal(extractYouTubeId("https://example.com/watch?v=dQw4w9WgXcQ"), "");
  assert.equal(extractYouTubeId("too-short"), "");
});

test("pickDefaultVideoLanguage follows uiLang -> (kk: ru) -> en -> first available fallback chain", () => {
  assert.equal(pickDefaultVideoLanguage(["en", "ru", "kk"], "kaz"), "kk");
  assert.equal(pickDefaultVideoLanguage(["en", "ru"], "kaz"), "ru");
  assert.equal(pickDefaultVideoLanguage(["en", "de"], "kaz"), "en");
  assert.equal(pickDefaultVideoLanguage(["de", "ja"], "kaz"), "de");
  assert.equal(pickDefaultVideoLanguage(["de", "en"], "rus"), "en");
  assert.equal(pickDefaultVideoLanguage(["de", "ja"], "eng"), "de");
  assert.equal(pickDefaultVideoLanguage([], "eng"), null);
  assert.equal(uiLangToIso("kaz"), "kk");
  assert.equal(uiLangToIso("rus"), "ru");
  assert.equal(uiLangToIso("eng"), "en");
});

test("normalizeUniversityVideosMap supports multi-language audio tracks and filters invalid entries", () => {
  const map = normalizeUniversityVideosMap({
    schema_version: "university-videos-1.0",
    videos: {
      "mit-usa-cambridge": [
        { id: "abc12345678", title: "Campus Tour", languages: ["en", "ru"], channel: "MIT" },
        { id: "abc12345678", title: "Duplicate", languages: ["en"] },
        { id: "def12345678", title: { en: "Talk", ru: "Лекция" }, languages: ["en"], category: "lectures" },
        { id: "bad", languages: ["en"] },
        { id: "ghi12345678", languages: [] },
      ],
    },
  });

  const mit = map["mit-usa-cambridge"];
  assert.equal(mit.length, 2);
  assert.deepEqual(resolveAvailableLanguages(mit), ["en", "ru"]);
  assert.equal(filterVideos(mit, { language: "ru" }).length, 1);
  assert.equal(filterVideos(mit, { language: "en" }).length, 2);
  assert.equal(resolveVideoTitle(mit[1], "rus"), "Лекция");
  assert.equal(resolveVideoTitle(mit[1], "kaz"), "Лекция");
  assert.equal(resolveVideoTitle(mit[1], "eng"), "Talk");
  assert.equal(normalizeVideoEntry(null), null);
});

test("resolveAvailableCategories only returns categories when at least 2 distinct categories exist", () => {
  const oneCat = [
    { id: "a1234567890", title: "A", languages: ["en"], category: "campus", channel: "" },
    { id: "b1234567890", title: "B", languages: ["en"], category: "campus", channel: "" },
  ];
  assert.deepEqual(resolveAvailableCategories(oneCat), []);

  const twoCats = [
    ...oneCat,
    { id: "c1234567890", title: "C", languages: ["en"], category: "lectures", channel: "" },
  ];
  assert.deepEqual(resolveAvailableCategories(twoCats), ["campus", "lectures"]);
  assert.equal(filterVideos(twoCats, { language: "en", category: "lectures" }).length, 1);
  assert.equal(filterVideos(twoCats, { language: "en", category: "all" }).length, 3);
});

test("formatVideoLanguageLabel and YouTube URL builders match locale and privacy requirements", () => {
  const enLabel = formatVideoLanguageLabel("en", "eng");
  assert.ok(enLabel.length > 0);
  const deLabel = formatVideoLanguageLabel("de", "eng");
  assert.ok(deLabel.length > 0);

  const sameLangEmbed = buildYouTubeEmbedUrl("dQw4w9WgXcQ", {
    uiLang: "eng",
    videoLanguages: ["en"],
    origin: "https://unisearch.web.app",
  });
  assert.match(sameLangEmbed, /^https:\/\/www\.youtube-nocookie\.com\/embed\/dQw4w9WgXcQ\?/);
  assert.match(sameLangEmbed, /hl=en/);
  assert.match(sameLangEmbed, /enablejsapi=1/);
  assert.doesNotMatch(sameLangEmbed, /cc_load_policy=1/);

  const diffLangEmbed = buildYouTubeEmbedUrl("dQw4w9WgXcQ", {
    uiLang: "rus",
    videoLanguages: ["en"],
    origin: "https://unisearch.web.app",
  });
  assert.match(diffLangEmbed, /hl=ru/);
  assert.match(diffLangEmbed, /cc_lang_pref=ru/);
  assert.match(diffLangEmbed, /cc_load_policy=1/);

  assert.equal(buildYouTubePosterUrl("dQw4w9WgXcQ"), "https://i.ytimg.com/vi/dQw4w9WgXcQ/maxresdefault.jpg");
  assert.equal(buildYouTubePosterUrl("dQw4w9WgXcQ", { highRes: false }), "https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg");
  assert.equal(buildYouTubePosterUrl("dQw4w9WgXcQ", { size: "mq" }), "https://i.ytimg.com/vi/dQw4w9WgXcQ/mqdefault.jpg");
  assert.equal(buildYouTubeWatchUrl("dQw4w9WgXcQ"), "https://www.youtube.com/watch?v=dQw4w9WgXcQ");

  const queue = [
    { id: "a1234567890", title: "A", languages: ["en"], category: "campus", channel: "" },
    { id: "b1234567890", title: "B", languages: ["en"], category: "campus", channel: "" },
    { id: "c1234567890", title: "C", languages: ["en"], category: "campus", channel: "" },
  ];
  assert.deepEqual(buildYouTubePlaylistIds(queue, 1), ["c1234567890", "a1234567890"]);
  assert.deepEqual(buildYouTubePlaylistIds([queue[0]], 0), []);
  const queuedEmbed = buildYouTubeEmbedUrl("b1234567890", {
    uiLang: "eng",
    videoLanguages: ["en"],
    playlistIds: ["c1234567890", "a1234567890"],
  });
  assert.match(queuedEmbed, /playlist=c1234567890%2Ca1234567890/);
});

test("Document PiP controller uses same-origin wrapper URL, tracks timecode, and closes cleanly", async () => {
  const prevPip = global.window.documentPictureInPicture;
  const prevLocation = global.window.location;
  delete global.window.documentPictureInPicture;
  assert.equal(isDocumentPipSupported(), false);

  const wrapperUrl = buildDocumentPipUrl({
    videoId: "dQw4w9WgXcQ",
    uiLang: "rus",
    videoLanguages: ["en"],
    start: 42,
    title: "MIT Campus Tour",
    widgetId: 2,
    baseHref: "https://unisearch.web.app/university.html?id=mit-usa-cambridge",
  });
  assert.match(wrapperUrl, /^https:\/\/unisearch\.web\.app\/embed\/video-pip\.html\?/);
  assert.match(wrapperUrl, /v=dQw4w9WgXcQ/);
  assert.match(wrapperUrl, /hl=ru/);
  assert.match(wrapperUrl, /cc=1/);
  assert.match(wrapperUrl, /cc_lang=ru/);
  assert.match(wrapperUrl, /start=42/);

  /** @type {Record<string, Function[]>} */
  const handlers = {};
  const postedToWrapper = [];
  const fakeIframeWindow = {
    postMessage: (msg, origin) => postedToWrapper.push({ msg, origin }),
  };
  const appendedBody = [];
  const fakePipWindow = {
    closed: false,
    document: {
      title: "",
      head: { append: () => {} },
      body: {
        innerHTML: "",
        append: (node) => appendedBody.push(node),
      },
      createElement: (tag) => ({
        tag,
        src: "",
        title: "",
        allow: "",
        className: "",
        contentWindow: fakeIframeWindow,
        append: () => {},
      }),
      createTextNode: (text) => text,
    },
    addEventListener: (name, fn) => {
      handlers[name] = handlers[name] || [];
      handlers[name].push(fn);
    },
    close() {
      this.closed = true;
      for (const fn of handlers.pagehide || []) fn();
    },
  };

  global.window.documentPictureInPicture = {
    requestWindow: async () => fakePipWindow,
  };

  try {
    global.window.location = { ...prevLocation, origin: "http://localhost" };
    assert.equal(isDocumentPipSupported(), true);
    const states = [];
    const times = [];
    let closedResume = null;
    const pip = createDocumentPipController({
      onOpenChange: (open) => states.push(open),
      onTimeUpdate: (sec) => times.push(sec),
      onClose: ({ resumeInline }) => {
        closedResume = resumeInline;
      },
    });

    const opened = await pip.open({
      wrapperSrc: wrapperUrl,
      title: "MIT Campus Tour",
      videoId: "dQw4w9WgXcQ",
      langKey: "ru|cc",
    });
    assert.equal(opened, true);
    assert.equal(pip.isOpen(), true);
    assert.equal(fakePipWindow.document.title, "MIT Campus Tour");
    assert.equal(appendedBody.at(-1).src, wrapperUrl);

    for (const fn of handlers.message || []) {
      fn({
        source: fakeIframeWindow,
        origin: "http://localhost",
        data: { type: "unisearch-pip-yt", ready: true, currentTime: 42.5, playerState: 1 },
      });
    }
    assert.deepEqual(times, [42.5]);

    // Same langKey after wrapper ready -> seamless postMessage switch without replacing iframe.
    const sameLangNext = buildDocumentPipUrl({
      videoId: "M7lc1UVf-VE",
      uiLang: "rus",
      videoLanguages: ["en"],
      baseHref: "https://unisearch.web.app/university.html",
    });
    pip.update({
      wrapperSrc: sameLangNext,
      title: "Day in the Life",
      videoId: "M7lc1UVf-VE",
      start: 12,
      playlistIds: ["dQw4w9WgXcQ"],
      langKey: "ru|cc",
    });
    assert.equal(appendedBody.length, 1);
    assert.equal(postedToWrapper.length, 1);
    assert.equal(postedToWrapper[0].msg.type, "unisearch-pip-load");
    assert.equal(postedToWrapper[0].msg.videoId, "M7lc1UVf-VE");
    assert.equal(postedToWrapper[0].msg.start, 12);

    // Different langKey -> rebuilds wrapper iframe cleanly.
    const diffLangNext = buildDocumentPipUrl({
      videoId: "M7lc1UVf-VE",
      uiLang: "eng",
      baseHref: "https://unisearch.web.app/university.html",
    });
    pip.update({
      wrapperSrc: diffLangNext,
      title: "Day in the Life",
      videoId: "M7lc1UVf-VE",
      langKey: "en|nocc",
    });
    assert.equal(appendedBody.length, 2);
    assert.equal(appendedBody.at(-1).src, diffLangNext);

    pip.close({ resumeInline: true });
    assert.equal(pip.isOpen(), false);
    assert.equal(closedResume, true);
    assert.deepEqual(states, [true, false]);
  } finally {
    if (prevPip === undefined) delete global.window.documentPictureInPicture;
    else global.window.documentPictureInPicture = prevPip;
    global.window.location = prevLocation;
  }
});

test("categoryIconName maps canonical video categories to semantic Heroicons with fallback", () => {
  assert.equal(categoryIconName("all"), "squares-2x2");
  assert.equal(categoryIconName("overview"), "building-library");
  assert.equal(categoryIconName("campus"), "building-office-2");
  assert.equal(categoryIconName("student_life"), "users");
  assert.equal(categoryIconName("lectures"), "academic-cap");
  assert.equal(categoryIconName("admissions"), "clipboard-document-list");
  assert.equal(categoryIconName("unknown_slug"), "video-camera");
});

test("createScrollMiniPlayer uses IntersectionObserver and suppresses auto-float when paused", () => {
  const prevIO = global.IntersectionObserver;
  /** @type {((entries: Array<{ boundingClientRect: { top: number, height: number }, rootBounds: { top: number } }>) => void) | null} */
  let ioCallback = null;
  let ioOptions = null;
  global.IntersectionObserver = class FakeIO {
    constructor(cb, options) {
      ioCallback = cb;
      ioOptions = options;
    }
    observe() {}
    disconnect() {}
  };

  const classes = new Set();
  const shell = {
    classList: {
      toggle: (name, force) => (force ? classes.add(name) : classes.delete(name)),
      remove: (name) => classes.delete(name),
    },
  };
  const slot = {
    getBoundingClientRect: () => ({ top: 100, height: 360 }),
  };

  try {
    const floatEvents = [];
    const mini = createScrollMiniPlayer({
      slot: /** @type {any} */ (slot),
      shell: /** @type {any} */ (shell),
      onFloatChange: (floating) => floatEvents.push(floating),
    });
    assert.equal(ioOptions?.rootMargin, "-64px 0px 0px 0px");
    assert.equal(ioOptions?.threshold?.length, 6);
    mini.setVisible(true);
    mini.arm();

    // Paused while still in view -> scrolling past header should NOT pop up the mini-player.
    mini.setPaused(true);
    ioCallback?.([{ boundingClientRect: { top: -240, height: 360 }, rootBounds: { top: 64 } }]);
    assert.equal(mini.isFloating(), false);

    // Resuming playback while out of view -> floats immediately.
    mini.setPaused(false);
    assert.equal(mini.isFloating(), true);
    assert.equal(classes.has("is-floating"), true);

    // Pausing while already floating -> stays open until user scrolls back up or dismisses.
    mini.setPaused(true);
    assert.equal(mini.isFloating(), true);

    // Scrolling back into view docks it; scrolling away again while still paused keeps it docked.
    ioCallback?.([{ boundingClientRect: { top: 120, height: 360 }, rootBounds: { top: 64 } }]);
    assert.equal(mini.isFloating(), false);
    ioCallback?.([{ boundingClientRect: { top: -240, height: 360 }, rootBounds: { top: 64 } }]);
    assert.equal(mini.isFloating(), false);

    assert.deepEqual(floatEvents, [true, false]);
    mini.dispose();
  } finally {
    global.IntersectionObserver = prevIO;
  }
});

test("storage helpers persist per-university cover mode, video state, and timecodes", () => {
  const store = new Map();
  const prevLocalStorage = global.localStorage;
  global.localStorage = {
    getItem: (key) => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => store.set(key, String(value)),
    removeItem: (key) => store.delete(key),
  };
  try {
    assert.equal(readUniversityCoverMode("mit-usa-cambridge"), null);
    writeUniversityCoverMode("mit-usa-cambridge", "video");
    assert.equal(readUniversityCoverMode("mit-usa-cambridge"), "video");
    assert.equal(readUniversityCoverMode("other-uni"), null);
    writeUniversityCoverMode("__proto__", "video");
    assert.equal(readUniversityCoverMode("__proto__"), null);

    writeUniversityVideoState("mit-usa-cambridge", {
      language: "ru",
      category: "campus",
      videoId: "dQw4w9WgXcQ",
      videosByScope: recordScopedVideoSelection({}, "ru", "campus", "dQw4w9WgXcQ"),
    });
    assert.deepEqual(readUniversityVideoState("mit-usa-cambridge"), {
      language: "ru",
      category: "campus",
      videoId: "dQw4w9WgXcQ",
      videosByScope: { "ru|campus": "dQw4w9WgXcQ", ru: "dQw4w9WgXcQ" },
    });

    const scopeMap = recordScopedVideoSelection(
      recordScopedVideoSelection({}, "en", "all", "M7lc1UVf-VE"),
      "ru",
      "all",
      "aqz-KE-bpKQ",
    );
    const enList = [{ id: "dQw4w9WgXcQ" }, { id: "M7lc1UVf-VE" }];
    const ruList = [{ id: "r7R8ewU1Wqc" }, { id: "aqz-KE-bpKQ" }];
    assert.equal(resolveRememberedVideoIndex(enList, { videosByScope: scopeMap, language: "en", category: "all" }), 1);
    assert.equal(resolveRememberedVideoIndex(ruList, { videosByScope: scopeMap, language: "ru", category: "all" }), 1);

    writeVideoProgress("dQw4w9WgXcQ", 2);
    assert.equal(readVideoProgress("dQw4w9WgXcQ"), 0);
    writeVideoProgress("dQw4w9WgXcQ", 95.8);
    assert.equal(readVideoProgress("dQw4w9WgXcQ"), 95);
    assert.match(buildYouTubeEmbedUrl("dQw4w9WgXcQ", { uiLang: "eng", start: 95 }), /start=95/);
    clearVideoProgress("dQw4w9WgXcQ");
    assert.equal(readVideoProgress("dQw4w9WgXcQ"), 0);

    assert.equal(formatTimecode(65), "1:05");
    assert.equal(formatTimecode(3665), "1:01:05");
  } finally {
    global.localStorage = prevLocalStorage;
  }
});

test("resolveCoverMode applies per-university override, priority order, and availability fallbacks", () => {
  assert.equal(
    resolveCoverMode({ savedMode: null, priority: ["video", "photo", "map"], coverAvailable: true, hasCoordinates: true, hasVideos: true }),
    "video",
  );
  assert.equal(
    resolveCoverMode({ savedMode: null, priority: ["video", "map", "photo"], coverAvailable: true, hasCoordinates: true, hasVideos: false }),
    "map",
  );
  assert.equal(
    resolveCoverMode({ savedMode: null, priority: ["video", "photo", "map"], coverAvailable: false, hasCoordinates: true, hasVideos: false }),
    "map",
  );
  assert.equal(
    resolveCoverMode({ savedMode: "photo", priority: ["video", "map", "photo"], coverAvailable: true, hasCoordinates: true, hasVideos: true }),
    "photo",
  );
  assert.equal(
    resolveCoverMode({ savedMode: null, defaultMode: "map", coverAvailable: true, hasCoordinates: true, hasVideos: true }),
    "map",
  );
  assert.equal(
    resolveCoverMode({ savedMode: null, priority: ["map", "photo", "video"], coverAvailable: false, hasCoordinates: false, hasVideos: false }),
    "empty",
  );

  const store = new Map();
  const prevLocalStorage = global.localStorage;
  global.localStorage = {
    getItem: (key) => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => store.set(key, String(value)),
    removeItem: (key) => store.delete(key),
  };
  try {
    resetSettingsToDefaults();
    assert.deepEqual(getPreferredCoverPriority(), ["photo", "map", "video"]);
    assert.equal(getPreferredCoverSetting(), "photo");
    setSettingValue(SETTING_PREFERRED_COVER, ["video", "map", "photo"]);
    assert.deepEqual(getPreferredCoverPriority(), ["video", "map", "photo"]);
    assert.equal(getPreferredCoverSetting(), "video");
    // Legacy single-string values normalize cleanly to a full 3-item priority order.
    setSettingValue(SETTING_PREFERRED_COVER, "map");
    assert.deepEqual(getPreferredCoverPriority(), ["map", "photo", "video"]);
    setSettingValue(SETTING_PREFERRED_COVER, "invalid-mode");
    assert.deepEqual(getPreferredCoverPriority(), ["photo", "map", "video"]);
    resetSettingsToDefaults();
  } finally {
    global.localStorage = prevLocalStorage;
  }
});

test("buildCardMapPreviewData builds a centered 3x2 OSM tile grid with valid bounds and safe fallbacks", () => {
  const kimep = buildCardMapPreviewData({ lat: 43.242317, lon: 76.953853 });
  assert.ok(kimep);
  assert.equal(kimep.tiles.length, 6);
  assert.ok(kimep.tiles.every((url) => /^https:\/\/tile\.openstreetmap\.org\/15\/\d+\/\d+\.png$/.test(url)));
  assert.ok(kimep.offsetX <= -256 && kimep.offsetX >= -512);
  assert.ok(kimep.offsetY <= -128 && kimep.offsetY >= -384);

  const html = renderCardMapPreviewHtml({ lat: 51.181453, lon: 71.416157 });
  assert.match(html, /class="uni-media-map"/);
  assert.match(html, /data-map-offset-x="/);
  assert.match(html, /uni-media-map-pin/);
  assert.match(html, /OpenStreetMap/);

  assert.equal(buildCardMapPreviewData(null), null);
  assert.equal(buildCardMapPreviewData({ lat: 95, lon: 0 }), null);
  assert.equal(renderCardMapPreviewHtml(undefined), "");
});
