import "./setup.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";

class FakeElement extends global.HTMLElement {
  constructor({ tagName = "DIV", id = "", type = "", settingKey = "", theme = false } = {}) {
    super();
    this.tagName = tagName;
    this.id = id;
    this.type = type;
    this.settingKey = settingKey;
    this.theme = theme;
    this.value = "";
    this.checked = false;
    this.attrs = {};
    this.classes = new Set();
    this.listeners = new Map();
    this.open = false;
    this.focusCalls = 0;
    this.offsetWidth = 10;
    this.offsetHeight = 10;
  }

  classList = {
    add: (...names) => names.forEach((name) => this.classes.add(name)),
    remove: (...names) => names.forEach((name) => this.classes.delete(name)),
    contains: (name) => this.classes.has(name),
  };

  getAttribute(name) {
    if (name === "data-setting-input") return this.settingKey;
    return this.attrs[name] ?? null;
  }

  setAttribute(name, value) { this.attrs[name] = String(value); }
  hasAttribute(name) { return name in this.attrs; }
  removeAttribute(name) { delete this.attrs[name]; }
  closest(selector) { return selector === "[data-dialog-close]" && this.dialogClose ? this : null; }
  showModal() { this.open = true; this.setAttribute("open", ""); }
  close() { this.open = false; delete this.attrs.open; }
  addEventListener(type, handler) { this.listeners.set(type, handler); }
  removeEventListener(type, handler) { if (this.listeners.get(type) === handler) this.listeners.delete(type); }
  emit(type, event = {}) { this.listeners.get(type)?.({ preventDefault() {}, ...event }); }
  focus() { this.focusCalls += 1; }
  getClientRects() { return [{}]; }
}

const navigationNodes = () => ({
  "#settingsList": Object.assign(new FakeElement(), { querySelectorAll: () => [] }),
  "#settingsMenu": Object.assign(new FakeElement(), { querySelectorAll: () => [] }),
  "#settingsTitle": new FakeElement(),
  "#settingsBackBtn": new FakeElement(),
});

window.history = { state: null };

test("settings modal synchronizes controls, persists changes, and closes accessibly", async () => {
  const localValues = {};
  global.localStorage = window.localStorage = {
    getItem: (key) => localValues[key] ?? null,
    setItem: (key, value) => { localValues[key] = String(value); },
    removeItem: (key) => { delete localValues[key]; },
  };

  const originalDocument = global.document;
  const originalAdd = window.addEventListener;
  const originalDispatch = window.dispatchEvent;
  const originalMatchMedia = window.matchMedia;
  const originalTimeout = window.setTimeout;
  const windowHandlers = {};
  const documentHandlers = {};
  const dispatched = [];

  const modal = new FakeElement({ tagName: "DIALOG" });
  const openButton = new FakeElement();
  const closeButton = new FakeElement();
  closeButton.dialogClose = true;
  const recent = new FakeElement({ tagName: "INPUT", type: "checkbox", settingKey: "disable_recent_universities" });
  const newTab = new FakeElement({ tagName: "INPUT", type: "checkbox", settingKey: "open_universities_new_tab" });
  const currency = new FakeElement({ tagName: "SELECT", settingKey: "preferred_currency" });
  const display = new FakeElement({ tagName: "SELECT", settingKey: "currency_display_mode" });
  const theme = new FakeElement({ tagName: "SELECT", theme: true });
  const settingsInputs = [recent, newTab, currency, display];
  const themeInputs = [theme];
  const navigation = navigationNodes();
  modal.querySelector = (selector) => navigation[selector] || null;
  modal.querySelectorAll = (selector) => {
    if (selector === "[data-setting-input]") return settingsInputs;
    if (selector === "[data-setting-order]") return [];
    if (selector === "[data-theme-input]") return themeInputs;
    return [closeButton];
  };
  modal.contains = (node) => node === closeButton;

  const body = new FakeElement();
  const htmlAttrs = { "data-theme": "light" };
  global.document = {
    body,
    activeElement: closeButton,
    documentElement: {
      getAttribute: (name) => htmlAttrs[name] ?? null,
      setAttribute: (name, value) => { htmlAttrs[name] = String(value); },
      removeAttribute: (name) => { delete htmlAttrs[name]; },
      style: {},
      classList: { add() {}, remove() {} },
    },
    getElementById: (id) => ({ settingsModal: modal, settingsBtn: openButton, settingsCloseBtn: closeButton }[id] || null),
    addEventListener: (type, handler) => { documentHandlers[type] = handler; },
  };
  window.addEventListener = (type, handler) => { (windowHandlers[type] ||= []).push(handler); };
  window.dispatchEvent = (event) => {
    dispatched.push(event);
    windowHandlers[event.type]?.forEach((handler) => handler(event));
  };
  window.matchMedia = (query) => ({ matches: !query.includes("max-width"), addEventListener() {} });
  window.setTimeout = (callback) => { callback(); return 1; };
  global.CustomEvent = class CustomEvent {
    constructor(type, options = {}) { this.type = type; this.detail = options.detail; }
  };

  try {
    const { initSettingsUI } = await import("../../frontend/javascript/components/settings-ui.js");
    initSettingsUI();
    assert.equal(recent.checked, true);
    assert.equal(currency.value, "USD");
    assert.equal(display.value, "preferred");
    assert.equal(theme.value, "system");

    openButton.emit("click");
    assert.equal(modal.open, true);

    recent.checked = false;
    recent.emit("change");
    assert.equal(recent.checked, false, "the inverse privacy switch remains enabled when unchecked");
    assert.equal(recent.classList.contains("motion-switch-toggle"), false, "reduced motion avoids animation classes");

    window.matchMedia = () => ({ matches: false });
    newTab.checked = true;
    newTab.emit("change");
    assert.equal(newTab.checked, true);
    assert.equal(newTab.classList.contains("motion-switch-toggle"), true, "switch input receives motion class when motion is enabled");

    currency.value = "EUR";
    currency.emit("change");
    const currencyChanges = () => dispatched.filter((event) => event.type === "currencyChanged").map((event) => event.detail);
    assert.deepEqual(currencyChanges(), [{
      key: "preferred_currency", value: "EUR", currency: "EUR", preferredCurrency: "EUR",
      mode: "preferred", displayMode: "preferred",
    }]);

    dispatched.length = 0;
    display.value = "both";
    display.emit("change");
    assert.deepEqual(currencyChanges(), [{
      key: "currency_display_mode", value: "both", currency: "EUR", preferredCurrency: "EUR",
      mode: "both", displayMode: "both",
    }]);

    theme.value = "dark";
    theme.emit("change");
    assert.equal(htmlAttrs["data-theme"], "dark");
    assert.equal(localValues.unisearch_theme, "dark");

    modal.emit("click", { target: closeButton });
    await new Promise((resolve) => { setTimeout(resolve, 0); });
    assert.equal(modal.open, false, "the close button dismisses the dialog");

    openButton.emit("click");
    let prevented = false;
    modal.emit("cancel", { preventDefault: () => { prevented = true; } });
    await new Promise((resolve) => { setTimeout(resolve, 0); });
    assert.equal(prevented, true, "Escape is routed through the animated close");
    assert.equal(modal.open, false);

    initSettingsUI();
    assert.equal(openButton.listeners.size, 1);
  } finally {
    global.document = originalDocument;
    window.addEventListener = originalAdd;
    window.dispatchEvent = originalDispatch;
    window.matchMedia = originalMatchMedia;
    window.setTimeout = originalTimeout;
  }
});

test("settings modal displays and reactively updates currency rate status in user language and timezone", async () => {
  const localValues = {};
  const sessionValues = {};
  global.localStorage = window.localStorage = {
    getItem: (key) => localValues[key] ?? null,
    setItem: (key, value) => { localValues[key] = String(value); },
    removeItem: (key) => { delete localValues[key]; },
  };
  global.sessionStorage = window.sessionStorage = {
    getItem: (key) => sessionValues[key] ?? null,
    setItem: (key, value) => { sessionValues[key] = String(value); },
    removeItem: (key) => { delete sessionValues[key]; },
  };

  const originalDocument = global.document;
  const originalAdd = window.addEventListener;
  const originalDispatch = window.dispatchEvent;
  const originalMatchMedia = window.matchMedia;
  const originalTimeout = window.setTimeout;
  const originalFetch = global.fetch;
  const windowHandlers = new Map();

  const modal = new FakeElement({ tagName: "DIALOG" });
  const openButton = new FakeElement();
  const closeButton = new FakeElement();
  const statusEl = new FakeElement({ tagName: "P", id: "currencyRatesStatus" });
  statusEl.hidden = true;
  statusEl.removeAttribute = (name) => { delete statusEl.attrs[name]; };
  const currency = new FakeElement({ tagName: "SELECT", settingKey: "preferred_currency" });
  const settingsInputs = [currency];
  const navigation = navigationNodes();
  modal.querySelector = (selector) => {
    if (selector === "#currencyRatesStatus") return statusEl;
    return navigation[selector] || null;
  };
  modal.querySelectorAll = (selector) => {
    if (selector === "[data-setting-input]") return settingsInputs;
    if (selector === "[data-setting-order]") return [];
    if (selector === "[data-theme-input]") return [];
    return [closeButton];
  };
  modal.contains = (node) => node === closeButton;

  const body = new FakeElement();
  const htmlAttrs = { "data-theme": "light", lang: "en" };
  global.document = {
    body,
    activeElement: closeButton,
    documentElement: {
      getAttribute: (name) => htmlAttrs[name] ?? null,
      setAttribute: (name, value) => { htmlAttrs[name] = String(value); },
      removeAttribute: (name) => { delete htmlAttrs[name]; },
      style: {},
      classList: { add() {}, remove() {} },
    },
    getElementById: (id) => ({
      settingsModal: modal,
      settingsBtn: openButton,
      settingsCloseBtn: closeButton,
      currencyRatesStatus: statusEl,
    }[id] || null),
    querySelectorAll: () => [],
    addEventListener: () => {},
  };
  window.addEventListener = (type, handler) => {
    if (!windowHandlers.has(type)) windowHandlers.set(type, new Set());
    windowHandlers.get(type).add(handler);
  };
  window.dispatchEvent = (event) => {
    const handlers = windowHandlers.get(event.type);
    if (handlers) {
      for (const handler of handlers) handler(event);
    }
  };
  window.matchMedia = (query) => ({ matches: !query.includes("max-width"), addEventListener() {} });
  window.setTimeout = (callback) => { callback(); return 1; };
  global.CustomEvent = class CustomEvent {
    constructor(type, options = {}) { this.type = type; this.detail = options.detail; }
  };

  const { initTestI18n } = await import("./helpers/i18n-test-loader.mjs");
  try {
    const i18n = await import("../../frontend/javascript/i18n.js");
    const { setLanguage } = i18n;
    const { FALLBACK_RATES, FALLBACK_RATES_DATE, formatRatesTimestamp, loadRates } = await import("../../frontend/javascript/currency.js");
    const { initSettingsUI } = await import("../../frontend/javascript/components/settings-ui.js?case=rates-status");

    await initTestI18n(i18n, {
      namespaces: ["common"],
      fallbackFetch: async () => { throw new Error("API offline"); },
    });
    setLanguage("eng", { emit: false });
    await loadRates();

    initSettingsUI();
    assert.equal(statusEl.hidden, false);
    assert.equal(statusEl.getAttribute("data-rates-status"), "fallback");
    assert.equal(
      statusEl.textContent,
      `Offline rates from ${formatRatesTimestamp(FALLBACK_RATES_DATE, "eng")}`,
    );

    // Simulate background live rates arrival (cache/api from server)
    global.fetch = async () => ({
      ok: true,
      json: async () => ({
        rates: { USD: 1.0, KZT: FALLBACK_RATES.KZT },
        date: "Wed, 18 Nov 2026 00:02:31 +0000",
        source: "cache",
      }),
    });
    await loadRates();
    assert.equal(statusEl.getAttribute("data-rates-status"), "live");
    assert.equal(
      statusEl.textContent,
      `Updated: ${formatRatesTimestamp("Wed, 18 Nov 2026 00:02:31 +0000", "eng")}`,
    );
    assert.equal(/\b(cache|api)\b/i.test(statusEl.textContent), false);

    // Language switch updates attribution status text & localized date
    setLanguage("rus");
    assert.equal(
      statusEl.textContent,
      `Обновлено: ${formatRatesTimestamp("Wed, 18 Nov 2026 00:02:31 +0000", "rus")}`,
    );

    setLanguage("kaz");
    assert.equal(
      statusEl.textContent,
      `Жаңартылды: ${formatRatesTimestamp("Wed, 18 Nov 2026 00:02:31 +0000", "kaz")}`,
    );

    // Opening settings keeps attribution synced
    delete sessionValues.unisearch_currency_rates_cache_v1;
    global.fetch = async () => { throw new Error("Offline"); };
    await loadRates();
    openButton.emit("click");
    assert.equal(statusEl.getAttribute("data-rates-status"), "fallback");
    assert.match(statusEl.textContent, /Офлайн-режим/);
  } finally {
    global.document = originalDocument;
    window.addEventListener = originalAdd;
    window.dispatchEvent = originalDispatch;
    window.matchMedia = originalMatchMedia;
    window.setTimeout = originalTimeout;
    global.fetch = originalFetch;
  }
});

test("settings modal updates price preview, clears recent history, launches tour, and resets settings", async () => {
  const localValues = {
    unisearch_recent_university_ids_v1: JSON.stringify(["mit", "stanford"]),
    unisearch_theme: "dark",
  };
  const sessionValues = {};
  global.localStorage = window.localStorage = {
    getItem: (key) => (Object.hasOwn(localValues, key) ? localValues[key] : null),
    setItem: (key, value) => { localValues[key] = String(value); },
    removeItem: (key) => { delete localValues[key]; },
  };
  global.sessionStorage = window.sessionStorage = {
    getItem: (key) => (Object.hasOwn(sessionValues, key) ? sessionValues[key] : null),
    setItem: (key, value) => { sessionValues[key] = String(value); },
    removeItem: (key) => { delete sessionValues[key]; },
  };

  const originalDocument = global.document;
  const originalAdd = window.addEventListener;
  const originalDispatch = window.dispatchEvent;
  const originalMatchMedia = window.matchMedia;
  const originalTimeout = window.setTimeout;
  const dispatched = [];

  const modal = new FakeElement({ tagName: "DIALOG" });
  const openButton = new FakeElement();
  const currency = new FakeElement({ tagName: "SELECT", settingKey: "preferred_currency" });
  const display = new FakeElement({ tagName: "SELECT", settingKey: "currency_display_mode" });
  const theme = new FakeElement({ tagName: "SELECT", theme: true });
  const previewEl = new FakeElement({ tagName: "P", id: "settingsPricePreview" });
  const clearRecentBtn = new FakeElement({ tagName: "BUTTON", id: "settingsClearRecentBtn" });
  const startTourBtn = new FakeElement({ tagName: "BUTTON", id: "settingsStartTourBtn" });
  const resetBtn = new FakeElement({ tagName: "BUTTON", id: "settingsResetBtn" });
  const byId = {
    settingsModal: modal,
    settingsBtn: openButton,
    settingsPricePreview: previewEl,
    settingsClearRecentBtn: clearRecentBtn,
    settingsStartTourBtn: startTourBtn,
    settingsResetBtn: resetBtn,
  };
  const navigation = navigationNodes();
  modal.querySelector = (selector) => navigation[selector] || byId[selector.replace(/^#/, "")] || null;
  modal.querySelectorAll = (selector) => {
    if (selector === "[data-setting-input]") return [currency, display];
    if (selector === "[data-theme-input]") return [theme];
    return [];
  };
  modal.contains = () => false;

  const body = new FakeElement();
  body.dataset = { page: "universities" };
  const htmlAttrs = { "data-theme": "dark", lang: "en" };
  global.document = {
    body,
    documentElement: {
      getAttribute: (name) => htmlAttrs[name] ?? null,
      setAttribute: (name, value) => { htmlAttrs[name] = String(value); },
      removeAttribute: (name) => { delete htmlAttrs[name]; },
      style: {},
      classList: { add() {}, remove() {} },
    },
    getElementById: (id) => byId[id] || null,
    querySelectorAll: () => [],
    addEventListener: () => {},
  };
  const windowHandlers = new Map();
  window.addEventListener = (type, handler) => {
    const handlers = windowHandlers.get(type) || [];
    handlers.push(handler);
    windowHandlers.set(type, handlers);
  };
  window.dispatchEvent = (event) => {
    dispatched.push(event);
    windowHandlers.get(event.type)?.forEach((handler) => handler(event));
  };
  window.matchMedia = (query) => ({ matches: !query.includes("max-width"), addEventListener() {} });
  window.setTimeout = (callback) => { callback(); return 1; };
  global.CustomEvent = class CustomEvent {
    constructor(type, options = {}) { this.type = type; this.detail = options.detail; }
  };

  try {
    const { initSettingsUI } = await import("../../frontend/javascript/components/settings-ui.js?case=actions");
    initSettingsUI();

    assert.match(previewEl.textContent, /≈/);
    assert.equal(clearRecentBtn.disabled, false);
    assert.match(clearRecentBtn.textContent, /2/);

    clearRecentBtn.emit("click");
    assert.deepEqual(JSON.parse(localValues.unisearch_recent_university_ids_v1), []);
    assert.equal(clearRecentBtn.disabled, true);

    openButton.emit("click");
    assert.equal(modal.open, true);
    startTourBtn.emit("click");
    await new Promise((resolve) => { setTimeout(resolve, 0); });
    assert.equal(modal.open, false);
    assert.ok(dispatched.some((e) => e.type === "unisearch:open-tour"));

    currency.value = "KZT";
    currency.emit("change");
    display.value = "original";
    display.emit("change");
    assert.equal(previewEl.textContent.includes("≈"), false);

    resetBtn.emit("click");
    assert.equal(theme.value, "system");
    assert.equal(display.value, "preferred");
  } finally {
    global.document = originalDocument;
    window.addEventListener = originalAdd;
    window.dispatchEvent = originalDispatch;
    window.matchMedia = originalMatchMedia;
    window.setTimeout = originalTimeout;
  }
});
