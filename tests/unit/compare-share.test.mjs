import "./setup.mjs";
import { initTestI18n } from "./helpers/i18n-test-loader.mjs";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

global.fetch = async (url) => ({
  ok: true,
  text: () => readFile(new URL(`../../frontend/${String(url).split("?")[0]}`, import.meta.url), "utf8"),
});
const i18n = await import("../../frontend/javascript/i18n.js");
const { setLanguage } = i18n;
const {
  buildReviewedCompareUrl,
  compareShareButtonHtml,
  copyTextToClipboard,
  readReviewedCompareSlotParams,
  reportShareCopyFeedback,
} = await import("../../frontend/javascript/pages/universities/compare-share.js");
const { renderReviewedComparisonPage } = await import("../../frontend/javascript/pages/universities/compare-reviewed.js");
await initTestI18n(i18n);
window.location.href = "http://127.0.0.1/compare.html";

test("buildReviewedCompareUrl encodes explicit program, route, level, and fee status while omitting defaults", () => {
  const columns = [
    {
      id: "imperial-college-london-uk",
      context: {
        study_option_id: "computing-meng",
        application_route_id: "ucas-ug",
        study_level: "undergraduate",
        intended_entry_cycle: "2027 entry",
        fee_status_context: "overseas",
      },
    },
    {
      id: "mit-usa-cambridge",
      context: {
        study_option_id: "",
        application_route_id: "",
        study_level: "undergraduate",
        intended_entry_cycle: "",
        fee_status_context: "unknown",
      },
    },
  ];
  const href = buildReviewedCompareUrl(columns, "https://unisearch.web.app/compare?stage=configure&choices=old");
  const parsed = new URL(href);
  assert.equal(parsed.searchParams.get("ids"), "imperial-college-london-uk,mit-usa-cambridge");
  assert.equal(parsed.searchParams.get("opt1"), "computing-meng");
  assert.equal(parsed.searchParams.get("route1"), "ucas-ug");
  assert.equal(parsed.searchParams.get("lvl1"), "undergraduate");
  assert.equal(parsed.searchParams.get("fee1"), "overseas");
  assert.equal(parsed.searchParams.get("opt2"), null);
  assert.equal(parsed.searchParams.get("route2"), null);
  assert.equal(parsed.searchParams.get("lvl2"), null);
  assert.equal(parsed.searchParams.get("fee2"), null);
  assert.equal(parsed.searchParams.get("stage"), null);
  assert.equal(parsed.searchParams.get("choices"), null);
});

test("readReviewedCompareSlotParams restores slot context from URL and ignores empty or invalid fee status", () => {
  const url = new URL("https://unisearch.web.app/compare?ids=a,b&opt1=cs&route1=ucas&lvl1=undergraduate&fee1=home&fee2=invalid");
  assert.deepEqual(readReviewedCompareSlotParams(url, 0), {
    study_option_id: "cs",
    application_route_id: "ucas",
    study_level: "undergraduate",
    intended_entry_cycle: "",
    fee_status_context: "home",
  });
  assert.equal(readReviewedCompareSlotParams(url, 1), null);
});

test("compareShareButtonHtml renders localized button and external status region in all languages", () => {
  for (const [lang, expected] of [
    ["eng", "Copy link"],
    ["rus", "Скопировать ссылку"],
    ["kaz", "Сілтемені көшіру"],
  ]) {
    setLanguage(lang, { emit: false });
    const html = compareShareButtonHtml();
    assert.ok(html.includes(expected), lang);
    assert.match(html, /data-compare-share/);
    assert.match(html, /role="status"/);
  }
  setLanguage("eng", { emit: false });
});

test("renderReviewedComparisonPage includes the share link button", () => {
  setLanguage("eng", { emit: false });
  const col = (id, name) => ({
    id,
    university: { id, name, location: { city: "", country: "" }, admissions_catalog: { availability: "reviewed" } },
    sharedRoute: null,
    status: "ready",
    resolved: null,
    context: { study_option_id: "", application_route_id: "", study_level: "", intended_entry_cycle: "", fee_status_context: "unknown" },
  });
  const html = renderReviewedComparisonPage([col("mit", "MIT"), col("stanford", "Stanford")], {});
  assert.match(html, /data-compare-share/);
});

test("copyTextToClipboard uses navigator.clipboard and reportShareCopyFeedback toggles state without disabling", async () => {
  setLanguage("eng", { emit: false });
  let copiedText = "";
  const prevClipboard = navigator.clipboard;
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: {
      writeText: async (text) => {
        copiedText = text;
      },
    },
  });
  try {
    const ok = await copyTextToClipboard("https://unisearch.web.app/compare?ids=mit,nu");
    assert.equal(ok, true);
    assert.equal(copiedText, "https://unisearch.web.app/compare?ids=mit,nu");
  } finally {
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: prevClipboard });
  }

  const labelEl = { textContent: "Copy link" };
  const defaultIcon = { hidden: false };
  const copiedIcon = { hidden: true };
  const statusEl = { isConnected: true, textContent: "" };
  const attrs = new Map();
  const wrapper = { querySelector: (sel) => (sel === "[data-compare-share-status]" ? statusEl : null) };
  const button = {
    disabled: false,
    closest: () => wrapper,
    querySelector: (sel) => {
      if (sel === "[data-compare-share-label]") return labelEl;
      if (sel === '[data-compare-share-icon="default"]') return defaultIcon;
      if (sel === '[data-compare-share-icon="copied"]') return copiedIcon;
      return null;
    },
    setAttribute: (k, v) => attrs.set(k, v),
    removeAttribute: (k) => attrs.delete(k),
  };

  const prevRaf = global.requestAnimationFrame;
  global.requestAnimationFrame = (fn) => fn();
  try {
    reportShareCopyFeedback(button, true);
    assert.equal(button.disabled, false);
    assert.equal(attrs.has("data-copied"), true);
    assert.equal(labelEl.textContent, "Link copied");
    assert.equal(defaultIcon.hidden, true);
    assert.equal(copiedIcon.hidden, false);
    assert.equal(statusEl.textContent, "Link copied");

    // Repeat click appends a no-break space so VoiceOver re-announces the status.
    reportShareCopyFeedback(button, true);
    assert.equal(statusEl.textContent, "Link copied\u00A0");

    reportShareCopyFeedback(button, false);
    assert.equal(attrs.has("data-failed"), true);
    assert.equal(labelEl.textContent, "Couldn't copy link");
    assert.equal(statusEl.textContent, "Couldn't copy link");
  } finally {
    global.requestAnimationFrame = prevRaf;
  }
});
