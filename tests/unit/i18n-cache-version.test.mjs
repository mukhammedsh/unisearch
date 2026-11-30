import "./setup.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";

test("locale namespace packs refresh after an app update and reuse the current version's session cache", async () => {
  const cache = new Map(["eng", "rus", "kaz"].flatMap((lang) => [
    [`unisearch_i18n_pack_v3_${lang}`, "meta.code: old\nlegacy.label: Old label\n"],
    [`unisearch_i18n_pack_v42_8.1.7_${lang}`, "meta.code: old\nlegacy.label: Old label\n"],
    [`unisearch_i18n_ns_v00000000_8.1.7_${lang}_common`, JSON.stringify({ "meta.code": "old", "legacy.label": "Old label" })],
  ]));
  window.sessionStorage = {
    getItem: (key) => cache.get(key) ?? null,
    setItem: (key, value) => cache.set(key, value),
  };
  let requests = 0;
  const urls = [];
  global.fetch = async (url) => {
    requests += 1;
    urls.push(url);
    const parts = new URL(url, "https://example.test").pathname.split("/");
    const ns = parts.at(-1).replace(/\.json$/, "");
    const lang = parts.at(-2);
    return {
      ok: true,
      text: async () => JSON.stringify({
        "meta.code": lang.toUpperCase(),
        "program.label": `Programs for ${window.APP_VERSION}`,
        [`locale.${ns}`]: `${lang}/${ns}`,
      }),
    };
  };

  window.APP_VERSION = "8.1.7";
  const current = await import("../../frontend/javascript/i18n.js?cache-current");
  await current.initI18n({ page: "universities" });
  assert.equal(current.t("program.label"), "Programs for 8.1.7");
  assert.equal(current.t("locale.common"), "eng/common");
  assert.equal(current.t("locale.catalog"), "eng/catalog");
  assert.equal(current.getCurrentLanguage(), "eng");
  // Only the active language's page namespaces (common + catalog) are fetched on startup.
  assert.equal(requests, 2);

  // Reloading in the same tab reuses sessionStorage without issuing network requests.
  const reloaded = await import("../../frontend/javascript/i18n.js?cache-reload");
  await reloaded.initI18n({ page: "universities" });
  assert.equal(reloaded.t("program.label"), "Programs for 8.1.7");
  assert.equal(requests, 2);

  // An app version bump invalidates the session cache and re-fetches only needed namespaces.
  window.APP_VERSION = "8.1.8";
  const updated = await import("../../frontend/javascript/i18n.js?cache-updated");
  await updated.initI18n({ page: "universities" });
  assert.equal(updated.t("program.label"), "Programs for 8.1.8");
  assert.equal(requests, 4);
  assert.ok(urls.slice(0, 2).every((url) => new URL(url, "https://example.test").searchParams.get("v") === "8.1.7"));
  assert.ok(urls.slice(2).every((url) => new URL(url, "https://example.test").searchParams.get("v") === "8.1.8"));
  assert.ok(urls.every((url) => new URL(url, "https://example.test").searchParams.has("r")));
});
