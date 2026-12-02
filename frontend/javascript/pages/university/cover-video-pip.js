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
 * Parses a YouTube `infoDelivery` postMessage payload from the matching embed iframe.
 * @param {MessageEvent} event
 * @param {HTMLIFrameElement | null} iframe
 * @returns {Record<string, unknown> | null}
 */
function parseYouTubeInfoDelivery(event, iframe) {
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
  if (!payload || payload.event !== "infoDelivery" || !payload.info || typeof payload.info !== "object") {
    return null;
  }
  return /** @type {Record<string, unknown>} */ (payload.info);
}

/**
 * Subscribes a parent window to YouTube `infoDelivery` messages from the matching inline embed iframe.
 * @param {{
 *   getIframe: () => HTMLIFrameElement | null,
 *   onTimeUpdate: (seconds: number) => void,
 *   onStateChange: (playerState: number) => void,
 *   onVideoChange?: (videoId: string) => void,
 *   signal: AbortSignal,
 * }} options
 */
export function bindYouTubeMessageBridge({ getIframe, onTimeUpdate, onStateChange, onVideoChange, signal }) {
  window.addEventListener("message", (event) => {
    const info = parseYouTubeInfoDelivery(event, getIframe());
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
 * without reparenting the active iframe in the DOM.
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
  let outOfView = false;
  let floating = false;
  const listeners = new AbortController();

  function readStickyTop() {
    const navHeight = Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--nav-height")) || 64;
    const card = slot.closest(".d-card");
    const catOffset = card instanceof HTMLElement
      ? (Number.parseFloat(getComputedStyle(card).getPropertyValue("--cover-video-sticky-offset")) || 0)
      : 0;
    return navHeight + catOffset;
  }

  function isSlotScrolledPastTop() {
    const rect = slot.getBoundingClientRect();
    if (rect.height <= 0) return false;
    const ratio = outOfView ? 0.62 : 0.5;
    return rect.top + rect.height * ratio <= readStickyTop();
  }

  function sync() {
    const shouldFloat = armed && visible && !dismissed && !suspended && outOfView;
    if (shouldFloat === floating) return;
    floating = shouldFloat;
    shell.classList.toggle("is-floating", floating);
    onFloatChange?.(floating);
  }

  function checkScroll() {
    if (!visible || !armed) return;
    const nextOut = isSlotScrolledPastTop();
    if (nextOut !== outOfView) {
      outOfView = nextOut;
      if (!outOfView) dismissed = false;
      sync();
    }
  }

  /** @type {IntersectionObserver | null} */
  let observer = null;
  if (typeof IntersectionObserver === "function") {
    observer = new IntersectionObserver(() => checkScroll(), { threshold: [0, 0.25, 0.5, 1] });
    observer.observe(slot);
  }
  window.addEventListener("scroll", checkScroll, { passive: true, signal: listeners.signal });
  window.addEventListener("resize", checkScroll, { passive: true, signal: listeners.signal });

  return {
    arm() {
      armed = true;
      dismissed = false;
      outOfView = isSlotScrolledPastTop();
      sync();
    },
    disarm() {
      armed = false;
      dismissed = false;
      sync();
    },
    /** @param {boolean} nextVisible */
    setVisible(nextVisible) {
      visible = Boolean(nextVisible);
      outOfView = visible ? isSlotScrolledPastTop() : false;
      sync();
    },
    /** @param {boolean} nextSuspended */
    setSuspended(nextSuspended) {
      suspended = Boolean(nextSuspended);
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
  let resumeOnClose = false;
  let suppressCloseCallback = false;

  /**
   * Mounts or updates the same-origin wrapper iframe inside the open Document PiP window.
   * @param {{ wrapperSrc: string, title: string }} payload
   */
  function mountWrapperInPip({ wrapperSrc, title }) {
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
  }

  /** @param {MessageEvent} event */
  function handlePipMessage(event) {
    if (!pipIframe || event.source !== pipIframe.contentWindow) return;
    const expectedOrigin = typeof window !== "undefined" ? window.location.origin : "";
    if (expectedOrigin && event.origin && event.origin !== expectedOrigin) return;
    const data = /** @type {Record<string, unknown> | null} */ (event.data && typeof event.data === "object" ? event.data : null);
    if (!data || data.type !== "unisearch-pip-yt") return;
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
     * @param {{ wrapperSrc: string, title: string }} payload
     * @returns {Promise<boolean>}
     */
    async open(payload) {
      const api = getDocumentPipApi();
      if (!api) return false;
      if (pipWindow && !pipWindow.closed) {
        mountWrapperInPip(payload);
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
    /** @param {{ wrapperSrc: string, title: string }} payload */
    update(payload) {
      if (pipWindow && !pipWindow.closed) {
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
