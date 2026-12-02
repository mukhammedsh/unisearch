// @ts-check
/* cover-video.js - Controller for university cover YouTube gallery, state memory, scroll mini-player, and Document PiP */

import { getCurrentLanguage, tFormat } from "../../i18n.js";
import {
  buildYouTubeEmbedUrl,
  buildYouTubePlaylistIds,
  filterVideos,
  pickDefaultVideoLanguage,
  resolveAvailableLanguages,
} from "./cover-video-data.js";
import {
  bindYouTubeMessageBridge,
  buildDocumentPipUrl,
  createDocumentPipController,
  createScrollMiniPlayer,
  isDocumentPipSupported,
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
  renderVideoQueue,
  syncPipTriggerState,
  syncStickyCategoryOffset,
  updateVideoQueueActive,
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
 * Encapsulates inline YouTube iframe lifecycle, scroll mini-player arming, and throttled timecode persistence.
 * @param {{
 *   frame: HTMLElement,
 *   miniTitle: HTMLElement,
 *   scrollMini: ReturnType<typeof createScrollMiniPlayer>,
 *   widgetId: number,
 *   onVideoChange?: (videoId: string) => void,
 *   signal: AbortSignal,
 * }} options
 */
function createInlinePlayback({ frame, miniTitle, scrollMini, widgetId, onVideoChange, signal }) {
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
    onVideoChange: (nextVideoId) => {
      if (!nextVideoId || nextVideoId === activeVideoId) return;
      flushTimecode();
      activeVideoId = nextVideoId;
      lastKnownTime = 0;
      onVideoChange?.(nextVideoId);
    },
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
    pauseAndDismissMini() {
      sendYouTubeCommand(activeIframe, "pauseVideo");
      flushTimecode();
      scrollMini.dismiss();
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
      miniTitle.textContent = title;
      scrollMini.arm();
    },
    stop() {
      clearListeningRetry();
      flushTimecode();
      if (activeIframe) sendYouTubeCommand(activeIframe, "pauseVideo");
      activeIframe = null;
      mounted = false;
      activeVideoId = "";
      lastKnownTime = 0;
      scrollMini.disarm();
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
 * Builds the inline YouTube URL, same-origin Document PiP wrapper URL, localized title, and resume timecode.
 * @param {NormalizedUniversityVideo} video
 * @param {{ selectedLanguage: string, universityName: string, widgetId: number, playlistIds: string[] }} meta
 */
function createEmbedPayload(video, { selectedLanguage, universityName, widgetId, playlistIds }) {
  const uiLang = getCurrentLanguage();
  const start = readVideoProgress(video.id);
  const title = displayVideoTitle(video, uiLang, selectedLanguage, universityName);
  return {
    src: buildYouTubeEmbedUrl(video.id, {
      uiLang,
      videoLanguages: video.languages,
      origin: typeof window !== "undefined" ? window.location.origin : "",
      start,
      playlistIds,
    }),
    wrapperSrc: buildDocumentPipUrl({
      videoId: video.id,
      uiLang,
      videoLanguages: video.languages,
      start,
      title,
      widgetId,
      playlistIds,
    }),
    title,
    start,
  };
}

/**
 * Wires stage navigation, scroll mini-player buttons, Document PiP trigger, and sticky category tabs.
 * @param {{
 *   cover: HTMLElement,
 *   ui: ReturnType<typeof createVideoStage>,
 *   signal: AbortSignal,
 *   onStep: (direction: number) => boolean,
 *   onToggleDocumentPip: () => void,
 *   onDockDocumentPip: () => void,
 *   onCloseScrollMini: () => void,
 *   onSelectCategory: (category: string) => void,
 *   onSelectVideoIndex: (index: number) => void,
 *   onLanguageChanged: () => void,
 *   isPlaybackActive: () => boolean,
 * }} options
 */
function bindGalleryControls({
  cover,
  ui,
  signal,
  onStep,
  onToggleDocumentPip,
  onDockDocumentPip,
  onCloseScrollMini,
  onSelectCategory,
  onSelectVideoIndex,
  onLanguageChanged,
  isPlaybackActive,
}) {
  ui.prevBtn.addEventListener("click", () => onStep(-1), { signal });
  ui.nextBtn.addEventListener("click", () => onStep(1), { signal });
  ui.pipTriggerBtn.addEventListener("click", onToggleDocumentPip, { signal });
  ui.miniPopoutBtn.addEventListener("click", onToggleDocumentPip, { signal });
  ui.pipDockBtn.addEventListener("click", onDockDocumentPip, { signal });
  ui.miniReturnBtn.addEventListener("click", () => {
    const behavior = window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches ? "auto" : "smooth";
    cover.scrollIntoView({ behavior, block: "start" });
  }, { signal });
  ui.miniCloseBtn.addEventListener("click", onCloseScrollMini, { signal });
  ui.categoryBar.addEventListener("click", (event) => {
    const tab = event.target instanceof Element ? event.target.closest("[data-video-category]") : null;
    if (tab instanceof HTMLElement) onSelectCategory(tab.dataset.videoCategory || "all");
  }, { signal });
  ui.queueBar.addEventListener("click", (event) => {
    const item = event.target instanceof Element ? event.target.closest("[data-video-index]") : null;
    if (item instanceof HTMLElement) {
      const idx = Number(item.dataset.videoIndex);
      if (Number.isInteger(idx) && idx >= 0) onSelectVideoIndex(idx);
    }
  }, { signal });
  bindFacadeSwipe(ui.frame, isPlaybackActive, onStep, signal);
  window.addEventListener("resize", () => syncStickyCategoryOffset(ui.card, ui.categoryBar), { passive: true, signal });
  window.addEventListener("languageChanged", onLanguageChanged, { signal });
}

/**
 * Creates the public `{ show, hide, step, dispose }` controller lifecycle handle for `mountCoverVideo`.
 * @param {{
 *   cover: HTMLElement,
 *   ui: ReturnType<typeof createVideoStage>,
 *   scrollMini: ReturnType<typeof createScrollMiniPlayer>,
 *   documentPip: ReturnType<typeof createDocumentPipController>,
 *   playback: ReturnType<typeof createInlinePlayback>,
 *   listeners: AbortController,
 *   step: (direction: number) => boolean,
 *   onVisibilityChange: (visible: boolean) => void,
 *   onDispose: () => void,
 *   renderCategoriesAndQueue: () => void,
 *   isDisposed: () => boolean,
 * }} options
 */
function createGalleryHandle({
  cover,
  ui,
  scrollMini,
  documentPip,
  playback,
  listeners,
  step,
  onVisibilityChange,
  onDispose,
  renderCategoriesAndQueue,
  isDisposed,
}) {
  return {
    show() {
      if (isDisposed()) return;
      onVisibilityChange(true);
      ui.stage.hidden = false;
      cover.classList.add("is-cover-video");
      renderCategoriesAndQueue();
      scrollMini.setVisible(true);
    },
    hide() {
      if (isDisposed()) return;
      onVisibilityChange(false);
      documentPip.close({ resumeInline: false, silent: true });
      playback.stop();
      scrollMini.setVisible(false);
      ui.stage.hidden = true;
      ui.categoryBar.hidden = true;
      ui.queueBar.hidden = true;
      syncStickyCategoryOffset(ui.card, ui.categoryBar);
      cover.classList.remove("is-cover-video");
    },
    step,
    dispose() {
      onDispose();
      onVisibilityChange(false);
      documentPip.dispose();
      playback.stop();
      scrollMini.dispose();
      listeners.abort();
      cover.classList.remove("is-cover-video");
      ui.stage.remove();
      ui.categoryBar.remove();
      ui.queueBar.remove();
      ui.card?.style.removeProperty("--cover-video-sticky-offset");
    },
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
  const scrollMini = createScrollMiniPlayer({
    slot: ui.slot,
    shell: ui.shell,
    onFloatChange: (isFloating) => ui.stage.classList.toggle("has-floating-video", isFloating),
  });
  let syncExternalVideo = (/** @type {string} */ _videoId) => {};
  const playback = createInlinePlayback({ frame: ui.frame, miniTitle: ui.miniTitle, scrollMini, widgetId, onVideoChange: (id) => syncExternalVideo(id), signal: listeners.signal });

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

  const buildPayload = (/** @type {NormalizedUniversityVideo} */ video) => createEmbedPayload(video, {
    selectedLanguage,
    universityName,
    widgetId,
    playlistIds: buildYouTubePlaylistIds(activeVideos(), currentIndex),
  });

  const documentPip = createDocumentPipController({
    onOpenChange: (isOpen) => {
      scrollMini.setSuspended(isOpen);
      syncPipTriggerState({ ...ui, isOpen });
    },
    onVideoChange: (videoId) => syncExternalVideo(videoId),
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

  const syncPipUi = () => syncPipTriggerState({ ...ui, isOpen: documentPip.isOpen() });
  const persistSelection = () => writeUniversityVideoState(universityId, {
    language: userPickedLanguage ? selectedLanguage : "",
    category: selectedCategory,
    videoId: currentVideo()?.id || "",
  });

  syncExternalVideo = (videoId) => {
    const list = activeVideos();
    const matchIdx = list.findIndex((item) => item.id === videoId);
    if (matchIdx < 0 || matchIdx === currentIndex) return;
    currentIndex = matchIdx;
    ui.countEl.textContent = `${currentIndex + 1} / ${list.length}`;
    ui.miniTitle.textContent = displayVideoTitle(list[currentIndex], getCurrentLanguage(), selectedLanguage, universityName);
    updateVideoQueueActive(ui.queueBar, currentIndex);
    persistSelection();
  };

  function startPlayback() {
    const video = currentVideo();
    if (!video || disposed) return;
    const payload = buildPayload(video);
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
    updateVideoQueueActive(ui.queueBar, currentIndex);
    if (documentPip.isOpen()) {
      const video = currentVideo();
      if (video) documentPip.update(buildPayload(video));
      return;
    }
    if (playback.isMounted()) {
      startPlayback();
      return;
    }
    renderVideoFacade({ frame: ui.frame, video: currentVideo(), selectedLanguage, universityName, onPlay: startPlayback });
  }

  const renderCategoriesAndQueue = () => {
    selectedCategory = renderCategoryBar({
      categoryBar: ui.categoryBar,
      visible,
      langVideos: filterVideos(allVideos, { language: selectedLanguage }),
      selectedCategory,
    });
    syncStickyCategoryOffset(ui.card, ui.categoryBar);
    renderVideoQueue({ queueBar: ui.queueBar, visible, videos: activeVideos(), currentIndex, selectedLanguage, universityName });
  };

  const switchLanguage = (/** @type {string} */ nextLang, /** @type {boolean} */ explicit) => {
    if (!nextLang || nextLang === selectedLanguage) return;
    if (explicit) userPickedLanguage = true;
    selectedLanguage = nextLang;
    selectedCategory = "all";
    currentIndex = 0;
    documentPip.close({ resumeInline: false, silent: true });
    playback.stop();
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
        switchLanguage(nextLang, true);
        renderAll();
        persistSelection();
      },
    });
    renderCategoriesAndQueue();
    renderStageMedia();
    syncPipUi();
  }

  /** @param {number} index */
  function selectIndex(index) {
    const list = activeVideos();
    if (!list.length || index < 0 || index >= list.length || index === currentIndex) return false;
    currentIndex = index;
    renderStageMedia();
    persistSelection();
    ui.statusEl.textContent = tFormat(
      "university.video.position",
      { current: currentIndex + 1, total: list.length },
      `Video ${currentIndex + 1} of ${list.length}`,
    );
    return true;
  }

  /** @param {number} direction */
  function step(direction) {
    const list = activeVideos();
    return list.length > 1 ? selectIndex((currentIndex + direction + list.length) % list.length) : false;
  }

  bindGalleryControls({
    cover,
    ui,
    signal: listeners.signal,
    onStep: step,
    onSelectVideoIndex: selectIndex,
    onToggleDocumentPip: async () => {
      if (documentPip.isOpen()) {
        documentPip.close({ resumeInline: true });
        return;
      }
      const video = currentVideo();
      if (!video || disposed) return;
      playback.stop();
      const opened = await documentPip.open(buildPayload(video));
      if (!opened && !disposed) renderStageMedia();
    },
    onDockDocumentPip: () => documentPip.close({ resumeInline: true }),
    onCloseScrollMini: playback.pauseAndDismissMini,
    onSelectCategory: (nextCategory) => {
      if (nextCategory === selectedCategory) return;
      selectedCategory = nextCategory;
      currentIndex = 0;
      renderCategoriesAndQueue();
      renderStageMedia();
      persistSelection();
    },
    isPlaybackActive: () => playback.isMounted() || documentPip.isOpen(),
    onLanguageChanged: () => {
      if (disposed) return;
      if (!userPickedLanguage) switchLanguage(pickDefaultVideoLanguage(availableLanguages, getCurrentLanguage()) || "", false);
      renderAll();
    },
  });

  renderAll();

  return createGalleryHandle({
    cover, ui, scrollMini, documentPip, playback, listeners, step, renderCategoriesAndQueue,
    isDisposed: () => disposed,
    onVisibilityChange: (nextVisible) => { visible = nextVisible; },
    onDispose: () => { disposed = true; },
  });
}
