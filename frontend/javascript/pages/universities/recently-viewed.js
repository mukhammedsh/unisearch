import {
  animateElementOut,
  escapeHtml,
  escapeHtmlAttr,
  motionPress,
  replayMotion,
} from "../../utils.js";
import { getCurrentLanguage, t, tFormat } from "../../i18n.js";
import { routeUniversityDetail } from "../../routes.js";
import {
  clearRecentUniversities,
  readRecentUniversities,
  rememberRecentUniversity,
  removeRecentUniversity,
} from "../shared/cache.js";
import { renderInlineIcon } from "../shared/ui-format.js";

const LOCALE_BY_LANG = {
  eng: "en-US",
  rus: "ru-RU",
  kaz: "kk-KZ",
};

/**
 * @param {Date} date
 * @returns {number}
 */
function localDayStartMs(date) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
}

/**
 * Format a university visit timestamp into a localized label, tooltip title, and ISO datetime.
 * @param {number | null | undefined} visitedAt
 * @param {{ lang?: string, now?: Date }} [options]
 * @returns {{ label: string, title: string, iso: string }}
 */
export function formatRecentVisitDate(visitedAt, { lang = getCurrentLanguage(), now = new Date() } = {}) {
  if (typeof visitedAt !== "number" || !Number.isFinite(visitedAt) || visitedAt <= 0) {
    return { label: "", title: "", iso: "" };
  }
  const date = new Date(visitedAt);
  if (Number.isNaN(date.getTime())) {
    return { label: "", title: "", iso: "" };
  }

  const locale = LOCALE_BY_LANG[lang] || "en-US";
  const dayDiff = Math.round((localDayStartMs(now) - localDayStartMs(date)) / 86_400_000);
  const hourFormat = lang === "eng" ? "numeric" : "2-digit";
  const timeText = new Intl.DateTimeFormat(locale, {
    hour: hourFormat,
    minute: "2-digit",
  }).format(date);

  let label = "";
  if (dayDiff === 0) {
    label = tFormat("universities.recent.visited_today", { time: timeText }, "Today, {time}");
  } else if (dayDiff === 1) {
    label = tFormat("universities.recent.visited_yesterday", { time: timeText }, "Yesterday, {time}");
  } else if (date.getFullYear() === now.getFullYear()) {
    label = new Intl.DateTimeFormat(locale, { day: "numeric", month: "short" }).format(date);
  } else {
    label = new Intl.DateTimeFormat(locale, { day: "numeric", month: "short", year: "numeric" }).format(date);
  }

  let title = "";
  try {
    title = new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" }).format(date);
  } catch {
    title = new Intl.DateTimeFormat(locale, {
      day: "numeric",
      month: "short",
      year: "numeric",
      hour: hourFormat,
      minute: "2-digit",
    }).format(date);
  }

  return { label, title, iso: date.toISOString() };
}

function lockRecentChipWidths(root) {
  if (!root) return;
  root.querySelectorAll(".u-recent__chip").forEach((chip) => {
    chip.style.removeProperty("--recent-chip-width");
  });
}

function buildRecentlyViewedMarkup({ rows, titleText, clearAllText, linkAttrs, wasOpen }) {
  return `
    <button
      id="recentlyViewedBtn"
      class="ui-btn ui-btn--on-bg u-recent-trigger"
      type="button"
      popovertarget="recentlyViewedPopover"
      aria-controls="recentlyViewedPopover"
      aria-expanded="false"
      title="${escapeHtmlAttr(titleText)}"
      aria-label="${escapeHtmlAttr(`${titleText} (${rows.length})`)}"
    >
      ${renderInlineIcon("clock", 16, "u-recent-trigger__icon")}
      <span class="u-recent-trigger__label">${escapeHtml(titleText)}</span>
      <span class="ui-counter u-recent-trigger__count" aria-hidden="true">${rows.length}</span>
      ${renderInlineIcon("chevron-down", 14, "u-recent-trigger__chevron")}
    </button>
    <div
      id="recentlyViewedPopover"
      class="u-recent-popover${wasOpen ? "" : " motion-top-layer"}"
      popover="auto"
      aria-label="${escapeHtmlAttr(titleText)}"
    >
      <div class="u-recent__items">
        ${rows.map((row) => {
          const removeLabel = tFormat(
            "universities.recent.remove",
            { university: row.label },
            `Remove ${row.label} from recently viewed`
          );
          return `
            <span class="u-recent__chip">
              <a class="u-recent__link" href="${routeUniversityDetail(row.id)}"${linkAttrs}>
                <span class="u-recent__name">${escapeHtml(row.label)}</span>
                ${row.dateLabel ? `<time class="u-recent__date" datetime="${escapeHtmlAttr(row.dateIso)}" title="${escapeHtmlAttr(row.dateTitle)}">${escapeHtml(row.dateLabel)}</time>` : ""}
              </a>
              <button
                class="ui-btn ui-btn--icon ui-btn--ghost u-recent__remove"
                type="button"
                data-action="remove-recent"
                data-uni-id="${escapeHtmlAttr(row.id)}"
                aria-label="${escapeHtmlAttr(removeLabel)}"
                title="${escapeHtmlAttr(removeLabel)}"
              >${renderInlineIcon("x-mark", 14, "u-recent__remove-icon")}</button>
            </span>
          `;
        }).join("")}
      </div>
      <div class="u-recent__footer">
        <button class="ui-btn ui-btn--sm ui-btn--subtle" type="button" data-action="clear-recent">
          ${renderInlineIcon("x-mark", 14, "u-recent__clear-icon")}
          <span>${escapeHtml(clearAllText)}</span>
        </button>
      </div>
    </div>
  `;
}

function wireRecentlyViewedPopover({ container, wasOpen, close, render, getFallbackListeners, setFallbackListeners }) {
  const triggerBtn = container.querySelector("#recentlyViewedBtn");
  const popoverEl = container.querySelector("#recentlyViewedPopover");
  const supportsNativePopover = Boolean(popoverEl && typeof popoverEl.showPopover === "function");
  const syncTriggerExpanded = (isOpen) => {
    triggerBtn?.setAttribute("aria-expanded", isOpen ? "true" : "false");
    triggerBtn?.classList.toggle("is-active", isOpen);
  };

  if (supportsNativePopover) {
    popoverEl.addEventListener("toggle", (event) => {
      syncTriggerExpanded(event.newState === "open");
    });
    if (wasOpen) {
      try {
        popoverEl.showPopover();
      } catch (err) {
        console.warn("Unable to reopen recently viewed popover", err);
      }
      // Re-rendering an open popover must not replay its entrance: settle the open style first,
      // then opt into motion so only the later close animates.
      void popoverEl.offsetWidth;
      popoverEl.classList.add("motion-top-layer");
    }
  } else if (triggerBtn && popoverEl) {
    triggerBtn.addEventListener("click", () => {
      const nextOpen = !popoverEl.classList.contains("is-open");
      popoverEl.classList.toggle("is-open", nextOpen);
      syncTriggerExpanded(nextOpen);
    });
    getFallbackListeners()?.abort();
    const nextFallbackListeners = new AbortController();
    setFallbackListeners(nextFallbackListeners);
    const closeFallback = (event) => {
      if (!popoverEl.classList.contains("is-open")) return;
      if (event.type === "keydown" ? event.key !== "Escape" : container.contains(event.target)) return;
      close();
      if (event.type === "keydown") triggerBtn.focus();
    };
    document.addEventListener("keydown", closeFallback, { signal: nextFallbackListeners.signal });
    document.addEventListener("pointerdown", closeFallback, { signal: nextFallbackListeners.signal });
    if (wasOpen) {
      popoverEl.classList.add("is-open");
      void popoverEl.offsetWidth;
      popoverEl.classList.add("motion-top-layer");
      syncTriggerExpanded(true);
    }
  }

  container.querySelector(".u-recent__items")?.addEventListener("click", (event) => {
    const link = event.target?.closest?.("a.u-recent__link");
    if (!link) return;
    if (link.target !== "_blank" && !event.metaKey && !event.ctrlKey) return;
    const uniId = String(link.closest(".u-recent__chip")?.querySelector("[data-uni-id]")?.getAttribute("data-uni-id") || "").trim();
    if (uniId) rememberRecentUniversity(uniId);
  });

  container.querySelector('[data-action="clear-recent"]')?.addEventListener("click", () => {
    const clearBtn = container.querySelector('[data-action="clear-recent"]');
    motionPress(clearBtn);
    replayMotion(clearBtn?.querySelector(".u-recent__clear-icon") || clearBtn, "motion-icon-clear", { timeoutMs: 240 });
    animateElementOut(popoverEl || container, () => {
      clearRecentUniversities();
      render({ keepOpen: false });
    }, { className: "motion-row-exit", timeoutMs: 280 });
  });

  container.querySelectorAll('[data-action="remove-recent"]').forEach((button) => {
    button.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      const uniId = String(button.getAttribute("data-uni-id") || "").trim();
      if (!uniId) return;
      const chip = button.closest(".u-recent__chip");
      motionPress(button);
      replayMotion(button.querySelector(".u-recent__remove-icon") || button, "motion-icon-remove", { timeoutMs: 240 });
      animateElementOut(chip, () => {
        const nextEntries = removeRecentUniversity(uniId);
        render({ keepOpen: nextEntries.length > 0 });
      }, { className: "motion-chip-remove", timeoutMs: 260 });
    });
  });
}

export function createRecentlyViewedController({
  container,
  getUniversityDisplayNameById,
  universityLinkAttrs,
  scheduleSyncWorkspaceDepth,
}) {
  // Without the Popover API the panel is a plain toggle; these listeners give it Escape and outside-click closing.
  let fallbackListeners = null;
  let lastRenderedKey = "";
  const close = () => {
    if (!container) return;
    const popover = container.querySelector("#recentlyViewedPopover");
    if (popover?.matches?.(":popover-open")) {
      popover.hidePopover?.();
    }
    popover?.classList.remove("is-open");
    const triggerBtn = container.querySelector("#recentlyViewedBtn");
    triggerBtn?.setAttribute("aria-expanded", "false");
    triggerBtn?.classList.remove("is-active");
  };

  const resetEmpty = (existingPopover) => {
    if (existingPopover?.matches?.(":popover-open")) existingPopover.hidePopover?.();
    fallbackListeners?.abort();
    fallbackListeners = null;
    lastRenderedKey = "";
    container.hidden = true;
    container.replaceChildren();
    scheduleSyncWorkspaceDepth();
  };

  const render = ({ keepOpen = false } = {}) => {
    if (!container) return;
    const existingPopover = container.querySelector("#recentlyViewedPopover");
    const wasOpen = Boolean(
      keepOpen
      || existingPopover?.matches?.(":popover-open")
      || existingPopover?.classList.contains("is-open")
    );
    const recentEntries = readRecentUniversities();
    if (!recentEntries.length) {
      resetEmpty(existingPopover);
      return;
    }
    const lang = getCurrentLanguage();
    const now = new Date();
    const rows = recentEntries
      .map((entry) => {
        const label = getUniversityDisplayNameById(entry.id);
        if (!label) return null;
        const visitDate = formatRecentVisitDate(entry.visitedAt, { lang, now });
        return {
          id: entry.id,
          label,
          visitedAt: entry.visitedAt,
          dateLabel: visitDate.label,
          dateTitle: visitDate.title,
          dateIso: visitDate.iso,
        };
      })
      .filter(Boolean);
    if (!rows.length) {
      resetEmpty(existingPopover);
      return;
    }
    const titleText = t("universities.recent.title", "Recently viewed");
    const clearAllText = t("universities.recent.clear_all", "Clear all");
    const linkAttrs = universityLinkAttrs();
    const renderKey = JSON.stringify({ titleText, clearAllText, linkAttrs, lang, rows });
    if (!keepOpen && renderKey === lastRenderedKey && !container.hidden && container.querySelector("#recentlyViewedBtn")) {
      return;
    }
    lastRenderedKey = renderKey;
    container.hidden = false;
    container.innerHTML = buildRecentlyViewedMarkup({ rows, titleText, clearAllText, linkAttrs, wasOpen });
    lockRecentChipWidths(container);
    scheduleSyncWorkspaceDepth();
    wireRecentlyViewedPopover({
      container,
      wasOpen,
      close,
      render,
      getFallbackListeners: () => fallbackListeners,
      setFallbackListeners: (next) => { fallbackListeners = next; },
    });
  };

  const dispose = () => {
    close();
    fallbackListeners?.abort();
    lastRenderedKey = "";
  };

  return { render, close, dispose };
}
