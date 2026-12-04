import { escapeHtml, prefersReducedMotion, replayMotion } from "../utils.js";
import { t, tFormat } from "../i18n.js";
import { heroIcon } from "../icons.js";
import { bindDialogDismiss, closeDialog, openDialog } from "../components/dialog.js";
import { safeLocalStorage } from "../utils/safe-storage.js";
import { bindGuideHashChange } from "./shared/cache.js";
import { setNavCollapseOpen, setupGuideSubsections } from "./guide-subsections.js";

const GUIDE_VISITED_KEY = "unisearch_guide_visited_v1";

function createSectionNavigationElements(guideContent) {
  const sectionNavigation = document.createElement("nav");
  const previousSectionButton = document.createElement("button");
  const nextSectionButton = document.createElement("button");

  sectionNavigation.className = "guide-section-navigation";
  sectionNavigation.id = "guideSectionNavigation";
  sectionNavigation.setAttribute("aria-label", t("guide.section_navigation", "Section navigation"));
  previousSectionButton.className = "guide-section-navigation__button guide-section-navigation__button--previous";
  previousSectionButton.type = "button";
  previousSectionButton.innerHTML = `${heroIcon("arrow-left", "ui-icon ui-icon--14 guide-section-navigation__icon")}<span class="guide-section-navigation__copy"><span class="guide-section-navigation__direction">${escapeHtml(t("guide.previous_section_label", "Previous section"))}</span><span class="guide-section-navigation__title"></span></span>`;
  nextSectionButton.className = "guide-section-navigation__button guide-section-navigation__button--next";
  nextSectionButton.type = "button";
  nextSectionButton.innerHTML = `<span class="guide-section-navigation__copy"><span class="guide-section-navigation__direction">${escapeHtml(t("guide.next_section_label", "Next section"))}</span><span class="guide-section-navigation__title"></span></span>${heroIcon("arrow-right", "ui-icon ui-icon--14 guide-section-navigation__icon")}`;
  sectionNavigation.append(previousSectionButton, nextSectionButton);
  guideContent?.appendChild(sectionNavigation);

  return { sectionNavigation, previousSectionButton, nextSectionButton };
}

/**
 * Phones and tablets show the guide as a topic list ("hub") that opens one section at a time
 * ("section"); the contents then live in a bottom sheet. Desktop always shows the sidebar and the
 * active section, so the view only changes the compact layout.
 * @typedef {"hub" | "section"} GuideView
 */
const COMPACT_GUIDE_QUERY = "(max-width: 1024px)";

/**
 * @param {{
 *   page: HTMLElement,
 *   navLinks: HTMLAnchorElement[],
 *   sections: HTMLElement[],
 *   guideNav: HTMLElement | null,
 *   signal?: AbortSignal,
 * }} options
 */
export function setupGuideSectionNavigation({
  page,
  navLinks,
  sections,
  guideNav,
  signal,
}) {
  const listeners = new AbortController();
  const listenerSignal = listeners.signal;
  let disposed = false;
  let anchorScrollRafId = 0;
  let focusHeadingRafId = 0;
  let disposeDialogDismiss = null;

  const sectionById = new Map(sections.map((section) => [section.id, section]));
  const guideLayout = page.querySelector(".guide-layout");
  const guideContent = page.querySelector(".guide-content");
  const compactLayout = window.matchMedia(COMPACT_GUIDE_QUERY);
  const navHome = document.getElementById("guideNavHome");
  const navSheet = document.getElementById("guideNavSheet");
  const navSheetBody = document.getElementById("guideNavSheetBody");
  const mobileNavToggle = document.getElementById("guideMobileNavToggle");
  const contentsToggle = document.getElementById("guideContentsToggle");
  const readingPanel = document.getElementById("guideReadingSettings");
  const hubLink = document.getElementById("guideHubLink");
  const barGroup = document.getElementById("guideSectionBarGroup");
  const barTitle = document.getElementById("guideSectionBarTitle");

  const { sectionNavigation, previousSectionButton, nextSectionButton } = createSectionNavigationElements(guideContent);

  const navLinkFor = (id) => navLinks.find((item) => String(item.dataset.guideHash || item.getAttribute("href") || "").endsWith(`#${id}`));

  const subsections = setupGuideSubsections({ sections, navLinkFor, signal: listenerSignal });
  let activeGuideId = sections[0]?.id || "";

  const storedVisited = safeLocalStorage.getJson(GUIDE_VISITED_KEY, []);
  const visitedIds = new Set(Array.isArray(storedVisited) ? storedVisited.filter((item) => typeof item === "string" && item) : []);

  // Inject crisp Heroicon chevrons for mobile hub list items (replacing CSS border arrows).
  /** @type {HTMLElement[]} */
  const mobileArrows = [];
  navLinks.forEach((link) => {
    if (link.querySelector(".guide-nav-mobile-arrow")) return;
    const arrow = document.createElement("span");
    arrow.className = "guide-nav-mobile-arrow";
    arrow.setAttribute("aria-hidden", "true");
    arrow.innerHTML = heroIcon("chevron-right", "ui-icon ui-icon--16");
    link.append(arrow);
    mobileArrows.push(arrow);
  });

  const syncVisitedLinks = () => {
    const allLinks = page.querySelectorAll('a[href*="#guide-"]');
    allLinks.forEach((link) => {
      if (!(link instanceof HTMLAnchorElement)) return;
      const hash = String(link.dataset.guideHash || link.hash || "").replace(/^.*#/, "");
      if (hash && visitedIds.has(hash)) {
        link.dataset.visited = "true";
      } else {
        delete link.dataset.visited;
      }
    });
  };

  const markVisited = (...ids) => {
    let added = false;
    for (const id of ids) {
      if (id && !visitedIds.has(id)) {
        visitedIds.add(id);
        added = true;
      }
    }
    if (added) {
      safeLocalStorage.setJson(GUIDE_VISITED_KEY, [...visitedIds]);
    }
    syncVisitedLinks();
  };

  const ensureGroupOpenFor = (id) => {
    const group = navLinkFor(id)?.closest(".guide-nav-group");
    if (!(group instanceof HTMLElement)) return;
    const collapse = group.querySelector(":scope > .guide-nav-collapse");
    const toggle = group.querySelector(":scope > .guide-nav-title > .guide-nav-group__toggle");
    if (collapse instanceof HTMLElement && collapse.dataset.open !== "true") {
      setNavCollapseOpen(collapse, toggle instanceof HTMLButtonElement ? toggle : null, true);
    }
  };

  const previousGuideId = (id) => {
    const currentIndex = sections.findIndex((section) => section.id === id);
    return currentIndex > 0 ? sections[currentIndex - 1].id : "";
  };

  const nextGuideId = (id) => {
    const currentIndex = sections.findIndex((section) => section.id === id);
    return currentIndex >= 0 ? (sections[currentIndex + 1]?.id || "") : "";
  };

  const sectionLabel = (id) => String(navLinkFor(id)?.textContent || "").trim() || id;

  const groupLabel = (id) => String(navLinkFor(id)?.closest(".guide-nav-group")?.querySelector(".guide-nav-title")?.textContent || "").trim();

  /** @returns {GuideView} */
  const currentView = () => (page.getAttribute("data-guide-view") === "hub" ? "hub" : "section");

  const closeNavSheet = () => {
    if (navSheet instanceof HTMLDialogElement) void closeDialog(navSheet);
  };

  // The one contents list moves between the hub and the sheet so links, labels, and listeners stay single.
  const placeNav = () => {
    if (!guideNav) return;
    const inSheet = compactLayout.matches && currentView() === "section";
    const home = inSheet ? navSheetBody : navHome;
    if (!inSheet) closeNavSheet();
    if (home && guideNav.parentElement !== home) home.append(guideNav);
  };

  /** @param {GuideView} view */
  const setView = (view) => {
    page.setAttribute("data-guide-view", view);
    placeNav();
  };

  const syncMobileNavigation = (id) => {
    const label = sectionLabel(id);
    if (barTitle) barTitle.textContent = label;
    if (barGroup) barGroup.textContent = groupLabel(id);
    if (mobileNavToggle) {
      mobileNavToggle.setAttribute("aria-label", tFormat("guide.contents_current", { section: label }, `Contents: ${label}`));
    }
    if (hubLink) {
      hubLink.setAttribute("href", `${window.location.pathname}${window.location.search}`);
      hubLink.setAttribute("aria-label", t("guide.all_topics", "All topics"));
    }
  };

  const updateSectionNavigation = (id) => {
    const previousId = previousGuideId(id);
    const nextId = nextGuideId(id);
    sectionNavigation.setAttribute("aria-label", t("guide.section_navigation", "Section navigation"));
    previousSectionButton.querySelector(".guide-section-navigation__direction").textContent = t("guide.previous_section_label", "Previous section");
    nextSectionButton.querySelector(".guide-section-navigation__direction").textContent = t("guide.next_section_label", "Next section");
    previousSectionButton.hidden = !previousId;
    previousSectionButton.dataset.sectionId = previousId;
    nextSectionButton.hidden = !nextId;
    nextSectionButton.dataset.sectionId = nextId;

    if (previousId) {
      previousSectionButton.querySelector(".guide-section-navigation__title").textContent = sectionLabel(previousId);
      previousSectionButton.setAttribute("aria-label", tFormat("guide.previous_section", { section: sectionLabel(previousId) }, `Back to ${sectionLabel(previousId)}`));
      previousSectionButton.title = tFormat("guide.previous_section", { section: sectionLabel(previousId) }, `Back to ${sectionLabel(previousId)}`);
    } else {
      previousSectionButton.querySelector(".guide-section-navigation__title").textContent = "";
      previousSectionButton.removeAttribute("aria-label");
      previousSectionButton.removeAttribute("title");
    }

    if (nextId) {
      nextSectionButton.querySelector(".guide-section-navigation__title").textContent = sectionLabel(nextId);
      nextSectionButton.setAttribute("aria-label", tFormat("guide.next_section", { section: sectionLabel(nextId) }, `Continue to ${sectionLabel(nextId)}`));
      nextSectionButton.title = tFormat("guide.next_section", { section: sectionLabel(nextId) }, `Continue to ${sectionLabel(nextId)}`);
    } else {
      nextSectionButton.querySelector(".guide-section-navigation__title").textContent = "";
      nextSectionButton.removeAttribute("aria-label");
      nextSectionButton.removeAttribute("title");
    }
  };

  /** @param {HTMLElement | undefined} section @param {boolean} changed @param {HTMLElement | null} anchor */
  const syncSubsections = (section, changed, anchor) => {
    if (section && (changed || anchor)) subsections.show(section);
    if (anchor) subsections.markCurrent(anchor);
  };

  /**
   * @param {{ nextId: string, view: GuideView, anchor: HTMLElement | null, historyMode: "push" | "replace" | null, sectionChanged: boolean, viewChanged: boolean, compactViewChange: boolean }} params
   */
  const syncHistory = ({ nextId, view, anchor, historyMode, sectionChanged, viewChanged, compactViewChange }) => {
    const hash = `#${anchor?.id || nextId}`;
    if (!historyMode || view !== "section" || (!sectionChanged && !viewChanged && window.location.hash === hash)) return;
    const url = `${window.location.pathname}${window.location.search}${hash}`;
    if (historyMode === "push") {
      // Count the entries since the topic list, so "All topics" can step back past followed links.
      const hubDepth = Number(history.state?.guideHubDepth) || 0;
      history.pushState({ ...history.state, guideHubDepth: compactViewChange ? 1 : (hubDepth ? hubDepth + 1 : 0) }, "", url);
    } else {
      history.replaceState(history.state, "", url);
    }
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
        if (!disposed) subsections.scrollTo(anchor, sectionChanged ? "instant" : behavior);
      });
      return;
    }
    if (compactLayout.matches && view === "hub") {
      window.scrollTo({ top: 0, left: 0, behavior: "instant" });
      return;
    }
    if (compactLayout.matches && guideLayout) {
      const navbar = document.querySelector(".navbar");
      const navHeight = navbar instanceof HTMLElement ? Math.ceil(navbar.getBoundingClientRect().height) : 70;
      const top = Math.max(0, guideLayout.getBoundingClientRect().top + window.scrollY - navHeight - 12);
      window.scrollTo({ top, left: 0, behavior });
      return;
    }
    if (historyMode) window.scrollTo({ top: 0, left: 0, behavior });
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
    const viewChanged = currentView() !== view;
    // Only the compact layout shows the view, so only there does a view change replace the section motion.
    const compactViewChange = compactLayout.matches && viewChanged;

    if (compactLayout.matches && readingPanel?.tagName === "DETAILS" && /** @type {HTMLDetailsElement} */ (readingPanel).open) {
      /** @type {HTMLDetailsElement} */ (readingPanel).open = false;
    }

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

    navLinks.forEach((link) => {
      const active = String(link.dataset.guideHash || link.getAttribute("href") || "").trim() === `#${nextId}`;
      if (active) link.setAttribute("aria-current", "page");
      else link.removeAttribute("aria-current");
    });

    setView(view);
    if (sectionChanged || viewChanged || anchor) ensureGroupOpenFor(nextId);

    syncHistory({ nextId, view, anchor, historyMode, sectionChanged, viewChanged, compactViewChange });
    syncSubsections(targetSection, sectionChanged || viewChanged, anchor);
    activeGuideId = nextId;
    if (view === "section" || !compactLayout.matches) markVisited(nextId, anchor?.id || "");
    else syncVisitedLinks();
    syncMobileNavigation(nextId);
    updateSectionNavigation(nextId);

    if (scroll && targetSection) {
      scrollForActivation({ view, anchor, historyMode, scrollBehavior, sectionChanged, compactViewChange });
    }
  };

  /**
   * Finds the section for a guide id: a section itself, or a subsection heading inside one.
   * @param {string} id
   * @returns {{ sectionId: string, anchor: HTMLElement | null } | null}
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
      if (disposed) return;
      if (heading instanceof HTMLElement) {
        heading.tabIndex = -1;
        heading.focus({ preventScroll: true });
      }
    });
  };

  const moveToSection = (id, historyMode = "push") => {
    const target = resolveTarget(id);
    if (!target) return;
    activateSection(target.sectionId, { historyMode, scroll: true, anchor: target.anchor });
    focusHeading(target.anchor || sectionById.get(target.sectionId)?.querySelector("h2"));
  };

  const showHub = () => {
    activateSection(activeGuideId, { scroll: true, view: "hub" });
    navLinkFor(activeGuideId)?.focus();
  };

  const isGuideSectionHash = (hash) => Boolean(resolveTarget(hash));

  const isPlainClick = (event) => !(event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey);

  // Event Listeners
  guideNav?.addEventListener("click", (event) => {
    if (!isPlainClick(event) || !(event.target instanceof Element)) return;

    const groupToggle = event.target.closest(".guide-nav-group__toggle");
    if (groupToggle instanceof HTMLButtonElement) {
      if (compactLayout.matches && currentView() === "hub") return;
      const collapse = groupToggle.closest(".guide-nav-group")?.querySelector(":scope > .guide-nav-collapse");
      if (collapse instanceof HTMLElement) {
        const open = collapse.dataset.open === "true";
        setNavCollapseOpen(collapse, groupToggle, !open);
      }
      return;
    }

    const topLink = event.target.closest("a[data-guide-top]");
    if (topLink) {
      event.preventDefault();
      const scrollToTop = () => {
        if (disposed) return;
        const behavior = prefersReducedMotion() ? "instant" : "smooth";
        window.scrollTo({ top: 0, left: 0, behavior });
        subsections.markCurrent(null);
      };
      if (navSheet instanceof HTMLDialogElement && navSheet.open) {
        void closeDialog(navSheet).then(scrollToTop);
      } else {
        scrollToTop();
      }
      return;
    }

    const link = event.target.closest("a");
    const target = link && resolveTarget(link.hash);
    if (!link || !target) return;
    event.preventDefault();
    const sameTopic = target.sectionId === activeGuideId && !target.anchor && currentView() === "section";
    const historyMode = sameTopic ? "replace" : "push";
    if (navSheet instanceof HTMLDialogElement && navSheet.open) {
      // Closing the sheet returns focus to its button; then move it to the chosen heading.
      void closeDialog(navSheet).then(() => {
        if (!disposed) moveToSection(link.hash, historyMode);
      });
    } else if (target.anchor || (compactLayout.matches && currentView() === "hub")) {
      moveToSection(link.hash, historyMode);
    } else {
      activateSection(target.sectionId, { historyMode, scroll: true });
    }
  }, { signal: listenerSignal });

  guideContent?.addEventListener("click", (event) => {
    if (!isPlainClick(event) || !(event.target instanceof Element)) return;
    const link = event.target.closest('a[href^="guide.html#guide-"]');
    if (!link || !isGuideSectionHash(link.hash)) return;
    event.preventDefault();
    moveToSection(link.hash.slice(1), "push");
  }, { signal: listenerSignal });

  document.querySelector(".navbar-search")?.addEventListener("click", (event) => {
    if (!isPlainClick(event) || !(event.target instanceof Element)) return;
    const result = event.target.closest("a[data-guide-search-result]");
    if (!result || !isGuideSectionHash(result.hash)) return;
    event.preventDefault();
    moveToSection(result.hash, "push");
  }, { signal: listenerSignal });

  hubLink?.addEventListener("click", (event) => {
    if (!isPlainClick(event)) return;
    event.preventDefault();
    closeNavSheet();
    const hubDepth = Number(history.state?.guideHubDepth) || 0;
    if (hubDepth > 0) {
      history.go(-hubDepth);
      return;
    }
    history.replaceState(history.state, "", `${window.location.pathname}${window.location.search}`);
    showHub();
  }, { signal: listenerSignal });

  if (navSheet instanceof HTMLDialogElement && mobileNavToggle) {
    disposeDialogDismiss = bindDialogDismiss(navSheet);
    mobileNavToggle.addEventListener("click", () => {
      placeNav();
      openDialog(navSheet);
      mobileNavToggle.setAttribute("aria-expanded", "true");
      const current = guideNav?.querySelector('a[aria-current="location"]')
        || guideNav?.querySelector('a[aria-current="page"]');
      current?.scrollIntoView({ block: "nearest" });
    }, { signal: listenerSignal });
    navSheet.addEventListener("close", () => {
      mobileNavToggle.setAttribute("aria-expanded", "false");
    }, { signal: listenerSignal });
  }

  compactLayout.addEventListener("change", placeNav, { signal: listenerSignal });
  contentsToggle?.addEventListener("click", () => {
    const open = contentsToggle.getAttribute("aria-expanded") === "true";
    contentsToggle.setAttribute("aria-expanded", String(!open));
  }, { signal: listenerSignal });

  previousSectionButton.addEventListener("click", () => moveToSection(previousSectionButton.dataset.sectionId, "push"), { signal: listenerSignal });
  nextSectionButton.addEventListener("click", () => moveToSection(nextSectionButton.dataset.sectionId, "push"), { signal: listenerSignal });

  const disposeHashChange = bindGuideHashChange(() => {
    if (disposed) return;
    const hash = String(window.location.hash || "");
    if (hash && !isGuideSectionHash(hash)) return;
    if (!hash) {
      if (compactLayout.matches) showHub();
      else activateSection(sections[0]?.id || activeGuideId, { scroll: true });
      return;
    }
    const target = resolveTarget(hash);
    activateSection(target.sectionId, {
      scroll: true,
      anchor: target.anchor,
    });
  });

  const dispose = () => {
    if (disposed) return;
    disposed = true;
    listeners.abort();
    signal?.removeEventListener("abort", dispose);
    disposeDialogDismiss?.();
    disposeDialogDismiss = null;
    disposeHashChange();
    if (anchorScrollRafId) {
      window.cancelAnimationFrame(anchorScrollRafId);
      anchorScrollRafId = 0;
    }
    if (focusHeadingRafId) {
      window.cancelAnimationFrame(focusHeadingRafId);
      focusHeadingRafId = 0;
    }
    if (navSheet instanceof HTMLDialogElement && navSheet.open) {
      navSheet.close();
    }
    mobileArrows.forEach((arrow) => arrow.remove());
    sectionNavigation.remove();
  };

  if (signal) {
    if (signal.aborted) dispose();
    else signal.addEventListener("abort", dispose, { once: true });
  }

  return {
    activateSection,
    resolveTarget,
    groupLabel,
    sectionLabel,
    syncVisitedLinks,
    getActiveGuideId: () => activeGuideId,
    refreshLabels: () => {
      if (disposed) return;
      subsections.rebuildAll();
      syncVisitedLinks();
      syncMobileNavigation(activeGuideId);
      updateSectionNavigation(activeGuideId);
    },
    dispose,
    sectionById,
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
