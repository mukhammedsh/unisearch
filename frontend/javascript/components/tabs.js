/**
 * Shared behaviour for `.ui-tabs` bars.
 *
 * A bar that switches sections is a WAI-ARIA tablist: one tab stop (roving `tabindex`), arrow keys,
 * Home and End move focus and selection together, and `aria-selected` drives the style.
 * A bar that narrows one list (a study level filter, the saved-universities scope) is a `role="group"`
 * of `aria-pressed` buttons: each button is its own tab stop and needs no key handling.
 */
import { escapeHtml, escapeHtmlAttr } from "../utils/format.js";
import { setupSlidingIndicator } from "../utils/selects.js";

const NEXT_KEYS = { ArrowRight: 1, ArrowLeft: -1 };

/**
 * Wires a tablist whose `[role="tab"]` children already carry their initial `aria-selected` state.
 * @param {HTMLElement | null} tablist Element with `role="tablist"`.
 * @param {{
 *   onSelect?: (tab: HTMLElement, detail: { previous: HTMLElement | null, animate: boolean }) => void,
 *   indicator?: boolean,
 * }} [options] `onSelect` shows the matching panel; `indicator: false` keeps the static underline
 *   (for bars that are re-rendered on every choice).
 * @returns {((tab: HTMLElement, options?: { animate?: boolean }) => void) | null} Selects a tab from code.
 */
export function setupTabs(tablist, { onSelect, indicator = true } = {}) {
  if (!tablist || tablist.dataset.tabsBound === "1") return null;
  tablist.dataset.tabsBound = "1";
  const tabs = () => Array.from(tablist.querySelectorAll('[role="tab"]'));
  const selectedTab = () => tabs().find((tab) => tab.getAttribute("aria-selected") === "true") || null;
  let updateIndicator = null;

  const select = (tab, { animate = true } = {}) => {
    const previous = selectedTab();
    if (!tab || (animate && tab === previous)) return;
    for (const item of tabs()) {
      const isSelected = item === tab;
      item.setAttribute("aria-selected", isSelected ? "true" : "false");
      item.setAttribute("tabindex", isSelected ? "0" : "-1");
    }
    if (animate) tab.scrollIntoView?.({ block: "nearest", inline: "nearest" });
    onSelect?.(tab, { previous, animate });
    updateIndicator?.();
  };

  select(selectedTab() || tabs()[0], { animate: false });

  tablist.addEventListener("click", (event) => {
    const tab = event.target instanceof Element ? event.target.closest('[role="tab"]') : null;
    if (tab && tablist.contains(tab)) select(tab);
  });

  tablist.addEventListener("keydown", (event) => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const tab = event.target instanceof Element ? event.target.closest('[role="tab"]') : null;
    const list = tabs();
    const index = list.indexOf(tab);
    if (index < 0) return;
    let nextIndex = -1;
    if (event.key in NEXT_KEYS) nextIndex = (index + NEXT_KEYS[event.key] + list.length) % list.length;
    else if (event.key === "Home") nextIndex = 0;
    else if (event.key === "End") nextIndex = list.length - 1;
    if (nextIndex < 0) return;
    event.preventDefault();
    // Selection follows focus. A bar that re-renders on select moves focus itself (see `renderKeepingFocus`).
    list[nextIndex].focus();
    select(list[nextIndex]);
  });

  if (indicator) updateIndicator = setupSlidingIndicator(tablist, ".ui-tabs__tab");
  return select;
}

/**
 * Re-renders a region and, when focus was inside it, moves focus to the new control whose `attr`
 * equals `value`, so a choice made from the keyboard keeps its place.
 * @param {HTMLElement} container
 * @param {string} attr Data attribute that identifies the control, such as `data-program-level`.
 * @param {string} value
 * @param {() => void} render
 */
export function renderKeepingFocus(container, attr, value, render) {
  const hadFocus = container.contains(document.activeElement);
  render();
  if (!hadFocus) return;
  const target = Array.from(container.querySelectorAll(`[${attr}]`)).find((node) => node.getAttribute(attr) === value);
  target?.focus({ preventScroll: true });
}

/**
 * Markup for a single-choice filter bar of `aria-pressed` buttons, such as a study level filter.
 * @param {{
 *   label: string,
 *   attr: string,
 *   activeKey: string,
 *   items: Array<{ key: string, label: string }>,
 *   className?: string,
 *   itemAttrs?: string,
 * }} options `attr` is the data attribute that carries each item's key; `itemAttrs` is extra
 *   pre-escaped attribute markup shared by every button.
 * @returns {string}
 */
export function renderFilterTabs({ label, attr, activeKey, items, className = "", itemAttrs = "" }) {
  const buttons = items.map(({ key, label: text }) => `<button type="button" class="ui-tabs__tab"${itemAttrs ? ` ${itemAttrs}` : ""} ${attr}="${escapeHtmlAttr(key)}" aria-pressed="${key === activeKey ? "true" : "false"}">${escapeHtml(text)}</button>`);
  return `<div class="ui-tabs ui-tabs--sm${className ? ` ${className}` : ""}" role="group" aria-label="${escapeHtmlAttr(label)}">${buttons.join("")}</div>`;
}
