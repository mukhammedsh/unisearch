import "./setup.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";

const {
  buildYouTubeEmbedUrl,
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
  clampFloatingPosition,
  computeCornerCoords,
  computeSnapCorner,
} = await import("../../frontend/javascript/pages/university/cover-video-pip.js");

const {
  clearVideoProgress,
  formatTimecode,
  readPipPrefs,
  readUniversityCoverMode,
  readUniversityVideoState,
  readVideoProgress,
  writePipPrefs,
  writeUniversityCoverMode,
  writeUniversityVideoState,
  writeVideoProgress,
} = await import("../../frontend/javascript/pages/university/cover-video-storage.js");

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
  assert.equal(buildYouTubeWatchUrl("dQw4w9WgXcQ"), "https://www.youtube.com/watch?v=dQw4w9WgXcQ");
});

test("PiP clampFloatingPosition and computeSnapCorner keep mini-player inside viewport and snap cleanly", () => {
  const viewport = { width: 1200, height: 800 };
  const insets = { top: 84, right: 20, bottom: 20, left: 20 };
  const size = { width: 320, height: 210 };

  assert.deepEqual(clampFloatingPosition(-50, 10, size, viewport, insets), { x: 20, y: 84 });
  assert.deepEqual(clampFloatingPosition(2000, 2000, size, viewport, insets), { x: 860, y: 570 });

  assert.equal(computeSnapCorner({ left: 30, top: 90, ...size }, viewport, insets), "top-left");
  assert.equal(computeSnapCorner({ left: 820, top: 90, ...size }, viewport, insets), "top-right");
  assert.equal(computeSnapCorner({ left: 30, top: 550, ...size }, viewport, insets), "bottom-left");
  assert.equal(computeSnapCorner({ left: 820, top: 550, ...size }, viewport, insets), "bottom-right");

  assert.deepEqual(computeCornerCoords("top-left", size, viewport, insets), { x: 20, y: 84 });
  assert.deepEqual(computeCornerCoords("bottom-right", size, viewport, insets), { x: 860, y: 570 });
});

test("storage helpers persist per-university cover mode, video state, timecodes, and PiP preferences", () => {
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

    writeUniversityVideoState("mit-usa-cambridge", {
      language: "ru",
      category: "campus",
      videoId: "dQw4w9WgXcQ",
    });
    assert.deepEqual(readUniversityVideoState("mit-usa-cambridge"), {
      language: "ru",
      category: "campus",
      videoId: "dQw4w9WgXcQ",
    });

    writeVideoProgress("dQw4w9WgXcQ", 2);
    assert.equal(readVideoProgress("dQw4w9WgXcQ"), 0);
    writeVideoProgress("dQw4w9WgXcQ", 95.8);
    assert.equal(readVideoProgress("dQw4w9WgXcQ"), 95);
    assert.match(buildYouTubeEmbedUrl("dQw4w9WgXcQ", { uiLang: "eng", start: 95 }), /start=95/);
    clearVideoProgress("dQw4w9WgXcQ");
    assert.equal(readVideoProgress("dQw4w9WgXcQ"), 0);

    assert.deepEqual(readPipPrefs(), { corner: "bottom-right", size: "sm" });
    writePipPrefs({ corner: "top-left", size: "md" });
    assert.deepEqual(readPipPrefs(), { corner: "top-left", size: "md" });

    assert.equal(formatTimecode(65), "1:05");
    assert.equal(formatTimecode(3665), "1:01:05");
  } finally {
    global.localStorage = prevLocalStorage;
  }
});
