// @ts-check
/* cover-video.js - Lite YouTube cover gallery with per-language galleries, dynamic categories, and floating PiP */

import { heroIcon } from "../../icons.js";
import { getCurrentLanguage, t, tFormat } from "../../i18n.js";
import { escapeHtml, escapeHtmlAttr } from "../../utils.js";
import { initCustomSelect, setupSlidingIndicator } from "../../utils/selects.js";
import {
  buildYouTubeEmbedUrl,
  buildYouTubePosterUrl,
  buildYouTubeWatchUrl,
  filterVideos,
  formatVideoLanguageLabel,
  pickDefaultVideoLanguage,
  resolveAvailableCategories,
  resolveAvailableLanguages,
  resolveVideoTitle,
} from "./cover-video-data.js";
import { bindFloatingVideoPlayer } from "./cover-video-pip.js";

/** @typedef {import("./cover-video-data.js").NormalizedUniversityVideo} NormalizedUniversityVideo */

const YOUTUBE_EMBED_ORIGIN = "https://www.youtube-nocookie.com";
const VIDEO_LANG_SELECT_PREFIX = "coverVideoLangSelect";
let videoSelectCounter = 0;

/**
 * Formats a video category slug using i18n keys when present, falling back to a readable title.
 * @param {string} category
 * @returns {string}
 */
function formatCategoryLabel(category) {
  if (category === "all") return t("university.video.category_all", "All");
  const fallback = category
    .split("_")
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");
  return t(`university.video.category.${category}`, fallback);
}

/**
 * Sends a pause command to the active YouTube iframe without loading external scripts.
 * @param {HTMLIFrameElement | null} iframe
 */
function pauseYouTubeIframe(iframe) {
  try {
    iframe?.contentWindow?.postMessage(
      JSON.stringify({ event: "command", func: "pauseVideo", args: "" }),
      YOUTUBE_EMBED_ORIGIN,
    );
  } catch {
    // Cross-origin frame may not be ready yet; ignore safely.
  }
}

/**
 * Resolves the accessible title for a video entry with a university-name fallback.
 * @param {NormalizedUniversityVideo} video
 * @param {string} uiLang
 * @param {string} selectedLanguage
 * @param {string} universityName
 * @returns {string}
 */
function displayVideoTitle(video, uiLang, selectedLanguage, universityName) {
  return (
    resolveVideoTitle(video, uiLang, selectedLanguage)
    || tFormat("university.video.fallback_title", { name: universityName }, `${universityName} video`).trim()
  );
}

/**
 * Builds the `.d-cover-video` stage DOM inside the university cover.
 * @param {HTMLElement} cover
 */
function createVideoStage(cover) {
  const stage = document.createElement("div");
  stage.className = "d-cover-video";
  stage.hidden = true;
  stage.innerHTML = `
    <div class="d-cover-video-slot">
      <div class="d-cover-video-shell" data-pip-corner="bottom-right" data-pip-size="sm">
        <div class="d-cover-video-pip-bar">
          <span class="d-cover-video-pip-title"></span>
          <div class="d-cover-video-pip-actions">
            <button type="button" class="ui-btn ui-btn--icon d-cover-video-pip-btn" data-pip-action="prev" aria-label="${escapeHtmlAttr(t("university.video.previous", "Previous video"))}" title="${escapeHtmlAttr(t("university.video.previous", "Previous video"))}">
              ${heroIcon("chevron-left", "ui-icon ui-icon--16")}
            </button>
            <button type="button" class="ui-btn ui-btn--icon d-cover-video-pip-btn" data-pip-action="next" aria-label="${escapeHtmlAttr(t("university.video.next", "Next video"))}" title="${escapeHtmlAttr(t("university.video.next", "Next video"))}">
              ${heroIcon("chevron-right", "ui-icon ui-icon--16")}
            </button>
            <button type="button" class="ui-btn ui-btn--icon d-cover-video-pip-btn" data-pip-action="resize" aria-label="${escapeHtmlAttr(t("university.video.pip_resize", "Resize mini-player"))}" title="${escapeHtmlAttr(t("university.video.pip_resize", "Resize mini-player"))}">
              ${heroIcon("arrows-pointing-out", "ui-icon ui-icon--16")}
            </button>
            <button type="button" class="ui-btn ui-btn--icon d-cover-video-pip-btn" data-pip-action="return" aria-label="${escapeHtmlAttr(t("university.video.pip_return", "Back to video"))}" title="${escapeHtmlAttr(t("university.video.pip_return", "Back to video"))}">
              ${heroIcon("arrow-up", "ui-icon ui-icon--16")}
            </button>
            <button type="button" class="ui-btn ui-btn--icon d-cover-video-pip-btn" data-pip-action="close" aria-label="${escapeHtmlAttr(t("university.video.pip_close", "Close mini-player"))}" title="${escapeHtmlAttr(t("university.video.pip_close", "Close mini-player"))}">
              ${heroIcon("x-mark", "ui-icon ui-icon--16")}
            </button>
          </div>
        </div>
        <div class="d-cover-video-frame"></div>
      </div>
    </div>
    <div class="d-cover-video-lang"></div>
    <div class="d-gallery-navigation d-cover-video-nav" hidden>
      <button type="button" class="d-gallery-button d-gallery-button--previous" aria-label="${escapeHtmlAttr(t("university.video.previous", "Previous video"))}">
        ${heroIcon("chevron-left", "ui-icon ui-icon--20")}
      </button>
      <button type="button" class="d-gallery-button d-gallery-button--next" aria-label="${escapeHtmlAttr(t("university.video.next", "Next video"))}">
        ${heroIcon("chevron-right", "ui-icon ui-icon--20")}
      </button>
      <span class="d-gallery-count" aria-hidden="true"></span>
    </div>
    <span class="sr-only d-cover-video-status" role="status" aria-live="polite"></span>
  `;
  cover.append(stage);

  const categoryBar = document.createElement("div");
  categoryBar.className = "d-cover-video-categories";
  categoryBar.hidden = true;
  if (cover.parentElement) {
    cover.insertAdjacentElement("afterend", categoryBar);
  }

  const nav = /** @type {HTMLElement} */ (stage.querySelector(".d-cover-video-nav"));
  return {
    stage,
    categoryBar,
    slot: /** @type {HTMLElement} */ (stage.querySelector(".d-cover-video-slot")),
    shell: /** @type {HTMLElement} */ (stage.querySelector(".d-cover-video-shell")),
    pipBar: /** @type {HTMLElement} */ (stage.querySelector(".d-cover-video-pip-bar")),
    pipTitle: /** @type {HTMLElement} */ (stage.querySelector(".d-cover-video-pip-title")),
    pipPrevBtn: /** @type {HTMLButtonElement} */ (stage.querySelector('[data-pip-action="prev"]')),
    pipNextBtn: /** @type {HTMLButtonElement} */ (stage.querySelector('[data-pip-action="next"]')),
    pipResizeBtn: /** @type {HTMLButtonElement} */ (stage.querySelector('[data-pip-action="resize"]')),
    pipReturnBtn: /** @type {HTMLButtonElement} */ (stage.querySelector('[data-pip-action="return"]')),
    pipCloseBtn: /** @type {HTMLButtonElement} */ (stage.querySelector('[data-pip-action="close"]')),
    frame: /** @type {HTMLElement} */ (stage.querySelector(".d-cover-video-frame")),
    langHost: /** @type {HTMLElement} */ (stage.querySelector(".d-cover-video-lang")),
    nav,
    prevBtn: /** @type {HTMLButtonElement} */ (nav.querySelector(".d-gallery-button--previous")),
    nextBtn: /** @type {HTMLButtonElement} */ (nav.querySelector(".d-gallery-button--next")),
    countEl: /** @type {HTMLElement} */ (nav.querySelector(".d-gallery-count")),
    statusEl: /** @type {HTMLElement} */ (stage.querySelector(".d-cover-video-status")),
  };
}

/**
 * Renders the language selector dropdown (shared `.ui-select` primitive) or single-language badge.
 * @param {{
 *   langHost: HTMLElement,
 *   selectId: string,
 *   availableLanguages: string[],
 *   allVideos: NormalizedUniversityVideo[],
 *   selectedLanguage: string,
 *   onSelectLanguage: (lang: string) => void,
 * }} options
 */
function renderLanguageControl({ langHost, selectId, availableLanguages, allVideos, selectedLanguage, onSelectLanguage }) {
  const uiLang = getCurrentLanguage();
  if (availableLanguages.length <= 1) {
    const onlyLang = availableLanguages[0] || "";
    const label = formatVideoLanguageLabel(onlyLang, uiLang);
    langHost.innerHTML = label
      ? `<span class="d-cover-video-lang-badge">${heroIcon("globe-alt", "ui-icon ui-icon--16")}<span>${escapeHtml(label)}</span></span>`
      : "";
    return;
  }

  const selectAria = t("university.video.language_label", "Video language");
  const optionsHtml = availableLanguages
    .map((code) => {
      const count = filterVideos(allVideos, { language: code }).length;
      const label = `${formatVideoLanguageLabel(code, uiLang)} (${count})`;
      const selectedAttr = code === selectedLanguage ? " selected" : "";
      return `<option value="${escapeHtmlAttr(code)}"${selectedAttr}>${escapeHtml(label)}</option>`;
    })
    .join("");

  langHost.innerHTML = `<select id="${escapeHtmlAttr(selectId)}" class="ui-select ui-select--sm d-cover-video-lang-select" aria-label="${escapeHtmlAttr(selectAria)}">${optionsHtml}</select>`;
  const selectEl = /** @type {HTMLSelectElement | null} */ (langHost.querySelector(`#${selectId}`));
  if (!selectEl) return;
  initCustomSelect(selectId);
  selectEl.addEventListener("change", () => {
    if (selectEl.value) onSelectLanguage(selectEl.value);
  });
}

/**
 * Renders the optional category tabs bar directly below the cover when >= 2 categories exist.
 * @param {{
 *   categoryBar: HTMLElement,
 *   visible: boolean,
 *   langVideos: NormalizedUniversityVideo[],
 *   selectedCategory: string,
 * }} options
 * @returns {string} Resolved active category slug (`"all"` when hidden or reset).
 */
function renderCategoryBar({ categoryBar, visible, langVideos, selectedCategory }) {
  const categories = resolveAvailableCategories(langVideos);
  if (!visible || !categories.length) {
    categoryBar.hidden = true;
    categoryBar.innerHTML = "";
    return "all";
  }

  const activeCategory = selectedCategory !== "all" && categories.includes(selectedCategory)
    ? selectedCategory
    : "all";
  const tabs = [
    { slug: "all", count: langVideos.length },
    ...categories.map((slug) => ({
      slug,
      count: langVideos.filter((video) => video.category === slug).length,
    })),
  ];

  const tabsAria = t("university.video.categories_aria", "Video categories");
  categoryBar.innerHTML = `<div class="ui-tabs ui-tabs--sm d-cover-video-tabs" role="tablist" aria-label="${escapeHtmlAttr(tabsAria)}">
    ${tabs
      .map((tab) => {
        const active = tab.slug === activeCategory;
        return `<button type="button" class="ui-tabs__tab${active ? " active" : ""}" role="tab" aria-selected="${active ? "true" : "false"}" data-video-category="${escapeHtmlAttr(tab.slug)}">
          <span>${escapeHtml(formatCategoryLabel(tab.slug))}</span>
          <span class="d-cover-video-tab-count">${tab.count}</span>
        </button>`;
      })
      .join("")}
  </div>`;
  categoryBar.hidden = false;
  const tabsEl = /** @type {HTMLElement | null} */ (categoryBar.querySelector(".d-cover-video-tabs"));
  if (tabsEl) setupSlidingIndicator(tabsEl, ".ui-tabs__tab", "active");
  return activeCategory;
}

/**
 * Renders the lite-youtube poster facade inside `.d-cover-video-frame` before playback starts.
 * @param {{
 *   frame: HTMLElement,
 *   pipTitle: HTMLElement,
 *   video: NormalizedUniversityVideo | null,
 *   selectedLanguage: string,
 *   universityName: string,
 *   onPlay: () => void,
 * }} options
 */
function renderVideoFacade({ frame, pipTitle, video, selectedLanguage, universityName, onPlay }) {
  if (!video) {
    frame.innerHTML = "";
    return;
  }
  const uiLang = getCurrentLanguage();
  const title = displayVideoTitle(video, uiLang, selectedLanguage, universityName);
  const playLabel = tFormat("university.video.play_aria", { title }, `Play video: ${title}`);
  const watchUrl = buildYouTubeWatchUrl(video.id);
  const openYouTubeLabel = t("university.video.open_youtube", "Watch on YouTube");
  const multiAudioBadge = video.languages.length > 1
    ? `<span class="d-cover-video-meta-badge">${escapeHtml(t("university.video.multi_audio", "Multi-language audio"))}</span>`
    : "";
  const categoryBadge = video.category
    ? `<span class="d-cover-video-meta-badge">${escapeHtml(formatCategoryLabel(video.category))}</span>`
    : "";
  const channelHtml = video.channel
    ? `<span class="d-cover-video-channel">${escapeHtml(video.channel)}</span>`
    : "";

  pipTitle.textContent = title;
  frame.innerHTML = `
    <button type="button" class="ui-btn d-cover-video-facade" aria-label="${escapeHtmlAttr(playLabel)}">
      <img class="d-cover-video-poster" src="${escapeHtmlAttr(buildYouTubePosterUrl(video.id, { highRes: true }))}" alt="" decoding="async" />
      <span class="d-cover-video-play" aria-hidden="true">${heroIcon("play", "ui-icon ui-icon--24")}</span>
      <span class="d-cover-video-caption">
        <span class="d-cover-video-badges">${categoryBadge}${multiAudioBadge}</span>
        <span class="d-cover-video-title">${escapeHtml(title)}</span>
        ${channelHtml}
      </span>
    </button>
    <a class="d-cover-video-external" href="${escapeHtmlAttr(watchUrl)}" target="_blank" rel="noopener noreferrer" title="${escapeHtmlAttr(openYouTubeLabel)}" aria-label="${escapeHtmlAttr(openYouTubeLabel)}">
      ${heroIcon("arrow-top-right-on-square", "ui-icon ui-icon--16")}
      <span class="d-cover-video-external-label">${escapeHtml(openYouTubeLabel)}</span>
    </a>
  `;

  const poster = /** @type {HTMLImageElement | null} */ (frame.querySelector(".d-cover-video-poster"));
  const fallbackPoster = buildYouTubePosterUrl(video.id, { highRes: false });
  if (poster) {
    poster.addEventListener("load", () => {
      // YouTube returns a 120x90 grey placeholder when maxresdefault does not exist.
      if (poster.naturalWidth <= 120 && poster.src !== fallbackPoster) {
        poster.src = fallbackPoster;
      }
    });
    poster.addEventListener("error", () => {
      if (poster.src !== fallbackPoster) poster.src = fallbackPoster;
    });
  }
  frame.querySelector(".d-cover-video-facade")?.addEventListener("click", onPlay);
}

/**
 * Binds horizontal touch swipes on the inactive video facade to step through videos.
 * @param {HTMLElement} frame
 * @param {() => boolean} isPlaying
 * @param {(direction: number) => boolean} onStep
 * @param {AbortSignal} signal
 */
function bindFacadeSwipe(frame, isPlaying, onStep, signal) {
  /** @type {{ id: number, x: number, y: number } | null} */
  let swipe = null;
  frame.addEventListener("pointerdown", (event) => {
    if (isPlaying() || event.pointerType !== "touch" || !event.isPrimary) return;
    swipe = { id: event.pointerId, x: event.clientX, y: event.clientY };
  }, { signal });
  frame.addEventListener("pointerup", (event) => {
    if (!swipe || event.pointerId !== swipe.id) return;
    const dx = event.clientX - swipe.x;
    const dy = event.clientY - swipe.y;
    swipe = null;
    if (Math.abs(dx) >= 40 && Math.abs(dx) > Math.abs(dy)) {
      onStep(dx < 0 ? 1 : -1);
    }
  }, { signal });
  frame.addEventListener("pointercancel", () => {
    swipe = null;
  }, { signal });
}

/**
 * Mounts the university cover video gallery inside `.d-cover` (and optional category tabs in `.d-gallery`).
 * @param {HTMLElement} cover
 * @param {{
 *   videos: NormalizedUniversityVideo[],
 *   universityName?: string,
 * }} options
 */
export function mountCoverVideo(cover, { videos, universityName = "" }) {
  const allVideos = Array.isArray(videos) ? videos : [];
  const availableLanguages = resolveAvailableLanguages(allVideos);
  const listeners = new AbortController();
  const selectId = `${VIDEO_LANG_SELECT_PREFIX}-${++videoSelectCounter}`;
  const ui = createVideoStage(cover);
  const pip = bindFloatingVideoPlayer({ slot: ui.slot, shell: ui.shell, dragHandle: ui.pipBar });

  let visible = false;
  let disposed = false;
  let playing = false;
  let userPickedLanguage = false;
  let selectedLanguage = pickDefaultVideoLanguage(availableLanguages, getCurrentLanguage()) || "";
  let selectedCategory = "all";
  let currentIndex = 0;
  /** @type {HTMLIFrameElement | null} */
  let activeIframe = null;

  const activeVideos = () => filterVideos(allVideos, { language: selectedLanguage, category: selectedCategory });

  function currentVideo() {
    const list = activeVideos();
    if (!list.length) return null;
    if (currentIndex >= list.length || currentIndex < 0) currentIndex = 0;
    return list[currentIndex];
  }

  function syncResizeIcon() {
    const isLarge = pip.getSize() === "md";
    ui.pipResizeBtn.innerHTML = isLarge
      ? heroIcon("arrows-pointing-in", "ui-icon ui-icon--16")
      : heroIcon("arrows-pointing-out", "ui-icon ui-icon--16");
  }

  function stopPlayback() {
    if (activeIframe) {
      pauseYouTubeIframe(activeIframe);
      activeIframe = null;
    }
    playing = false;
    pip.disarm();
  }

  function startPlayback() {
    const video = currentVideo();
    if (!video || disposed) return;
    const uiLang = getCurrentLanguage();
    const title = displayVideoTitle(video, uiLang, selectedLanguage, universityName);
    const iframe = document.createElement("iframe");
    iframe.className = "d-cover-video-iframe";
    iframe.src = buildYouTubeEmbedUrl(video.id, {
      uiLang,
      videoLanguages: video.languages,
      origin: typeof window !== "undefined" ? window.location.origin : "",
    });
    iframe.title = title;
    iframe.allow = "accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share";
    iframe.referrerPolicy = "strict-origin-when-cross-origin";
    iframe.allowFullscreen = true;
    ui.frame.innerHTML = "";
    ui.frame.append(iframe);
    activeIframe = iframe;
    playing = true;
    ui.pipTitle.textContent = title;
    syncResizeIcon();
    pip.arm();
  }

  function renderStageMedia() {
    const list = activeVideos();
    const hasMultiple = list.length > 1;
    ui.nav.hidden = !hasMultiple;
    ui.pipPrevBtn.hidden = !hasMultiple;
    ui.pipNextBtn.hidden = !hasMultiple;
    ui.countEl.textContent = list.length ? `${currentIndex + 1} / ${list.length}` : "";
    if (playing) {
      startPlayback();
      return;
    }
    renderVideoFacade({
      frame: ui.frame,
      pipTitle: ui.pipTitle,
      video: currentVideo(),
      selectedLanguage,
      universityName,
      onPlay: startPlayback,
    });
  }

  function renderCategories() {
    selectedCategory = renderCategoryBar({
      categoryBar: ui.categoryBar,
      visible,
      langVideos: filterVideos(allVideos, { language: selectedLanguage }),
      selectedCategory,
    });
  }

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
        stopPlayback();
        renderAll();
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
    ui.statusEl.textContent = tFormat(
      "university.video.position",
      { current: currentIndex + 1, total: list.length },
      `Video ${currentIndex + 1} of ${list.length}`,
    );
    return true;
  }

  ui.prevBtn.addEventListener("click", () => step(-1), { signal: listeners.signal });
  ui.nextBtn.addEventListener("click", () => step(1), { signal: listeners.signal });
  ui.pipPrevBtn.addEventListener("click", () => step(-1), { signal: listeners.signal });
  ui.pipNextBtn.addEventListener("click", () => step(1), { signal: listeners.signal });
  ui.pipResizeBtn.addEventListener("click", () => {
    pip.toggleSize();
    syncResizeIcon();
  }, { signal: listeners.signal });
  ui.pipReturnBtn.addEventListener("click", () => {
    const behavior = window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches ? "auto" : "smooth";
    cover.scrollIntoView({ behavior, block: "start" });
  }, { signal: listeners.signal });
  ui.pipCloseBtn.addEventListener("click", () => {
    pauseYouTubeIframe(activeIframe);
    pip.dismiss();
    activeIframe = null;
    playing = false;
    renderStageMedia();
  }, { signal: listeners.signal });

  ui.categoryBar.addEventListener("click", (event) => {
    const tab = event.target instanceof Element ? event.target.closest("[data-video-category]") : null;
    if (!(tab instanceof HTMLElement)) return;
    const nextCategory = tab.dataset.videoCategory || "all";
    if (nextCategory === selectedCategory) return;
    selectedCategory = nextCategory;
    currentIndex = 0;
    stopPlayback();
    renderCategories();
    renderStageMedia();
  }, { signal: listeners.signal });

  bindFacadeSwipe(ui.frame, () => playing, step, listeners.signal);

  window.addEventListener("languageChanged", () => {
    if (disposed) return;
    if (!userPickedLanguage) {
      const nextDefault = pickDefaultVideoLanguage(availableLanguages, getCurrentLanguage());
      if (nextDefault && nextDefault !== selectedLanguage) {
        selectedLanguage = nextDefault;
        selectedCategory = "all";
        currentIndex = 0;
        stopPlayback();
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
      pip.setVisible(true);
    },
    hide() {
      if (disposed) return;
      visible = false;
      stopPlayback();
      pip.setVisible(false);
      ui.stage.hidden = true;
      ui.categoryBar.hidden = true;
      cover.classList.remove("is-cover-video");
    },
    step,
    dispose() {
      disposed = true;
      visible = false;
      stopPlayback();
      pip.dispose();
      listeners.abort();
      cover.classList.remove("is-cover-video");
      ui.stage.remove();
      ui.categoryBar.remove();
    },
  };
}
