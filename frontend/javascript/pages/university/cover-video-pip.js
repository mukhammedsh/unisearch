// @ts-check
/* cover-video-pip.js - Native browser Document Picture-in-Picture window for embedded YouTube playback */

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
export function parseYouTubeInfoDelivery(event, iframe) {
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
 * Creates a YouTube embed iframe configured for full player controls and live `infoDelivery` tracking.
 * @param {Document} targetDoc
 * @param {{ src: string, title: string, widgetId: number, onLoadIframe?: (iframe: HTMLIFrameElement) => void }} options
 * @returns {HTMLIFrameElement}
 */
function createPipIframe(targetDoc, { src, title, widgetId, onLoadIframe }) {
  const iframe = targetDoc.createElement("iframe");
  iframe.className = "pip-video-iframe";
  iframe.src = src;
  iframe.title = title;
  iframe.allow = "accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; fullscreen";
  iframe.referrerPolicy = "strict-origin-when-cross-origin";
  iframe.allowFullscreen = true;
  iframe.addEventListener("load", () => {
    requestYouTubeListening(iframe, widgetId);
    onLoadIframe?.(iframe);
  });
  return iframe;
}

/**
 * Manages a native browser Document Picture-in-Picture window hosting the active YouTube embed.
 * Falls back gracefully (stays hidden) on browsers without Document PiP, where native browser PiP
 * controls remain available directly on the video.
 * @param {{
 *   onOpenChange?: (open: boolean) => void,
 *   onClose?: (options: { resumeInline: boolean }) => void,
 *   onTimeUpdate?: (seconds: number) => void,
 *   onEnded?: () => void,
 * }} options
 */
export function createDocumentPipController({ onOpenChange, onClose, onTimeUpdate, onEnded } = {}) {
  /** @type {Window | null} */
  let pipWindow = null;
  /** @type {HTMLIFrameElement | null} */
  let pipIframe = null;
  /** @type {number | null} */
  let retryTimer = null;
  let resumeOnClose = false;
  let suppressCloseCallback = false;

  function clearRetry() {
    if (retryTimer !== null) {
      window.clearTimeout(retryTimer);
      retryTimer = null;
    }
  }

  /**
   * Mounts or replaces the YouTube iframe inside the open Document PiP window.
   * @param {{ src: string, title: string, widgetId: number }} payload
   */
  function mountIframeInPip({ src, title, widgetId }) {
    if (!pipWindow || pipWindow.closed) return;
    clearRetry();
    const doc = pipWindow.document;
    doc.title = title;
    const iframe = createPipIframe(doc, {
      src,
      title,
      widgetId,
      onLoadIframe: (loaded) => {
        retryTimer = window.setTimeout(() => {
          if (pipIframe !== loaded || !pipWindow || pipWindow.closed) return;
          requestYouTubeListening(loaded, widgetId);
        }, 450);
      },
    });
    doc.body.innerHTML = "";
    doc.body.append(iframe);
    pipIframe = iframe;
  }

  /** @param {MessageEvent} event */
  function handlePipMessage(event) {
    const info = parseYouTubeInfoDelivery(event, pipIframe);
    if (!info) return;
    clearRetry();
    if (typeof info.currentTime === "number" && Number.isFinite(info.currentTime)) {
      onTimeUpdate?.(info.currentTime);
    }
    if (info.playerState === 0) {
      onEnded?.();
    }
  }

  function handlePipClosed() {
    clearRetry();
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
     * @param {{ src: string, title: string, widgetId: number }} payload
     * @returns {Promise<boolean>}
     */
    async open(payload) {
      const api = getDocumentPipApi();
      if (!api) return false;
      if (pipWindow && !pipWindow.closed) {
        mountIframeInPip(payload);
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
        mountIframeInPip(payload);
        onOpenChange?.(true);
        return true;
      } catch {
        // User or browser declined Document PiP; leave inline playback unaffected.
        return false;
      }
    },
    /** @param {{ src: string, title: string, widgetId: number }} payload */
    update(payload) {
      if (pipWindow && !pipWindow.closed) {
        mountIframeInPip(payload);
      }
    },
    /** @param {{ resumeInline?: boolean, silent?: boolean }} [options] */
    close({ resumeInline = false, silent = false } = {}) {
      if (!pipWindow || pipWindow.closed) return;
      resumeOnClose = Boolean(resumeInline);
      suppressCloseCallback = Boolean(silent);
      const win = pipWindow;
      win.close();
      // Mock windows in tests may not dispatch `pagehide` synchronously on `.close()`.
      if (pipWindow === win) {
        handlePipClosed();
      }
    },
    dispose() {
      this.close({ resumeInline: false, silent: true });
    },
  };
}
