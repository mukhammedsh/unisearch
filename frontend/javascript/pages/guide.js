import { setManualScrollRestoration } from "../utils.js";
import { navigateToAppRoute, routeUniversities } from "../routes.js";
import { bindGuideExternalUpdates, requestUniversitiesTourOpen } from "./shared/cache.js";
import { sectionsInNavOrder, setupGuideSectionNavigation } from "./guide-navigation.js";
import { bindGuideLinkPreviews } from "./guide-link-preview.js";
import { setupGuideReadingSettings } from "./guide-reading-settings.js";
import { setupGuideEnhancements } from "./guide-enhancements.js";
import { renderGuideReference } from "./guide-reference.js";

function syncGuideSidebarOffset(page) {
  const navbar = document.querySelector(".navbar");
  const navbarHeight = navbar instanceof HTMLElement ? Math.ceil(navbar.getBoundingClientRect().height) : 72;
  page.style.setProperty("--guide-navbar-height", `${navbarHeight}px`);
  page.style.setProperty("--guide-sidebar-offset", `calc(${navbarHeight}px + var(--layout-page-gutter))`);
}

function updateGuideNavHrefs(navLinks) {
  navLinks.forEach((link) => {
    const hash = String(link.dataset.guideHash || link.getAttribute("href") || "").trim();
    if (!/^#guide-[a-z0-9-]+$/i.test(hash)) return;
    link.dataset.guideHash = hash;
    link.setAttribute("href", `${window.location.pathname}${window.location.search}${hash}`);
  });
}

/** @type {(() => void) | null} */
let activeGuideDispose = null;

export function disposeGuidePage() {
  activeGuideDispose?.();
  activeGuideDispose = null;
}

export function initGuidePage() {
  disposeGuidePage();

  const page = document.getElementById("guidePage");
  if (!page) return;

  const controller = new AbortController();
  const { signal } = controller;

  const navLinks = Array.from(page.querySelectorAll(".guide-nav a[href^='#guide-']"));
  const sections = sectionsInNavOrder(Array.from(page.querySelectorAll(".guide-section[id]")), navLinks);
  const guideNav = document.getElementById("guideNav");
  const backLink = page.querySelector(".guide-back");
  const launchTourBtn = document.getElementById("guideLaunchTourBtn");

  launchTourBtn?.addEventListener("click", () => {
    requestUniversitiesTourOpen();
    navigateToAppRoute(routeUniversities());
  }, { signal });

  backLink?.addEventListener("click", (event) => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;

    const historyIndex = window.history.state?.appRouteHistoryIndex;
    const hasAppRouteHistory = Number.isInteger(historyIndex) && historyIndex > 0;
    const hasSameOriginHistory = window.history.length > 1
      && document.referrer
      && new URL(document.referrer).origin === window.location.origin;
    if (!hasAppRouteHistory && !hasSameOriginHistory) return;

    event.preventDefault();
    window.history.back();
  }, { signal });

  const navControl = setupGuideSectionNavigation({
    page,
    navLinks,
    sections,
    guideNav,
    signal,
  });

  syncGuideSidebarOffset(page);
  setupGuideReadingSettings(page, signal);
  updateGuideNavHrefs(navLinks);
  renderGuideReference();
  const enhancements = setupGuideEnhancements({
    sections,
    sectionLabel: navControl.sectionLabel,
    syncVisitedLinks: navControl.syncVisitedLinks,
    signal,
  });
  const linkPreviews = bindGuideLinkPreviews({
    page,
    guideContent: page.querySelector(".guide-content"),
    resolveTarget: navControl.resolveTarget,
    groupLabel: navControl.groupLabel,
    signal,
  });

  const initialHash = String(window.location.hash || "").replace("#", "");
  const initialTarget = navControl.resolveTarget(initialHash);

  setManualScrollRestoration();
  window.scrollTo({ top: 0, left: 0, behavior: "instant" });
  navControl.activateSection(
    initialTarget?.sectionId || sections[0]?.id || "guide-unifit",
    { scroll: Boolean(initialTarget?.anchor), scrollBehavior: "instant", view: initialTarget ? "section" : "hub", anchor: initialTarget?.anchor || null }
  );

  window.addEventListener("resize", () => {
    syncGuideSidebarOffset(page);
  }, { signal });

  const disposeExternalUpdates = bindGuideExternalUpdates(() => {
    syncGuideSidebarOffset(page);
    updateGuideNavHrefs(navLinks);
    renderGuideReference();
    enhancements.refresh();
    navControl.refreshLabels();
    linkPreviews.refresh();
  });

  activeGuideDispose = () => {
    controller.abort();
    disposeExternalUpdates();
  };
}
