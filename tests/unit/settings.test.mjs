import './setup.mjs';
import { beforeEach, describe, test } from 'node:test';
import assert from 'node:assert';
import {
  getSettingValue,
  resetAccessibilitySettings,
  readSettingsArray,
  resetSettingsToDefaults,
  setSettingValue,
  SETTINGS_CACHE_KEY,
  SETTINGS_DEFINITIONS,
  SETTING_STORE_RECENT_UNIVERSITIES,
  SETTING_OPEN_UNIVERSITIES_NEW_TAB,
  SETTING_PREFERRED_CURRENCY,
  SETTING_CURRENCY_DISPLAY,
  SETTING_REDUCED_MOTION,
  SETTING_MORE_CONTRAST,
  SETTING_UNDERLINE_LINKS,
  getPreferredCurrencySetting,
  getCurrencyDisplayModeSetting,
  shouldOpenUniversitiesInNewTab,
  shouldStoreRecentUniversities,
  writeSettingsArray,
} from '../../frontend/javascript/settings.js';

describe('settings.js', () => {
  let mockStorage;
  let dispatchedEvents;

  beforeEach(() => {
    mockStorage = {};
    dispatchedEvents = [];
    global.localStorage = {
      getItem: (key) => mockStorage[key] || null,
      setItem: (key, value) => {
        mockStorage[key] = String(value);
      },
      removeItem: (key) => {
        delete mockStorage[key];
      },
    };
    global.window.dispatchEvent = (event) => {
      dispatchedEvents.push(event);
    };
    global.CustomEvent = class CustomEvent {
      constructor(type, options = {}) {
        this.type = type;
        this.detail = options.detail || null;
      }
    };
  });

  test('readSettingsArray returns defaults when storage is empty or invalid', () => {
    let settings = readSettingsArray();
    assert.strictEqual(settings.find((row) => row.key === SETTING_STORE_RECENT_UNIVERSITIES).value, false);
    assert.strictEqual(settings.find((row) => row.key === SETTING_OPEN_UNIVERSITIES_NEW_TAB).value, false);
    assert.strictEqual(settings.find((row) => row.key === SETTING_PREFERRED_CURRENCY).value, 'USD');
    assert.strictEqual(settings.find((row) => row.key === SETTING_CURRENCY_DISPLAY).value, 'preferred');

    mockStorage[SETTINGS_CACHE_KEY] = 'invalid json';
    settings = readSettingsArray();
    assert.strictEqual(settings.find((row) => row.key === SETTING_STORE_RECENT_UNIVERSITIES).value, false);
    assert.strictEqual(settings.find((row) => row.key === SETTING_PREFERRED_CURRENCY).value, 'USD');

    mockStorage[SETTINGS_CACHE_KEY] = JSON.stringify({ key: SETTING_STORE_RECENT_UNIVERSITIES, value: true });
    settings = readSettingsArray();
    assert.strictEqual(settings.find((row) => row.key === SETTING_STORE_RECENT_UNIVERSITIES).value, false);
    assert.strictEqual(settings.find((row) => row.key === SETTING_PREFERRED_CURRENCY).value, 'USD');
  });

  test('readSettingsArray merges stored values with definitions', () => {
    mockStorage[SETTINGS_CACHE_KEY] = JSON.stringify([
      { key: SETTING_STORE_RECENT_UNIVERSITIES, value: true },
      { key: SETTING_PREFERRED_CURRENCY, value: 'KZT' },
    ]);

    const settings = readSettingsArray();
    assert.strictEqual(settings.find((row) => row.key === SETTING_STORE_RECENT_UNIVERSITIES).value, true);
    assert.strictEqual(settings.find((row) => row.key === SETTING_OPEN_UNIVERSITIES_NEW_TAB).value, false);
    assert.strictEqual(settings.find((row) => row.key === SETTING_PREFERRED_CURRENCY).value, 'KZT');
    assert.strictEqual(settings.find((row) => row.key === SETTING_CURRENCY_DISPLAY).value, 'preferred');
  });

  test('writeSettingsArray normalizes and persists defined settings only', () => {
    const saved = writeSettingsArray([
      { key: SETTING_STORE_RECENT_UNIVERSITIES, value: 'true' },
      { key: SETTING_OPEN_UNIVERSITIES_NEW_TAB, value: true },
      { key: SETTING_PREFERRED_CURRENCY, value: 'EUR' },
      { key: SETTING_CURRENCY_DISPLAY, value: 'invalid_mode' },
      { key: 'unknown', value: true },
    ]);

    assert.strictEqual(saved.length, SETTINGS_DEFINITIONS.length);
    assert.strictEqual(saved.find((row) => row.key === SETTING_STORE_RECENT_UNIVERSITIES).value, false);
    assert.strictEqual(saved.find((row) => row.key === SETTING_OPEN_UNIVERSITIES_NEW_TAB).value, true);
    assert.strictEqual(saved.find((row) => row.key === SETTING_PREFERRED_CURRENCY).value, 'EUR');
    assert.strictEqual(saved.find((row) => row.key === SETTING_CURRENCY_DISPLAY).value, 'preferred');

    const stored = JSON.parse(mockStorage[SETTINGS_CACHE_KEY]);
    assert.deepStrictEqual(stored, saved);
  });

  test('accessibility reset restores system defaults and preserves other settings', () => {
    setSettingValue(SETTING_OPEN_UNIVERSITIES_NEW_TAB, true);
    setSettingValue(SETTING_REDUCED_MOTION, 'normal');
    setSettingValue(SETTING_MORE_CONTRAST, 'normal');
    assert.equal(getSettingValue(SETTING_REDUCED_MOTION), 'normal');
    assert.equal(getSettingValue(SETTING_MORE_CONTRAST), 'normal');
    setSettingValue(SETTING_REDUCED_MOTION, 'reduce');
    setSettingValue(SETTING_MORE_CONTRAST, 'more');
    setSettingValue(SETTING_UNDERLINE_LINKS, true);
    resetAccessibilitySettings();
    assert.equal(getSettingValue(SETTING_REDUCED_MOTION), 'system');
    assert.equal(getSettingValue(SETTING_MORE_CONTRAST), 'system');
    assert.equal(getSettingValue(SETTING_UNDERLINE_LINKS), false);
    assert.equal(shouldOpenUniversitiesInNewTab(), true);
    assert.equal(dispatchedEvents.at(-1).detail.key, 'accessibility_reset');
  });

  test('getSettingValue and helper predicates read stored settings', () => {
    mockStorage[SETTINGS_CACHE_KEY] = JSON.stringify([
      { key: SETTING_STORE_RECENT_UNIVERSITIES, value: true },
      { key: SETTING_OPEN_UNIVERSITIES_NEW_TAB, value: true },
      { key: SETTING_PREFERRED_CURRENCY, value: 'GBP' },
      { key: SETTING_CURRENCY_DISPLAY, value: 'both' },
    ]);

    assert.strictEqual(getSettingValue(SETTING_STORE_RECENT_UNIVERSITIES), true);
    assert.strictEqual(getSettingValue(SETTING_OPEN_UNIVERSITIES_NEW_TAB), true);
    assert.strictEqual(getSettingValue(SETTING_PREFERRED_CURRENCY), 'GBP');
    assert.strictEqual(getSettingValue(SETTING_CURRENCY_DISPLAY), 'both');
    assert.strictEqual(getSettingValue('unknown'), undefined);
    assert.strictEqual(shouldStoreRecentUniversities(), false);
    assert.strictEqual(shouldOpenUniversitiesInNewTab(), true);
    assert.strictEqual(getPreferredCurrencySetting(), 'GBP');
    assert.strictEqual(getCurrencyDisplayModeSetting(), 'both');
  });

  test('setSettingValue persists changes and dispatches settingsChanged', () => {
    setSettingValue(SETTING_STORE_RECENT_UNIVERSITIES, true);

    const stored = JSON.parse(mockStorage[SETTINGS_CACHE_KEY]);
    assert.strictEqual(stored.find((row) => row.key === SETTING_STORE_RECENT_UNIVERSITIES).value, true);
    assert.strictEqual(dispatchedEvents.length, 1);
    assert.strictEqual(dispatchedEvents[0].type, 'settingsChanged');
    assert.strictEqual(dispatchedEvents[0].detail.key, SETTING_STORE_RECENT_UNIVERSITIES);
    assert.strictEqual(dispatchedEvents[0].detail.value, true);
    assert.ok(Array.isArray(dispatchedEvents[0].detail.settings));

    setSettingValue(SETTING_PREFERRED_CURRENCY, 'KZT');
    assert.strictEqual(getPreferredCurrencySetting(), 'KZT');
    assert.deepStrictEqual(dispatchedEvents.map((event) => event.type), ['settingsChanged', 'settingsChanged', 'currencyChanged']);
    assert.strictEqual(dispatchedEvents[1].detail.key, SETTING_PREFERRED_CURRENCY);
    assert.strictEqual(dispatchedEvents[1].detail.value, 'KZT');
  });

  test('setSettingValue ignores dispatch errors after saving', () => {
    global.window.dispatchEvent = () => {
      throw new Error('dispatch failed');
    };

    assert.doesNotThrow(() => setSettingValue(SETTING_STORE_RECENT_UNIVERSITIES, true));
    assert.strictEqual(getSettingValue(SETTING_STORE_RECENT_UNIVERSITIES), true);
  });

  test('resetSettingsToDefaults clears stored overrides and emits settings and currency updates', () => {
    setSettingValue(SETTING_STORE_RECENT_UNIVERSITIES, true);
    setSettingValue(SETTING_OPEN_UNIVERSITIES_NEW_TAB, true);
    setSettingValue(SETTING_PREFERRED_CURRENCY, 'KZT');
    setSettingValue(SETTING_CURRENCY_DISPLAY, 'both');
    mockStorage.unisearch_preferred_currency = 'KZT';
    dispatchedEvents = [];

    const defaults = resetSettingsToDefaults();
    assert.strictEqual(defaults.find((row) => row.key === SETTING_STORE_RECENT_UNIVERSITIES).value, false);
    assert.strictEqual(defaults.find((row) => row.key === SETTING_OPEN_UNIVERSITIES_NEW_TAB).value, false);
    assert.strictEqual(defaults.find((row) => row.key === SETTING_CURRENCY_DISPLAY).value, 'preferred');
    assert.strictEqual(mockStorage.unisearch_preferred_currency, undefined);
    assert.ok(dispatchedEvents.some((e) => e.type === 'settingsChanged' && e.detail.key === 'reset'));
    assert.deepStrictEqual(dispatchedEvents.filter((e) => e.type === 'currencyChanged').map((e) => e.detail), [{
      key: 'preferred_currency', value: 'USD', currency: 'USD', preferredCurrency: 'USD',
      mode: 'preferred', displayMode: 'preferred',
    }]);
  });
});

test("the default currency follows the device's country: time zone first, then browser language, else USD", async () => {
  const { detectRegionCurrency } = await import("../../frontend/javascript/settings.js");
  const supported = new Set(["USD", "KZT", "SAR", "AED", "GBP", "INR", "EUR"]);
  assert.equal(detectRegionCurrency({ timeZone: "Asia/Almaty", languages: ["en-US"], supported }), "KZT");
  assert.equal(detectRegionCurrency({ timeZone: "Asia/Riyadh", languages: ["ar"], supported }), "SAR");
  assert.equal(detectRegionCurrency({ timeZone: "Asia/Dubai", languages: [], supported }), "AED");
  // Older zone names some browsers still report are linked to their country.
  assert.equal(detectRegionCurrency({ timeZone: "Asia/Calcutta", languages: [], supported }), "INR");
  // Without a known zone, the browser language's country decides.
  assert.equal(detectRegionCurrency({ timeZone: "UTC", languages: ["ar-SA", "en"], supported }), "SAR");
  assert.equal(detectRegionCurrency({ timeZone: "Europe/Berlin", languages: [], supported }), "EUR");
  // A currency without an exchange rate, an unknown zone or a language without a country falls back to USD.
  assert.equal(detectRegionCurrency({ timeZone: "Asia/Almaty", languages: [], supported: new Set(["USD"]) }), "USD");
  assert.equal(detectRegionCurrency({ timeZone: "UTC", languages: ["en", "not a tag!"], supported }), "USD");
});

test("price display defaults to preferred across every region", () => {
  const displayDefinition = SETTINGS_DEFINITIONS.find((item) => item.key === SETTING_CURRENCY_DISPLAY);
  assert.strictEqual(displayDefinition.defaultValue, "preferred");
  assert.strictEqual(Object.getOwnPropertyDescriptor(displayDefinition, "defaultValue").get, undefined);
});
