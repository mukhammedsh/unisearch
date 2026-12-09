/* legal.js - Table of contents, smooth scrolling, and scroll-spy for legal pages */

import { APP_EVENTS, createRouteScope } from "../utils/app-events.js";
import { setManualScrollRestoration } from "../utils.js";
import { prefersReducedMotion, safeReplaceHistoryState } from "../utils/runtime.js";

const PROGRAMMATIC_SCROLL_TIMEOUT_MS = 700;

/** @type {ReturnType<typeof createRouteScope> | null} */
let legalScope = null;

export function disposeLegalPage() {
  legalScope?.dispose();
  legalScope = null;
}

const currentHashId = () => String(window.location.hash || "").replace("#", "");

function linkSectionId(link) {
  const href = String(link.dataset.legalHash || link.getAttribute("href") || "").trim();
  const hashIndex = href.indexOf("#");
  return hashIndex >= 0 ? href.slice(hashIndex + 1) : "";
}

function updateLegalNavHrefs(navLinks) {
  navLinks.forEach((link) => {
    const current = String(link.dataset.legalHash || link.getAttribute("href") || "").trim();
    const hashIndex = current.indexOf("#");
    if (hashIndex === -1) return;
    const cleanHash = current.slice(hashIndex);
    link.dataset.legalHash = cleanHash;
    link.setAttribute("href", `${window.location.pathname}${window.location.search}${cleanHash}`);
  });
}

function scrollNavIntoView(link) {
  if (window.innerWidth > 1024) return;
  const nav = link.closest(".legal-nav");
  if (!nav) return;

  const navRect = nav.getBoundingClientRect();
  const linkRect = link.getBoundingClientRect();
  if (linkRect.left >= navRect.left + 16 && linkRect.right <= navRect.right - 16) return;

  nav.scrollTo({
    left: Math.max(0, link.offsetLeft - (nav.clientWidth - link.clientWidth) / 2),
    behavior: prefersReducedMotion() ? "auto" : "smooth",
  });
}

/** @returns {boolean} Whether a different section became the active one. */
function markActiveSection(sections, navLinks, activeId) {
  let sectionChanged = false;
  sections.forEach((section) => {
    const active = section.id === activeId;
    if (active && !section.classList.contains("is-active")) sectionChanged = true;
    section.classList.toggle("is-active", active);
  });

  navLinks.forEach((link) => {
    const active = linkSectionId(link) === activeId;
    link.classList.toggle("is-active", active);
    if (active) {
      link.setAttribute("aria-current", "page");
      scrollNavIntoView(link);
    } else {
      link.removeAttribute("aria-current");
    }
  });
  return sectionChanged;
}

/** Distance from the viewport top at which a section counts as being read. */
function getAnchorTop() {
  if (window.innerWidth > 1024) return 115;
  const navbar = document.querySelector(".navbar");
  const navHeight = navbar instanceof HTMLElement ? navbar.getBoundingClientRect().height : 70;
  return navHeight + 75;
}

/**
 * @param {HTMLElement[]} sections
 * @returns {{ id: string, updateHash: boolean }}
 */
function sectionAtScrollPosition(sections) {
  const scrollY = window.scrollY || 0;
  const docHeight = Math.max(document.body.scrollHeight, document.documentElement.scrollHeight);

  // At the bottom of the page the last section may never reach the reading line.
  if (Math.ceil(window.innerHeight + scrollY) >= docHeight - 30) {
    return { id: sections[sections.length - 1].id, updateHash: true };
  }

  const anchorTop = getAnchorTop();
  if (scrollY < 40 || sections[0].getBoundingClientRect().top > anchorTop) {
    return { id: sections[0].id, updateHash: Boolean(window.location.hash) };
  }

  // The last section that scrolled past the reading line.
  let id = sections[0].id;
  for (const section of sections) {
    if (section.getBoundingClientRect().top > anchorTop) break;
    id = section.id;
  }
  return { id, updateHash: true };
}

/** Pauses the scroll spy while a link or hash change is moving the page. */
function createProgrammaticScrollGuard(scope) {
  /** @type {ReturnType<typeof setTimeout> | null} */
  let timeout = null;

  const stop = () => {
    if (timeout === null) return;
    clearTimeout(timeout);
    timeout = null;
  };

  const start = () => {
    stop();
    timeout = setTimeout(() => {
      timeout = null;
    }, PROGRAMMATIC_SCROLL_TIMEOUT_MS);
  };

  scope.on(window, ["scrollend", "wheel", "touchstart"], stop, { passive: true });
  scope.addCleanup(stop);

  return { start, isActive: () => timeout !== null };
}

export function initLegalPage() {
  disposeLegalPage();

  const page = document.getElementById("legalPage");
  if (!page) return;

  const navLinks = Array.from(page.querySelectorAll(".legal-nav a"));
  const sections = Array.from(page.querySelectorAll(".legal-section[id]"));
  if (!sections.length) return;

  const scope = createRouteScope();
  legalScope = scope;

  const sectionById = new Map(sections.map((section) => [section.id, section]));
  const programmaticScroll = createProgrammaticScrollGuard(scope);

  const activateSection = (sectionId, { updateHash = false, scroll = false, scrollBehavior = null } = {}) => {
    const nextId = sectionById.has(sectionId) ? sectionId : sections[0].id;
    const sectionChanged = markActiveSection(sections, navLinks, nextId);

    if (updateHash && sectionChanged && currentHashId() !== nextId) {
      safeReplaceHistoryState(`${window.location.pathname}${window.location.search}#${nextId}`);
    }

    if (!scroll) return;
    const behavior = scrollBehavior || (prefersReducedMotion() ? "auto" : "smooth");
    // The first section sits directly below the hero header, so scrolling to the top avoids clipping it.
    if (nextId === sections[0].id) {
      window.scrollTo({ top: 0, left: 0, behavior });
    } else {
      sectionById.get(nextId).scrollIntoView({ behavior, block: "start" });
    }
  };

  navLinks.forEach((link) => {
    scope.on(link, "click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      programmaticScroll.start();
      activateSection(linkSectionId(link), { updateHash: true, scroll: true });
    });
  });

  scope.on(window, "hashchange", () => {
    const hash = currentHashId();
    if (hash && !sectionById.has(hash)) return;
    programmaticScroll.start();
    activateSection(hash || sections[0].id, { scroll: true });
  });

  let scrollRafId = 0;
  const syncActiveSectionFromScroll = () => {
    if (scope.isDisposed() || programmaticScroll.isActive() || scrollRafId) return;
    scrollRafId = window.requestAnimationFrame(() => {
      scrollRafId = 0;
      if (programmaticScroll.isActive()) return;
      const { id, updateHash } = sectionAtScrollPosition(sections);
      activateSection(id, { updateHash });
    });
  };
  scope.addCleanup(() => window.cancelAnimationFrame(scrollRafId));

  updateLegalNavHrefs(navLinks);
  scope.on(window, "scroll", syncActiveSectionFromScroll, { passive: true });

  const onExternalUpdate = () => {
    updateLegalNavHrefs(navLinks);
    syncActiveSectionFromScroll();
  };
  scope.on(window, [APP_EVENTS.languageChanged, "resize"], onExternalUpdate);

  const initialHash = currentHashId();
  if (initialHash && sectionById.has(initialHash)) {
    programmaticScroll.start();
    if (initialHash === sections[0].id) {
      activateSection(initialHash);
      window.scrollTo({ top: 0, left: 0, behavior: "instant" });
    } else {
      activateSection(initialHash, { scroll: true, scrollBehavior: "auto" });
    }
  } else {
    activateSection(sections[0].id);
    setManualScrollRestoration();
    window.scrollTo({ top: 0, left: 0, behavior: "instant" });
  }

  syncActiveSectionFromScroll();
}
