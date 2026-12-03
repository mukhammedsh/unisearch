// @ts-check
/**
 * @typedef {(key: string, fallback?: string) => string} RuntimeTranslator
 */

const inferredApiBase = `${window.location?.protocol || "http:"}//${window.location?.hostname || "127.0.0.1"}:8000`;

export const API_BASE = window.API_BASE_URL || inferredApiBase;
/** @type {Record<string, string>} */
const AI_DEFAULTS = { fit: "UniFit", chance: "Minimum requirements match" };
/** @type {Record<string, string | undefined>} */
const AI_FUNCTIONS = {
  ...AI_DEFAULTS,
  ...(window.AI_FUNCTIONS && typeof window.AI_FUNCTIONS === "object" ? window.AI_FUNCTIONS : null),
};
/**
 * @param {string} id
 * @returns {HTMLElement | null}
 */
export const $ = (id) => document.getElementById(id);

/** @type {RuntimeTranslator | null} */
let runtimeTranslator = null;

/**
 * @param {RuntimeTranslator | null} translator
 */
export function registerRuntimeTranslator(translator) {
  runtimeTranslator = typeof translator === "function" ? translator : null;
}

const REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)";
/** @type {WeakMap<HTMLElement, () => void>} */
const motionReplays = new WeakMap();
const GLOBAL_LOADING_OVERLAY_ID = "globalLoadingOverlay";
const GLOBAL_LOADING_SHOW_DELAY_MS = 120;
const GLOBAL_LOADING_MIN_VISIBLE_MS = 220;

let globalLoaderInstalled = false;
let globalPendingCount = 0;
let globalShowTimer = 0;
let globalHideTimer = 0;
let globalVisible = false;
let globalVisibleAt = 0;

/**
 * @param {string} key
 * @returns {string}
 */
export function aiName(key) {
  const normalized = String(key || "").trim().toLowerCase();
  if (normalized === "chance") {
    return runtimeTranslator
      ? runtimeTranslator("ai.chance", "Minimum requirements match")
      : "Minimum requirements match";
  }
  return AI_FUNCTIONS[normalized] || AI_DEFAULTS[normalized] || "AI Function";
}

/**
 * @param {string} [path]
 * @returns {string}
 */
export function frontendStaticAsset(path = "") {
  const cleanPath = String(path || "").replace(/^\/+/, "");
  const currentPath = String(window.location.pathname || "");
  const frontendPrefix = currentPath === "/frontend" || currentPath.startsWith("/frontend/")
    ? "/frontend"
    : "";
  return `${frontendPrefix}/${cleanPath}`.replace(/\/{2,}/g, "/");
}

export function prefersReducedMotion() {
  const root = typeof document !== "undefined" ? document.documentElement : null;
  if (root?.hasAttribute?.("data-reduced-motion")) return true;
  if (root?.hasAttribute?.("data-motion-allow")) return false;
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
  return window.matchMedia(REDUCED_MOTION_QUERY).matches;
}

/**
 * @param {HTMLElement | null | undefined} node
 * @param {string} className
 * @param {{ timeoutMs?: number }} [options]
 */
export function replayMotion(node, className, options = {}) {
  if (!node || !className || prefersReducedMotion()) return;
  const timeoutMs = Number(options.timeoutMs || 560);
  motionReplays.get(node)?.();
  node.classList.remove(className);
  void node.offsetWidth;
  node.classList.add(className);
  /** @param {Event} [event] */
  const cleanup = (event) => {
    if ((event && event.target !== node) || motionReplays.get(node) !== cleanup) return;
    node.removeEventListener("animationend", cleanup);
    window.clearTimeout(timer);
    node.classList.remove(className);
    motionReplays.delete(node);
  };
  const timer = window.setTimeout(cleanup, timeoutMs);
  motionReplays.set(node, cleanup);
  node.addEventListener("animationend", cleanup);
}

export function motionPress() {
  // Button activation uses color feedback only; it must not move or scale the control.
}

/**
 * @param {ParentNode | HTMLElement | null | undefined} root
 * @param {string} [selector]
 * @param {{ className?: string, staggerMs?: number, limit?: number }} [options]
 */
export function markMotionEnter(root, selector = "", options = {}) {
  if (!root || prefersReducedMotion()) return;
  const className = String(options.className || "motion-list-item-enter");
  const staggerMs = Math.max(0, Number(options.staggerMs || 22));
  const limit = Math.max(0, Number(options.limit || 16));
  const nodes = selector ? Array.from(root.querySelectorAll(selector)) : [root];
  const targets = nodes.slice(0, limit || nodes.length).filter((node) => node instanceof HTMLElement);
  if (!targets.length) return;

  const needsReflow = targets.some((node) => node.classList.contains(className));
  targets.forEach((node) => node.classList.remove(className));
  if (needsReflow) void targets[0].offsetWidth;

  targets.forEach((node, index) => {
    node.style.animationDelay = `${Math.min(index * staggerMs, 180)}ms`;
    node.classList.add(className);
    const cleanup = () => {
      node.classList.remove(className);
      node.style.animationDelay = "";
    };
    node.addEventListener("animationend", cleanup, { once: true });
    window.setTimeout(cleanup, 760);
  });
}

/**
 * @param {HTMLElement | null | undefined} node
 * @param {(() => void) | null | undefined} callback
 * @param {{ className?: string, timeoutMs?: number }} [options]
 */
export function animateElementOut(node, callback, options = {}) {
  if (!node || prefersReducedMotion()) {
    if (typeof callback === "function") callback();
    return;
  }

  const className = String(options.className || "motion-row-exit");
  const timeoutMs = Number(options.timeoutMs || 260);
  let done = false;
  const finish = () => {
    if (done) return;
    done = true;
    node.classList.remove(className);
    if (typeof callback === "function") callback();
  };
  node.classList.add(className);
  node.addEventListener("animationend", finish, { once: true });
  window.setTimeout(finish, timeoutMs);
}

/**
 * @template {unknown[]} TArgs
 * @param {(...args: TArgs) => void} fn
 * @param {number} [ms]
 * @returns {(...args: TArgs) => void}
 */
export function debounce(fn, ms = 250) {
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let timer;
  return (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => fn(...args), ms);
  };
}

/**
 * Update the current page's query/hash in browser history while preserving the SPA router's
 * history state (`appRouteHistoryIndex`, etc.) and tracking in-page push depth.
 * @param {string | URL} nextUrl
 * @param {{ replace?: boolean }} [options]
 * @returns {Record<string, unknown> | null}
 */
export function updateInPageHistoryState(nextUrl, { replace = false } = {}) {
  if (typeof window === "undefined" || !window.history) return null;
  const method = replace ? "replaceState" : "pushState";
  if (typeof window.history[method] !== "function") return null;
  const prevState = window.history.state && typeof window.history.state === "object" ? window.history.state : {};
  const nextState = replace
    ? prevState
    : {
      ...prevState,
      appRouteSubDepth: Number.isInteger(prevState.appRouteSubDepth) ? prevState.appRouteSubDepth + 1 : 1,
    };
  window.history[method](nextState, "", typeof nextUrl === "string" ? nextUrl : nextUrl.toString());
  return nextState;
}

/**
 * @param {URLSearchParams} params
 */
export function setUrlParams(params) {
  const url = new URL(window.location.href);
  url.search = params.toString();
  updateInPageHistoryState(url, { replace: true });
}

/**
 * @param {RequestInfo | URL} input
 * @returns {string}
 */
function getRequestUrl(input) {
  if (typeof input === "string") return input;
  if (input instanceof URL) return input.href;
  if (input && typeof input.url === "string") return input.url;
  return "";
}

/**
 * @param {RequestInfo | URL} input
 * @returns {boolean}
 */
function isBackendApiRequest(input) {
  const raw = getRequestUrl(input);
  if (!raw) return false;
  try {
    const requestUrl = new URL(raw, window.location.origin);
    const apiUrl = new URL(API_BASE, window.location.origin);
    if (requestUrl.origin !== apiUrl.origin) return false;

    const apiPath = String(apiUrl.pathname || "/");
    const apiPrefix = apiPath.endsWith("/") ? apiPath : `${apiPath}/`;
    return requestUrl.pathname === apiPath || requestUrl.pathname.startsWith(apiPrefix) || apiPrefix === "/";
  } catch {
    return raw.startsWith(API_BASE);
  }
}

function ensureGlobalLoadingOverlayNode() {
  if (typeof document === "undefined" || !document.body) return null;
  let node = document.getElementById(GLOBAL_LOADING_OVERLAY_ID);
  if (node) return node;

  node = document.createElement("div");
  node.id = GLOBAL_LOADING_OVERLAY_ID;
  node.className = "global-loading-overlay";
  node.setAttribute("aria-hidden", "true");
  node.innerHTML = `
    <div class="global-loading-overlay__track" aria-hidden="true">
      <div class="global-loading-overlay__bar"></div>
    </div>
  `;
  document.body.appendChild(node);
  return node;
}

/**
 * @param {boolean} visible
 */
function setGlobalLoadingVisible(visible) {
  const node = ensureGlobalLoadingOverlayNode();
  if (!node) return;
  if (visible) {
    node.classList.add("is-visible");
    node.setAttribute("aria-hidden", "false");
    globalVisibleAt = Date.now();
    globalVisible = true;
    return;
  }
  node.classList.remove("is-visible");
  node.setAttribute("aria-hidden", "true");
  globalVisible = false;
}

function onGlobalApiRequestStart() {
  globalPendingCount += 1;

  if (globalHideTimer) {
    clearTimeout(globalHideTimer);
    globalHideTimer = 0;
  }
  if (globalVisible || globalShowTimer) return;

  globalShowTimer = window.setTimeout(() => {
    globalShowTimer = 0;
    if (globalPendingCount > 0) setGlobalLoadingVisible(true);
  }, GLOBAL_LOADING_SHOW_DELAY_MS);
}

function onGlobalApiRequestEnd() {
  globalPendingCount = Math.max(0, globalPendingCount - 1);
  if (globalPendingCount > 0) return;

  if (globalShowTimer) {
    clearTimeout(globalShowTimer);
    globalShowTimer = 0;
  }

  if (!globalVisible) return;
  const elapsed = Date.now() - globalVisibleAt;
  const wait = Math.max(0, GLOBAL_LOADING_MIN_VISIBLE_MS - elapsed);
  globalHideTimer = window.setTimeout(() => {
    globalHideTimer = 0;
    if (globalPendingCount === 0) setGlobalLoadingVisible(false);
  }, wait);
}

export function initGlobalApiLoadingIndicator() {
  if (globalLoaderInstalled || typeof window === "undefined" || typeof window.fetch !== "function") return;
  globalLoaderInstalled = true;

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", () => {
      ensureGlobalLoadingOverlayNode();
    }, { once: true });
  } else {
    ensureGlobalLoadingOverlayNode();
  }

  const originalFetch = window.fetch.bind(window);
  window.fetch = async (input, init) => {
    const tracked = isBackendApiRequest(input);
    if (tracked) onGlobalApiRequestStart();
    try {
      return await originalFetch(input, init);
    } finally {
      if (tracked) onGlobalApiRequestEnd();
    }
  };
}

/**
 * @param {number} value
 * @param {number} min
 * @param {number} max
 * @returns {number}
 */
export function clamp(value, min, max) {
  return Math.max(min, Math.min(value, max));
}

export function setManualScrollRestoration() {
  if (typeof window === "undefined" || !window.history || !("scrollRestoration" in window.history)) {
    return false;
  }
  try {
    window.history.scrollRestoration = "manual";
    return true;
  } catch {
    return false;
  }
}

/**
 * @param {{ focus?: (options?: FocusOptions) => void } | null | undefined} element
 * @param {FocusOptions} [options]
 * @returns {boolean}
 */
export function safeFocus(element, options) {
  if (!element || typeof element.focus !== "function") return false;
  try {
    if (options !== undefined) element.focus(options);
    else element.focus();
    return true;
  } catch {
    return false;
  }
}

/**
 * @param {{ blur?: () => void } | null | undefined} element
 * @returns {boolean}
 */
export function safeBlur(element) {
  if (!element || typeof element.blur !== "function") return false;
  try {
    element.blur();
    return true;
  } catch {
    return false;
  }
}

/**
 * Dispatch a standard or custom DOM event safely when the target is available.
 * @param {string} type
 * @param {unknown} [detail]
 * @param {EventTarget | null} [target]
 * @returns {boolean}
 */
export function safeDispatchEvent(type, detail = undefined, target = typeof window !== "undefined" ? window : null) {
  if (!target || typeof target.dispatchEvent !== "function") return false;
  try {
    const event = detail === undefined
      ? new Event(type)
      : new CustomEvent(type, { detail });
    target.dispatchEvent(event);
    return true;
  } catch {
    return false;
  }
}

/**
 * Update the current history entry URL without throwing in restricted origins or sandboxes.
 * @param {string} url
 * @param {unknown} [state=null]
 * @returns {boolean}
 */
export function safeReplaceHistoryState(url, state = null) {
  if (typeof window === "undefined" || typeof window.history?.replaceState !== "function") return false;
  try {
    window.history.replaceState(state, "", url);
    return true;
  } catch {
    return false;
  }
}

/**
 * Parse a URL string without throwing on malformed input.
 * @param {string | URL} raw
 * @param {string | URL} [base]
 * @returns {URL | null}
 */
export function safeParseUrl(raw, base = typeof window !== "undefined" ? window.location?.href : undefined) {
  try {
    return base !== undefined ? new URL(raw, base) : new URL(raw);
  } catch {
    return null;
  }
}
