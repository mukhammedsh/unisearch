import "./setup.mjs";
import { beforeEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import {
  BACKUP_FORMAT,
  BACKUP_VERSION,
  applyUserDataBackup,
  buildUserDataBackup,
  clearAllDeviceData,
  parseUserDataBackup,
  serializeUserDataBackup,
} from "../../frontend/javascript/data-transfer.js";
import {
  COMPARE_ADMISSION_CHOICES_KEY,
  COMPARE_UNIVERSITIES_KEY,
  RECENT_UNIVERSITIES_KEY,
  SAVED_UNIVERSITIES_KEY,
  readIdListStorage,
  readRecentUniversities,
  rememberRecentUniversity,
  writeIdListStorage,
} from "../../frontend/javascript/pages/shared/cache.js";
import {
  SETTINGS_CACHE_KEY,
  SETTING_CURRENCY_DISPLAY,
  SETTING_GUIDE_ARTICLE_WIDTH,
  SETTING_GUIDE_TEXT_SIZE,
  SETTING_OPEN_UNIVERSITIES_NEW_TAB,
  SETTING_PREFERRED_CURRENCY,
  SETTING_REDUCED_MOTION,
  getSettingValue,
  getCurrencyDisplayModeSetting,
  getPreferredCurrencySetting,
  setSettingValue,
  shouldOpenUniversitiesInNewTab,
} from "../../frontend/javascript/settings.js";
import { loadProfile, saveProfile } from "../../frontend/javascript/utils/persistence.js";

describe("data-transfer.js", () => {
  let mockStorage;
  let dispatchedEvents;
  let htmlAttrs;

  beforeEach(() => {
    mockStorage = {};
    dispatchedEvents = [];
    htmlAttrs = { "data-theme": "light", lang: "en" };

    global.localStorage = window.localStorage = {
      getItem: (key) => (Object.hasOwn(mockStorage, key) ? mockStorage[key] : null),
      setItem: (key, value) => {
        mockStorage[key] = String(value);
      },
      removeItem: (key) => {
        delete mockStorage[key];
      },
    };
    global.document = {
      documentElement: {
        getAttribute: (name) => htmlAttrs[name] ?? null,
        setAttribute: (name, value) => {
          htmlAttrs[name] = String(value);
        },
        removeAttribute: (name) => {
          delete htmlAttrs[name];
        },
        style: {},
        classList: { add() {}, remove() {} },
      },
      querySelectorAll: () => [],
    };
    global.window.dispatchEvent = (event) => {
      dispatchedEvents.push(event);
    };
    global.window.matchMedia = () => ({ matches: false });
    global.CustomEvent = class CustomEvent {
      constructor(type, options = {}) {
        this.type = type;
        this.detail = options.detail ?? null;
      }
    };
  });

  test("buildUserDataBackup captures local user state and excludes ephemeral caches", () => {
    saveProfile({ major: "Computer Science", budget: 25000, budgetCurrency: "USD", gpa: 3.9, gpaScale: 4 });
    writeIdListStorage(SAVED_UNIVERSITIES_KEY, ["mit", "stanford"]);
    writeIdListStorage(COMPARE_UNIVERSITIES_KEY, ["mit", "imperial"]);
    writeIdListStorage(RECENT_UNIVERSITIES_KEY, ["nu", "mit"]);
    setSettingValue(SETTING_PREFERRED_CURRENCY, "KZT");
    setSettingValue(SETTING_CURRENCY_DISPLAY, "both");
    setSettingValue(SETTING_OPEN_UNIVERSITIES_NEW_TAB, true);
    mockStorage.unisearch_theme = "dark";
    mockStorage.unisearch_detail_cache_v4 = JSON.stringify({ mit: { cached: true } });

    const backup = buildUserDataBackup();
    assert.equal(backup.format, BACKUP_FORMAT);
    assert.equal(backup.version, BACKUP_VERSION);
    assert.equal(backup.data.profile.major, "Computer Science");
    assert.deepEqual(backup.data.savedUniversities, ["mit", "stanford"]);
    assert.deepEqual(backup.data.compareUniversities, ["mit", "imperial"]);
    assert.deepEqual(backup.data.recentUniversities, ["nu", "mit"]);
    assert.equal(backup.data.theme, "dark");
    assert.equal("unisearch_detail_cache_v4" in backup.data, false);
  });

  test("parseUserDataBackup validates structure, rejects bad inputs, and sanitizes unsafe payloads", () => {
    assert.deepEqual(parseUserDataBackup(""), { ok: false, errorCode: "invalid_json" });
    assert.deepEqual(parseUserDataBackup("{not json"), { ok: false, errorCode: "invalid_json" });
    assert.deepEqual(parseUserDataBackup(JSON.stringify({ hello: "world" })), { ok: false, errorCode: "invalid_format" });
    assert.deepEqual(
      parseUserDataBackup(JSON.stringify({ format: BACKUP_FORMAT, version: BACKUP_VERSION + 1, data: {} })),
      { ok: false, errorCode: "unsupported_version" },
    );
    assert.deepEqual(
      parseUserDataBackup(JSON.stringify({ format: BACKUP_FORMAT, version: 1, data: { profile: { _v: 99 } } })),
      { ok: false, errorCode: "unsupported_version" },
    );

    const maliciousJson = JSON.stringify({
      format: BACKUP_FORMAT,
      version: 1,
      exportedAt: "2026-12-02T00:00:00.000Z",
      data: {
        profile: { major: "Physics", budget: 15000, budgetCurrency: "EUR" },
        savedUniversities: ["mit", "mit", "  ", 42, "stanford"],
        compareUniversities: ["mit", "stanford", "imperial"],
        compareAdmissionChoices: JSON.parse('{"__proto__":{"choiceKey":"bad"},"mit":{"choiceKey":"ug-ea","extra":"drop"}}'),
        programFilters: JSON.parse('{"constructor":{"major":"bad"},"mit":{"major":"CS","level":"bachelor"}}'),
        settings: [
          { key: SETTING_PREFERRED_CURRENCY, value: "EUR" },
          { key: "unknown_key", value: true },
        ],
        theme: "dark",
      },
    });

    const parsed = parseUserDataBackup(maliciousJson);
    assert.equal(parsed.ok, true);
    assert.equal(parsed.summary.hasProfile, true);
    assert.equal(parsed.summary.savedCount, 2);
    assert.equal(parsed.summary.compareCount, 2);
    assert.deepEqual(parsed.backup.data.savedUniversities, ["mit", "stanford"]);
    assert.deepEqual(parsed.backup.data.compareUniversities, ["mit", "stanford"]);
    assert.equal(Object.hasOwn(parsed.backup.data.compareAdmissionChoices, "__proto__"), false);
    assert.deepEqual(parsed.backup.data.compareAdmissionChoices.mit, { choiceKey: "ug-ea" });
    assert.equal(Object.hasOwn(parsed.backup.data.programFilters, "constructor"), false);
    assert.deepEqual(parsed.backup.data.programFilters.mit, { major: "CS", level: "undergraduate" });
  });

  test("serialize -> parse -> applyUserDataBackup round-trips cleanly", async () => {
    saveProfile({ major: "Mathematics", budget: 18000, budgetCurrency: "EUR" });
    writeIdListStorage(SAVED_UNIVERSITIES_KEY, ["stanford"]);
    writeIdListStorage(COMPARE_UNIVERSITIES_KEY, ["stanford", "mit"]);
    rememberRecentUniversity("mit", 1_700_000_001_000);
    rememberRecentUniversity("stanford", 1_700_000_005_000);
    mockStorage[COMPARE_ADMISSION_CHOICES_KEY] = JSON.stringify({ mit: { choiceKey: "ug" } });
    setSettingValue(SETTING_PREFERRED_CURRENCY, "EUR");
    setSettingValue(SETTING_CURRENCY_DISPLAY, "both");
    setSettingValue(SETTING_OPEN_UNIVERSITIES_NEW_TAB, true);
    mockStorage.unisearch_theme = "dark";

    const raw = serializeUserDataBackup();

    // Wipe storage to simulate another device
    mockStorage = {};
    dispatchedEvents = [];
    htmlAttrs = { "data-theme": "light", lang: "en" };

    const parsed = parseUserDataBackup(raw);
    assert.equal(parsed.ok, true);
    const applied = await applyUserDataBackup(parsed.backup);
    assert.equal(applied, true);

    assert.equal(loadProfile().major, "Mathematics");
    assert.deepEqual(readIdListStorage(SAVED_UNIVERSITIES_KEY), ["stanford"]);
    assert.deepEqual(readIdListStorage(COMPARE_UNIVERSITIES_KEY), ["stanford", "mit"]);
    assert.deepEqual(readRecentUniversities(), [
      { id: "stanford", visitedAt: 1_700_000_005_000 },
      { id: "mit", visitedAt: 1_700_000_001_000 },
    ]);
    assert.equal(getPreferredCurrencySetting(), "EUR");
    assert.equal(getCurrencyDisplayModeSetting(), "both");
    assert.equal(shouldOpenUniversitiesInNewTab(), true);
    assert.equal(htmlAttrs["data-theme"], "dark");
    assert.ok(JSON.parse(mockStorage[SETTINGS_CACHE_KEY]).some(({ key }) => key === SETTING_REDUCED_MOTION));
    assert.ok(dispatchedEvents.some((e) => e.type === "unisearch:data-imported"));
    assert.deepEqual(dispatchedEvents.filter((e) => e.type === "currencyChanged").map((e) => e.detail), [{
      key: "preferred_currency", value: "EUR", currency: "EUR", preferredCurrency: "EUR",
      mode: "both", displayMode: "both",
    }]);
  });

  test("old backups preserve local accessibility and Guide reading preferences", async () => {
    mockStorage[SETTINGS_CACHE_KEY] = JSON.stringify([{ key: SETTING_REDUCED_MOTION, value: "reduce" }]);
    mockStorage.unisearch_guide_textSize = "large";
    mockStorage.unisearch_guide_articleWidth = "wide";
    const backup = buildUserDataBackup();
    const settings = new Map(backup.data.settings.map(({ key, value }) => [key, value]));
    assert.equal(settings.get(SETTING_GUIDE_TEXT_SIZE), "large");
    assert.equal(settings.get(SETTING_GUIDE_ARTICLE_WIDTH), "wide");
    const raw = JSON.stringify({
      ...backup,
      data: { ...backup.data, settings: [{ key: SETTING_PREFERRED_CURRENCY, value: "EUR" }] },
    });
    const parsed = parseUserDataBackup(raw);
    assert.equal(parsed.ok, true);
    await applyUserDataBackup(parsed.backup);
    assert.equal(getPreferredCurrencySetting(), "EUR");
    assert.equal(getSettingValue(SETTING_REDUCED_MOTION), "reduce");
    assert.equal(getSettingValue(SETTING_GUIDE_TEXT_SIZE), "large");
    assert.equal(getSettingValue(SETTING_GUIDE_ARTICLE_WIDTH), "wide");
    assert.equal(mockStorage.unisearch_guide_textSize, undefined);
    assert.equal(mockStorage.unisearch_guide_articleWidth, undefined);
  });

  test("clearAllDeviceData erases profile, lists, choices, filters, settings, and theme", () => {
    saveProfile({ major: "Physics", budget: 30000, budgetCurrency: "USD" });
    writeIdListStorage(SAVED_UNIVERSITIES_KEY, ["mit"]);
    writeIdListStorage(COMPARE_UNIVERSITIES_KEY, ["mit", "stanford"]);
    writeIdListStorage(RECENT_UNIVERSITIES_KEY, ["mit"]);
    mockStorage[COMPARE_ADMISSION_CHOICES_KEY] = JSON.stringify({ mit: { choiceKey: "ug" } });
    mockStorage.unisearch_program_filters_v1 = JSON.stringify({ mit: { level: "undergraduate" } });
    setSettingValue(SETTING_PREFERRED_CURRENCY, "KZT");
    setSettingValue(SETTING_CURRENCY_DISPLAY, "both");
    setSettingValue(SETTING_OPEN_UNIVERSITIES_NEW_TAB, true);
    mockStorage.unisearch_theme = "dark";
    setSettingValue(SETTING_GUIDE_TEXT_SIZE, "large");
    mockStorage.unisearch_guide_articleWidth = "wide";
    dispatchedEvents = [];

    clearAllDeviceData();

    assert.equal(loadProfile().major, "");
    assert.deepEqual(readIdListStorage(SAVED_UNIVERSITIES_KEY), []);
    assert.deepEqual(readIdListStorage(COMPARE_UNIVERSITIES_KEY), []);
    assert.deepEqual(readIdListStorage(RECENT_UNIVERSITIES_KEY), []);
    assert.equal(mockStorage[COMPARE_ADMISSION_CHOICES_KEY], undefined);
    assert.equal(mockStorage.unisearch_program_filters_v1, undefined);
    assert.equal(getCurrencyDisplayModeSetting(), "preferred");
    assert.equal(shouldOpenUniversitiesInNewTab(), false);
    assert.equal(mockStorage.unisearch_theme, "system");
    assert.equal(getSettingValue(SETTING_GUIDE_TEXT_SIZE), "standard");
    assert.equal(getSettingValue(SETTING_GUIDE_ARTICLE_WIDTH), "standard");
    assert.equal(mockStorage.unisearch_guide_articleWidth, undefined);
    assert.ok(dispatchedEvents.some((e) => e.type === "unisearch:data-cleared"));
  });
});
