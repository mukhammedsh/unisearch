import { heroIcon } from "../icons.js";
import { t, tFormat } from "../i18n.js";

/** @type {Record<string, string[]>} */
const RELATED_SECTIONS = {
  "guide-start": ["guide-unifit", "guide-admission", "guide-comparison"],
  "guide-unifit": ["guide-ml", "guide-unichance", "guide-tags"],
  "guide-ml": ["guide-unifit", "guide-tags"],
  "guide-unichance": ["guide-unifit", "guide-exam-basics", "guide-admission"],
  "guide-comparison": ["guide-unifit", "guide-admission", "guide-tags"],
  "guide-tags": ["guide-unifit", "guide-unichance", "guide-comparison"],
  "guide-admission": ["guide-exam-basics", "guide-academic-exams", "guide-language-exams"],
  "guide-exam-basics": ["guide-admission", "guide-academic-exams", "guide-language-exams"],
  "guide-academic-exams": ["guide-exam-basics", "guide-language-exams", "guide-unichance"],
  "guide-language-exams": ["guide-exam-basics", "guide-academic-exams", "guide-admission"],
  "guide-glossary": ["guide-start", "guide-unifit", "guide-admission"],
};

const COPY_FEEDBACK_MS = 2000;

/**
 * Adds Wikipedia-style heading anchor copy buttons and "See also" related article blocks.
 * @param {{
 *   sections: HTMLElement[],
 *   sectionLabel: (id: string) => string,
 *   syncVisitedLinks: () => void,
 *   signal?: AbortSignal,
 * }} options
 */
export function setupGuideEnhancements({ sections, sectionLabel, syncVisitedLinks, signal }) {
  const listeners = new AbortController();
  const listenerSignal = listeners.signal;
  /** @type {WeakMap<HTMLButtonElement, number>} */
  const timers = new WeakMap();
  let lastAnnouncement = "";
  let disposed = false;

  /**
   * @param {HTMLButtonElement} button
   * @param {boolean} ok
   */
  const reportCopy = (button, ok) => {
    const status = button.nextElementSibling;
    const activeTimer = timers.get(button);
    if (activeTimer) window.clearTimeout(activeTimer);
    button.removeAttribute("data-copied");
    button.removeAttribute("data-failed");

    let message = ok
      ? t("guide.anchor.copied", "Copied")
      : t("guide.anchor.copy_failed", "Copy failed");
    if (message === lastAnnouncement) message += "\u00A0";
    lastAnnouncement = message;

    if (status instanceof HTMLElement) status.textContent = "";
    void button.offsetWidth;
    button.setAttribute(ok ? "data-copied" : "data-failed", "");
    window.requestAnimationFrame(() => {
      if (!disposed && status instanceof HTMLElement) status.textContent = message;
    });
    const timer = window.setTimeout(() => {
      if (disposed) return;
      button.removeAttribute("data-copied");
      button.removeAttribute("data-failed");
      if (status instanceof HTMLElement) status.textContent = "";
    }, COPY_FEEDBACK_MS);
    timers.set(button, timer);
  };

  /**
   * @param {HTMLButtonElement} button
   * @param {string} targetId
   */
  const copyAnchorLink = async (button, targetId) => {
    const url = `${window.location.origin}${window.location.pathname}${window.location.search}#${targetId}`;
    try {
      await navigator.clipboard.writeText(url);
      reportCopy(button, true);
    } catch {
      reportCopy(button, false);
    }
  };

  /**
   * @param {HTMLElement} heading
   * @param {string} targetId
   */
  const attachCopyControl = (heading, targetId) => {
    if (!targetId) return;
    const title = String(heading.textContent || "").trim();
    const label = tFormat("guide.anchor.copy_link", { heading: title }, `Copy link to ${title}`);

    let wrapper = heading.parentElement;
    if (!(wrapper instanceof HTMLElement) || !wrapper.classList.contains("guide-heading-anchor")) {
      wrapper = document.createElement("div");
      wrapper.className = `guide-heading-anchor guide-heading-anchor--${heading.tagName.toLowerCase()}`;
      heading.replaceWith(wrapper);
      wrapper.append(heading);
    }

    let copyWrap = wrapper.querySelector(":scope > .guide-anchor-copy");
    if (!(copyWrap instanceof HTMLElement)) {
      copyWrap = document.createElement("span");
      copyWrap.className = "guide-anchor-copy";

      const button = document.createElement("button");
      button.type = "button";
      button.className = "ui-btn ui-btn--icon ui-btn--ghost guide-anchor-copy__btn";
      button.dataset.guideCopyTarget = targetId;
      button.innerHTML = `<span class="guide-anchor-copy__icon guide-anchor-copy__icon--link" aria-hidden="true">${heroIcon("link", "ui-icon ui-icon--14")}</span><span class="guide-anchor-copy__icon guide-anchor-copy__icon--check" aria-hidden="true">${heroIcon("check", "ui-icon ui-icon--14")}</span>`;

      const status = document.createElement("span");
      status.className = "guide-anchor-copy__status";
      status.setAttribute("role", "status");

      copyWrap.append(button, status);
      wrapper.append(copyWrap);
    }

    const button = copyWrap.querySelector(".guide-anchor-copy__btn");
    if (button instanceof HTMLButtonElement) {
      button.dataset.guideCopyTarget = targetId;
      button.setAttribute("aria-label", label);
    }
  };

  /** @param {HTMLElement} section */
  const renderSeeAlso = (section) => {
    const relatedIds = RELATED_SECTIONS[section.id];
    if (!relatedIds?.length) return;

    let aside = section.querySelector(":scope > .guide-see-also");
    if (!(aside instanceof HTMLElement)) {
      aside = document.createElement("aside");
      aside.className = "guide-see-also";
      section.append(aside);
    }

    const headingId = `${section.id}-see-also`;
    aside.setAttribute("aria-labelledby", headingId);

    const heading = document.createElement("h3");
    heading.className = "guide-see-also__title";
    heading.id = headingId;
    heading.textContent = t("guide.see_also", "See also");

    const list = document.createElement("ul");
    list.className = "guide-see-also__list";

    for (const targetId of relatedIds) {
      const item = document.createElement("li");
      const link = document.createElement("a");
      link.className = "guide-see-also__link";
      link.setAttribute("href", `guide.html#${targetId}`);
      link.textContent = sectionLabel(targetId);
      item.append(link);
      list.append(item);
    }

    aside.innerHTML = "";
    aside.append(heading, list);
  };

  const refresh = () => {
    if (disposed) return;
    for (const section of sections) {
      const mainHeading = section.querySelector(":scope > h2, :scope > .guide-heading-anchor > h2");
      if (mainHeading instanceof HTMLElement) {
        attachCopyControl(mainHeading, section.id);
      }

      section.querySelectorAll("h3[id], h4[id], .guide-subsection[id] > h4, .guide-subsection[id] > .guide-heading-anchor > h4").forEach((heading) => {
        if (!(heading instanceof HTMLElement)) return;
        const subsection = heading.closest(".guide-subsection[id]");
        const targetId = heading.id || (subsection instanceof HTMLElement ? subsection.id : "");
        if (targetId) attachCopyControl(heading, targetId);
      });

      renderSeeAlso(section);
    }
    syncVisitedLinks();
  };

  const guideContent = sections[0]?.closest(".guide-content");
  guideContent?.addEventListener("click", (event) => {
    if (!(event.target instanceof Element)) return;
    const button = event.target.closest(".guide-anchor-copy__btn");
    if (!(button instanceof HTMLButtonElement)) return;
    const targetId = String(button.dataset.guideCopyTarget || "").trim();
    if (!targetId) return;
    void copyAnchorLink(button, targetId);
  }, { signal: listenerSignal });

  const dispose = () => {
    if (disposed) return;
    disposed = true;
    listeners.abort();
    signal?.removeEventListener("abort", dispose);
    for (const section of sections) {
      section.querySelector(":scope > .guide-see-also")?.remove();
      section.querySelectorAll(".guide-heading-anchor").forEach((wrapper) => {
        const heading = wrapper.querySelector(":scope > h2, :scope > h3, :scope > h4");
        if (heading) wrapper.replaceWith(heading);
      });
    }
  };

  if (signal) {
    if (signal.aborted) {
      dispose();
      return { refresh, dispose };
    }
    signal.addEventListener("abort", dispose, { once: true });
  }

  refresh();
  return { refresh, dispose };
}
