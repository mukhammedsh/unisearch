import "./setup.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";

class MockClassList {
  constructor(initial = []) {
    this._set = new Set(initial);
  }
  add(...names) {
    names.forEach((name) => this._set.add(name));
  }
  remove(...names) {
    names.forEach((name) => this._set.delete(name));
  }
  toggle(name, force) {
    if (force !== undefined) {
      if (force) this._set.add(name);
      else this._set.delete(name);
      return force;
    }
    if (this._set.has(name)) {
      this._set.delete(name);
      return false;
    }
    this._set.add(name);
    return true;
  }
  contains(name) {
    return this._set.has(name);
  }
}

class MockTabNode extends global.HTMLElement {
  constructor(tagName = "DIV", { id = "", classes = [], attrs = {} } = {}) {
    super();
    this.tagName = tagName;
    this.id = id;
    this.classList = new MockClassList(classes);
    this.attrs = { ...attrs };
    this.dataset = {};
    this.style = {};
    this.children = [];
    this.parentNode = null;
    this.hidden = false;
    this.offsetLeft = 0;
    this.offsetWidth = 80;
    this.listeners = new Map();
    this.focusCalls = 0;
    this.clickCalls = 0;
    this.scrollIntoViewCalls = 0;
  }

  getAttribute(name) {
    return Object.hasOwn(this.attrs, name) ? this.attrs[name] : null;
  }

  setAttribute(name, value) {
    this.attrs[name] = String(value);
  }

  appendChild(child) {
    child.parentNode = this;
    this.children.push(child);
    return child;
  }

  addEventListener(type, handler) {
    if (!this.listeners.has(type)) this.listeners.set(type, []);
    this.listeners.get(type).push(handler);
  }

  removeEventListener(type, handler) {
    this.listeners.set(type, (this.listeners.get(type) || []).filter((item) => item !== handler));
  }

  emit(type, event = {}) {
    const payload = { target: this, preventDefault() {}, ...event };
    for (const handler of this.listeners.get(type) || []) {
      handler(payload);
    }
  }

  get parentElement() {
    return this.parentNode;
  }

  closest(selector) {
    if (selector === '[role="tab"]' && this.attrs.role === "tab") return this;
    return null;
  }

  contains(node) {
    return node === this || this.children.includes(node);
  }

  querySelector(selector) {
    if (selector === ".sliding-indicator") {
      return this.children.find((node) => node.classList.contains("sliding-indicator")) || null;
    }
    if (selector === ".d-tabs") return this.tablist || null;
    if (selector.includes('[aria-selected="true"]')) {
      return this.children.find((node) => node.attrs["aria-selected"] === "true") || null;
    }
    return null;
  }

  querySelectorAll(selector) {
    if (selector === '[role="tab"]') return this.children.filter((node) => node.attrs.role === "tab");
    if (selector === ".ui-tabs__tab") return this.children.filter((node) => node.classList.contains("ui-tabs__tab"));
    if (selector === ".d-tab-pane") return this.panes || [];
    return [];
  }

  focus() {
    this.focusCalls += 1;
  }

  click() {
    this.clickCalls += 1;
    this.emit("click", { target: this });
    this.parentNode?.emit("click", { target: this });
  }

  scrollIntoView() {
    this.scrollIntoViewCalls += 1;
  }
}

test("setupUniversityTabs manages WAI-ARIA tab states, panel hidden flags, and keyboard navigation", async () => {
  const originalDocument = global.document;
  const originalElement = global.Element;
  const originalGetComputedStyle = global.getComputedStyle;
  const originalRaf = global.requestAnimationFrame;
  const originalWindowTimeout = window.setTimeout;

  const tabsRoot = new MockTabNode("DIV", { classes: ["ui-tabs", "d-tabs"] });
  const tabs = [
    new MockTabNode("BUTTON", { id: "tab-btn-general", classes: ["ui-tabs__tab", "d-tab-btn", "active"], attrs: { "data-tab": "tab-general", role: "tab", "aria-selected": "true" } }),
    new MockTabNode("BUTTON", { id: "tab-btn-programs", classes: ["ui-tabs__tab", "d-tab-btn"], attrs: { "data-tab": "tab-programs", role: "tab", "aria-selected": "false" } }),
    new MockTabNode("BUTTON", { id: "tab-btn-finance", classes: ["ui-tabs__tab", "d-tab-btn"], attrs: { "data-tab": "tab-finance", role: "tab", "aria-selected": "false" } }),
  ];
  tabs.forEach((tab, index) => {
    tab.offsetLeft = index * 100;
    tab.dataset.tab = tab.attrs["data-tab"];
    tabsRoot.appendChild(tab);
  });

  const panes = [
    new MockTabNode("DIV", { id: "tab-general", classes: ["d-tab-pane", "active"] }),
    new MockTabNode("DIV", { id: "tab-programs", classes: ["d-tab-pane"] }),
    new MockTabNode("DIV", { id: "tab-finance", classes: ["d-tab-pane"] }),
  ];

  global.Element = MockTabNode;
  global.getComputedStyle = () => ({ getPropertyValue: () => "0px" });
  global.requestAnimationFrame = (cb) => {
    cb();
    return 1;
  };
  window.setTimeout = () => 1;
  const card = new MockTabNode("DIV");
  card.tablist = tabsRoot;
  card.panes = panes;
  global.document = {
    ...originalDocument,
    createElement: (tag) => {
      const node = new MockTabNode(tag.toUpperCase());
      node.setAttribute("class", "");
      return node;
    },
  };

  try {
    const { setupUniversityTabs } = await import("../../frontend/javascript/pages/university/tabs-navigation.js");
    setupUniversityTabs(card);

    assert.equal(tabs[0].getAttribute("aria-selected"), "true");
    assert.equal(tabs[0].getAttribute("tabindex"), "0");
    assert.equal(tabs[0].scrollIntoViewCalls, 0);
    assert.equal(tabs[1].getAttribute("aria-selected"), "false");
    assert.equal(tabs[1].getAttribute("tabindex"), "-1");
    assert.equal(panes[0].hidden, false);
    assert.equal(panes[1].hidden, true);
    assert.equal(panes[2].hidden, true);

    tabsRoot.emit("keydown", { key: "ArrowRight", target: tabs[0] });
    assert.equal(tabs[1].focusCalls, 1);
    assert.equal(tabs[1].scrollIntoViewCalls, 1);
    assert.equal(tabs[1].getAttribute("aria-selected"), "true");
    assert.equal(tabs[1].getAttribute("tabindex"), "0");
    assert.equal(tabs[0].getAttribute("aria-selected"), "false");
    assert.equal(tabs[0].getAttribute("tabindex"), "-1");
    assert.equal(panes[1].hidden, false);
    assert.equal(panes[0].hidden, true);
    assert.ok(tabs[1].classList.contains("active"), "the selected tab keeps the class the page hooks use");
    assert.ok(!tabs[0].classList.contains("active"));
    tabs[1].click();
    assert.equal(tabs[1].scrollIntoViewCalls, 1);

    tabsRoot.emit("keydown", { key: "End", target: tabs[1] });
    assert.equal(tabs[2].focusCalls, 1);
    assert.equal(tabs[2].getAttribute("aria-selected"), "true");
    assert.equal(panes[2].hidden, false);

    tabsRoot.emit("keydown", { key: "ArrowRight", target: tabs[2] });
    assert.equal(tabs[0].focusCalls, 1);
    assert.equal(tabs[0].getAttribute("aria-selected"), "true");
    assert.equal(panes[0].hidden, false);

    tabsRoot.emit("keydown", { key: "ArrowLeft", target: tabs[0] });
    assert.equal(tabs[2].focusCalls, 2);
    assert.equal(tabs[2].getAttribute("aria-selected"), "true");
    assert.equal(panes[2].hidden, false);

    tabsRoot.emit("keydown", { key: "Home", target: tabs[2] });
    assert.equal(tabs[0].focusCalls, 2);
    assert.equal(tabs[0].getAttribute("aria-selected"), "true");
    assert.equal(panes[0].hidden, false);
  } finally {
    global.document = originalDocument;
    global.Element = originalElement;
    global.getComputedStyle = originalGetComputedStyle;
    global.requestAnimationFrame = originalRaf;
    window.setTimeout = originalWindowTimeout;
  }
});

test("renderKeepingFocus returns focus to the re-rendered control only when focus was inside", async () => {
  const originalDocument = global.document;
  const { renderKeepingFocus } = await import("../../frontend/javascript/components/tabs.js");
  const makeButton = (level) => ({ level, focused: 0, getAttribute: (name) => (name === "data-program-level" ? level : null), focus() { this.focused += 1; } });
  let buttons = [makeButton("all"), makeButton("master")];
  const container = {
    contains: (node) => buttons.includes(node),
    querySelectorAll: (selector) => (selector === "[data-program-level]" ? buttons : []),
  };
  try {
    global.document = { ...originalDocument, activeElement: buttons[0] };
    renderKeepingFocus(container, "data-program-level", "master", () => {
      buttons = [makeButton("all"), makeButton("master")];
    });
    assert.equal(buttons[1].focused, 1, "the chosen level is focused in the new markup");
    assert.equal(buttons[0].focused, 0);

    global.document = { ...originalDocument, activeElement: null };
    renderKeepingFocus(container, "data-program-level", "all", () => {
      buttons = [makeButton("all"), makeButton("master")];
    });
    assert.equal(buttons[0].focused, 0, "a pointer choice in a browser that does not focus buttons stays unfocused");
  } finally {
    global.document = originalDocument;
  }
});
