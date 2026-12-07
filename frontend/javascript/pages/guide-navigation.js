import { prefersReducedMotion, replayMotion } from "../utils.js";
import { bindGuideHashChange } from "./shared/cache.js";
import { setNavCollapseOpen, setupGuideSubsections } from "./guide-subsections.js";
import { COMPACT_GUIDE_QUERY, createGuideContents } from "./guide-contents.js";
import { createGuidePager } from "./guide-pager.js";
import { createVisitedGuides } from "./guide-visited.js";

/** @typedef {import("./guide-contents.js").GuideView} GuideView */
/** @typedef {{ sectionId: string, anchor: HTMLElement | null }} GuideTarget */

const isPlainClick = (event) => !(event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey);

const hubDepth = () => Number(history.state?.guideHubDepth) || 0;

/** Opens the contents group that holds `link`. */
function openNavGroup(link) {
  const group = link?.closest(".guide-nav-group");
  if (!(group instanceof HTMLElement)) return;
  const collapse = group.querySelector(":scope > .guide-nav-collapse");
  const toggle = group.querySelector(":scope > .guide-nav-title > .guide-nav-group__toggle");
  if (collapse instanceof HTMLElement && collapse.dataset.open !== "true") {
    setNavCollapseOpen(collapse, toggle instanceof HTMLButtonElement ? toggle : null, true);
  }
}

/** @returns {boolean} Whether a different section became the visible one. */
function showSectionArticle(sections, nextId, compactViewChange) {
  let sectionChanged = false;
  // Sections come in from the side the reader moved toward; the first section shown stays still.
  const previousIndex = sections.findIndex((section) => section.classList.contains("is-active"));
  const forward = sections.findIndex((section) => section.id === nextId) > previousIndex;
  sections.forEach((section) => {
    const active = section.id === nextId;
    const wasActive = section.classList.contains("is-active");
    if (active && !wasActive) sectionChanged = true;
    section.classList.toggle("is-active", active);
    section.setAttribute("aria-hidden", active ? "false" : "true");
    section.hidden = !active;
    if (active && !wasActive && previousIndex >= 0 && !compactViewChange) {
      replayMotion(section, forward ? "motion-tab-forward" : "motion-tab-back", { timeoutMs: 320 });
    }
  });
  return sectionChanged;
}

function markCurrentLink(navLinks, nextId) {
  navLinks.forEach((link) => {
    const active = String(link.dataset.guideHash || link.getAttribute("href") || "").trim() === `#${nextId}`;
    if (active) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  });
}

/**
 * @param {{ nextId: string, view: GuideView, anchor: HTMLElement | null, historyMode: "push" | "replace" | null, sectionChanged: boolean, viewChanged: boolean, compactViewChange: boolean }} params
 */
function syncHistory({ nextId, view, anchor, historyMode, sectionChanged, viewChanged, compactViewChange }) {
  const hash = `#${anchor?.id || nextId}`;
  if (!historyMode || view !== "section" || (!sectionChanged && !viewChanged && window.location.hash === hash)) return;
  const url = `${window.location.pathname}${window.location.search}${hash}`;
  if (historyMode === "push") {
    // Count the entries since the topic list, so "All topics" can step back past followed links.
    const depth = hubDepth();
    history.pushState({ ...history.state, guideHubDepth: compactViewChange ? 1 : (depth ? depth + 1 : 0) }, "", url);
  } else {
    history.replaceState(history.state, "", url);
  }
}

/** Scroll position that puts the compact Guide layout right below the navbar. */
function compactLayoutTop(guideLayout) {
  const navbar = document.querySelector(".navbar");
  const navHeight = navbar instanceof HTMLElement ? Math.ceil(navbar.getBoundingClientRect().height) : 70;
  return Math.max(0, guideLayout.getBoundingClientRect().top + window.scrollY - navHeight - 12);
}

/** Routes clicks on the contents, article cross-links, and navbar search results. */
function bindGuideLinks({ guideNav, guideContent, contents, compactLayout, resolveTarget, activeId, activateSection, moveToSection, showHub, signal }) {
  const inHub = () => compactLayout.matches && contents.currentView() === "hub";

  guideNav?.addEventListener("click", (event) => {
    if (!isPlainClick(event) || !(event.target instanceof Element)) return;

    const groupToggle = event.target.closest(".guide-nav-group__toggle");
    if (groupToggle instanceof HTMLButtonElement) {
      if (inHub()) return;
      const collapse = groupToggle.closest(".guide-nav-group")?.querySelector(":scope > .guide-nav-collapse");
      if (collapse instanceof HTMLElement) {
        setNavCollapseOpen(collapse, groupToggle, collapse.dataset.open !== "true");
      }
      return;
    }

    const link = event.target.closest("a");
    const target = link && resolveTarget(link.hash);
    if (!link || !target) return;
    event.preventDefault();
    const sameTopic = target.sectionId === activeId() && !target.anchor && contents.currentView() === "section";
    const historyMode = sameTopic ? "replace" : "push";
    if (contents.isSheetOpen()) {
      // Closing the sheet returns focus to its button; then move it to the chosen heading.
      void contents.closeSheet().then(() => {
        if (!signal.aborted) moveToSection(link.hash, historyMode);
      });
    } else if (target.anchor || inHub()) {
      moveToSection(link.hash, historyMode);
    } else {
      activateSection(target.sectionId, { historyMode, scroll: true });
    }
  }, { signal });

  const followLink = (selector) => (event) => {
    if (!isPlainClick(event) || !(event.target instanceof Element)) return;
    const link = event.target.closest(selector);
    if (!link || !resolveTarget(link.hash)) return;
    event.preventDefault();
    moveToSection(link.hash, "push");
  };
  guideContent?.addEventListener("click", followLink('a[href^="guide.html#guide-"]'), { signal });
  document.querySelector(".navbar-search")?.addEventListener("click", followLink("a[data-guide-search-result]"), { signal });

  contents.hubLink?.addEventListener("click", (event) => {
    if (!isPlainClick(event)) return;
    event.preventDefault();
    void contents.closeSheet();
    const depth = hubDepth();
    if (depth > 0) {
      history.go(-depth);
      return;
    }
    history.replaceState(history.state, "", `${window.location.pathname}${window.location.search}`);
    showHub();
  }, { signal });
}

/**
 * Shows one Guide section at a time and keeps the contents, history, and scroll position in step.
 * Everything it adds is removed when `signal` aborts.
 * @param {{
 *   page: HTMLElement,
 *   navLinks: HTMLAnchorElement[],
 *   sections: HTMLElement[],
 *   guideNav: HTMLElement | null,
 *   signal: AbortSignal,
 * }} options
 */
export function setupGuideSectionNavigation({ page, navLinks, sections, guideNav, signal }) {
  let anchorScrollRafId = 0;
  let focusHeadingRafId = 0;

  const sectionById = new Map(sections.map((section) => [section.id, section]));
  const guideLayout = page.querySelector(".guide-layout");
  const guideContent = page.querySelector(".guide-content");
  const compactLayout = window.matchMedia(COMPACT_GUIDE_QUERY);
  const readingPanel = document.getElementById("guideReadingSettings");

  const navLinkFor = (id) => navLinks.find((item) => String(item.dataset.guideHash || item.getAttribute("href") || "").endsWith(`#${id}`));
  const sectionLabel = (id) => String(navLinkFor(id)?.textContent || "").trim() || id;
  const groupLabel = (id) => String(navLinkFor(id)?.closest(".guide-nav-group")?.querySelector(".guide-nav-title")?.textContent || "").trim();

  const pager = createGuidePager({ guideContent, sections, sectionLabel, onSelect: (id) => moveToSection(id), signal });
  const subsections = setupGuideSubsections({ sections, navLinkFor, signal });
  let activeGuideId = sections[0]?.id || "";
  const visited = createVisitedGuides(page);
  const contents = createGuideContents({ page, guideNav, navLinks, compactLayout, signal });

  const syncActiveLabels = (id) => {
    contents.showCurrent(sectionLabel(id), groupLabel(id));
    pager.update(id);
  };

  /**
   * @param {{ view: GuideView, anchor: HTMLElement | null, historyMode: "push" | "replace" | null, scrollBehavior: ScrollBehavior | null, sectionChanged: boolean, compactViewChange: boolean }} params
   */
  const scrollForActivation = ({ view, anchor, historyMode, scrollBehavior, sectionChanged, compactViewChange }) => {
    const behavior = scrollBehavior || (prefersReducedMotion() || compactViewChange ? "instant" : "smooth");
    if (anchor && view === "section") {
      // The section has only just been shown, so measure the subsection on the next frame.
      if (anchorScrollRafId) window.cancelAnimationFrame(anchorScrollRafId);
      anchorScrollRafId = window.requestAnimationFrame(() => {
        anchorScrollRafId = 0;
        subsections.scrollTo(anchor, sectionChanged ? "instant" : behavior);
      });
    } else if (compactLayout.matches && view === "hub") {
      window.scrollTo({ top: 0, left: 0, behavior: "instant" });
    } else if (compactLayout.matches && guideLayout) {
      window.scrollTo({ top: compactLayoutTop(guideLayout), left: 0, behavior });
    } else if (historyMode) {
      window.scrollTo({ top: 0, left: 0, behavior });
    }
  };

  /**
   * @param {string} id
   * @param {{ historyMode?: "push" | "replace" | null, scroll?: boolean, scrollBehavior?: ScrollBehavior | null, view?: GuideView, anchor?: HTMLElement | null }} [options]
   *   `anchor` is a subsection heading inside the section to bring into view and put in the URL.
   */
  const activateSection = (id, { historyMode = null, scroll = false, scrollBehavior = null, view = "section", anchor = null } = {}) => {
    const nextId = sectionById.has(id) ? id : (sections[0]?.id || "");
    if (!nextId) return;
    const targetSection = sectionById.get(nextId);
    const viewChanged = contents.currentView() !== view;
    // Only the compact layout shows the view, so only there does a view change replace the section motion.
    const compactViewChange = compactLayout.matches && viewChanged;

    if (compactLayout.matches && readingPanel?.tagName === "DETAILS" && /** @type {HTMLDetailsElement} */ (readingPanel).open) {
      /** @type {HTMLDetailsElement} */ (readingPanel).open = false;
    }

    const sectionChanged = showSectionArticle(sections, nextId, compactViewChange);
    markCurrentLink(navLinks, nextId);
    contents.setView(view);
    if (sectionChanged || viewChanged || anchor) openNavGroup(navLinkFor(nextId));

    syncHistory({ nextId, view, anchor, historyMode, sectionChanged, viewChanged, compactViewChange });
    if (sectionChanged || viewChanged || anchor) subsections.show(targetSection);
    if (anchor) subsections.markCurrent(anchor);
    activeGuideId = nextId;
    if (view === "section" || !compactLayout.matches) visited.mark(nextId, anchor?.id || "");
    else visited.sync();
    syncActiveLabels(nextId);

    if (scroll) {
      scrollForActivation({ view, anchor, historyMode, scrollBehavior, sectionChanged, compactViewChange });
    }
  };

  /**
   * Finds the section for a guide id: a section itself, or a subsection heading inside one.
   * @param {string} id
   * @returns {GuideTarget | null}
   */
  const resolveTarget = (id) => {
    const key = String(id || "").trim().replace(/^#/, "");
    if (!key) return null;
    if (sectionById.has(key)) return { sectionId: key, anchor: null };
    const element = document.getElementById(key);
    const section = element instanceof HTMLElement ? element.closest(".guide-section[id]") : null;
    return section && sectionById.has(section.id) ? { sectionId: section.id, anchor: element } : null;
  };

  const focusHeading = (heading) => {
    if (focusHeadingRafId) window.cancelAnimationFrame(focusHeadingRafId);
    focusHeadingRafId = window.requestAnimationFrame(() => {
      focusHeadingRafId = 0;
      if (heading instanceof HTMLElement) {
        heading.tabIndex = -1;
        heading.focus({ preventScroll: true });
      }
    });
  };

  function moveToSection(id, historyMode = "push") {
    const target = resolveTarget(id);
    if (!target) return;
    activateSection(target.sectionId, { historyMode, scroll: true, anchor: target.anchor });
    focusHeading(target.anchor || sectionById.get(target.sectionId)?.querySelector("h2"));
  }

  const showHub = () => {
    activateSection(activeGuideId, { scroll: true, view: "hub" });
    navLinkFor(activeGuideId)?.focus();
  };

  bindGuideLinks({
    guideNav,
    guideContent,
    contents,
    compactLayout,
    resolveTarget,
    activeId: () => activeGuideId,
    activateSection,
    moveToSection,
    showHub,
    signal,
  });

  const disposeHashChange = bindGuideHashChange(() => {
    const hash = String(window.location.hash || "");
    if (!hash) {
      if (compactLayout.matches) showHub();
      else activateSection(sections[0]?.id || activeGuideId, { scroll: true });
      return;
    }
    const target = resolveTarget(hash);
    if (target) activateSection(target.sectionId, { scroll: true, anchor: target.anchor });
  });

  signal.addEventListener("abort", () => {
    disposeHashChange();
    window.cancelAnimationFrame(anchorScrollRafId);
    window.cancelAnimationFrame(focusHeadingRafId);
  }, { once: true });

  return {
    activateSection,
    resolveTarget,
    groupLabel,
    sectionLabel,
    syncVisitedLinks: visited.sync,
    refreshLabels: () => {
      subsections.rebuildAll();
      visited.sync();
      syncActiveLabels(activeGuideId);
    },
  };
}

/**
 * Orders sections like the contents list so Previous and Next follow what readers see there.
 * @param {HTMLElement[]} sections
 * @param {HTMLAnchorElement[]} navLinks
 * @returns {HTMLElement[]}
 */
export function sectionsInNavOrder(sections, navLinks) {
  const order = navLinks.map((link) => String(link.getAttribute("href") || "").replace(/^.*#/, ""));
  const rank = (section) => {
    const index = order.indexOf(section.id);
    return index === -1 ? order.length : index;
  };
  return sections.toSorted((left, right) => rank(left) - rank(right));
}
