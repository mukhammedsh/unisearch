// @ts-check
/* cover-video.js - Controller for university cover YouTube gallery, state persistence, live timecode, and floating PiP */

import { getCurrentLanguage, tFormat } from "../../i18n.js";
import {
  buildYouTubeEmbedUrl,
  filterVideos,
  pickDefaultVideoLanguage,
  resolveAvailableLanguages,
} from "./cover-video-data.js";
import { bindFloatingVideoPlayer } from "./cover-video-pip.js";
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
  updatePipControlIcons,
} from "./cover-video-view.js";

/** @typedef {import("./cover-video-data.js").NormalizedUniversityVideo} NormalizedUniversityVideo */

const YOUTUBE_EMBED_ORIGIN = "https://www.youtube-nocookie.com";
const YOUTUBE_MESSAGE_ORIGINS = new Set(["https://www.youtube-nocookie.com", "https://www.youtube.com"]);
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
 * Subscribes the parent window to YouTube's `infoDelivery` stream (`playerState` + `currentTime`).
 * @param {HTMLIFrameElement | null} iframe
 * @param {number} widgetId
 */
function requestYouTubeListening(iframe, widgetId) {
  try {
    iframe?.contentWindow?.postMessage(
      JSON.stringify({ event: "listening", id: widgetId, channel: "widget" }),
      YOUTUBE_EMBED_ORIGIN,
    );
  } catch {
    // Ignore when iframe window is not yet reachable.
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
    const iframe = getIframe();
    if (!iframe || event.source !== iframe.contentWindow) return;
    if (event.origin && !YOUTUBE_MESSAGE_ORIGINS.has(event.origin)) return;
    if (typeof event.data !== "string") return;
    /** @type {Record<string, unknown> | null} */
    let payload = null;
    try {
      payload = JSON.parse(event.data);
    } catch {
      return;
    }
    if (!payload || payload.event !== "infoDelivery" || !payload.info || typeof payload.info !== "object") return;
    const info = /** @type {Record<string, unknown>} */ (payload.info);
    if (typeof info.currentTime === "number" && Number.isFinite(info.currentTime)) {
      onTimeUpdate(info.currentTime);
    }
    if (typeof info.playerState === "number") {
      onStateChange(info.playerState);
    }
  }, { signal });
}

/**
 * Wires stage and PiP button click events for the video controller.
 * @param {{
 *   cover: HTMLElement,
 *   ui: ReturnType<typeof createVideoStage>,
 *   signal: AbortSignal,
 *   onStep: (direction: number) => boolean,
 *   onTogglePlay: () => void,
 *   onResize: () => void,
 *   onClosePip: () => void,
 *   onSelectCategory: (category: string) => void,
 * }} options
 */
function bindVideoControls({ cover, ui, signal, onStep, onTogglePlay, onResize, onClosePip, onSelectCategory }) {
  ui.prevBtn.addEventListener("click", () => onStep(-1), { signal });
  ui.nextBtn.addEventListener("click", () => onStep(1), { signal });
  ui.pipPrevBtn.addEventListener("click", () => onStep(-1), { signal });
  ui.pipNextBtn.addEventListener("click", () => onStep(1), { signal });
  ui.pipTogglePlayBtn.addEventListener("click", onTogglePlay, { signal });
  ui.pipResizeBtn.addEventListener("click", onResize, { signal });
  ui.pipReturnBtn.addEventListener("click", () => {
    const behavior = window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches ? "auto" : "smooth";
    cover.scrollIntoView({ behavior, block: "start" });
  }, { signal });
  ui.pipCloseBtn.addEventListener("click", onClosePip, { signal });
  ui.categoryBar.addEventListener("click", (event) => {
    const tab = event.target instanceof Element ? event.target.closest("[data-video-category]") : null;
    if (tab instanceof HTMLElement) onSelectCategory(tab.dataset.videoCategory || "all");
  }, { signal });
}

/**
 * Encapsulates iframe lifecycle, YouTube `postMessage` timecode/state tracking, and PiP play/pause sync.
 * @param {{
 *   frame: HTMLElement,
 *   pipTitle: HTMLElement,
 *   widgetId: number,
 *   pip: ReturnType<typeof bindFloatingVideoPlayer>,
 *   onPlaybackStateChange: () => void,
 *   signal: AbortSignal,
 * }} options
 */
function createPlaybackSession({ frame, pipTitle, widgetId, pip, onPlaybackStateChange, signal }) {
  let mounted = false;
  let playing = false;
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
      lastKnownTime = seconds;
      if (activeVideoId && Date.now() - lastTimecodeSavedAt >= TIMECODE_SAVE_INTERVAL_MS) {
        writeVideoProgress(activeVideoId, seconds);
        lastTimecodeSavedAt = Date.now();
      }
    },
    onStateChange: (playerState) => {
      clearListeningRetry();
      if (playerState === 0) {
        if (activeVideoId) clearVideoProgress(activeVideoId);
        lastKnownTime = 0;
        playing = false;
        pip.setPlaying(false);
      } else if (playerState === 1 || playerState === 3) {
        playing = true;
        pip.setPlaying(true);
      } else if (playerState === 2) {
        flushTimecode();
        playing = false;
        pip.setPlaying(false);
      }
      onPlaybackStateChange();
    },
    signal,
  });
  window.addEventListener("pagehide", flushTimecode, { signal });

  return {
    isMounted: () => mounted,
    isPlaying: () => playing,
    /**
     * @param {NormalizedUniversityVideo} video
     * @param {{ uiLang: string, title: string }} meta
     */
    start(video, { uiLang, title }) {
      clearListeningRetry();
      flushTimecode();
      const savedStart = readVideoProgress(video.id);
      const iframe = document.createElement("iframe");
      iframe.className = "d-cover-video-iframe";
      iframe.src = buildYouTubeEmbedUrl(video.id, {
        uiLang,
        videoLanguages: video.languages,
        origin: typeof window !== "undefined" ? window.location.origin : "",
        start: savedStart,
      });
      iframe.title = title;
      iframe.allow = "accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share";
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
      lastKnownTime = savedStart;
      mounted = true;
      playing = true;
      pipTitle.textContent = title;
      onPlaybackStateChange();
      pip.arm();
    },
    togglePlay() {
      if (!activeIframe) return;
      playing = !playing;
      sendYouTubeCommand(activeIframe, playing ? "playVideo" : "pauseVideo");
      if (!playing) flushTimecode();
      pip.setPlaying(playing);
      onPlaybackStateChange();
    },
    pauseAndDismissPip() {
      sendYouTubeCommand(activeIframe, "pauseVideo");
      flushTimecode();
      playing = false;
      pip.dismiss();
      onPlaybackStateChange();
    },
    stop() {
      clearListeningRetry();
      flushTimecode();
      if (activeIframe) sendYouTubeCommand(activeIframe, "pauseVideo");
      activeIframe = null;
      mounted = false;
      playing = false;
      activeVideoId = "";
      lastKnownTime = 0;
      pip.disarm();
      onPlaybackStateChange();
    },
  };
}

/**
 * Mounts the university cover video gallery inside `.d-cover` (and optional category tabs in `.d-gallery`).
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
  const ui = createVideoStage(cover);
  const pip = bindFloatingVideoPlayer({
    slot: ui.slot,
    shell: ui.shell,
    dragHandle: ui.pipBar,
    onFloatChange: (isFloating) => ui.stage.classList.toggle("has-floating-video", isFloating),
  });

  const savedState = readUniversityVideoState(universityId);
  let visible = false;
  let disposed = false;
  let userPickedLanguage = Boolean(savedState.language && availableLanguages.includes(savedState.language));
  let selectedLanguage = userPickedLanguage
    ? savedState.language
    : (pickDefaultVideoLanguage(availableLanguages, getCurrentLanguage()) || "");
  let selectedCategory = savedState.category || "all";
  let currentIndex = 0;

  const activeVideos = () => filterVideos(allVideos, { language: selectedLanguage, category: selectedCategory });
  if (savedState.videoId) {
    const matchIdx = activeVideos().findIndex((item) => item.id === savedState.videoId);
    if (matchIdx >= 0) currentIndex = matchIdx;
  }

  const currentVideo = () => {
    const list = activeVideos();
    if (!list.length) return null;
    if (currentIndex >= list.length || currentIndex < 0) currentIndex = 0;
    return list[currentIndex];
  };

  let syncIcons = () => {};
  const playback = createPlaybackSession({
    frame: ui.frame,
    pipTitle: ui.pipTitle,
    widgetId,
    pip,
    onPlaybackStateChange: () => syncIcons(),
    signal: listeners.signal,
  });
  syncIcons = () => updatePipControlIcons({
    pipResizeBtn: ui.pipResizeBtn,
    pipTogglePlayBtn: ui.pipTogglePlayBtn,
    isLarge: pip.getSize() === "md",
    isPlaying: playback.isPlaying(),
  });

  const persistSelection = () => writeUniversityVideoState(universityId, {
    language: userPickedLanguage ? selectedLanguage : "",
    category: selectedCategory,
    videoId: currentVideo()?.id || "",
  });

  const startPlayback = () => {
    const video = currentVideo();
    if (!video || disposed) return;
    const uiLang = getCurrentLanguage();
    const title = displayVideoTitle(video, uiLang, selectedLanguage, universityName);
    playback.start(video, { uiLang, title });
  };

  function renderStageMedia() {
    const list = activeVideos();
    const hasMultiple = list.length > 1;
    ui.nav.hidden = !hasMultiple;
    ui.pipPrevBtn.hidden = !hasMultiple;
    ui.pipNextBtn.hidden = !hasMultiple;
    ui.countEl.textContent = list.length ? `${currentIndex + 1} / ${list.length}` : "";
    if (playback.isMounted()) {
      startPlayback();
      return;
    }
    renderVideoFacade({ frame: ui.frame, pipTitle: ui.pipTitle, video: currentVideo(), selectedLanguage, universityName, onPlay: startPlayback });
  }

  const renderCategories = () => {
    selectedCategory = renderCategoryBar({
      categoryBar: ui.categoryBar,
      visible,
      langVideos: filterVideos(allVideos, { language: selectedLanguage }),
      selectedCategory,
    });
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
        playback.stop();
        renderAll();
        persistSelection();
      },
    });
    renderCategories();
    renderStageMedia();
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

  bindVideoControls({
    cover,
    ui,
    signal: listeners.signal,
    onStep: step,
    onTogglePlay: playback.togglePlay,
    onResize: () => {
      pip.toggleSize();
      syncIcons();
    },
    onClosePip: playback.pauseAndDismissPip,
    onSelectCategory: (nextCategory) => {
      if (nextCategory === selectedCategory) return;
      selectedCategory = nextCategory;
      currentIndex = 0;
      playback.stop();
      renderCategories();
      renderStageMedia();
      persistSelection();
    },
  });

  bindFacadeSwipe(ui.frame, playback.isMounted, step, listeners.signal);
  window.addEventListener("languageChanged", () => {
    if (disposed) return;
    if (!userPickedLanguage) {
      const nextDefault = pickDefaultVideoLanguage(availableLanguages, getCurrentLanguage());
      if (nextDefault && nextDefault !== selectedLanguage) {
        selectedLanguage = nextDefault;
        selectedCategory = "all";
        currentIndex = 0;
        playback.stop();
      }
    }
    renderAll();
  }, { signal: listeners.signal });

  renderAll();
  syncIcons();

  return {
    show() {
      if (disposed) return;
      visible = true;
      ui.stage.hidden = false;
      cover.classList.add("is-cover-video");
      renderCategories();
      pip.setVisible(true);
    },
    hide() {
      if (disposed) return;
      visible = false;
      playback.stop();
      pip.setVisible(false);
      ui.stage.hidden = true;
      ui.categoryBar.hidden = true;
      cover.classList.remove("is-cover-video");
    },
    step,
    dispose() {
      disposed = true;
      visible = false;
      playback.stop();
      pip.dispose();
      listeners.abort();
      cover.classList.remove("is-cover-video");
      ui.stage.remove();
      ui.categoryBar.remove();
    },
  };
}
