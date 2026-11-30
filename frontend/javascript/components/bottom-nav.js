/* frontend/javascript/components/bottom-nav.js */

// Phone-only tab bar: Universities · Saved · Profile. CSS shows it at phone widths and
// hides it while a full-screen editor is open (profile section, comparison setup,
// filter sheet, search); this module renders the links, marks the current tab,
// and keeps the saved counter current.

import { heroIcon } from "../icons.js";
import { t, tFormat } from "../i18n.js";
import {
  isComparePath,
  isProfilePath,
  isSavedViewParams,
  isUniversitiesListPath,
  isUniversityDetailPath,
  routeProfile,
  routeSavedUniversities,
  routeUniversities,
} from "../routes.js";
import { ID_LIST_CHANGE_EVENT, readIdListStorage, SAVED_UNIVERSITIES_KEY } from "../pages/shared/cache.js";
import { prefersReducedMotion } from "../utils/runtime.js";

/** @typedef {"universities" | "saved" | "profile"} BottomNavTab */

/**
 * @typedef {object} BottomNavTabSpec
 * @property {BottomNavTab} id
 * @property {string} icon Heroicon name from icons.js.
 * @property {string} labelKey
 * @property {string} fallback English label used before the locale pack loads.
 * @property {() => string} href
 */

/** @type {BottomNavTabSpec[]} */
const TABS = [
  { id: "universities", icon: "building-office-2", labelKey: "nav.bottom.universities", fallback: "Universities", href: () => routeUniversities() },
  { id: "saved", icon: "star", labelKey: "nav.bottom.saved", fallback: "Saved", href: () => routeSavedUniversities() },
  { id: "profile", icon: "user-circle", labelKey: "nav.profile", fallback: "Profile", href: () => routeProfile() },
];

/** Counts above this show as "99+" so the badge keeps its size. */
const MAX_BADGE_COUNT = 99;

/**
 * The tab that owns a location. A university page and the comparison stay on the list they
 * were opened from (Universities or Saved), as a tab keeps its stack in native apps.
 * Pure, so the route-to-tab mapping can be unit tested.
 * @param {{ pathname: string, search: string }} location
 * @param {"universities" | "saved"} [listTab] The list the visitor came from.
 * @returns {BottomNavTab | null}
 */
export function resolveBottomNavTab({ pathname, search }, listTab = "universities") {
  if (isProfilePath(pathname)) return "profile";
  if (isUniversitiesListPath(pathname)) {
    return isSavedViewParams(new URLSearchParams(search || "")) ? "saved" : "universities";
  }
  if (isUniversityDetailPath(pathname) || isComparePath(pathname)) return listTab;
  return null;
}

/** The list last shown in this document; a full reload of a university page starts from Universities. */
let lastListTab = /** @type {"universities" | "saved"} */ ("universities");

function renderTab(tab) {
  const label = t(tab.labelKey, tab.fallback);
  // Language switches re-translate the label through this attribute.
  const labelAttr = `data-i18n=${JSON.stringify(tab.labelKey)}`;
  const isSaved = tab.id === "saved";
  // The badge is visual; screen readers hear the count after the label instead: "Saved (3)".
  const badge = isSaved ? `<span class="ui-counter ui-counter--accent bottom-nav__badge" data-bottom-nav-badge aria-hidden="true" hidden></span>` : "";
  const srCount = isSaved ? `<span class="sr-only" data-bottom-nav-count></span>` : "";
  return `
    <li class="bottom-nav__item">
      <a class="bottom-nav__link" href="${tab.href()}" data-bottom-nav-tab="${tab.id}">
        <span class="bottom-nav__icon">${heroIcon(tab.icon, "ui-icon ui-icon--24")}${badge}</span>
        <span class="bottom-nav__label" ${labelAttr}>${label}</span>${srCount}
      </a>
    </li>`;
}

function getNav() {
  return document.getElementById("bottomNav");
}

function syncSavedCount(nav = getNav()) {
  if (!nav) return;
  const count = readIdListStorage(SAVED_UNIVERSITIES_KEY).length;
  const badge = nav.querySelector("[data-bottom-nav-badge]");
  const srCount = nav.querySelector("[data-bottom-nav-count]");
  if (badge) {
    badge.hidden = count === 0;
    badge.textContent = count === 0 ? "" : (count > MAX_BADGE_COUNT ? `${MAX_BADGE_COUNT}+` : String(count));
  }
  if (srCount) {
    srCount.textContent = count > 0 ? ` ${tFormat("nav.bottom.saved_count", { count }, "({count})")}` : "";
  }
}

/** Mark the tab for the current route; call after every client-side route change. */
export function syncBottomNav() {
  const nav = getNav();
  if (!nav) return;
  const active = resolveBottomNavTab(window.location, lastListTab);
  if (active === "universities" || active === "saved") lastListTab = active;
  nav.querySelectorAll("[data-bottom-nav-tab]").forEach((link) => {
    const isActive = link.getAttribute("data-bottom-nav-tab") === active;
    link.classList.toggle("is-active", isActive);
    if (isActive) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  });
  syncSavedCount(nav);
}

/**
 * A second tap on the tab you are already on scrolls its list back to the top, as in native
 * apps; from a university page or the comparison, Universities still navigates to the catalog.
 * @param {MouseEvent} event
 */
function onNavClick(event) {
  const target = event.target instanceof Element ? event.target : null;
  const link = target?.closest("[data-bottom-nav-tab]");
  if (!link || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  const tab = link.getAttribute("data-bottom-nav-tab");
  const onTabRoot = tab === resolveBottomNavTab(window.location, lastListTab)
    && (isUniversitiesListPath(window.location.pathname) || isProfilePath(window.location.pathname));
  if (!onTabRoot) return;
  event.preventDefault();
  window.scrollTo({ top: 0, behavior: prefersReducedMotion() ? "auto" : "smooth" });
}

/** Insert the tab bar once per document; the shell keeps it across client-side routes. */
export function mountBottomNav() {
  if (getNav()) return;
  document.body.insertAdjacentHTML("beforeend", `
    <nav class="bottom-nav" id="bottomNav" aria-label="${t("nav.bottom.aria", "Main sections")}" data-i18n-aria-label="nav.bottom.aria">
      <ul class="bottom-nav__list">${TABS.map(renderTab).join("")}</ul>
    </nav>`);
  const nav = getNav();
  nav?.addEventListener("click", onNavClick);
  window.addEventListener(ID_LIST_CHANGE_EVENT, (event) => {
    if (event.detail?.key === SAVED_UNIVERSITIES_KEY) syncSavedCount();
  });
  // Another tab saved or removed a university.
  window.addEventListener("storage", (event) => {
    if (event.key === SAVED_UNIVERSITIES_KEY || event.key === null) syncSavedCount();
  });
  window.addEventListener("languageChanged", () => syncSavedCount());
  syncBottomNav();
}
