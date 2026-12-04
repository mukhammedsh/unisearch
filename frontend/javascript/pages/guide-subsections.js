/**
 * Keeps the active article's subsection shortcuts in the shared contents list.
 * @param {AbortSignal} signal
 */
export function setupGuideSubsections(signal) {
  const list = document.createElement("ul");
  list.className = "guide-subsections";
  /** @type {{ target: HTMLElement, link: HTMLAnchorElement }[]} */
  let entries = [];
  /** @type {HTMLElement | null} */
  let article = null;
  let frame = 0;

  /** @param {HTMLElement | null} target */
  function markCurrent(target) {
    const next = entries.find((entry) => entry.target === target)?.link;
    const current = list.querySelector("[aria-current]");
    if (current === next) return;
    current?.removeAttribute("aria-current");
    next?.setAttribute("aria-current", "location");
  }

  function refreshCurrent() {
    if (frame || !entries.length) return;
    frame = window.requestAnimationFrame(() => {
      frame = 0;
      const first = entries[0]?.target;
      if (!first || !article?.getClientRects().length) return;
      // Match the sticky header clearance used by the existing subsection jumps.
      const pageInset = parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop) || 0;
      const top = pageInset + parseFloat(getComputedStyle(first).scrollMarginTop) + 2;
      const current = entries.findLast(({ target }) => target.getBoundingClientRect().top <= top);
      markCurrent(current?.target || null);
    });
  }

  window.addEventListener("scroll", refreshCurrent, { signal, passive: true });
  window.addEventListener("resize", refreshCurrent, { signal });
  signal.addEventListener("abort", () => {
    window.cancelAnimationFrame(frame);
    list.remove();
  }, { once: true });

  return {
    markCurrent,
    /**
     * @param {HTMLElement} section
     * @param {HTMLAnchorElement | undefined} parentLink
     */
    show(section, parentLink) {
      article = section;
      entries = [...section.querySelectorAll("h3[id], h4[id], .guide-subsection[id]")]
        .filter((target) => target instanceof HTMLElement)
        .map((target) => {
          const link = document.createElement("a");
          link.href = `${window.location.pathname}${window.location.search}#${target.id}`;
          link.textContent = (target.querySelector("h3, h4") || target).textContent.trim();
          return { target, link };
        });
      list.replaceChildren(...entries.map(({ link }) => {
        const item = document.createElement("li");
        item.append(link);
        return item;
      }));
      if (entries.length && parentLink) parentLink.after(list);
      else list.remove();
      refreshCurrent();
    },
  };
}
