import { t, tFormat } from "../i18n.js";
import { heroIcon } from "../icons.js";
import { bindDialogDismiss, closeDialog, openDialog } from "../components/dialog.js";

/**
 * Phones and tablets show the guide as a topic list ("hub") that opens one section at a time
 * ("section"); the contents then live in a bottom sheet. Desktop always shows the sidebar and the
 * active section, so the view only changes the compact layout.
 * @typedef {"hub" | "section"} GuideView
 */
export const COMPACT_GUIDE_QUERY = "(max-width: 1024px)";

/** Heroicon chevrons for the mobile hub list items. */
function addHubArrows(navLinks, signal) {
  const arrows = [];
  navLinks.forEach((link) => {
    if (link.querySelector(".guide-nav-mobile-arrow")) return;
    const arrow = document.createElement("span");
    arrow.className = "guide-nav-mobile-arrow";
    arrow.setAttribute("aria-hidden", "true");
    arrow.innerHTML = heroIcon("chevron-right", "ui-icon ui-icon--16");
    link.append(arrow);
    arrows.push(arrow);
  });
  signal.addEventListener("abort", () => arrows.forEach((arrow) => arrow.remove()), { once: true });
}

function bindNavSheet({ navSheet, toggle, guideNav, placeNav, signal }) {
  if (!navSheet || !toggle) return;
  const disposeDismiss = bindDialogDismiss(navSheet);
  toggle.addEventListener("click", () => {
    placeNav();
    openDialog(navSheet);
    toggle.setAttribute("aria-expanded", "true");
    const current = guideNav?.querySelector('a[aria-current="location"]')
      || guideNav?.querySelector('a[aria-current="page"]');
    current?.scrollIntoView({ block: "nearest" });
  }, { signal });
  navSheet.addEventListener("close", () => {
    toggle.setAttribute("aria-expanded", "false");
  }, { signal });
  signal.addEventListener("abort", () => {
    disposeDismiss?.();
    if (navSheet.open) navSheet.close();
  }, { once: true });
}

/**
 * The contents list, the compact section bar, and the contents sheet.
 * @param {{
 *   page: HTMLElement,
 *   guideNav: HTMLElement | null,
 *   navLinks: HTMLAnchorElement[],
 *   compactLayout: MediaQueryList,
 *   signal: AbortSignal,
 * }} options
 */
export function createGuideContents({ page, guideNav, navLinks, compactLayout, signal }) {
  const navHome = document.getElementById("guideNavHome");
  const sheet = document.getElementById("guideNavSheet");
  const navSheet = sheet instanceof HTMLDialogElement ? sheet : null;
  const navSheetBody = document.getElementById("guideNavSheetBody");
  const mobileNavToggle = document.getElementById("guideMobileNavToggle");
  const contentsToggle = document.getElementById("guideContentsToggle");
  const hubLink = document.getElementById("guideHubLink");
  const barGroup = document.getElementById("guideSectionBarGroup");
  const barTitle = document.getElementById("guideSectionBarTitle");

  addHubArrows(navLinks, signal);

  /** @returns {GuideView} */
  const currentView = () => (page.getAttribute("data-guide-view") === "hub" ? "hub" : "section");

  const closeSheet = () => (navSheet ? closeDialog(navSheet) : Promise.resolve());

  // The one contents list moves between the hub and the sheet so links, labels, and listeners stay single.
  const placeNav = () => {
    if (!guideNav) return;
    const inSheet = compactLayout.matches && currentView() === "section";
    const home = inSheet ? navSheetBody : navHome;
    if (!inSheet) void closeSheet();
    if (home && guideNav.parentElement !== home) home.append(guideNav);
  };

  bindNavSheet({ navSheet, toggle: mobileNavToggle, guideNav, placeNav, signal });
  compactLayout.addEventListener("change", placeNav, { signal });
  contentsToggle?.addEventListener("click", () => {
    const open = contentsToggle.getAttribute("aria-expanded") === "true";
    contentsToggle.setAttribute("aria-expanded", String(!open));
  }, { signal });

  return {
    hubLink,
    currentView,
    closeSheet,
    isSheetOpen: () => Boolean(navSheet?.open),
    /** @param {GuideView} view */
    setView(view) {
      page.setAttribute("data-guide-view", view);
      placeNav();
    },
    /** @param {string} section @param {string} group */
    showCurrent(section, group) {
      if (barTitle) barTitle.textContent = section;
      if (barGroup) barGroup.textContent = group;
      mobileNavToggle?.setAttribute("aria-label", tFormat("guide.contents_current", { section }, `Contents: ${section}`));
      if (hubLink) {
        hubLink.setAttribute("href", `${window.location.pathname}${window.location.search}`);
        hubLink.setAttribute("aria-label", t("guide.all_topics", "All topics"));
      }
    },
  };
}
