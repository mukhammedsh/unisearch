// @ts-check
/* cover-video.js - Controller for university cover YouTube gallery, state memory, scroll mini-player, and Document PiP */

import { prefersReducedMotion } from "../../utils/runtime.js";
import { getCurrentLanguage, tFormat } from "../../i18n.js";
import {
  buildYouTubeEmbedUrl,
  buildYouTubePlaylistIds,
  filterVideos,
  pickDefaultVideoLanguage,
  resolveAvailableCategories,
  resolveAvailableLanguages,
  uiLangToIso,
} from "./cover-video-data.js";
import {
  bindYouTubeMessageBridge,
  buildDocumentPipUrl,
  createDocumentPipController,
  createScrollMiniPlayer,
  isDocumentPipSupported,
  requestYouTubeListening,
  sendYouTubeCommand,
} from "./cover-video-pip.js";
import {
  clearVideoProgress,
  readUniversityVideoState,
  readVideoProgress,
  recordScopedVideoSelection,
  resolveRememberedVideoIndex,
  writeUniversityVideoState,
  writeVideoProgress,
} from "./cover-video-storage.js";
import {
  bindFacadeSwipe,
  createVideoStage,
  displayVideoTitle,
  disposeQueueControls,
  ensureYouTubePreconnect,
  renderCategoryBar,
  renderLanguageControl,
  renderVideoFacade,
  renderVideoQueue,
  syncPipTriggerState,
  updateVideoQueueActive,
} from "./cover-video-view.js";

/** @typedef {import("./cover-video-data.js").NormalizedUniversityVideo} NormalizedUniversityVideo */

const VIDEO_LANG_SELECT_PREFIX = "coverVideoLangSelect";
const TIMECODE_SAVE_INTERVAL_MS = 2000;
let videoSelectCounter = 0;

/**
 * Computes a stable key representing iframe locale + caption preferences so seamless `postMessage`
 * switching only runs when the embed player settings remain identical.
 * @param {string} uiLang
 * @param {string[]} videoLanguages
 * @returns {string}
 */
function buildEmbedLangKey(uiLang, videoLanguages) {
  const uiIso = uiLangToIso(uiLang);
  const needsCaptions = Array.isArray(videoLanguages) && videoLanguages.length > 0 && !videoLanguages.includes(uiIso);
  return `${uiIso}|${needsCaptions ? "cc" : "nocc"}`;
}

/**
 * Encapsulates inline YouTube iframe lifecycle, seamless `postMessage` switching,
 * pause-aware scroll mini-player arming, and throttled timecode persistence.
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
  let ytReady = false;
  let activeVideoId = "";
  let activeLangKey = "";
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
    onReady: () => {
      ytReady = true;
    },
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
      if (playerState === 1 || playerState === 3) {
        scrollMini.setPaused(false);
      } else if (playerState === 0) {
        if (activeVideoId) clearVideoProgress(activeVideoId);
        lastKnownTime = 0;
        scrollMini.setPaused(true);
      } else if (playerState === 2) {
        flushTimecode();
        scrollMini.setPaused(true);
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
      scrollMini.setPaused(true);
      scrollMini.dismiss();
    },
    /**
     * @param {NormalizedUniversityVideo} video
     * @param {{ src: string, title: string, start: number, playlistIds: string[], langKey: string }} payload
     */
    start(video, { src, title, start, playlistIds, langKey }) {
      clearListeningRetry();
      flushTimecode();

      // Switch natively over postMessage when the YouTube player is already live with the same locale/caption config.
      if (mounted && activeIframe && ytReady && activeLangKey === langKey) {
        const sent = playlistIds.length
          ? sendYouTubeCommand(activeIframe, "loadPlaylist", [[video.id, ...playlistIds], 0, start])
          : sendYouTubeCommand(activeIframe, "loadVideoById", [{ videoId: video.id, startSeconds: start }]);
        if (sent) {
          activeIframe.title = title;
          activeVideoId = video.id;
          lastKnownTime = start;
          miniTitle.textContent = title;
          scrollMini.setPaused(false);
          scrollMini.arm();
          return;
        }
      }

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
      ytReady = false;
      activeVideoId = video.id;
      activeLangKey = langKey;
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
      ytReady = false;
      mounted = false;
      activeVideoId = "";
      activeLangKey = "";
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
  const langVideos = filterVideos(allVideos, { language: selectedLanguage });
  const availableCategories = resolveAvailableCategories(langVideos);
  const selectedCategory = saved.category && availableCategories.includes(saved.category) ? saved.category : "all";
  const videosByScope = saved.videosByScope;
  const activeList = filterVideos(langVideos, { category: selectedCategory });
  const currentIndex = resolveRememberedVideoIndex(activeList, {
    preferredVideoId: saved.videoId,
    videosByScope,
    language: selectedLanguage,
    category: selectedCategory,
  });
  return { userPickedLanguage, selectedLanguage, selectedCategory, currentIndex, videosByScope };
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
  const langKey = buildEmbedLangKey(uiLang, video.languages);
  return {
    videoId: video.id,
    langKey,
    playlistIds,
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
 * Wires stage navigation, scroll mini-player buttons, Document PiP trigger, category filters, and preview queue.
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
    const behavior = prefersReducedMotion() ? "auto" : "smooth";
    cover.scrollIntoView({ behavior, block: "start" });
  }, { signal });
  ui.miniCloseBtn.addEventListener("click", onCloseScrollMini, { signal });
  ui.frame.addEventListener("pointerenter", ensureYouTubePreconnect, { once: true, passive: true, signal });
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
      ensureYouTubePreconnect();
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
      disposeQueueControls(ui.queueBar);
      ui.stage.hidden = true;
      ui.categoryBar.hidden = true;
      ui.queueBar.hidden = true;
      cover.classList.remove("is-cover-video");
    },
    step,
    dispose() {
      onDispose();
      onVisibilityChange(false);
      documentPip.dispose();
      playback.stop();
      scrollMini.dispose();
      disposeQueueControls(ui.queueBar);
      listeners.abort();
      cover.classList.remove("is-cover-video");
      ui.stage.remove();
      ui.categoryBar.remove();
      ui.queueBar.remove();
    },
  };
}

/**
 * Wires the Document PiP controller to inline playback, scroll mini-player suspension, and active video sync.
 * @param {{
 *   ui: ReturnType<typeof createVideoStage>,
 *   scrollMini: ReturnType<typeof createScrollMiniPlayer>,
 *   playback: ReturnType<typeof createInlinePlayback>,
 *   getCurrentVideo: () => NormalizedUniversityVideo | null,
 *   onExternalVideo: (videoId: string) => void,
 *   onResumeInline: () => void,
 *   onRenderStage: () => void,
 *   isVisibleAndAlive: () => boolean,
 * }} options
 */
function createDocumentPipBridge({
  ui,
  scrollMini,
  playback,
  getCurrentVideo,
  onExternalVideo,
  onResumeInline,
  onRenderStage,
  isVisibleAndAlive,
}) {
  return createDocumentPipController({
    onOpenChange: (isOpen) => {
      scrollMini.setSuspended(isOpen);
      syncPipTriggerState({ ...ui, isOpen });
    },
    onVideoChange: onExternalVideo,
    onTimeUpdate: (seconds) => {
      const video = getCurrentVideo();
      if (video) playback.recordExternalTime(video.id, seconds);
    },
    onEnded: () => {
      const video = getCurrentVideo();
      if (video) playback.clearProgress(video.id);
    },
    onClose: ({ resumeInline }) => {
      playback.flushTimecode();
      if (!isVisibleAndAlive()) return;
      if (resumeInline) onResumeInline();
      else onRenderStage();
    },
  });
}

/**
 * Resolves the category and video index after switching video languages, keeping the current category
 * and restoring either a matching multi-audio video or the last video chosen for the target scope.
 * @param {NormalizedUniversityVideo[]} allVideos
 * @param {string} nextLang
 * @param {string} currentCategory
 * @param {string} currentVideoId
 * @param {Record<string, string>} videosByScope
 * @returns {{ category: string, index: number }}
 */
function resolveLanguageSwitchState(allVideos, nextLang, currentCategory, currentVideoId, videosByScope) {
  const nextLangVideos = filterVideos(allVideos, { language: nextLang });
  const nextCategories = resolveAvailableCategories(nextLangVideos);
  const category = currentCategory !== "all" && nextCategories.includes(currentCategory)
    ? currentCategory
    : "all";
  const nextActive = filterVideos(nextLangVideos, { category });
  const index = resolveRememberedVideoIndex(nextActive, {
    preferredVideoId: currentVideoId,
    videosByScope,
    language: nextLang,
    category,
  });
  return { category, index };
}

/**
 * Mounts the university cover video gallery inside `.d-cover` (with category filters and preview queue in `.d-card`).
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
  const playback = createInlinePlayback({
    frame: ui.frame,
    miniTitle: ui.miniTitle,
    scrollMini,
    widgetId,
    onVideoChange: (id) => syncExternalVideo(id),
    signal: listeners.signal,
  });

  const initial = resolveInitialGalleryState(universityId, allVideos, availableLanguages);
  let visible = false;
  let disposed = false;
  let { userPickedLanguage, selectedLanguage, selectedCategory, currentIndex, videosByScope } = initial;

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

  const documentPip = createDocumentPipBridge({
    ui,
    scrollMini,
    playback,
    getCurrentVideo: currentVideo,
    onExternalVideo: (videoId) => syncExternalVideo(videoId),
    onResumeInline: () => startPlayback(),
    onRenderStage: () => renderStageMedia(),
    isVisibleAndAlive: () => !disposed && visible,
  });

  const syncPipUi = () => syncPipTriggerState({ ...ui, isOpen: documentPip.isOpen() });
  const rememberCurrentVideo = () => {
    const activeId = currentVideo()?.id || "";
    if (selectedLanguage && activeId) videosByScope = recordScopedVideoSelection(videosByScope, selectedLanguage, selectedCategory, activeId);
    return activeId;
  };
  const persistSelection = () => writeUniversityVideoState(universityId, {
    language: userPickedLanguage ? selectedLanguage : "",
    category: selectedCategory,
    videoId: rememberCurrentVideo(),
    videosByScope,
  });

  syncExternalVideo = (videoId) => {
    const list = activeVideos();
    const matchIdx = list.findIndex((item) => item.id === videoId);
    if (matchIdx < 0 || matchIdx === currentIndex) return;
    currentIndex = matchIdx;
    const video = list[currentIndex];
    ui.countEl.textContent = `${currentIndex + 1} / ${list.length}`;
    ui.miniTitle.textContent = displayVideoTitle(video, getCurrentLanguage(), selectedLanguage, universityName);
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
    const video = currentVideo();
    ui.nav.hidden = list.length <= 1;
    ui.countEl.textContent = list.length ? `${currentIndex + 1} / ${list.length}` : "";
    updateVideoQueueActive(ui.queueBar, currentIndex);
    if (documentPip.isOpen()) {
      if (video) documentPip.update(buildPayload(video));
      return;
    }
    if (playback.isMounted()) {
      startPlayback();
      return;
    }
    renderVideoFacade({ frame: ui.frame, video, selectedLanguage, universityName, onPlay: startPlayback });
  }

  const renderCategoriesAndQueue = () => {
    selectedCategory = renderCategoryBar({
      categoryBar: ui.categoryBar, visible,
      langVideos: filterVideos(allVideos, { language: selectedLanguage }), selectedCategory,
    });
    renderVideoQueue({
      queueBar: ui.queueBar, visible, videos: activeVideos(),
      currentIndex, selectedLanguage, selectedCategory, universityName,
    });
  };

  const switchLanguage = (/** @type {string} */ nextLang, /** @type {boolean} */ explicit) => {
    if (!nextLang || nextLang === selectedLanguage) return;
    const prevVideoId = rememberCurrentVideo();
    if (explicit) userPickedLanguage = true;
    const next = resolveLanguageSwitchState(allVideos, nextLang, selectedCategory, prevVideoId, videosByScope);
    selectedLanguage = nextLang;
    selectedCategory = next.category;
    currentIndex = next.index;
    documentPip.close({ resumeInline: false, silent: true });
    playback.stop();
  };

  function renderAll() {
    renderLanguageControl({
      langHost: ui.langHost, selectId, availableLanguages, allVideos, selectedLanguage,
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
    cover, ui, signal: listeners.signal, onStep: step, onSelectVideoIndex: selectIndex,
    onToggleDocumentPip: async () => {
      if (documentPip.isOpen()) { documentPip.close({ resumeInline: true }); return; }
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
      rememberCurrentVideo();
      selectedCategory = nextCategory;
      currentIndex = resolveRememberedVideoIndex(activeVideos(), {
        videosByScope, language: selectedLanguage, category: selectedCategory,
      });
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
