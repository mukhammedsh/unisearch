import { setupTabs } from "../../components/tabs.js";
import { t } from "../../i18n.js";
import { heroIcon } from "../../icons.js";
import { replayMotion } from "../../utils/runtime.js";

/** Sub-pixel slack so a tab bar resting at an edge does not count as scrollable in that direction. */
const EDGE_TOLERANCE = 1;

function scrollBehavior() {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth";
}

function ensureNavigation(tabs) {
  let nav = tabs.closest(".d-tabs-nav");
  if (nav) return nav;
  nav = document.createElement("div");
  nav.className = "d-tabs-nav";
  tabs.before(nav);
  nav.append(tabs);
  nav.insertAdjacentHTML("afterbegin", '<button type="button" data-tabs-previous></button>');
  nav.insertAdjacentHTML("beforeend", '<button type="button" data-tabs-next></button>');
  return nav;
}

/**
 * The tab bar sticks under the site header, so the page scrolls to the content that follows the bar
 * rather than to the bar itself (a stuck bar already counts as in view). The page moves only when the reader is
 * past the start of the section: from the cover above, the new section is already below the bar.
 * @param {HTMLElement} nav The sticky `.d-tabs-nav` bar.
 */
function revealSectionStart(nav) {
  // The first rendered block after the bar: the admissions choice summary on some tabs, otherwise the panes.
  let content = nav.nextElementSibling;
  while (content && content.getClientRects().length === 0) content = content.nextElementSibling;
  if (!content) return;
  const stickyTop = Number.parseFloat(getComputedStyle(nav).top) || 0;
  const target = content.getBoundingClientRect().top + window.scrollY - stickyTop - nav.offsetHeight;
  // The whole section is replaced at once, so an instant move reads better than a long smooth ride through it.
  if (window.scrollY > target + EDGE_TOLERANCE) window.scrollTo({ top: target, behavior: "instant" });
}

/**
 * Binds the university section tabs to their `.d-tab-pane` panels. A changed section enters from the
 * side of the tab the user moved toward; the first selection is still.
 * @param {ParentNode | null} card Element that contains the `.d-tabs` tab list and the panes.
 */
export function setupUniversityTabs(card) {
  const panes = Array.from(card?.querySelectorAll(".d-tab-pane") || []);
  setupTabs(card?.querySelector(".d-tabs") || null, {
    onSelect: (tab, { previous, animate }) => {
      const targetId = tab.dataset.tab;
      previous?.classList.remove("active");
      tab.classList.add("active");
      for (const pane of panes) {
        const isActive = pane.id === targetId;
        pane.classList.toggle("active", isActive);
        pane.hidden = !isActive;
      }
      const targetPane = panes.find((pane) => pane.id === targetId);
      if (!animate || !targetPane || !previous) return;
      const tabs = [...tab.parentElement.children];
      replayMotion(targetPane, tabs.indexOf(tab) > tabs.indexOf(previous) ? "motion-tab-forward" : "motion-tab-back", { timeoutMs: 320 });
    },
  });
}

/**
 * Makes the university section tabs usable when they do not fit the width: the active tab is kept in view,
 * previous/next buttons appear only while the bar overflows, and the URL hash follows a user's tab choice.
 * The tab list keeps its own ARIA roles and keyboard handling from `setupUniversityTabs`.
 * @param {ParentNode | null} card Element that contains the `.d-tabs` tab list.
 * @returns {() => void} Removes every listener and observer added here.
 */
export function mountTabsNavigation(card) {
  const tabs = card?.querySelector(".d-tabs");
  if (!tabs) return () => {};
  const nav = ensureNavigation(tabs);
  const previous = nav.querySelector("[data-tabs-previous]");
  const next = nav.querySelector("[data-tabs-next]");
  for (const [button, key, icon] of [[previous, "previous_tabs", "chevron-left"], [next, "next_tabs", "chevron-right"]]) {
    button.setAttribute("aria-label", t(`university.admissions.reading.${key}`));
    button.innerHTML = heroIcon(icon, "ui-icon ui-icon--16");
  }

  const update = () => {
    const maxScroll = tabs.scrollWidth - tabs.clientWidth;
    nav.toggleAttribute("data-scrollable", maxScroll > EDGE_TOLERANCE);
    previous.disabled = tabs.scrollLeft <= EDGE_TOLERANCE;
    next.disabled = tabs.scrollLeft >= maxScroll - EDGE_TOLERANCE;
  };
  const centerTab = (tab, behavior) => {
    if (tabs.scrollWidth <= tabs.clientWidth) return;
    tabs.scrollTo({ left: Math.max(0, tab.offsetLeft - (tabs.clientWidth - tab.offsetWidth) / 2), behavior });
  };
  const onTabClick = (event) => {
    const button = event.target.closest("[data-tab]");
    if (!button) return;
    centerTab(button, scrollBehavior());
    if (!event.isTrusted) return;
    const nextUrl = new URL(window.location.href);
    nextUrl.hash = `#${button.dataset.tab}`;
    window.history.replaceState(window.history.state, "", nextUrl);
    revealSectionStart(nav);
  };

  // The buttons overlay the bar edges, so a step scrolls to the first tab hidden under a button and puts it
  // right beside that button: no label stays half-covered by an arrow after a step.
  const allTabs = () => [...tabs.querySelectorAll("[data-tab]")];
  const stepBy = (direction) => {
    const zone = (direction > 0 ? next : previous).offsetWidth;
    const visibleStart = tabs.scrollLeft + zone;
    const visibleEnd = tabs.scrollLeft + tabs.clientWidth - zone;
    const target = direction > 0
      ? allTabs().find((tab) => tab.offsetLeft + tab.offsetWidth > visibleEnd + EDGE_TOLERANCE)
      : allTabs().toReversed().find((tab) => tab.offsetLeft < visibleStart - EDGE_TOLERANCE);
    const fallback = tabs.scrollLeft + direction * tabs.clientWidth / 2;
    let left = !target ? fallback
      : direction > 0 ? target.offsetLeft - zone : target.offsetLeft + target.offsetWidth - (tabs.clientWidth - zone);
    if (direction > 0 && left <= tabs.scrollLeft + EDGE_TOLERANCE) left = fallback;
    if (direction < 0 && left >= tabs.scrollLeft - EDGE_TOLERANCE) left = fallback;
    tabs.scrollTo({ left: Math.max(0, left), behavior: scrollBehavior() });
  };
  previous.onclick = () => stepBy(-1);
  next.onclick = () => stepBy(1);
  tabs.addEventListener("scroll", update, { passive: true });
  tabs.addEventListener("click", onTabClick);
  // The tab widths change with the interface language and with the card becoming visible.
  const resizeObserver = new ResizeObserver(update);
  resizeObserver.observe(tabs);
  for (const tab of tabs.querySelectorAll("[data-tab]")) resizeObserver.observe(tab);

  // A tab chosen by a link, the keyboard or a changed route comes into view too, not only one the user clicks.
  const selectedTab = () => tabs.querySelector('[role="tab"][aria-selected="true"]');
  const selectionObserver = new MutationObserver(() => {
    const tab = selectedTab();
    if (tab) centerTab(tab, scrollBehavior());
  });
  selectionObserver.observe(tabs, { attributes: true, attributeFilter: ["aria-selected"], subtree: true });

  const activeTab = selectedTab();
  if (activeTab) centerTab(activeTab, "auto");
  update();

  return () => {
    tabs.removeEventListener("scroll", update);
    tabs.removeEventListener("click", onTabClick);
    resizeObserver.disconnect();
    selectionObserver.disconnect();
    previous.onclick = null;
    next.onclick = null;
  };
}
