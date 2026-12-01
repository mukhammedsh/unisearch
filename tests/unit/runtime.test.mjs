import "./setup.mjs";
import assert from "node:assert/strict";
import { describe, it, beforeEach } from "node:test";

import {
  $,
  animateElementOut,
  aiName,
  debounce,
  frontendStaticAsset,
  initGlobalApiLoadingIndicator,
  markMotionEnter,
  prefersReducedMotion,
  replayMotion,
  safeDispatchEvent,
  safeParseUrl,
  safeReplaceHistoryState,
  setUrlParams,
} from "../../frontend/javascript/utils/runtime.js";

class TestElement extends global.HTMLElement {
  constructor() {
    super();
    this.classes = new Set();
    this.listeners = new Map();
    this.style = {};
    this.offsetWidth = 10;
    this.offsetHeight = 10;
  }

  classList = {
    add: (...names) => names.forEach((name) => this.classes.add(name)),
    remove: (...names) => names.forEach((name) => this.classes.delete(name)),
    contains: (name) => this.classes.has(name),
  };

  addEventListener(type, handler) {
    this.listeners.set(type, handler);
  }

  removeEventListener(type, handler) {
    if (this.listeners.get(type) === handler) this.listeners.delete(type);
  }

  emit(type, event = {}) {
    this.listeners.get(type)?.({ target: this, ...event });
  }
}

describe("runtime.js", () => {
  beforeEach(() => {
    window.location = {
      protocol: "http:",
      hostname: "localhost",
      pathname: "/",
    };
  });

  describe("aiName", () => {
    it("preserves UniFit and uses a descriptive requirements label", () => {
      assert.equal(aiName("fit"), "UniFit");
      assert.equal(aiName("chance"), "Minimum requirements match");
      assert.equal(aiName("  FIT  "), "UniFit");
      assert.equal(aiName("CHANCE"), "Minimum requirements match");
    });

    it("falls back to generic label for unknown keys", () => {
      assert.equal(aiName("unknown"), "AI Function");
      assert.equal(aiName(""), "AI Function");
      assert.equal(aiName(null), "AI Function");
    });
  });

  describe("frontendStaticAsset", () => {
    it("returns clean path when served from root", () => {
      window.location.pathname = "/index.html";
      assert.equal(frontendStaticAsset("images/logo.png"), "/images/logo.png");
      assert.equal(frontendStaticAsset("/images/logo.png"), "/images/logo.png");
      assert.equal(frontendStaticAsset("///images///logo.png"), "/images/logo.png");
    });

    it("prepends /frontend prefix when app is running under /frontend subpath", () => {
      window.location.pathname = "/frontend/index.html";
      assert.equal(frontendStaticAsset("images/logo.png"), "/frontend/images/logo.png");
      assert.equal(frontendStaticAsset("/css/style.css"), "/frontend/css/style.css");
    });
  });

  describe("prefersReducedMotion", () => {
    it("returns false when matchMedia does not match", () => {
      window.matchMedia = () => ({ matches: false });
      assert.equal(prefersReducedMotion(), false);
    });

    it("returns true when matchMedia matches reduced motion", () => {
      window.matchMedia = (query) => ({
        matches: query.includes("prefers-reduced-motion: reduce"),
      });
      assert.equal(prefersReducedMotion(), true);
    });
  });

  it("$ delegates element lookup to the document", () => {
    const original = document.getElementById;
    const expected = { id: "target" };
    document.getElementById = (id) => (id === "target" ? expected : null);
    try {
      assert.equal($("target"), expected);
      assert.equal($("missing"), null);
    } finally {
      document.getElementById = original;
    }
  });

  it("replays motion and cleans the class on animation end", () => {
    window.matchMedia = () => ({ matches: false });
    const originalTimeout = window.setTimeout;
    const timeouts = [];
    window.setTimeout = (callback, delay) => {
      timeouts.push({ callback, delay });
      return timeouts.length;
    };
    const node = new TestElement();
    node.classList.add("pulse");
    try {
      replayMotion(node, "pulse", { timeoutMs: 90 });
      assert.equal(node.classList.contains("pulse"), true);
      assert.equal(timeouts[0].delay, 90);
      replayMotion(node, "pulse", { timeoutMs: 90 });
      timeouts[0].callback();
      node.emit("animationend", { target: new TestElement() });
      assert.equal(node.classList.contains("pulse"), true);
      node.emit("animationend");
      assert.equal(node.classList.contains("pulse"), false);
      timeouts[1].callback();
      assert.equal(node.classList.contains("pulse"), false);
    } finally {
      window.setTimeout = originalTimeout;
    }
  });

  it("skips replay and list motion for missing nodes or reduced motion", () => {
    window.matchMedia = () => ({ matches: true });
    assert.doesNotThrow(() => replayMotion(null, "pulse"));
    const node = new TestElement();
    replayMotion(node, "pulse");
    assert.equal(node.classList.contains("pulse"), false);
    assert.doesNotThrow(() => markMotionEnter(null));
    markMotionEnter({ querySelectorAll: () => [node] }, ".row");
    assert.equal(node.classList.contains("motion-list-item-enter"), false);
  });

  it("marks eligible list items with bounded stagger and restores their styles", () => {
    window.matchMedia = () => ({ matches: false });
    const originalTimeout = window.setTimeout;
    const timeouts = [];
    window.setTimeout = (callback, delay) => {
      timeouts.push({ callback, delay });
      return timeouts.length;
    };
    const nodes = Array.from({ length: 4 }, () => new TestElement());
    const ineligible = { classList: nodes[0].classList, style: {}, offsetWidth: 10 };
    const root = { querySelectorAll: () => [...nodes, ineligible] };
    try {
      markMotionEnter(root, ".row", { className: "enter", staggerMs: 100, limit: 5 });
      assert.deepEqual(nodes.map((node) => node.style.animationDelay), ["0ms", "100ms", "180ms", "180ms"]);
      assert.equal(nodes.every((node) => node.classList.contains("enter")), true);
      assert.equal(timeouts.length, 4);
      nodes[1].emit("animationend");
      assert.equal(nodes[1].classList.contains("enter"), false);
      assert.equal(nodes[1].style.animationDelay, "");
      timeouts[0].callback();
      assert.equal(nodes[0].classList.contains("enter"), false);
    } finally {
      window.setTimeout = originalTimeout;
    }
  });

  it("supports direct-root list motion and zero as an unlimited limit", () => {
    window.matchMedia = () => ({ matches: false });
    const originalTimeout = window.setTimeout;
    window.setTimeout = () => 1;
    const node = new TestElement();
    try {
      markMotionEnter(node, "", { limit: 0, staggerMs: -5 });
      assert.equal(node.classList.contains("motion-list-item-enter"), true);
      assert.equal(node.style.animationDelay, "0ms");
    } finally {
      window.setTimeout = originalTimeout;
    }
  });

  it("animateElementOut completes exactly once and honors reduced motion", () => {
    window.matchMedia = () => ({ matches: false });
    const originalTimeout = window.setTimeout;
    let timeoutCallback;
    window.setTimeout = (callback) => {
      timeoutCallback = callback;
      return 1;
    };
    const node = new TestElement();
    let completions = 0;
    try {
      animateElementOut(node, () => { completions += 1; }, { className: "exit" });
      assert.equal(node.classList.contains("exit"), true);
      node.emit("animationend");
      timeoutCallback();
      assert.equal(completions, 1);
      assert.equal(node.classList.contains("exit"), false);

      window.matchMedia = () => ({ matches: true });
      animateElementOut(node, () => { completions += 1; });
      animateElementOut(null, () => { completions += 1; });
      assert.equal(completions, 3);
    } finally {
      window.setTimeout = originalTimeout;
    }
  });

  it("debounce keeps only the latest call", async () => {
    const calls = [];
    const debounced = debounce((...args) => calls.push(args), 5);
    debounced("first");
    debounced("second", 2);
    await new Promise((resolve) => setTimeout(resolve, 15));
    assert.deepEqual(calls, [["second", 2]]);
  });

  it("setUrlParams preserves the URL while replacing its query", () => {
    window.location = { href: "https://example.test/catalog?old=1#results" };
    let replacement = "";
    window.history = { replaceState: (_state, _title, value) => { replacement = value; } };
    setUrlParams(new URLSearchParams({ q: "data science", page: "2" }));
    assert.equal(replacement, "https://example.test/catalog?q=data+science&page=2#results");
  });

  it("safeDispatchEvent, safeReplaceHistoryState, and safeParseUrl guard failures cleanly", () => {
    const dispatched = [];
    const target = { dispatchEvent: (event) => dispatched.push(event) };
    assert.equal(safeDispatchEvent("custom:ok", { count: 2 }, target), true);
    assert.equal(dispatched.length, 1);
    assert.equal(safeDispatchEvent("custom:fail", { count: 1 }, { dispatchEvent() { throw new Error("boom"); } }), false);
    assert.equal(safeDispatchEvent("custom:missing", undefined, null), false);

    let replacedUrl = "";
    window.history = { replaceState: (_state, _title, url) => { replacedUrl = url; } };
    assert.equal(safeReplaceHistoryState("/privacy#intro"), true);
    assert.equal(replacedUrl, "/privacy#intro");
    window.history = { replaceState: () => { throw new Error("restricted"); } };
    assert.equal(safeReplaceHistoryState("/privacy#intro"), false);

    assert.equal(safeParseUrl("/guide", "https://example.test/")?.href, "https://example.test/guide");
    assert.equal(safeParseUrl("http://[::1", undefined), null);
  });

  it("tracks only backend requests in the global loading indicator", async () => {
    const originalDocument = global.document;
    const originalFetch = window.fetch;
    const originalTimeout = window.setTimeout;
    const originalClearTimeout = global.clearTimeout;
    const timers = new Map();
    let timerId = 0;
    const overlay = new TestElement();
    overlay.setAttribute = (name, value) => { overlay[name] = value; };
    const body = { appendChild: (node) => { body.child = node; } };
    global.document = {
      readyState: "complete",
      body,
      getElementById: () => body.child || null,
      createElement: () => overlay,
    };
    window.setTimeout = (callback, delay) => {
      timerId += 1;
      timers.set(timerId, { callback, delay });
      return timerId;
    };
    global.clearTimeout = (id) => timers.delete(id);
    window.fetch = async (input) => ({ ok: true, input });
    try {
      initGlobalApiLoadingIndicator();
      assert.equal(body.child, overlay);
      const backendPromise = window.fetch("http://localhost:8000/universities");
      const show = [...timers.values()].find((entry) => entry.delay === 120);
      assert.ok(show);
      show.callback();
      assert.equal(overlay.classList.contains("is-visible"), true);
      await backendPromise;
      const hide = [...timers.values()].find((entry) => entry.delay <= 220 && entry !== show);
      assert.ok(hide);
      hide.callback();
      assert.equal(overlay.classList.contains("is-visible"), false);

      const timerCount = timers.size;
      await window.fetch("https://cdn.example.test/file.json");
      assert.equal(timers.size, timerCount);
      initGlobalApiLoadingIndicator();
    } finally {
      global.document = originalDocument;
      window.fetch = originalFetch;
      window.setTimeout = originalTimeout;
      global.clearTimeout = originalClearTimeout;
    }
  });
});
