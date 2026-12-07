import { heroIcon } from "../icons.js";
import { tFormat } from "../i18n.js";

/**
 * Sets open/closed state on a collapsible TOC container and syncs its toggle button and `inert`.
 * @param {HTMLElement} collapse
 * @param {HTMLButtonElement | null} toggle
 * @param {boolean} open
 */
export function setNavCollapseOpen(collapse, toggle, open) {
  collapse.dataset.open = open ? "true" : "false";
  const inner = collapse.querySelector(":scope > .guide-nav-collapse__inner");
  if (inner instanceof HTMLElement) inner.inert = !open;
  if (toggle) toggle.setAttribute("aria-expanded", String(open));
}

/**
 * @typedef {{ target: HTMLElement, link: HTMLAnchorElement }} SubsectionEntry
 * @typedef {{
 *   section: HTMLElement,
 *   link: HTMLAnchorElement,
 *   row: HTMLElement,
 *   toggle: HTMLButtonElement,
 *   collapse: HTMLElement,
 *   list: HTMLUListElement,
 *   entries: SubsectionEntry[],
 * }} SubsectionTree
 */

/**
 * Scroll positions at which each subsection becomes the current one.
 * @param {SubsectionEntry[]} entries
 * @returns {number[]}
 */
function subsectionOffsets(entries) {
  if (!entries.length) return [];
  const pageInset = parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop) || 0;
  const headingInset = parseFloat(getComputedStyle(entries[0].target).scrollMarginTop) || 0;
  const offsets = entries.map(({ target }) => Math.max(0, window.scrollY + target.getBoundingClientRect().top - pageInset - headingInset));
  const limit = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
  const last = offsets.at(-1) ?? 0;
  const first = offsets[0];
  const maxStart = limit / (entries.length + 2);
  if (last <= limit && first <= maxStart) return offsets;
  // Short articles run out of scroll space before headings can reach the header.
  // Spread those headings over the distance the reader can actually scroll.
  const start = Math.min(first, maxStart);
  const end = Math.min(last, limit * 0.9);
  const span = last - first;
  return offsets.map((offset) => (span ? start + ((offset - first) / span) * (end - start) : end));
}

/**
 * @param {HTMLElement} section
 * @returns {SubsectionEntry[]}
 */
function readSectionEntries(section) {
  return [...section.querySelectorAll(".guide-doc :is(h3[id], h4[id], .guide-subsection[id])")]
    .filter((target) => target instanceof HTMLElement)
    .map((target) => {
      const heading = target.querySelector("h3, h4") || target;
      const headingText = Array.from(heading.childNodes)
        .filter((node) => !(node instanceof HTMLElement && node.classList.contains("guide-anchor-copy")))
        .map((node) => node.textContent || "")
        .join("")
        .trim();
      const link = document.createElement("a");
      link.href = `${window.location.pathname}${window.location.search}#${target.id}`;
      link.textContent = headingText;
      return { target, link };
    });
}

/** @param {SubsectionEntry[]} entries */
function listItems(entries) {
  return entries.map(({ link }) => {
    const item = document.createElement("li");
    item.append(link);
    return item;
  });
}

/**
 * Wraps a contents link in a row with a toggle and adds the collapsible subsection list after it.
 * @param {{ section: HTMLElement, parentLink: HTMLAnchorElement, entries: SubsectionEntry[], toggleLabel: string, signal: AbortSignal }} options
 * @returns {SubsectionTree}
 */
function createTree({ section, parentLink, entries, toggleLabel, signal }) {
  const row = document.createElement("div");
  row.className = "guide-nav-item";
  const toggle = document.createElement("button");
  toggle.type = "button";
  toggle.className = "ui-btn ui-btn--icon ui-btn--ghost guide-nav-item__toggle";
  toggle.setAttribute("aria-label", toggleLabel);
  toggle.setAttribute("aria-expanded", "false");
  toggle.innerHTML = `<span class="guide-nav-chevron" aria-hidden="true">${heroIcon("chevron-down", "ui-icon ui-icon--14")}</span>`;

  const collapse = document.createElement("div");
  collapse.className = "guide-nav-collapse";
  const inner = document.createElement("div");
  inner.className = "guide-nav-collapse__inner";
  const list = document.createElement("ul");
  list.className = "guide-subsections";
  list.replaceChildren(...listItems(entries));
  inner.append(list);
  collapse.append(inner);

  parentLink.replaceWith(row);
  row.append(parentLink, toggle);
  row.after(collapse);

  toggle.addEventListener("click", () => {
    setNavCollapseOpen(collapse, toggle, collapse.dataset.open !== "true");
  }, { signal });

  return { section, link: parentLink, row, toggle, collapse, list, entries };
}

/** @param {SubsectionTree} tree */
function removeTree(tree) {
  tree.collapse.remove();
  tree.toggle.remove();
  tree.row.replaceWith(tree.link);
}

/**
 * Keeps collapsible subsection trees for every Guide article with headings,
 * auto-opening the active article's subsections while keeping manual toggle control.
 * @param {{
 *   sections: HTMLElement[],
 *   navLinkFor: (id: string) => HTMLAnchorElement | undefined,
 *   signal: AbortSignal,
 * }} options
 */
export function setupGuideSubsections({ sections, navLinkFor, signal }) {
  /** @type {Map<string, SubsectionTree>} */
  const trees = new Map();
  /** @type {HTMLElement | null} */
  let activeArticle = null;
  let frame = 0;

  const activeEntries = () => (activeArticle ? (trees.get(activeArticle.id)?.entries || []) : []);

  /** @param {HTMLElement | null} target */
  function markCurrent(target) {
    for (const tree of trees.values()) {
      const current = tree.list.querySelector("[aria-current]");
      const next = tree.section === activeArticle
        ? tree.entries.find((entry) => entry.target === target)?.link || null
        : null;
      if (current === next) continue;
      current?.removeAttribute("aria-current");
      next?.setAttribute("aria-current", "location");
    }
  }

  function refreshCurrent() {
    const entries = activeEntries();
    if (frame || !entries.length) return;
    frame = window.requestAnimationFrame(() => {
      frame = 0;
      const currentEntries = activeEntries();
      if (!currentEntries.length || !activeArticle?.getClientRects().length || window.scrollY <= 0) {
        if (window.scrollY <= 0 && document.documentElement.scrollHeight > window.innerHeight) markCurrent(null);
        return;
      }
      const index = subsectionOffsets(currentEntries).findLastIndex((offset) => offset <= window.scrollY + 1);
      markCurrent(currentEntries[index]?.target || null);
    });
  }

  /** @param {HTMLElement} section */
  function syncTree(section) {
    const parentLink = navLinkFor(section.id);
    if (!parentLink) return;
    const entries = readSectionEntries(section);
    const existing = trees.get(section.id);

    if (!entries.length) {
      if (existing) {
        removeTree(existing);
        trees.delete(section.id);
      }
      return;
    }

    const sectionTitle = String(parentLink.textContent || "").trim() || section.id;
    const toggleLabel = tFormat("guide.nav.toggle_subsections", { section: sectionTitle }, `Toggle subsections for ${sectionTitle}`);

    if (existing) {
      const activeHref = existing.list.querySelector('[aria-current="location"]')?.getAttribute("href") || "";
      existing.entries = entries;
      existing.toggle.setAttribute("aria-label", toggleLabel);
      if (activeHref) entries.find(({ link }) => link.getAttribute("href") === activeHref)?.link.setAttribute("aria-current", "location");
      existing.list.replaceChildren(...listItems(entries));
      return;
    }

    const tree = createTree({ section, parentLink, entries, toggleLabel, signal });
    setNavCollapseOpen(tree.collapse, tree.toggle, activeArticle === section);
    trees.set(section.id, tree);
  }

  function rebuildAll() {
    sections.forEach((section) => syncTree(section));
    refreshCurrent();
  }

  window.addEventListener("scroll", refreshCurrent, { signal, passive: true });
  window.addEventListener("resize", refreshCurrent, { signal });
  signal.addEventListener("abort", () => {
    window.cancelAnimationFrame(frame);
    trees.forEach(removeTree);
    trees.clear();
  }, { once: true });

  rebuildAll();

  return {
    markCurrent,
    rebuildAll,
    /** @param {HTMLElement} target @param {ScrollBehavior} behavior */
    scrollTo(target, behavior) {
      const entries = activeEntries();
      const index = entries.findIndex((entry) => entry.target === target);
      if (index < 0) {
        target.scrollIntoView({ block: "start", behavior });
        return;
      }
      window.scrollTo({ top: Math.ceil(subsectionOffsets(entries)[index]), behavior });
    },
    /** @param {HTMLElement} section */
    show(section) {
      activeArticle = section;
      syncTree(section);
      const tree = trees.get(section.id);
      if (tree) {
        // Auto-open the entered article's subsections while still letting the user close them manually.
        setNavCollapseOpen(tree.collapse, tree.toggle, true);
      }
      markCurrent(null);
      refreshCurrent();
    },
  };
}
