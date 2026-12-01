import "./setup.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const LOCALIZATION_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../frontend/Localization");

test("namespacesForPage maps each route to its minimal namespace list", async () => {
  const { namespacesForPage } = await import(`../../frontend/javascript/i18n.js?ns-map=${Date.now()}`);
  assert.deepEqual(namespacesForPage("universities"), ["common", "catalog"]);
  assert.deepEqual(namespacesForPage("home"), ["common", "catalog"]);
  assert.deepEqual(namespacesForPage("university"), ["common", "university"]);
  assert.deepEqual(namespacesForPage("compare"), ["common", "compare", "university"]);
  assert.deepEqual(namespacesForPage("profile"), ["common", "profile"]);
  assert.deepEqual(namespacesForPage("guide"), ["common", "guide"]);
  assert.deepEqual(namespacesForPage("about"), ["common", "legal"]);
  assert.deepEqual(namespacesForPage("privacy"), ["common", "legal"]);
  assert.deepEqual(namespacesForPage("terms"), ["common", "legal"]);
  assert.deepEqual(namespacesForPage("error-404"), ["common", "legal"]);
  assert.deepEqual(namespacesForPage("unknown"), ["common"]);
});

test("dynamic keys read by modules shared across routes live in the common namespace", () => {
  // These prefixes are built at runtime (`t(\`prefix.${value}\`)`), so i18n-check cannot trace them:
  // catalog card tooltips read study level labels, the guide reads language names,
  // and the compare tray on the catalog reads its blocked-selection notices.
  const sharedPrefixes = [
    "university.admissions.catalog.level.",
    "languages.name.",
    "universities.compare.tray_blocked_",
  ];
  for (const lang of ["eng", "rus", "kaz"]) {
    const dir = path.join(LOCALIZATION_DIR, lang);
    for (const file of fs.readdirSync(dir).filter((name) => name.endsWith(".json"))) {
      const keys = Object.keys(JSON.parse(fs.readFileSync(path.join(dir, file), "utf8")));
      for (const prefix of sharedPrefixes) {
        const matches = keys.filter((key) => key.startsWith(prefix));
        if (file === "common.json") {
          assert.ok(matches.length > 0, `${lang}/common.json must contain ${prefix}* keys`);
        } else {
          assert.deepEqual(matches, [], `${lang}/${file} must not contain ${prefix}* keys`);
        }
      }
    }
  }
});

test("lazy loading fetches only active page namespaces for the active language, deduplicates, and switches cleanly", async () => {
  const storage = new Map();
  window.sessionStorage = {
    getItem: (key) => storage.get(key) ?? null,
    setItem: (key, value) => storage.set(key, value),
  };
  window.APP_VERSION = "10.11.0-ns-test";

  const fetched = [];
  global.fetch = async (url) => {
    const cleanPath = String(url).split("?")[0];
    fetched.push(cleanPath);
    const [, lang, file] = cleanPath.match(/Localization\/([^/]+)\/([^/]+)\.json$/) || [];
    const payloads = {
      eng: {
        common: { "meta.code": "EN", "nav.guide": "Guide" },
        catalog: { "universities.page_heading": "Universities" },
        guide: { "guide.title": "Guide handbook" },
        legal: { "about.title": "About UniSearch" },
      },
      rus: {
        common: { "meta.code": "RU", "nav.guide": "Гайд" },
        catalog: { "universities.page_heading": "Университеты" },
        guide: { "guide.title": "Справочник" },
        legal: { "about.title": "О UniSearch" },
      },
    };
    const data = payloads[lang]?.[file];
    if (!data) return { ok: false, status: 404, text: async () => "" };
    return { ok: true, status: 200, text: async () => JSON.stringify(data) };
  };

  const mod = await import(`../../frontend/javascript/i18n.js?ns-lazy=${Date.now()}`);
  await mod.initI18n({ page: "about" });

  // About page loads ONLY eng/common.json and eng/legal.json (no catalog, university, guide, rus, or kaz)
  assert.deepEqual(fetched.toSorted(), [
    "Localization/eng/common.json",
    "Localization/eng/legal.json",
  ]);
  assert.equal(mod.t("nav.guide"), "Guide");
  assert.equal(mod.t("about.title"), "About UniSearch");
  assert.equal(mod.t("guide.title", "missing"), "missing");

  // Navigating to Guide fetches ONLY eng/guide.json (common is already cached)
  fetched.length = 0;
  await Promise.all([
    mod.ensureNamespaces(mod.namespacesForPage("guide")),
    mod.ensureNamespaces(mod.namespacesForPage("guide")),
  ]);
  assert.deepEqual(fetched, ["Localization/eng/guide.json"]);
  assert.equal(mod.t("guide.title"), "Guide handbook");

  // Switching to Russian fetches ONLY the active namespaces (common, legal, guide) — never catalog or university
  fetched.length = 0;
  assert.deepEqual(mod.getActiveNamespaces().toSorted(), ["common", "guide", "legal"]);
  await mod.ensureNamespaces(mod.getActiveNamespaces(), "rus");
  mod.setLanguage("rus", { persist: false, emit: false });
  assert.deepEqual(fetched.toSorted(), [
    "Localization/rus/common.json",
    "Localization/rus/guide.json",
    "Localization/rus/legal.json",
  ]);
  assert.equal(mod.t("nav.guide"), "Гайд");
  assert.equal(mod.t("about.title"), "О UniSearch");
  assert.equal(mod.t("guide.title"), "Справочник");

  // Subsequent calls for already-loaded namespaces issue zero fetches
  fetched.length = 0;
  await mod.ensureNamespaces(["common", "guide"], "rus");
  assert.deepEqual(fetched, []);
});

test("a localized namespace that fails to load falls back to its English namespace", async () => {
  const storage = new Map();
  window.sessionStorage = {
    getItem: (key) => storage.get(key) ?? null,
    setItem: (key, value) => storage.set(key, value),
  };
  window.APP_VERSION = "10.11.0-ns-fallback-test";

  const fetched = [];
  global.fetch = async (url) => {
    const cleanPath = String(url).split("?")[0];
    fetched.push(cleanPath);
    const payloads = {
      "Localization/eng/common.json": { "meta.code": "EN", "nav.guide": "Guide" },
      "Localization/eng/legal.json": { "about.title": "About UniSearch" },
      "Localization/rus/common.json": { "meta.code": "RU", "nav.guide": "Гайд" },
    };
    const data = payloads[cleanPath];
    if (!data) return { ok: false, status: 503, text: async () => "" };
    return { ok: true, status: 200, text: async () => JSON.stringify(data) };
  };

  const mod = await import(`../../frontend/javascript/i18n.js?ns-fallback=${Date.now()}`);
  mod.setLanguage("rus", { persist: false, emit: false });
  const loaded = await mod.ensureNamespaces(mod.namespacesForPage("about"), "rus");

  assert.equal(loaded, false);
  assert.deepEqual(fetched.toSorted(), [
    "Localization/eng/legal.json",
    "Localization/rus/common.json",
    "Localization/rus/legal.json",
  ]);
  assert.equal(mod.t("nav.guide"), "Гайд");
  assert.equal(mod.t("about.title"), "About UniSearch");
});
