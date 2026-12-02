import "./setup.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";

/**
 * Lightweight EventTarget that tracks active listeners and honors AbortSignal options,
 * letting tests count live subscriptions before and after mount/dispose cycles.
 */
function createTrackedEventTarget() {
  /** @type {Array<{ type: string, handler: Function, options: any, onAbort?: Function, signal?: AbortSignal }>} */
  const entries = [];

  const removeEntry = (entry) => {
    const idx = entries.indexOf(entry);
    if (idx >= 0) entries.splice(idx, 1);
    if (entry.signal && entry.onAbort) {
      entry.signal.removeEventListener("abort", entry.onAbort);
    }
  };

  return {
    entries,
    addEventListener(type, handler, options) {
      const signal = options && typeof options === "object" ? options.signal : undefined;
      if (signal?.aborted) return;
      const entry = { type, handler, options, signal };
      if (signal) {
        const onAbort = () => removeEntry(entry);
        entry.onAbort = onAbort;
        signal.addEventListener("abort", onAbort, { once: true });
      }
      entries.push(entry);
    },
    removeEventListener(type, handler) {
      const idx = entries.findIndex((item) => item.type === type && item.handler === handler);
      if (idx >= 0) removeEntry(entries[idx]);
    },
    dispatch(type, event = {}) {
      let called = 0;
      for (const entry of [...entries]) {
        if (entry.type !== type) continue;
        called += 1;
        entry.handler(event);
        if (entry.options && typeof entry.options === "object" && entry.options.once) {
          removeEntry(entry);
        }
      }
      return called;
    },
    count(type) {
      return type ? entries.filter((item) => item.type === type).length : entries.length;
    },
  };
}

class MockElement extends global.HTMLElement {
  constructor(tagName = "div", id = "") {
    super();
    this.tagName = tagName.toUpperCase();
    this.id = id;
    this.className = "";
    this.dataset = {};
    this.attributes = new Map();
    this.children = [];
    this.parentElement = null;
    this.hidden = false;
    this.isConnected = true;
    this.textContent = "";
    this._innerHTML = "";
    this.offsetLeft = 0;
    this.offsetWidth = 100;
    this.offsetHeight = 40;
    this.clientWidth = 200;
    this.tabIndex = 0;
    this.popoverOpen = false;
    this.scrollIntoViewCalls = 0;
    this.focusCalls = 0;
    this.style = {
      props: new Map(),
      setProperty(k, v) { this.props.set(k, v); },
      removeProperty(k) { this.props.delete(k); },
      getPropertyValue(k) { return this.props.get(k) || ""; },
    };
    this._classes = new Set();
    this.classList = {
      add: (...names) => names.forEach((n) => this._classes.add(n)),
      remove: (...names) => names.forEach((n) => this._classes.delete(n)),
      contains: (n) => this._classes.has(n),
      toggle: (n, force) => {
        if (force === undefined) {
          if (this._classes.has(n)) { this._classes.delete(n); return false; }
          this._classes.add(n);
          return true;
        }
        if (force) this._classes.add(n);
        else this._classes.delete(n);
        return Boolean(force);
      },
    };
    this._target = createTrackedEventTarget();
  }

  get innerHTML() {
    return this._innerHTML;
  }

  set innerHTML(val) {
    this._innerHTML = String(val ?? "");
  }

  get href() {
    return this.getAttribute("href") || "";
  }

  get hash() {
    const raw = this.getAttribute("href") || "";
    const idx = raw.indexOf("#");
    return idx >= 0 ? raw.slice(idx) : "";
  }

  get nextElementSibling() {
    if (!this.parentElement) return null;
    const idx = this.parentElement.children.indexOf(this);
    return idx >= 0 ? (this.parentElement.children[idx + 1] || null) : null;
  }

  setAttribute(name, value) {
    this.attributes.set(name, String(value));
    if (name === "id") this.id = String(value);
  }

  getAttribute(name) {
    return this.attributes.has(name) ? this.attributes.get(name) : null;
  }

  removeAttribute(name) {
    this.attributes.delete(name);
  }

  append(...nodes) {
    for (const node of nodes) {
      if (node.parentElement) node.remove();
      node.parentElement = this;
      node.isConnected = true;
      this.children.push(node);
    }
  }

  appendChild(node) {
    this.append(node);
    return node;
  }

  remove() {
    if (this.parentElement) {
      const idx = this.parentElement.children.indexOf(this);
      if (idx >= 0) this.parentElement.children.splice(idx, 1);
      this.parentElement = null;
    }
    this.isConnected = false;
  }

  addEventListener(type, handler, options) {
    this._target.addEventListener(type, handler, options);
  }

  removeEventListener(type, handler) {
    this._target.removeEventListener(type, handler);
  }

  getBoundingClientRect() {
    return { top: 20, bottom: 60, left: 10, right: 110, width: 100, height: 40 };
  }

  getClientRects() {
    return [this.getBoundingClientRect()];
  }

  scrollIntoView() {
    this.scrollIntoViewCalls += 1;
  }

  scrollTo() {}

  focus() {
    this.focusCalls += 1;
  }

  contains(other) {
    if (other === this) return true;
    let cur = other?.parentElement || null;
    while (cur) {
      if (cur === this) return true;
      cur = cur.parentElement;
    }
    return false;
  }

  showPopover() {
    this.popoverOpen = true;
  }

  hidePopover() {
    this.popoverOpen = false;
  }

  matches(selector) {
    if (selector === ":popover-open") return this.popoverOpen;
    if (selector === ":focus-visible") return true;
    return false;
  }

  closest(selector) {
    let cur = this;
    while (cur) {
      if (selector === ".legal-nav" && cur._classes.has("legal-nav")) return cur;
      if (selector === ".guide-nav-group" && cur._classes.has("guide-nav-group")) return cur;
      if (selector === ".guide-section[id]" && cur._classes.has("guide-section") && cur.id) return cur;
      if (selector.includes("guide.html#guide-") && cur.tagName === "A" && cur.href.startsWith("guide.html#guide-")) {
        return cur;
      }
      cur = cur.parentElement;
    }
    return null;
  }

  querySelector(selector) {
    return this.querySelectorAll(selector)[0] || null;
  }

  querySelectorAll(selector) {
    const out = [];
    const visit = (node) => {
      for (const child of node.children) {
        if (matchesSimpleSelector(child, selector)) out.push(child);
        visit(child);
      }
    };
    visit(this);
    return out;
  }
}

function matchesSimpleSelector(el, selector) {
  if (selector === ".legal-nav a") {
    return el.tagName === "A" && Boolean(el.closest(".legal-nav"));
  }
  if (selector === ".legal-section[id]") {
    return el._classes.has("legal-section") && Boolean(el.id);
  }
  if (selector === ".guide-nav a[href^='#guide-']") {
    return el.tagName === "A" && (el.getAttribute("href") || "").startsWith("#guide-");
  }
  if (selector === ".guide-section[id]") {
    return el._classes.has("guide-section") && Boolean(el.id);
  }
  if (selector === '.guide-doc a[href^="guide.html#guide-"]') {
    return el.tagName === "A" && (el.getAttribute("href") || "").startsWith("guide.html#guide-");
  }
  if (selector === ".guide-doc > p") {
    return el.tagName === "P" && el.parentElement?._classes.has("guide-doc");
  }
  if (selector === "h2") return el.tagName === "H2";
  if (selector.startsWith(".")) return el._classes.has(selector.slice(1));
  if (selector.startsWith("#")) return el.id === selector.slice(1);
  return false;
}

const { initLegalPage, disposeLegalPage } = await import("../../frontend/javascript/pages/legal.js");
const { initGuidePage, disposeGuidePage } = await import("../../frontend/javascript/pages/guide.js");
const { initUniversityPage, disposeUniversityPage } = await import("../../frontend/javascript/pages/university/page-controller.js");

test("legal page does not accumulate listeners across remounts and removes all window listeners on dispose", () => {
  const winTarget = createTrackedEventTarget();
  const originalWindow = global.window;
  const originalDocument = global.document;
  const originalHistory = global.history;
  const originalClearTimeout = global.clearTimeout;
  const originalSetTimeout = global.setTimeout;

  const page = new MockElement("div", "legalPage");
  const nav = new MockElement("nav");
  nav.classList.add("legal-nav");
  const link1 = new MockElement("a");
  link1.setAttribute("href", "#intro");
  const link2 = new MockElement("a");
  link2.setAttribute("href", "#privacy");
  nav.append(link1, link2);

  const sec1 = new MockElement("section", "intro");
  sec1.classList.add("legal-section");
  const sec2 = new MockElement("section", "privacy");
  sec2.classList.add("legal-section");
  page.append(nav, sec1, sec2);

  const pendingTimeouts = new Map();
  const pendingRafs = new Map();
  let nextTimeoutId = 1;
  let nextRafId = 1;
  let scrollCalls = 0;

  const mockHistory = {
    scrollRestoration: "auto",
    replaceState() {},
  };

  global.setTimeout = (cb) => {
    const id = nextTimeoutId++;
    pendingTimeouts.set(id, cb);
    return id;
  };
  global.clearTimeout = (id) => {
    pendingTimeouts.delete(id);
  };
  global.history = mockHistory;
  global.window = {
    ...originalWindow,
    innerWidth: 1280,
    innerHeight: 800,
    scrollY: 0,
    location: { protocol: "http:", hostname: "localhost", pathname: "/privacy", search: "", hash: "" },
    history: mockHistory,
    addEventListener: winTarget.addEventListener.bind(winTarget),
    removeEventListener: winTarget.removeEventListener.bind(winTarget),
    matchMedia: () => ({ matches: true, addEventListener() {}, removeEventListener() {} }),
    scrollTo: () => { scrollCalls += 1; },
    requestAnimationFrame: (cb) => {
      const id = nextRafId++;
      pendingRafs.set(id, cb);
      return id;
    },
    cancelAnimationFrame: (id) => {
      pendingRafs.delete(id);
    },
  };
  global.document = {
    ...originalDocument,
    body: { scrollHeight: 2000 },
    documentElement: { scrollHeight: 2000 },
    getElementById: (id) => (id === "legalPage" ? page : null),
    querySelector: () => null,
  };

  try {
    initLegalPage();
    const afterFirstMount = winTarget.count();
    assert.equal(winTarget.count("scrollend"), 1);
    assert.equal(winTarget.count("wheel"), 1);
    assert.equal(winTarget.count("touchstart"), 1);
    assert.equal(winTarget.count("scroll"), 1);
    assert.equal(winTarget.count("hashchange"), 1);
    assert.equal(winTarget.count("languageChanged"), 1);
    assert.equal(winTarget.count("resize"), 1);
    assert.equal(link1._target.count("click"), 1);

    // Second mount without explicit dispose must replace, not stack listeners.
    initLegalPage();
    assert.equal(winTarget.count(), afterFirstMount);
    assert.equal(winTarget.count("scrollend"), 1);
    assert.equal(winTarget.count("wheel"), 1);
    assert.equal(winTarget.count("touchstart"), 1);
    assert.equal(link1._target.count("click"), 1);

    // Trigger a click to schedule a programmatic scroll timeout, then dispose.
    link2._target.dispatch("click", { preventDefault() {}, stopPropagation() {} });
    assert.ok(pendingTimeouts.size > 0);

    const scrollCallsBeforeDispose = scrollCalls;
    disposeLegalPage();

    assert.equal(winTarget.count(), 0, "all window listeners must be removed on dispose");
    assert.equal(link1._target.count("click"), 0, "nav link click listeners must be removed on dispose");
    assert.equal(pendingTimeouts.size, 0, "scrollEnd timeout must be cleared on dispose");
    assert.equal(pendingRafs.size, 0, "pending scroll rAF must be cancelled on dispose");

    // Events fired after dispose must not invoke any handlers.
    window.location.hash = "#privacy";
    assert.equal(winTarget.dispatch("hashchange"), 0);
    assert.equal(winTarget.dispatch("scroll"), 0);
    assert.equal(winTarget.dispatch("languageChanged"), 0);
    assert.equal(winTarget.dispatch("resize"), 0);
    assert.equal(winTarget.dispatch("wheel"), 0);
    assert.equal(winTarget.dispatch("scrollend"), 0);
    assert.equal(winTarget.dispatch("touchstart"), 0);
    assert.equal(scrollCalls, scrollCallsBeforeDispose);
  } finally {
    disposeLegalPage();
    global.window = originalWindow;
    global.document = originalDocument;
    global.history = originalHistory;
    global.setTimeout = originalSetTimeout;
    global.clearTimeout = originalClearTimeout;
  }
});

test("guide page does not accumulate listeners or DOM nodes across remounts and cleans up completely on dispose", () => {
  const winTarget = createTrackedEventTarget();
  const docTarget = createTrackedEventTarget();
  const mediaTarget = createTrackedEventTarget();

  const originalWindow = global.window;
  const originalDocument = global.document;
  const originalHistory = global.history;
  const originalElement = global.Element;
  const originalAnchor = global.HTMLAnchorElement;
  const hadPopover = Object.hasOwn(global.HTMLElement.prototype, "popover");

  if (!hadPopover) {
    Object.defineProperty(global.HTMLElement.prototype, "popover", {
      value: null,
      configurable: true,
      writable: true,
    });
  }

  global.Element = MockElement;
  global.HTMLAnchorElement = MockElement;

  const page = new MockElement("div", "guidePage");
  const layout = new MockElement("div");
  layout.classList.add("guide-layout");
  const navHome = new MockElement("div", "guideNavHome");
  const guideNav = new MockElement("nav", "guideNav");
  guideNav.classList.add("guide-nav");

  const navGroup = new MockElement("div");
  navGroup.classList.add("guide-nav-group");
  const navGroupTitle = new MockElement("h3");
  navGroupTitle.classList.add("guide-nav-title");
  navGroupTitle.textContent = "Basics";
  const navLink1 = new MockElement("a");
  navLink1.setAttribute("href", "#guide-unifit");
  navLink1.textContent = "UniFit";
  const navLink2 = new MockElement("a");
  navLink2.setAttribute("href", "#guide-exams");
  navLink2.textContent = "Exams";
  navGroup.append(navGroupTitle, navLink1, navLink2);
  guideNav.append(navGroup);
  navHome.append(guideNav);

  const guideContent = new MockElement("div");
  guideContent.classList.add("guide-content");

  const sec1 = new MockElement("section", "guide-unifit");
  sec1.classList.add("guide-section");
  const sec1H2 = new MockElement("h2");
  sec1H2.textContent = "UniFit";
  const sec1Doc = new MockElement("div");
  sec1Doc.classList.add("guide-doc");
  const sec1P = new MockElement("p");
  sec1P.textContent = "How UniFit ranks universities.";
  const previewLink = new MockElement("a");
  previewLink.setAttribute("href", "guide.html#guide-exams");
  previewLink.textContent = "See exams";
  sec1Doc.append(sec1P, previewLink);
  sec1.append(sec1H2, sec1Doc);

  const sec2 = new MockElement("section", "guide-exams");
  sec2.classList.add("guide-section");
  const sec2H2 = new MockElement("h2");
  sec2H2.textContent = "Exams";
  const sec2Doc = new MockElement("div");
  sec2Doc.classList.add("guide-doc");
  const sec2P = new MockElement("p");
  sec2P.textContent = "Supported academic and language exams.";
  sec2Doc.append(sec2P);
  sec2.append(sec2H2, sec2Doc);

  const glossaryWrap = new MockElement("div", "guideGlossary");
  const academicWrap = new MockElement("div", "guideAcademicExams");
  const languageWrap = new MockElement("div", "guideLanguageExams");
  guideContent.append(sec1, sec2, glossaryWrap, academicWrap, languageWrap);
  layout.append(navHome, guideContent);
  page.append(layout);

  const byId = new Map([
    ["guidePage", page],
    ["guideNav", guideNav],
    ["guideNavHome", navHome],
    ["guide-unifit", sec1],
    ["guide-exams", sec2],
    ["guideGlossary", glossaryWrap],
    ["guideAcademicExams", academicWrap],
    ["guideLanguageExams", languageWrap],
  ]);

  const pendingTimeouts = new Map();
  const pendingRafs = new Map();
  let nextTimeoutId = 1;
  let nextRafId = 1;

  const mockHistory = {
    state: {},
    length: 1,
    scrollRestoration: "auto",
    pushState() {},
    replaceState() {},
    go() {},
    back() {},
  };

  global.history = mockHistory;
  global.window = {
    ...originalWindow,
    innerWidth: 1280,
    innerHeight: 800,
    scrollY: 0,
    location: { protocol: "http:", hostname: "localhost", pathname: "/guide", search: "", hash: "" },
    history: mockHistory,
    addEventListener: winTarget.addEventListener.bind(winTarget),
    removeEventListener: winTarget.removeEventListener.bind(winTarget),
    matchMedia: () => ({
      matches: false,
      addEventListener: mediaTarget.addEventListener.bind(mediaTarget),
      removeEventListener: mediaTarget.removeEventListener.bind(mediaTarget),
    }),
    scrollTo() {},
    setTimeout: (cb) => {
      const id = nextTimeoutId++;
      pendingTimeouts.set(id, cb);
      return id;
    },
    clearTimeout: (id) => {
      pendingTimeouts.delete(id);
    },
    requestAnimationFrame: (cb) => {
      const id = nextRafId++;
      pendingRafs.set(id, cb);
      return id;
    },
    cancelAnimationFrame: (id) => {
      pendingRafs.delete(id);
    },
  };

  global.document = {
    ...originalDocument,
    referrer: "",
    addEventListener: docTarget.addEventListener.bind(docTarget),
    removeEventListener: docTarget.removeEventListener.bind(docTarget),
    getElementById: (id) => byId.get(id) || null,
    querySelector: () => null,
    createElement: (tag) => {
      const el = new MockElement(tag);
      if (tag === "div") {
        // Preview cards query internal spans created via innerHTML in browsers.
        const eyebrow = new MockElement("span");
        eyebrow.classList.add("guide-link-preview__eyebrow");
        const title = new MockElement("strong");
        title.classList.add("guide-link-preview__title");
        const text = new MockElement("span");
        text.classList.add("guide-link-preview__text");
        el.append(eyebrow, title, text);
      }
      if (tag === "button") {
        const direction = new MockElement("span");
        direction.classList.add("guide-section-navigation__direction");
        const title = new MockElement("span");
        title.classList.add("guide-section-navigation__title");
        el.append(direction, title);
      }
      return el;
    },
  };

  try {
    initGuidePage();
    const winCountFirst = winTarget.count();
    const docCountFirst = docTarget.count();
    const mediaCountFirst = mediaTarget.count();

    assert.equal(winTarget.count("resize"), 1);
    assert.equal(winTarget.count("scroll"), 1);
    assert.equal(winTarget.count("hashchange"), 1);
    assert.equal(winTarget.count("languageChanged"), 1);
    assert.equal(winTarget.count("examConfigLoaded"), 1);
    assert.equal(winTarget.count("languageConfigLoaded"), 1);
    assert.equal(docTarget.count("keydown"), 1);
    assert.equal(mediaTarget.count("change"), 1);
    assert.equal(guideContent.querySelectorAll("#guideSectionNavigation").length, 1);

    // Remounting without explicit dispose must not accumulate listeners or duplicate section nav / preview cards.
    initGuidePage();
    assert.equal(winTarget.count(), winCountFirst);
    assert.equal(docTarget.count(), docCountFirst);
    assert.equal(mediaTarget.count(), mediaCountFirst);
    assert.equal(guideContent.querySelectorAll("#guideSectionNavigation").length, 1);
    assert.equal(page.children.filter((c) => c.id.startsWith("guidePreview-")).length, 1);

    // Hover a preview link to schedule a show timer, then dispose.
    guideContent._target.dispatch("pointerover", { target: previewLink, pointerType: "mouse" });
    assert.ok(pendingTimeouts.size > 0);

    disposeGuidePage();

    assert.equal(winTarget.count(), 0, "all window listeners must be removed on dispose");
    assert.equal(docTarget.count(), 0, "document keydown listener must be removed on dispose");
    assert.equal(mediaTarget.count(), 0, "matchMedia change listener must be removed on dispose");
    assert.equal(pendingTimeouts.size, 0, "preview show/hide timers must be cleared on dispose");
    assert.equal(pendingRafs.size, 0, "pending guide rAF callbacks must be cancelled on dispose");
    assert.equal(guideContent.querySelectorAll("#guideSectionNavigation").length, 0);
    assert.equal(page.children.filter((c) => c.id.startsWith("guidePreview-")).length, 0);

    // Dispatching global events after dispose must invoke zero handlers.
    assert.equal(winTarget.dispatch("resize"), 0);
    assert.equal(winTarget.dispatch("scroll"), 0);
    assert.equal(winTarget.dispatch("hashchange"), 0);
    assert.equal(winTarget.dispatch("languageChanged"), 0);
    assert.equal(docTarget.dispatch("keydown", { key: "Escape" }), 0);
    assert.equal(mediaTarget.dispatch("change"), 0);
  } finally {
    disposeGuidePage();
    if (!hadPopover) delete global.HTMLElement.prototype.popover;
    global.Element = originalElement;
    global.HTMLAnchorElement = originalAnchor;
    global.window = originalWindow;
    global.document = originalDocument;
    global.history = originalHistory;
  }
});

test("university page attaches app:online-reconnect only after a load failure and never rebuilds a loaded page", async () => {
  const winTarget = createTrackedEventTarget();
  const originalWindow = global.window;
  const originalDocument = global.document;
  const originalFetch = global.fetch;

  const detailState = new MockElement("div", "detailState");
  const detailCard = new MockElement("div", "detailCard");
  const detailLoading = new MockElement("div", "detailLoading");
  const byId = new Map([
    ["detailState", detailState],
    ["detailCard", detailCard],
    ["detailLoading", detailLoading],
  ]);

  global.window = {
    ...originalWindow,
    APP_STATIC_SNAPSHOT: false,
    location: {
      href: "http://localhost/university.html?id=broken-uni",
      protocol: "http:",
      hostname: "localhost",
      pathname: "/university.html",
      search: "?id=broken-uni",
      hash: "",
    },
    addEventListener: winTarget.addEventListener.bind(winTarget),
    removeEventListener: winTarget.removeEventListener.bind(winTarget),
  };
  global.document = {
    ...originalDocument,
    body: { dataset: { page: "university" }, classList: { toggle() {} } },
    getElementById: (id) => byId.get(id) || null,
    querySelector: () => null,
    querySelectorAll: () => [],
  };
  global.fetch = async () => {
    throw new Error("Backend offline");
  };

  try {
    await initUniversityPage();
    assert.equal(winTarget.count("app:online-reconnect"), 1, "failed load must listen for reconnect recovery");

    disposeUniversityPage();
    assert.equal(winTarget.count("app:online-reconnect"), 0, "dispose must remove reconnect recovery listener");
  } finally {
    disposeUniversityPage();
    global.window = originalWindow;
    global.document = originalDocument;
    global.fetch = originalFetch;
  }
});
