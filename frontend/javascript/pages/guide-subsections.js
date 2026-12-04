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

  function subsectionOffsets() {
    const pageInset = parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop) || 0;
    const headingInset = parseFloat(getComputedStyle(entries[0].target).scrollMarginTop) || 0;
    const offsets = entries.map(({ target }) => Math.max(0, window.scrollY + target.getBoundingClientRect().top - pageInset - headingInset));
    const limit = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
    const last = offsets.at(-1) ?? 0;
    if (last <= limit) return offsets;
    // Short articles run out of scroll space before the last heading can reach the header.
    // Spread those headings over the distance the reader can actually scroll.
    const first = offsets[0];
    const start = Math.min(first, limit / (entries.length + 1));
    const span = last - first;
    return offsets.map((offset) => span ? start + (offset - first) / span * (limit - start) : limit);
  }

  function refreshCurrent() {
    if (frame || !entries.length) return;
    frame = window.requestAnimationFrame(() => {
      frame = 0;
      if (!entries.length || !article?.getClientRects().length || window.scrollY <= 0) {
        if (window.scrollY <= 0 && document.documentElement.scrollHeight > window.innerHeight) markCurrent(null);
        return;
      }
      const index = subsectionOffsets().findLastIndex((offset) => offset <= window.scrollY + 1);
      markCurrent(entries[index]?.target || null);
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
    /** @param {HTMLElement} target @param {ScrollBehavior} behavior */
    scrollTo(target, behavior) {
      const index = entries.findIndex((entry) => entry.target === target);
      if (index < 0) {
        target.scrollIntoView({ block: "start", behavior });
        return;
      }
      window.scrollTo({ top: Math.ceil(subsectionOffsets()[index]), behavior });
    },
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
