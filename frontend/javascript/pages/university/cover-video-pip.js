// @ts-check
/* cover-video-pip.js - Minimal scroll mini-player inside UniSearch + native browser Document PiP via same-origin wrapper */

import { uiLangToIso } from "./cover-video-data.js";

const YOUTUBE_EMBED_ORIGIN = "https://www.youtube-nocookie.com";
const YOUTUBE_MESSAGE_ORIGINS = new Set(["https://www.youtube-nocookie.com", "https://www.youtube.com"]);
const PIP_DEFAULT_WIDTH = 480;
const PIP_DEFAULT_HEIGHT = 270;
const PIP_WINDOW_STYLES = [
  "html,body{margin:0;padding:0;width:100%;height:100%;overflow:hidden;background:#000}",
  ".pip-video-iframe{display:block;width:100%;height:100%;border:0}",
].join("");

/**
 * @typedef {{
 *   requestWindow: (options?: { width?: number, height?: number, disallowReturnToOpener?: boolean }) => Promise<Window>,
 * }} DocumentPictureInPictureApi
 * @typedef {{
 *   wrapperSrc: string,
 *   title: string,
 *   videoId?: string,
 *   start?: number,
 *   playlistIds?: string[],
 *   langKey?: string,
 * }} DocumentPipPayload
 */

/**
 * Returns the browser's native Document Picture-in-Picture API when available.
 * @returns {DocumentPictureInPictureApi | null}
 */
function getDocumentPipApi() {
  if (typeof window === "undefined") return null;
  const candidate = /** @type {{ documentPictureInPicture?: DocumentPictureInPictureApi }} */ (
    /** @type {unknown} */ (window)
  ).documentPictureInPicture;
  return candidate && typeof candidate.requestWindow === "function" ? candidate : null;
}

/**
 * Feature-detects native browser Document Picture-in-Picture support (Chromium 116+).
 * @returns {boolean}
 */
export function isDocumentPipSupported() {
  return Boolean(getDocumentPipApi());
}

/**
 * Sends a YouTube IFrame API command over `postMessage` without loading external scripts.
 * @param {HTMLIFrameElement | null} iframe
 * @param {string} func
 * @param {unknown} [args]
 * @returns {boolean}
 */
export function sendYouTubeCommand(iframe, func, args = "") {
  try {
    if (!iframe?.contentWindow) return false;
    iframe.contentWindow.postMessage(
      JSON.stringify({ event: "command", func, args }),
      YOUTUBE_EMBED_ORIGIN,
    );
    return true;
  } catch {
    // Cross-origin frame may not be ready yet; ignore safely.
    return false;
  }
}

/**
 * Subscribes a YouTube embed iframe to `infoDelivery` messages (`currentTime` + `playerState`).
 * @param {HTMLIFrameElement | null} iframe
 * @param {number} widgetId
 */
export function requestYouTubeListening(iframe, widgetId) {
  try {
    iframe?.contentWindow?.postMessage(
      JSON.stringify({ event: "listening", id: widgetId, channel: "widget" }),
      YOUTUBE_EMBED_ORIGIN,
    );
  } catch {
    // Cross-origin frame may still be initializing or already closed.
  }
}

/**
 * Parses a YouTube `postMessage` payload (`onReady` or `infoDelivery`) from the matching embed iframe.
 * @param {MessageEvent} event
 * @param {HTMLIFrameElement | null} iframe
 * @returns {{ event: string, info: Record<string, unknown> | null } | null}
 */
function parseYouTubeMessage(event, iframe) {
  if (!iframe || event.source !== iframe.contentWindow) return null;
  if (event.origin && !YOUTUBE_MESSAGE_ORIGINS.has(event.origin)) return null;
  if (typeof event.data !== "string") return null;
  /** @type {Record<string, unknown> | null} */
  let payload = null;
  try {
    payload = JSON.parse(event.data);
  } catch {
    return null;
  }
  if (!payload || typeof payload.event !== "string") return null;
  if (payload.event === "onReady") {
    return { event: "onReady", info: null };
  }
  if (payload.event === "infoDelivery" && payload.info && typeof payload.info === "object") {
    return { event: "infoDelivery", info: /** @type {Record<string, unknown>} */ (payload.info) };
  }
  return null;
}

/**
 * Subscribes a parent window to YouTube `onReady` and `infoDelivery` messages from the matching inline embed iframe.
 * @param {{
 *   getIframe: () => HTMLIFrameElement | null,
 *   onReady?: () => void,
 *   onTimeUpdate: (seconds: number) => void,
 *   onStateChange: (playerState: number) => void,
 *   onVideoChange?: (videoId: string) => void,
 *   signal: AbortSignal,
 * }} options
 */
export function bindYouTubeMessageBridge({ getIframe, onReady, onTimeUpdate, onStateChange, onVideoChange, signal }) {
  window.addEventListener("message", (event) => {
    const parsed = parseYouTubeMessage(event, getIframe());
    if (!parsed) return;
    onReady?.();
    const info = parsed.info;
    if (!info) return;
    const videoData = info.videoData && typeof info.videoData === "object"
      ? /** @type {Record<string, unknown>} */ (info.videoData)
      : null;
    if (typeof videoData?.video_id === "string" && videoData.video_id) {
      onVideoChange?.(videoData.video_id);
    }
    if (typeof info.currentTime === "number" && Number.isFinite(info.currentTime)) {
      onTimeUpdate(info.currentTime);
    }
    if (typeof info.playerState === "number") {
      onStateChange(info.playerState);
    }
  }, { signal });
}

/**
 * Builds the same-origin `/embed/video-pip.html` URL so the nested YouTube embed inside an `about:blank`
 * Document PiP window receives a real HTTP `Referer` header and avoids YouTube Error 153.
 * @param {{
 *   videoId: string,
 *   uiLang?: string,
 *   videoLanguages?: string[],
 *   start?: number,
 *   title?: string,
 *   widgetId?: number,
 *   playlistIds?: string[],
 *   baseHref?: string,
 * }} options
 * @returns {string}
 */
export function buildDocumentPipUrl({
  videoId,
  uiLang = "eng",
  videoLanguages = [],
  start = 0,
  title = "",
  widgetId = 1,
  playlistIds = [],
  baseHref = "",
}) {
  const uiIso = uiLangToIso(uiLang);
  const params = new URLSearchParams({
    v: videoId,
    hl: uiIso,
    widgetId: String(Math.max(1, Math.floor(Number(widgetId) || 1))),
  });
  if (Array.isArray(videoLanguages) && videoLanguages.length && !videoLanguages.includes(uiIso)) {
    params.set("cc", "1");
    params.set("cc_lang", uiIso);
  }
  const startSeconds = Math.max(0, Math.floor(Number(start) || 0));
  if (startSeconds > 0) {
    params.set("start", String(startSeconds));
  }
  if (Array.isArray(playlistIds) && playlistIds.length) {
    params.set("playlist", playlistIds.join(","));
  }
  if (title) {
    params.set("title", title.slice(0, 200));
  }
  const base = baseHref || (typeof document !== "undefined" ? document.baseURI : "") || (typeof window !== "undefined" ? window.location.href : "https://unisearch.web.app/");
  try {
    const resolved = new URL("embed/video-pip.html", base);
    resolved.search = params.toString();
    return resolved.toString();
  } catch {
    return `/embed/video-pip.html?${params.toString()}`;
  }
}

/**
 * Binds a minimal scroll-triggered mini-player in the bottom-right corner of the viewport
 * using native `IntersectionObserver` (without `scroll` listeners or iframe reparenting).
 * Suppresses auto-floating when playback is paused while docked in view.
 * @param {{
 *   slot: HTMLElement,
 *   shell: HTMLElement,
 *   onFloatChange?: (floating: boolean) => void,
 * }} options
 */
export function createScrollMiniPlayer({ slot, shell, onFloatChange }) {
  let armed = false;
  let visible = false;
  let dismissed = false;
  let suspended = false;
  let paused = false;
  let outOfView = false;
  let floating = false;
  let hasObserved = false;
  let navHeight = 64;
  const listeners = new AbortController();

  function readNavHeight() {
    if (typeof getComputedStyle !== "function" || typeof document === "undefined") return 64;
    const parsed = Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--nav-height"));
    return Number.isFinite(parsed) && parsed >= 0 ? Math.round(parsed) : 64;
  }

  /**
   * Evaluates whether the video slot has scrolled past the sticky site header with hysteresis.
   * @param {{ top: number, height: number }} rect
   * @param {number} topEdge
   */
  function isPastTopEdge(rect, topEdge) {
    if (rect.height <= 0) return false;
    const ratio = outOfView ? 0.62 : 0.5;
    return rect.top + rect.height * ratio <= topEdge;
  }

  function sync() {
    // Keep an already-floating mini-player open when the user pauses inside it,
    // but do not pop up a new mini-player when scrolling away from a paused video.
    const shouldFloat = armed && visible && !dismissed && !suspended && outOfView && (!paused || floating);
    if (shouldFloat === floating) return;
    floating = shouldFloat;
    shell.classList.toggle("is-floating", floating);
    onFloatChange?.(floating);
  }

  /** @param {boolean} nextOut */
  function applyOutOfView(nextOut) {
    if (nextOut === outOfView) return;
    outOfView = nextOut;
    if (!outOfView) dismissed = false;
    sync();
  }

  /** @type {IntersectionObserver | null} */
  let observer = null;

  function connectObserver() {
    observer?.disconnect();
    observer = null;
    if (typeof IntersectionObserver !== "function") return;
    navHeight = readNavHeight();
    observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[entries.length - 1];
        if (!entry) return;
        hasObserved = true;
        if (!visible) return;
        const topEdge = entry.rootBounds ? entry.rootBounds.top : navHeight;
        applyOutOfView(isPastTopEdge(entry.boundingClientRect, topEdge));
      },
      {
        rootMargin: `-${navHeight}px 0px 0px 0px`,
        threshold: [0, 0.25, 0.38, 0.5, 0.62, 1],
      },
    );
    observer.observe(slot);
  }

  function measureOnceIfNeeded() {
    if (hasObserved || typeof slot.getBoundingClientRect !== "function") return;
    navHeight = readNavHeight();
    outOfView = isPastTopEdge(slot.getBoundingClientRect(), navHeight);
  }

  connectObserver();
  window.addEventListener("resize", () => {
    const nextNav = readNavHeight();
    if (nextNav !== navHeight) connectObserver();
  }, { passive: true, signal: listeners.signal });

  return {
    arm() {
      armed = true;
      dismissed = false;
      paused = false;
      measureOnceIfNeeded();
      sync();
    },
    disarm() {
      armed = false;
      dismissed = false;
      paused = false;
      sync();
    },
    /** @param {boolean} nextVisible */
    setVisible(nextVisible) {
      visible = Boolean(nextVisible);
      if (visible) {
        measureOnceIfNeeded();
      } else {
        outOfView = false;
      }
      sync();
    },
    /** @param {boolean} nextSuspended */
    setSuspended(nextSuspended) {
      suspended = Boolean(nextSuspended);
      sync();
    },
    /** @param {boolean} nextPaused */
    setPaused(nextPaused) {
      paused = Boolean(nextPaused);
      sync();
    },
    dismiss() {
      dismissed = true;
      sync();
    },
    isFloating: () => floating,
    dispose() {
      listeners.abort();
      observer?.disconnect();
      observer = null;
      shell.classList.remove("is-floating");
    },
  };
}

/**
 * Manages a native browser Document Picture-in-Picture window hosting the same-origin `/embed/video-pip.html`
 * wrapper so YouTube receives a valid `Referer` (preventing Error 153) while still streaming live timecodes.
 * @param {{
 *   onOpenChange?: (open: boolean) => void,
 *   onClose?: (options: { resumeInline: boolean }) => void,
 *   onTimeUpdate?: (seconds: number) => void,
 *   onVideoChange?: (videoId: string) => void,
 *   onEnded?: () => void,
 * }} options
 */
export function createDocumentPipController({ onOpenChange, onClose, onTimeUpdate, onVideoChange, onEnded } = {}) {
  /** @type {Window | null} */
  let pipWindow = null;
  /** @type {HTMLIFrameElement | null} */
  let pipIframe = null;
  let wrapperReady = false;
  let activeLangKey = "";
  let resumeOnClose = false;
  let suppressCloseCallback = false;

  /**
   * Mounts or replaces the same-origin wrapper iframe inside the open Document PiP window.
   * @param {DocumentPipPayload} payload
   */
  function mountWrapperInPip({ wrapperSrc, title, langKey = "" }) {
    if (!pipWindow || pipWindow.closed) return;
    const doc = pipWindow.document;
    doc.title = title;
    const iframe = doc.createElement("iframe");
    iframe.className = "pip-video-iframe";
    iframe.src = wrapperSrc;
    iframe.title = title;
    iframe.allow = "accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; fullscreen";
    iframe.referrerPolicy = "strict-origin-when-cross-origin";
    iframe.allowFullscreen = true;
    doc.body.innerHTML = "";
    doc.body.append(iframe);
    pipIframe = iframe;
    wrapperReady = false;
    activeLangKey = langKey;
  }

  /**
   * Attempts an instant in-place video switch inside the open Document PiP wrapper via `postMessage`.
   * @param {DocumentPipPayload} payload
   * @returns {boolean}
   */
  function trySeamlessPipSwitch(payload) {
    if (!pipWindow || pipWindow.closed || !pipIframe?.contentWindow) return false;
    if (!wrapperReady || !payload.videoId || !payload.langKey || payload.langKey !== activeLangKey) {
      return false;
    }
    const targetOrigin = typeof window !== "undefined" && /^https?:\/\//i.test(window.location.origin)
      ? window.location.origin
      : "*";
    try {
      pipWindow.document.title = payload.title;
      pipIframe.title = payload.title;
      pipIframe.contentWindow.postMessage(
        {
          type: "unisearch-pip-load",
          videoId: payload.videoId,
          start: Math.max(0, Math.floor(Number(payload.start) || 0)),
          playlistIds: Array.isArray(payload.playlistIds) ? payload.playlistIds : [],
          title: payload.title,
        },
        targetOrigin,
      );
      return true;
    } catch {
      return false;
    }
  }

  /** @param {MessageEvent} event */
  function handlePipMessage(event) {
    if (!pipIframe || event.source !== pipIframe.contentWindow) return;
    const expectedOrigin = typeof window !== "undefined" ? window.location.origin : "";
    if (expectedOrigin && event.origin && event.origin !== expectedOrigin) return;
    const data = /** @type {Record<string, unknown> | null} */ (event.data && typeof event.data === "object" ? event.data : null);
    if (!data || data.type !== "unisearch-pip-yt") return;
    wrapperReady = true;
    if (typeof data.videoId === "string" && data.videoId) {
      onVideoChange?.(data.videoId);
    }
    if (typeof data.currentTime === "number" && Number.isFinite(data.currentTime)) {
      onTimeUpdate?.(data.currentTime);
    }
    if (data.playerState === 0) {
      onEnded?.();
    }
  }

  function handlePipClosed() {
    const shouldResume = resumeOnClose;
    const silent = suppressCloseCallback;
    pipWindow = null;
    pipIframe = null;
    wrapperReady = false;
    activeLangKey = "";
    resumeOnClose = false;
    suppressCloseCallback = false;
    onOpenChange?.(false);
    if (!silent) onClose?.({ resumeInline: shouldResume });
  }

  return {
    isSupported: isDocumentPipSupported,
    isOpen: () => Boolean(pipWindow && !pipWindow.closed),
    /**
     * Opens the native browser PiP window (must be called directly from a user click gesture).
     * @param {DocumentPipPayload} payload
     * @returns {Promise<boolean>}
     */
    async open(payload) {
      const api = getDocumentPipApi();
      if (!api) return false;
      if (pipWindow && !pipWindow.closed) {
        if (!trySeamlessPipSwitch(payload)) mountWrapperInPip(payload);
        return true;
      }
      try {
        const win = await api.requestWindow({
          width: PIP_DEFAULT_WIDTH,
          height: PIP_DEFAULT_HEIGHT,
          disallowReturnToOpener: false,
        });
        pipWindow = win;
        resumeOnClose = false;
        suppressCloseCallback = false;
        const styleEl = win.document.createElement("style");
        if (typeof win.document.createTextNode === "function") {
          styleEl.append(win.document.createTextNode(PIP_WINDOW_STYLES));
        }
        win.document.head.append(styleEl);
        win.addEventListener("message", handlePipMessage);
        win.addEventListener("pagehide", handlePipClosed, { once: true });
        mountWrapperInPip(payload);
        onOpenChange?.(true);
        return true;
      } catch {
        // User or browser declined Document PiP; keep inline playback unaffected.
        return false;
      }
    },
    /** @param {DocumentPipPayload} payload */
    update(payload) {
      if (!pipWindow || pipWindow.closed) return;
      if (!trySeamlessPipSwitch(payload)) {
        mountWrapperInPip(payload);
      }
    },
    /** @param {{ resumeInline?: boolean, silent?: boolean }} [options] */
    close({ resumeInline = false, silent = false } = {}) {
      if (!pipWindow || pipWindow.closed) return;
      resumeOnClose = Boolean(resumeInline);
      suppressCloseCallback = Boolean(silent);
      const win = pipWindow;
      win.close();
      if (pipWindow === win) {
        handlePipClosed();
      }
    },
    dispose() {
      this.close({ resumeInline: false, silent: true });
    },
  };
}
