// @ts-check
/* cover-video.js - Controller for university cover YouTube gallery, state persistence, live timecode, and native Document PiP */

import { getCurrentLanguage, tFormat } from "../../i18n.js";
import {
  buildYouTubeEmbedUrl,
  filterVideos,
  pickDefaultVideoLanguage,
  resolveAvailableLanguages,
} from "./cover-video-data.js";
import {
  createDocumentPipController,
  isDocumentPipSupported,
  parseYouTubeInfoDelivery,
  requestYouTubeListening,
} from "./cover-video-pip.js";
import {
  clearVideoProgress,
  readUniversityVideoState,
  readVideoProgress,
  writeUniversityVideoState,
  writeVideoProgress,
} from "./cover-video-storage.js";
import {
  bindFacadeSwipe,
  createVideoStage,
  displayVideoTitle,
  renderCategoryBar,
  renderLanguageControl,
  renderVideoFacade,
  syncPipTriggerState,
  syncStickyCategoryOffset,
} from "./cover-video-view.js";

/** @typedef {import("./cover-video-data.js").NormalizedUniversityVideo} NormalizedUniversityVideo */

const YOUTUBE_EMBED_ORIGIN = "https://www.youtube-nocookie.com";
const VIDEO_LANG_SELECT_PREFIX = "coverVideoLangSelect";
const TIMECODE_SAVE_INTERVAL_MS = 2000;
let videoSelectCounter = 0;

/**
 * Sends a YouTube IFrame API command over `postMessage` without loading external scripts.
 * @param {HTMLIFrameElement | null} iframe
 * @param {string} func
 */
function sendYouTubeCommand(iframe, func) {
  try {
    iframe?.contentWindow?.postMessage(
      JSON.stringify({ event: "command", func, args: "" }),
      YOUTUBE_EMBED_ORIGIN,
    );
  } catch {
    // Cross-origin frame may not be ready yet; ignore safely.
  }
}

/**
 * Subscribes to YouTube `infoDelivery` messages for live playback state and timecode tracking.
 * @param {{
 *   getIframe: () => HTMLIFrameElement | null,
 *   onTimeUpdate: (seconds: number) => void,
 *   onStateChange: (playerState: number) => void,
 *   signal: AbortSignal,
 * }} options
 */
function bindYouTubeMessageBridge({ getIframe, onTimeUpdate, onStateChange, signal }) {
  window.addEventListener("message", (event) => {
    const info = parseYouTubeInfoDelivery(event, getIframe());
    if (!info) return;
    if (typeof info.currentTime === "number" && Number.isFinite(info.currentTime)) {
      onTimeUpdate(info.currentTime);
    }
    if (typeof info.playerState === "number") {
      onStateChange(info.playerState);
    }
  }, { signal });
}

/**
 * Encapsulates inline YouTube iframe lifecycle and throttled timecode persistence.
 * @param {{
 *   frame: HTMLElement,
 *   widgetId: number,
 *   signal: AbortSignal,
 * }} options
 */
function createInlinePlayback({ frame, widgetId, signal }) {
  let mounted = false;
  let activeVideoId = "";
  let lastKnownTime = 0;
  let lastTimecodeSavedAt = 0;
  /** @type {number | null} */
  let listeningRetryTimer = null;
  /** @type {HTMLIFrameElement | null} */
  let activeIframe = null;

  const clearListeningRetry = () => {
    if (listeningRetryTimer !== null) {
      window.clearTimeout(listeningRetryTimer);
      listeningRetryTimer = null;
    }
  };

  /**
   * @param {string} videoId
   * @param {number} seconds
   * @param {boolean} [force]
   */
  const recordTime = (videoId, seconds, force = false) => {
    if (!videoId || !Number.isFinite(seconds)) return;
    lastKnownTime = seconds;
    if (force || Date.now() - lastTimecodeSavedAt >= TIMECODE_SAVE_INTERVAL_MS) {
      if (seconds >= 3) {
        writeVideoProgress(videoId, seconds);
        lastTimecodeSavedAt = Date.now();
      }
    }
  };

  const flushTimecode = () => {
    if (activeVideoId && lastKnownTime >= 3) {
      writeVideoProgress(activeVideoId, lastKnownTime);
      lastTimecodeSavedAt = Date.now();
    }
  };

  bindYouTubeMessageBridge({
    getIframe: () => activeIframe,
    onTimeUpdate: (seconds) => {
      clearListeningRetry();
      recordTime(activeVideoId, seconds);
    },
    onStateChange: (playerState) => {
      clearListeningRetry();
      if (playerState === 0) {
        if (activeVideoId) clearVideoProgress(activeVideoId);
        lastKnownTime = 0;
      } else if (playerState === 2) {
        flushTimecode();
      }
    },
    signal,
  });
  window.addEventListener("pagehide", flushTimecode, { signal });

  return {
    isMounted: () => mounted,
    flushTimecode,
    /**
     * @param {string} videoId
     * @param {number} seconds
     */
    recordExternalTime(videoId, seconds) {
      activeVideoId = videoId;
      recordTime(videoId, seconds);
    },
    /** @param {string} videoId */
    clearProgress(videoId) {
      if (videoId) clearVideoProgress(videoId);
      lastKnownTime = 0;
    },
    /**
     * @param {NormalizedUniversityVideo} video
     * @param {{ src: string, title: string, start: number }} payload
     */
    start(video, { src, title, start }) {
      clearListeningRetry();
      flushTimecode();
      const iframe = document.createElement("iframe");
      iframe.className = "d-cover-video-iframe";
      iframe.src = src;
      iframe.title = title;
      iframe.allow = "accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; fullscreen";
      iframe.referrerPolicy = "strict-origin-when-cross-origin";
      iframe.allowFullscreen = true;
      iframe.addEventListener("load", () => {
        if (activeIframe !== iframe || signal.aborted) return;
        requestYouTubeListening(iframe, widgetId);
        listeningRetryTimer = window.setTimeout(() => {
          if (activeIframe === iframe && !signal.aborted) requestYouTubeListening(iframe, widgetId);
        }, 450);
      });
      frame.innerHTML = "";
      frame.append(iframe);
      activeIframe = iframe;
      activeVideoId = video.id;
      lastKnownTime = start;
      mounted = true;
    },
    stop() {
      clearListeningRetry();
      flushTimecode();
      if (activeIframe) sendYouTubeCommand(activeIframe, "pauseVideo");
      activeIframe = null;
      mounted = false;
      activeVideoId = "";
      lastKnownTime = 0;
    },
  };
}

/**
 * Resolves initial language, category, and video index from persisted per-university preferences.
 * @param {string} universityId
 * @param {NormalizedUniversityVideo[]} allVideos
 * @param {string[]} availableLanguages
 */
function resolveInitialGalleryState(universityId, allVideos, availableLanguages) {
  const saved = readUniversityVideoState(universityId);
  const userPickedLanguage = Boolean(saved.language && availableLanguages.includes(saved.language));
  const selectedLanguage = userPickedLanguage
    ? saved.language
    : (pickDefaultVideoLanguage(availableLanguages, getCurrentLanguage()) || "");
  const selectedCategory = saved.category || "all";
  let currentIndex = 0;
  if (saved.videoId) {
    const matchIdx = filterVideos(allVideos, { language: selectedLanguage, category: selectedCategory })
      .findIndex((item) => item.id === saved.videoId);
    if (matchIdx >= 0) currentIndex = matchIdx;
  }
  return { userPickedLanguage, selectedLanguage, selectedCategory, currentIndex };
}

/**
 * Builds the YouTube embed URL, localized title, and resume timecode for a video entry.
 * @param {NormalizedUniversityVideo} video
 * @param {{ selectedLanguage: string, universityName: string, widgetId: number }} meta
 */
function createEmbedPayload(video, { selectedLanguage, universityName, widgetId }) {
  const uiLang = getCurrentLanguage();
  const start = readVideoProgress(video.id);
  return {
    src: buildYouTubeEmbedUrl(video.id, {
      uiLang,
      videoLanguages: video.languages,
      origin: typeof window !== "undefined" ? window.location.origin : "",
      start,
    }),
    title: displayVideoTitle(video, uiLang, selectedLanguage, universityName),
    start,
    widgetId,
  };
}

/**
 * Mounts the university cover video gallery inside `.d-cover` (and optional sticky category tabs in `.d-card`).
 * @param {HTMLElement} cover
 * @param {{
 *   universityId?: string,
 *   videos: NormalizedUniversityVideo[],
 *   universityName?: string,
 * }} options
 */
export function mountCoverVideo(cover, { universityId = "", videos, universityName = "" }) {
  const allVideos = Array.isArray(videos) ? videos : [];
  const availableLanguages = resolveAvailableLanguages(allVideos);
  const listeners = new AbortController();
  const widgetId = ++videoSelectCounter;
  const selectId = `${VIDEO_LANG_SELECT_PREFIX}-${widgetId}`;
  const ui = createVideoStage(cover, { pipSupported: isDocumentPipSupported() });
  const playback = createInlinePlayback({ frame: ui.frame, widgetId, signal: listeners.signal });

  const initial = resolveInitialGalleryState(universityId, allVideos, availableLanguages);
  let visible = false;
  let disposed = false;
  let { userPickedLanguage, selectedLanguage, selectedCategory, currentIndex } = initial;

  const activeVideos = () => filterVideos(allVideos, { language: selectedLanguage, category: selectedCategory });
  const currentVideo = () => {
    const list = activeVideos();
    if (!list.length) return null;
    if (currentIndex >= list.length || currentIndex < 0) currentIndex = 0;
    return list[currentIndex];
  };

  const buildEmbedPayload = (/** @type {NormalizedUniversityVideo} */ video) => createEmbedPayload(video, {
    selectedLanguage,
    universityName,
    widgetId,
  });

  let syncPipUi = () => {};
  const documentPip = createDocumentPipController({
    onOpenChange: () => syncPipUi(),
    onTimeUpdate: (seconds) => {
      const video = currentVideo();
      if (video) playback.recordExternalTime(video.id, seconds);
    },
    onEnded: () => {
      const video = currentVideo();
      if (video) playback.clearProgress(video.id);
    },
    onClose: ({ resumeInline }) => {
      playback.flushTimecode();
      if (disposed || !visible) return;
      if (resumeInline) startPlayback();
      else renderStageMedia();
    },
  });

  syncPipUi = () => syncPipTriggerState({
    stage: ui.stage,
    pipTriggerBtn: ui.pipTriggerBtn,
    pipPlaceholder: ui.pipPlaceholder,
    pipPlaceholderText: ui.pipPlaceholderText,
    pipDockBtn: ui.pipDockBtn,
    isOpen: documentPip.isOpen(),
  });

  const persistSelection = () => writeUniversityVideoState(universityId, {
    language: userPickedLanguage ? selectedLanguage : "",
    category: selectedCategory,
    videoId: currentVideo()?.id || "",
  });

  function startPlayback() {
    const video = currentVideo();
    if (!video || disposed) return;
    const payload = buildEmbedPayload(video);
    if (documentPip.isOpen()) {
      documentPip.update(payload);
      return;
    }
    playback.start(video, payload);
  }

  function renderStageMedia() {
    const list = activeVideos();
    ui.nav.hidden = list.length <= 1;
    ui.countEl.textContent = list.length ? `${currentIndex + 1} / ${list.length}` : "";
    if (documentPip.isOpen()) {
      const video = currentVideo();
      if (video) documentPip.update(buildEmbedPayload(video));
      return;
    }
    if (playback.isMounted()) {
      startPlayback();
      return;
    }
    renderVideoFacade({ frame: ui.frame, video: currentVideo(), selectedLanguage, universityName, onPlay: startPlayback });
  }

  const renderCategories = () => {
    selectedCategory = renderCategoryBar({
      categoryBar: ui.categoryBar,
      visible,
      langVideos: filterVideos(allVideos, { language: selectedLanguage }),
      selectedCategory,
    });
    syncStickyCategoryOffset(ui.card, ui.categoryBar);
  };

  function renderAll() {
    renderLanguageControl({
      langHost: ui.langHost,
      selectId,
      availableLanguages,
      allVideos,
      selectedLanguage,
      onSelectLanguage: (nextLang) => {
        if (nextLang === selectedLanguage) return;
        userPickedLanguage = true;
        selectedLanguage = nextLang;
        selectedCategory = "all";
        currentIndex = 0;
        documentPip.close({ resumeInline: false, silent: true });
        playback.stop();
        renderAll();
        persistSelection();
      },
    });
    renderCategories();
    renderStageMedia();
    syncPipUi();
  }

  /** @param {number} direction */
  function step(direction) {
    const list = activeVideos();
    if (list.length <= 1) return false;
    currentIndex = (currentIndex + direction + list.length) % list.length;
    renderStageMedia();
    persistSelection();
    ui.statusEl.textContent = tFormat(
      "university.video.position",
      { current: currentIndex + 1, total: list.length },
      `Video ${currentIndex + 1} of ${list.length}`,
    );
    return true;
  }

  ui.prevBtn.addEventListener("click", () => step(-1), { signal: listeners.signal });
  ui.nextBtn.addEventListener("click", () => step(1), { signal: listeners.signal });
  ui.pipDockBtn.addEventListener("click", () => documentPip.close({ resumeInline: true }), { signal: listeners.signal });
  ui.pipTriggerBtn.addEventListener("click", async () => {
    if (documentPip.isOpen()) {
      documentPip.close({ resumeInline: true });
      return;
    }
    const video = currentVideo();
    if (!video || disposed) return;
    playback.stop();
    const opened = await documentPip.open(buildEmbedPayload(video));
    if (!opened && !disposed) renderStageMedia();
  }, { signal: listeners.signal });
  ui.categoryBar.addEventListener("click", (event) => {
    const tab = event.target instanceof Element ? event.target.closest("[data-video-category]") : null;
    const nextCategory = tab instanceof HTMLElement ? tab.dataset.videoCategory || "all" : "";
    if (!nextCategory || nextCategory === selectedCategory) return;
    selectedCategory = nextCategory;
    currentIndex = 0;
    renderCategories();
    renderStageMedia();
    persistSelection();
  }, { signal: listeners.signal });

  bindFacadeSwipe(ui.frame, () => playback.isMounted() || documentPip.isOpen(), step, listeners.signal);
  window.addEventListener("resize", () => syncStickyCategoryOffset(ui.card, ui.categoryBar), { passive: true, signal: listeners.signal });
  window.addEventListener("languageChanged", () => {
    if (disposed) return;
    if (!userPickedLanguage) {
      const nextDefault = pickDefaultVideoLanguage(availableLanguages, getCurrentLanguage());
      if (nextDefault && nextDefault !== selectedLanguage) {
        selectedLanguage = nextDefault;
        selectedCategory = "all";
        currentIndex = 0;
        documentPip.close({ resumeInline: false, silent: true });
        playback.stop();
      }
    }
    renderAll();
  }, { signal: listeners.signal });

  renderAll();

  return {
    show() {
      if (disposed) return;
      visible = true;
      ui.stage.hidden = false;
      cover.classList.add("is-cover-video");
      renderCategories();
    },
    hide() {
      if (disposed) return;
      visible = false;
      documentPip.close({ resumeInline: false, silent: true });
      playback.stop();
      ui.stage.hidden = true;
      ui.categoryBar.hidden = true;
      syncStickyCategoryOffset(ui.card, ui.categoryBar);
      cover.classList.remove("is-cover-video");
    },
    step,
    dispose() {
      disposed = true;
      visible = false;
      documentPip.dispose();
      playback.stop();
      listeners.abort();
      cover.classList.remove("is-cover-video");
      ui.stage.remove();
      ui.categoryBar.remove();
      ui.card?.style.removeProperty("--cover-video-sticky-offset");
    },
  };
}
