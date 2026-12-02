// @ts-check
/* cover-video-view.js - DOM builders and rendering helpers for the university cover video gallery */

import { heroIcon } from "../../icons.js";
import { getCurrentLanguage, t, tFormat } from "../../i18n.js";
import { escapeHtml, escapeHtmlAttr, getFlagImg } from "../../utils.js";
import { initCustomSelect, setupSlidingIndicator } from "../../utils/selects.js";
import {
  buildYouTubePosterUrl,
  buildYouTubeWatchUrl,
  filterVideos,
  formatVideoLanguageLabel,
  resolveAvailableCategories,
  resolveVideoTitle,
} from "./cover-video-data.js";
import { formatTimecode, readVideoProgress } from "./cover-video-storage.js";

/** @typedef {import("./cover-video-data.js").NormalizedUniversityVideo} NormalizedUniversityVideo */

/** @type {Record<string, string>} */
const SHORT_LANG_LABELS = { en: "EN", ru: "RU", kk: "KZ" };

/** @type {Record<string, string>} */
const CATEGORY_ICON_MAP = {
  all: "squares-2x2",
  overview: "building-library",
  campus: "building-office-2",
  student_life: "users",
  lectures: "academic-cap",
  admissions: "clipboard-document-list",
};

const QUEUE_SCROLL_EDGE_TOLERANCE = 2;
const YOUTUBE_PRECONNECT_ORIGINS = [
  "https://www.youtube-nocookie.com",
  "https://i.ytimg.com",
];

let preconnectInjected = false;

/**
 * Returns the Heroicon name representing a video category slug.
 * @param {string} category
 * @returns {string}
 */
export function categoryIconName(category) {
  const key = String(category || "").trim().toLowerCase();
  return CATEGORY_ICON_MAP[key] || "video-camera";
}

/**
 * Injects native `<link rel="preconnect">` hints for YouTube embeds/posters once per document
 * to shave TLS handshake latency on Play without loading external scripts upfront.
 */
export function ensureYouTubePreconnect() {
  if (preconnectInjected || typeof document === "undefined" || !document.head) return;
  preconnectInjected = true;
  for (const origin of YOUTUBE_PRECONNECT_ORIGINS) {
    if (document.head.querySelector(`link[rel="preconnect"][href="${origin}"]`)) continue;
    const link = document.createElement("link");
    link.rel = "preconnect";
    link.href = origin;
    link.crossOrigin = "anonymous";
    document.head.append(link);
  }
}

/**
 * Resolves smooth vs instant scrolling respecting `prefers-reduced-motion`.
 * @returns {ScrollBehavior}
 */
function preferredScrollBehavior() {
  return typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches
    ? "auto"
    : "smooth";
}

/**
 * Scrolls an item horizontally into view inside its scroll container without scrolling the page.
 * @param {HTMLElement | null} scroller
 * @param {HTMLElement | null} item
 */
function scrollChildHorizontallyIntoView(scroller, item) {
  if (!scroller || !item || typeof scroller.scrollTo !== "function") return;
  if (scroller.scrollWidth <= scroller.clientWidth + QUEUE_SCROLL_EDGE_TOLERANCE) return;
  const targetLeft = Math.max(0, item.offsetLeft - (scroller.clientWidth - item.offsetWidth) / 2);
  scroller.scrollTo({ left: targetLeft, behavior: preferredScrollBehavior() });
}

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
 * Resolves the accessible title for a video entry with a university-name fallback.
 * @param {NormalizedUniversityVideo} video
 * @param {string} uiLang
 * @param {string} selectedLanguage
 * @param {string} universityName
 * @returns {string}
 */
export function displayVideoTitle(video, uiLang, selectedLanguage, universityName) {
  return (
    resolveVideoTitle(video, uiLang, selectedLanguage)
    || tFormat("university.video.fallback_title", { name: universityName }, `${universityName} video`).trim()
  );
}

/**
 * Builds the `.d-cover-video` stage DOM inside the university cover and the category/queue strips in `.d-card`.
 * @param {HTMLElement} cover
 * @param {{ pipSupported?: boolean }} [options]
 */
export function createVideoStage(cover, { pipSupported = false } = {}) {
  const stage = document.createElement("div");
  stage.className = "d-cover-video";
  stage.hidden = true;
  const pipTriggerHidden = pipSupported ? "" : " hidden";
  const openYouTubeLabel = t("university.video.open_youtube", "Watch on YouTube");
  stage.innerHTML = `
    <div class="d-cover-video-slot">
      <div class="d-cover-video-pip-placeholder" aria-hidden="true">
        ${heroIcon("window", "ui-icon ui-icon--24")}
        <span class="d-cover-video-pip-placeholder-text">${escapeHtml(t("university.video.pip_active_notice", "Playing in mini-player"))}</span>
        <button type="button" class="ui-btn ui-btn--sm d-cover-video-pip-dock-btn" data-pip-action="dock">${escapeHtml(t("university.video.pip_dock", "Return here"))}</button>
      </div>
      <div class="d-cover-video-shell">
        <div class="d-cover-video-mini-bar">
          <span class="d-cover-video-mini-title"></span>
          <div class="d-cover-video-mini-actions">
            <button type="button" class="ui-btn ui-btn--icon d-cover-video-mini-btn" data-pip-action="popout"${pipTriggerHidden} aria-label="${escapeHtmlAttr(t("university.video.pip_open", "Mini-player"))}" title="${escapeHtmlAttr(t("university.video.pip_open", "Mini-player"))}">
              ${heroIcon("window", "ui-icon ui-icon--16")}
            </button>
            <button type="button" class="ui-btn ui-btn--icon d-cover-video-mini-btn" data-pip-action="return" aria-label="${escapeHtmlAttr(t("university.video.pip_return", "Back to video"))}" title="${escapeHtmlAttr(t("university.video.pip_return", "Back to video"))}">
              ${heroIcon("arrow-up", "ui-icon ui-icon--16")}
            </button>
            <button type="button" class="ui-btn ui-btn--icon d-cover-video-mini-btn" data-pip-action="close" aria-label="${escapeHtmlAttr(t("university.video.pip_close", "Close mini-player"))}" title="${escapeHtmlAttr(t("university.video.pip_close", "Close mini-player"))}">
              ${heroIcon("x-mark", "ui-icon ui-icon--16")}
            </button>
          </div>
        </div>
        <div class="d-cover-video-frame"></div>
      </div>
    </div>
    <div class="d-cover-video-top-controls">
      <a class="ui-btn ui-btn--sm d-cover-video-external" href="#" target="_blank" rel="noopener noreferrer" hidden title="${escapeHtmlAttr(openYouTubeLabel)}" aria-label="${escapeHtmlAttr(openYouTubeLabel)}">
        ${heroIcon("arrow-top-right-on-square", "ui-icon ui-icon--16")}
        <span class="d-cover-video-external-label">${escapeHtml(openYouTubeLabel)}</span>
      </a>
      <button type="button" class="ui-btn ui-btn--sm ui-btn--icon d-cover-video-pip-trigger" data-pip-action="toggle-pip"${pipTriggerHidden} aria-pressed="false" aria-label="${escapeHtmlAttr(t("university.video.pip_open", "Mini-player"))}" title="${escapeHtmlAttr(t("university.video.pip_open", "Mini-player"))}">
        ${heroIcon("window", "ui-icon ui-icon--16")}
      </button>
      <div class="d-cover-video-lang"></div>
    </div>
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

  // Mount directly inside `.d-card` after `.d-gallery` so categories and queue stay paired with the video stage.
  const categoryBar = document.createElement("div");
  categoryBar.className = "d-cover-video-categories";
  categoryBar.hidden = true;
  const queueBar = document.createElement("div");
  queueBar.className = "d-cover-video-queue";
  queueBar.hidden = true;
  const stickyAnchor = cover.closest(".d-gallery") || cover;
  if (stickyAnchor.parentElement) {
    stickyAnchor.insertAdjacentElement("afterend", categoryBar);
    categoryBar.insertAdjacentElement("afterend", queueBar);
  }

  const nav = /** @type {HTMLElement} */ (stage.querySelector(".d-cover-video-nav"));
  return {
    stage,
    categoryBar,
    queueBar,
    card: /** @type {HTMLElement | null} */ (cover.closest(".d-card")),
    slot: /** @type {HTMLElement} */ (stage.querySelector(".d-cover-video-slot")),
    shell: /** @type {HTMLElement} */ (stage.querySelector(".d-cover-video-shell")),
    miniTitle: /** @type {HTMLElement} */ (stage.querySelector(".d-cover-video-mini-title")),
    miniPopoutBtn: /** @type {HTMLButtonElement} */ (stage.querySelector('[data-pip-action="popout"]')),
    miniReturnBtn: /** @type {HTMLButtonElement} */ (stage.querySelector('[data-pip-action="return"]')),
    miniCloseBtn: /** @type {HTMLButtonElement} */ (stage.querySelector('[data-pip-action="close"]')),
    pipPlaceholder: /** @type {HTMLElement} */ (stage.querySelector(".d-cover-video-pip-placeholder")),
    pipPlaceholderText: /** @type {HTMLElement} */ (stage.querySelector(".d-cover-video-pip-placeholder-text")),
    pipDockBtn: /** @type {HTMLButtonElement} */ (stage.querySelector('[data-pip-action="dock"]')),
    pipTriggerBtn: /** @type {HTMLButtonElement} */ (stage.querySelector('[data-pip-action="toggle-pip"]')),
    externalLink: /** @type {HTMLAnchorElement} */ (stage.querySelector(".d-cover-video-external")),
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
 * Updates the persistent "Watch on YouTube" top action link for the currently active video.
 * @param {HTMLAnchorElement} externalLink
 * @param {NormalizedUniversityVideo | null} video
 */
export function syncExternalVideoLink(externalLink, video) {
  if (!video) {
    externalLink.hidden = true;
    externalLink.removeAttribute("href");
    return;
  }
  const openYouTubeLabel = t("university.video.open_youtube", "Watch on YouTube");
  externalLink.href = buildYouTubeWatchUrl(video.id);
  externalLink.title = openYouTubeLabel;
  externalLink.setAttribute("aria-label", openYouTubeLabel);
  const labelEl = externalLink.querySelector(".d-cover-video-external-label");
  if (labelEl) labelEl.textContent = openYouTubeLabel;
  externalLink.hidden = false;
}

/**
 * Updates the native Document PiP trigger button and in-cover placeholder copy.
 * @param {{
 *   stage: HTMLElement,
 *   pipTriggerBtn: HTMLButtonElement,
 *   pipPlaceholder: HTMLElement,
 *   pipPlaceholderText: HTMLElement,
 *   pipDockBtn: HTMLButtonElement,
 *   isOpen: boolean,
 * }} options
 */
export function syncPipTriggerState({
  stage,
  pipTriggerBtn,
  pipPlaceholder,
  pipPlaceholderText,
  pipDockBtn,
  isOpen,
}) {
  stage.classList.toggle("has-document-pip", isOpen);
  const pipLabel = isOpen
    ? t("university.video.pip_dock", "Return here")
    : t("university.video.pip_open", "Mini-player");
  pipTriggerBtn.setAttribute("aria-label", pipLabel);
  pipTriggerBtn.setAttribute("title", pipLabel);
  pipTriggerBtn.setAttribute("aria-pressed", isOpen ? "true" : "false");
  pipTriggerBtn.classList.toggle("is-active", isOpen);
  pipPlaceholder.setAttribute("aria-hidden", isOpen ? "false" : "true");
  pipPlaceholderText.textContent = t("university.video.pip_active_notice", "Playing in mini-player");
  pipDockBtn.textContent = t("university.video.pip_dock", "Return here");
}

/**
 * Renders the header-style language dropdown (flag + short code closed, flag + full name open)
 * or a matching single-language pill when only one language is available.
 * @param {{
 *   langHost: HTMLElement,
 *   selectId: string,
 *   availableLanguages: string[],
 *   allVideos: NormalizedUniversityVideo[],
 *   selectedLanguage: string,
 *   onSelectLanguage: (lang: string) => void,
 * }} options
 */
export function renderLanguageControl({ langHost, selectId, availableLanguages, allVideos, selectedLanguage, onSelectLanguage }) {
  const uiLang = getCurrentLanguage();
  if (availableLanguages.length <= 1) {
    const onlyLang = availableLanguages[0] || "";
    const fullLabel = formatVideoLanguageLabel(onlyLang, uiLang);
    const shortLabel = SHORT_LANG_LABELS[onlyLang.toLowerCase()] || onlyLang.toUpperCase();
    const flagHtml = getFlagImg(onlyLang) || heroIcon("globe-alt", "ui-icon ui-icon--16");
    langHost.innerHTML = shortLabel
      ? `<span class="d-cover-video-lang-badge" title="${escapeHtmlAttr(fullLabel)}" aria-label="${escapeHtmlAttr(fullLabel)}">${flagHtml}<span>${escapeHtml(shortLabel)}</span></span>`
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

  langHost.innerHTML = `<select id="${escapeHtmlAttr(selectId)}" class="ui-select ui-select--sm d-cover-video-lang-select" data-select-variant="language" aria-label="${escapeHtmlAttr(selectAria)}">${optionsHtml}</select>`;
  const selectEl = /** @type {HTMLSelectElement | null} */ (langHost.querySelector(`#${selectId}`));
  if (!selectEl) return;
  initCustomSelect(selectId);
  selectEl.addEventListener("change", () => {
    if (selectEl.value) onSelectLanguage(selectEl.value);
  });
}

/**
 * Updates the active category button state in place so focus stays put and `setupSlidingIndicator` animates smoothly.
 * @param {HTMLElement} categoryBar
 * @param {string} activeCategory
 */
function updateCategoryBarActive(categoryBar, activeCategory) {
  const tabsEl = /** @type {HTMLElement | null} */ (categoryBar.querySelector(".d-cover-video-tabs"));
  if (!tabsEl) return;
  /** @type {HTMLElement | null} */
  let activeBtn = null;
  for (const btn of tabsEl.querySelectorAll("[data-video-category]")) {
    if (!(btn instanceof HTMLElement)) continue;
    const isActive = btn.dataset.videoCategory === activeCategory;
    btn.classList.toggle("active", isActive);
    btn.setAttribute("aria-pressed", isActive ? "true" : "false");
    if (isActive) activeBtn = btn;
  }
  if (activeBtn) scrollChildHorizontallyIntoView(tabsEl, activeBtn);
}

/**
 * Renders the optional category filter bar directly below the cover when >= 2 categories exist.
 * Updates active state in place when the category list and UI language are unchanged.
 * @param {{
 *   categoryBar: HTMLElement,
 *   visible: boolean,
 *   langVideos: NormalizedUniversityVideo[],
 *   selectedCategory: string,
 * }} options
 * @returns {string} Resolved active category slug (`"all"` when hidden or reset).
 */
export function renderCategoryBar({ categoryBar, visible, langVideos, selectedCategory }) {
  const categories = resolveAvailableCategories(langVideos);
  const activeCategory = selectedCategory !== "all" && categories.includes(selectedCategory)
    ? selectedCategory
    : "all";
  if (!visible || !categories.length) {
    categoryBar.hidden = true;
    categoryBar.dataset.categoriesKey = "";
    categoryBar.innerHTML = "";
    return activeCategory;
  }
  const tabs = [
    { slug: "all", count: langVideos.length },
    ...categories.map((slug) => ({
      slug,
      count: langVideos.filter((video) => video.category === slug).length,
    })),
  ];

  const signature = `${getCurrentLanguage()}|${tabs.map((tab) => `${tab.slug}:${tab.count}`).join(",")}`;
  if (!categoryBar.hidden && categoryBar.dataset.categoriesKey === signature && categoryBar.querySelector(".d-cover-video-tabs")) {
    updateCategoryBarActive(categoryBar, activeCategory);
    return activeCategory;
  }

  const tabsAria = t("university.video.categories_aria", "Video categories");
  categoryBar.innerHTML = `<div class="ui-tabs ui-tabs--sm d-cover-video-tabs" role="group" aria-label="${escapeHtmlAttr(tabsAria)}">
    ${tabs
      .map((tab) => {
        const active = tab.slug === activeCategory;
        const label = formatCategoryLabel(tab.slug);
        return `<button type="button" class="ui-tabs__tab${active ? " active" : ""}" aria-pressed="${active ? "true" : "false"}" aria-label="${escapeHtmlAttr(`${label} (${tab.count})`)}" data-video-category="${escapeHtmlAttr(tab.slug)}">
          ${heroIcon(categoryIconName(tab.slug), "ui-icon ui-icon--16")}
          <span>${escapeHtml(label)}</span>
          <span class="d-cover-video-tab-count" aria-hidden="true">${tab.count}</span>
        </button>`;
      })
      .join("")}
  </div>`;
  categoryBar.dataset.categoriesKey = signature;
  categoryBar.hidden = false;
  const tabsEl = /** @type {HTMLElement | null} */ (categoryBar.querySelector(".d-cover-video-tabs"));
  if (tabsEl) setupSlidingIndicator(tabsEl, ".ui-tabs__tab", "active");
  return activeCategory;
}

/** @type {WeakMap<HTMLElement, () => void>} */
const queueScrollCleanups = new WeakMap();

/**
 * Wires desktop horizontal scroll buttons for `.d-cover-video-queue-viewport` without scroll-hijacking.
 * @param {HTMLElement} queueBar
 */
function bindQueueScrollControls(queueBar) {
  queueScrollCleanups.get(queueBar)?.();
  queueScrollCleanups.delete(queueBar);

  const viewport = /** @type {HTMLElement | null} */ (queueBar.querySelector(".d-cover-video-queue-viewport"));
  const list = /** @type {HTMLElement | null} */ (queueBar.querySelector(".d-cover-video-queue-list"));
  const prevBtn = /** @type {HTMLButtonElement | null} */ (queueBar.querySelector("[data-queue-prev]"));
  const nextBtn = /** @type {HTMLButtonElement | null} */ (queueBar.querySelector("[data-queue-next]"));
  if (!viewport || !list || !prevBtn || !nextBtn) return;

  const update = () => {
    const maxScroll = list.scrollWidth - list.clientWidth;
    viewport.toggleAttribute("data-scrollable", maxScroll > QUEUE_SCROLL_EDGE_TOLERANCE);
    prevBtn.disabled = list.scrollLeft <= QUEUE_SCROLL_EDGE_TOLERANCE;
    nextBtn.disabled = list.scrollLeft >= maxScroll - QUEUE_SCROLL_EDGE_TOLERANCE;
  };

  /** @param {number} direction */
  const stepScroll = (direction) => {
    const distance = Math.max(220, Math.round(list.clientWidth * 0.72));
    list.scrollBy({ left: direction * distance, behavior: preferredScrollBehavior() });
  };

  const controller = new AbortController();
  prevBtn.addEventListener("click", () => stepScroll(-1), { signal: controller.signal });
  nextBtn.addEventListener("click", () => stepScroll(1), { signal: controller.signal });
  list.addEventListener("scroll", update, { passive: true, signal: controller.signal });

  /** @type {ResizeObserver | null} */
  let resizeObserver = null;
  if (typeof ResizeObserver === "function") {
    resizeObserver = new ResizeObserver(update);
    resizeObserver.observe(list);
  }
  update();

  queueScrollCleanups.set(queueBar, () => {
    controller.abort();
    resizeObserver?.disconnect();
    resizeObserver = null;
  });
}

/**
 * Cleans up any active observers attached to the horizontal video queue strip.
 * @param {HTMLElement} queueBar
 */
export function disposeQueueControls(queueBar) {
  queueScrollCleanups.get(queueBar)?.();
  queueScrollCleanups.delete(queueBar);
}

/**
 * Renders a horizontal thumbnail preview strip for all videos in the active language and category.
 * Hidden automatically when fewer than 2 videos exist in the current list.
 * @param {{
 *   queueBar: HTMLElement,
 *   visible: boolean,
 *   videos: NormalizedUniversityVideo[],
 *   currentIndex: number,
 *   selectedLanguage: string,
 *   selectedCategory?: string,
 *   universityName: string,
 * }} options
 */
export function renderVideoQueue({
  queueBar,
  visible,
  videos,
  currentIndex,
  selectedLanguage,
  selectedCategory = "all",
  universityName,
}) {
  if (!visible || !Array.isArray(videos) || videos.length <= 1) {
    disposeQueueControls(queueBar);
    queueBar.hidden = true;
    queueBar.innerHTML = "";
    return;
  }
  const uiLang = getCurrentLanguage();
  const queueAria = t("university.video.queue_aria", "Videos in this category");
  const prevQueueLabel = t("university.video.queue_previous", "Previous videos in queue");
  const nextQueueLabel = t("university.video.queue_next", "Next videos in queue");
  const showCategoryChip = selectedCategory === "all";
  const itemsHtml = videos
    .map((video, index) => {
      const title = displayVideoTitle(video, uiLang, selectedLanguage, universityName);
      const isActive = index === currentIndex;
      const savedSec = readVideoProgress(video.id);
      const thumbUrl = buildYouTubePosterUrl(video.id, { size: "mq" });
      const resumeHtml = savedSec > 0
        ? `<span class="d-cover-video-queue-resume" aria-hidden="true">${heroIcon("clock", "ui-icon ui-icon--12")}<span>${escapeHtml(formatTimecode(savedSec))}</span></span>`
        : "";
      const categoryHtml = showCategoryChip && video.category
        ? `<span class="d-cover-video-queue-category">${heroIcon(categoryIconName(video.category), "ui-icon ui-icon--12")}<span>${escapeHtml(formatCategoryLabel(video.category))}</span></span>`
        : "";
      const channelHtml = video.channel
        ? `<span class="d-cover-video-queue-channel">${escapeHtml(video.channel)}</span>`
        : "";
      const metaHtml = channelHtml || categoryHtml
        ? `<span class="d-cover-video-queue-meta">${channelHtml}${categoryHtml}</span>`
        : "";
      return `<button type="button" class="ui-btn d-cover-video-queue-item${isActive ? " is-active" : ""}" data-video-index="${index}" aria-current="${isActive ? "true" : "false"}">
        <span class="d-cover-video-queue-thumb">
          <img src="${escapeHtmlAttr(thumbUrl)}" alt="" loading="lazy" decoding="async" />
          <span class="d-cover-video-queue-playing" aria-hidden="true">${heroIcon("play", "ui-icon ui-icon--14")}</span>
          ${resumeHtml}
        </span>
        <span class="d-cover-video-queue-info">
          <span class="d-cover-video-queue-title">${escapeHtml(title)}</span>
          ${metaHtml}
        </span>
      </button>`;
    })
    .join("");
  queueBar.innerHTML = `<div class="d-cover-video-queue-viewport">
    <button type="button" class="ui-btn d-cover-video-queue-scroll d-cover-video-queue-scroll--prev" data-queue-prev aria-label="${escapeHtmlAttr(prevQueueLabel)}">
      ${heroIcon("chevron-left", "ui-icon ui-icon--16")}
    </button>
    <div class="d-cover-video-queue-list" role="region" aria-label="${escapeHtmlAttr(queueAria)}">${itemsHtml}</div>
    <button type="button" class="ui-btn d-cover-video-queue-scroll d-cover-video-queue-scroll--next" data-queue-next aria-label="${escapeHtmlAttr(nextQueueLabel)}">
      ${heroIcon("chevron-right", "ui-icon ui-icon--16")}
    </button>
  </div>`;
  queueBar.hidden = false;
  bindQueueScrollControls(queueBar);
}

/**
 * Updates the active card highlight inside `.d-cover-video-queue` without reloading thumbnails
 * or scrolling the page vertically.
 * @param {HTMLElement} queueBar
 * @param {number} currentIndex
 */
export function updateVideoQueueActive(queueBar, currentIndex) {
  if (queueBar.hidden) return;
  const list = /** @type {HTMLElement | null} */ (queueBar.querySelector(".d-cover-video-queue-list"));
  /** @type {HTMLElement | null} */
  let activeItem = null;
  for (const item of queueBar.querySelectorAll("[data-video-index]")) {
    if (!(item instanceof HTMLElement)) continue;
    const active = Number(item.dataset.videoIndex) === currentIndex;
    item.classList.toggle("is-active", active);
    item.setAttribute("aria-current", active ? "true" : "false");
    if (active) activeItem = item;
  }
  if (activeItem) scrollChildHorizontallyIntoView(list, activeItem);
}

/**
 * Renders the lite-youtube poster facade inside `.d-cover-video-frame` before playback starts.
 * @param {{
 *   frame: HTMLElement,
 *   video: NormalizedUniversityVideo | null,
 *   selectedLanguage: string,
 *   universityName: string,
 *   onPlay: () => void,
 * }} options
 */
export function renderVideoFacade({ frame, video, selectedLanguage, universityName, onPlay }) {
  if (!video) {
    frame.innerHTML = "";
    return;
  }
  const uiLang = getCurrentLanguage();
  const title = displayVideoTitle(video, uiLang, selectedLanguage, universityName);
  const playLabel = tFormat("university.video.play_aria", { title }, `Play video: ${title}`);
  const resumeSeconds = readVideoProgress(video.id);
  const resumeBadge = resumeSeconds > 0
    ? `<span class="d-cover-video-meta-badge d-cover-video-meta-badge--resume">${heroIcon("clock", "ui-icon ui-icon--14")}<span>${escapeHtml(tFormat("university.video.resume_at", { time: formatTimecode(resumeSeconds) }, `Continue from ${formatTimecode(resumeSeconds)}`))}</span></span>`
    : "";
  const multiAudioBadge = video.languages.length > 1
    ? `<span class="d-cover-video-meta-badge">${heroIcon("globe-alt", "ui-icon ui-icon--14")}<span>${escapeHtml(t("university.video.multi_audio", "Multi-language audio"))}</span></span>`
    : "";
  const categoryBadge = video.category
    ? `<span class="d-cover-video-meta-badge">${heroIcon(categoryIconName(video.category), "ui-icon ui-icon--14")}<span>${escapeHtml(formatCategoryLabel(video.category))}</span></span>`
    : "";
  const channelHtml = video.channel
    ? `<span class="d-cover-video-channel">${escapeHtml(video.channel)}</span>`
    : "";

  frame.innerHTML = `
    <button type="button" class="ui-btn d-cover-video-facade" aria-label="${escapeHtmlAttr(playLabel)}">
      <img class="d-cover-video-poster" src="${escapeHtmlAttr(buildYouTubePosterUrl(video.id, { highRes: true }))}" alt="" decoding="async" />
      <span class="d-cover-video-play" aria-hidden="true">${heroIcon("play", "ui-icon ui-icon--24")}</span>
      <span class="d-cover-video-caption">
        <span class="d-cover-video-badges">${categoryBadge}${multiAudioBadge}${resumeBadge}</span>
        <span class="d-cover-video-title">${escapeHtml(title)}</span>
        ${channelHtml}
      </span>
    </button>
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
export function bindFacadeSwipe(frame, isPlaying, onStep, signal) {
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
