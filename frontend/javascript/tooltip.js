import { safeBlur, safeFocus } from "./utils/runtime.js";

const __boundTooltipRoots = new WeakSet();

const DEFAULT_TOOLTIP_WRAP_SELECTOR = ".ui-tooltip-wrap";
const DEFAULT_TOOLTIP_BUTTON_SELECTOR = ".ui-tooltip-trigger";
const DEFAULT_TOOLTIP_BUBBLE_SELECTOR = ".ui-tooltip-bubble";
const TOOLTIP_GAP_PX = 8;
const TOOLTIP_GUTTER_PX = 12;
const MOBILE_WIDE_ALIGN_END_MAX_WIDTH = 768;

/**
 * Compute horizontal pixel translation needed to keep a tooltip bubble inside the viewport.
 * Used as the non-popover positioning fallback.
 *
 * @param {{ left?: number, right?: number, width?: number } | null | undefined} rect
 * @param {number} viewportWidth
 * @param {number} [gutter=12]
 * @returns {number}
 */
export function computeViewportHorizontalShift(rect, viewportWidth, gutter = TOOLTIP_GUTTER_PX) {
  if (!rect || !Number.isFinite(viewportWidth) || viewportWidth <= 0) return 0;
  const left = Number(rect.left);
  const right = Number(rect.right);
  const width = Number.isFinite(Number(rect.width)) ? Number(rect.width) : right - left;
  if (!Number.isFinite(left) || !Number.isFinite(right) || !Number.isFinite(width) || width <= 0) {
    return 0;
  }
  const safeGutter = Number.isFinite(gutter) && gutter >= 0 ? gutter : 0;
  const maxRight = Math.max(safeGutter, viewportWidth - safeGutter);
  let shift = 0;
  if (right > maxRight) {
    shift = maxRight - right;
  }
  if (left + shift < safeGutter) {
    shift = safeGutter - left;
  }
  return Math.round(shift * 100) / 100 || 0;
}

/**
 * Compute fixed viewport coordinates for a top-layer tooltip bubble anchored to its trigger.
 * Opens below the trigger by default, flips above when space below is insufficient and space above
 * is larger, and clamps horizontally and vertically within the viewport gutter.
 *
 * @param {{ left?: number, right?: number, top?: number, bottom?: number } | null | undefined} triggerRect
 * @param {{ width?: number, height?: number } | null | undefined} bubbleRect
 * @param {{ width?: number, height?: number } | null | undefined} viewport
 * @param {{ alignEnd?: boolean, gap?: number, gutter?: number }} [options]
 * @returns {{ left: number, top: number, placement: "bottom" | "top" } | null}
 */
export function computeTooltipViewportPosition(triggerRect, bubbleRect, viewport, options = {}) {
  if (!triggerRect || !bubbleRect || !viewport) return null;
  const viewportWidth = Number(viewport.width);
  const viewportHeight = Number(viewport.height);
  const bubbleWidth = Number(bubbleRect.width);
  const bubbleHeight = Number(bubbleRect.height);
  const triggerLeft = Number(triggerRect.left);
  const triggerRight = Number(triggerRect.right);
  const triggerTop = Number(triggerRect.top);
  const triggerBottom = Number(triggerRect.bottom);
  if (
    !Number.isFinite(viewportWidth) || viewportWidth <= 0
    || !Number.isFinite(viewportHeight) || viewportHeight <= 0
    || !Number.isFinite(bubbleWidth) || bubbleWidth <= 0
    || !Number.isFinite(bubbleHeight) || bubbleHeight <= 0
    || !Number.isFinite(triggerLeft) || !Number.isFinite(triggerRight)
    || !Number.isFinite(triggerTop) || !Number.isFinite(triggerBottom)
  ) {
    return null;
  }

  const gap = Number.isFinite(Number(options.gap)) && Number(options.gap) >= 0
    ? Number(options.gap)
    : TOOLTIP_GAP_PX;
  const gutter = Number.isFinite(Number(options.gutter)) && Number(options.gutter) >= 0
    ? Number(options.gutter)
    : TOOLTIP_GUTTER_PX;
  const alignEnd = Boolean(options.alignEnd);

  const maxLeft = Math.max(gutter, viewportWidth - gutter - bubbleWidth);
  let left = alignEnd ? triggerRight - bubbleWidth : triggerLeft;
  if (left > maxLeft) left = maxLeft;
  if (left < gutter) left = gutter;

  const spaceBelow = viewportHeight - gutter - (triggerBottom + gap);
  const spaceAbove = (triggerTop - gap) - gutter;
  const flipTop = bubbleHeight > spaceBelow && spaceAbove > spaceBelow;
  const placement = flipTop ? "top" : "bottom";
  let top = flipTop ? triggerTop - gap - bubbleHeight : triggerBottom + gap;
  const maxTop = Math.max(gutter, viewportHeight - gutter - bubbleHeight);
  if (top > maxTop) top = maxTop;
  if (top < gutter) top = gutter;

  return {
    left: Math.round(left * 100) / 100 || 0,
    top: Math.round(top * 100) / 100 || 0,
    placement,
  };
}

/**
 * Find the direct tooltip bubble child belonging to a tooltip wrapper element.
 *
 * @param {Element | null | undefined} wrap
 * @param {string} [bubbleSelector=DEFAULT_TOOLTIP_BUBBLE_SELECTOR]
 * @returns {HTMLElement | null}
 */
function findTooltipBubble(wrap, bubbleSelector = DEFAULT_TOOLTIP_BUBBLE_SELECTOR) {
  if (!(wrap instanceof Element)) return null;
  for (const child of wrap.children) {
    if (child.matches(bubbleSelector) && child instanceof HTMLElement) {
      return child;
    }
  }
  return null;
}

/**
 * Check whether an element can be promoted into the browser top layer via the Popover API.
 *
 * @param {HTMLElement | null | undefined} bubble
 * @returns {boolean}
 */
function supportsNativePopover(bubble) {
  return Boolean(
    bubble
    && typeof bubble.showPopover === "function"
    && typeof bubble.hidePopover === "function"
    && bubble.isConnected,
  );
}

/**
 * @param {HTMLElement | null | undefined} bubble
 * @returns {boolean}
 */
function isPopoverOpen(bubble) {
  return Boolean(
    supportsNativePopover(bubble)
    && typeof bubble.matches === "function"
    && bubble.matches(":popover-open"),
  );
}

/**
 * @returns {boolean}
 */
function canHoverFinePointer() {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return true;
  return window.matchMedia("(hover: hover) and (pointer: fine)").matches;
}

/**
 * Clear runtime horizontal shift clamping on a tooltip wrapper's bubble (fallback mode).
 *
 * @param {Element | null | undefined} wrap
 * @param {string} [bubbleSelector=DEFAULT_TOOLTIP_BUBBLE_SELECTOR]
 * @returns {void}
 */
function resetTooltipShift(wrap, bubbleSelector = DEFAULT_TOOLTIP_BUBBLE_SELECTOR) {
  const bubble = findTooltipBubble(wrap, bubbleSelector);
  if (bubble) {
    bubble.style.removeProperty("--tooltip-shift-x");
  }
}

/**
 * Remove a tooltip bubble from the top layer while preserving its last coordinates during exit fade.
 *
 * @param {Element | null | undefined} wrap
 * @param {string} [bubbleSelector=DEFAULT_TOOLTIP_BUBBLE_SELECTOR]
 * @returns {void}
 */
function hideTooltipPopover(wrap, bubbleSelector = DEFAULT_TOOLTIP_BUBBLE_SELECTOR) {
  const bubble = findTooltipBubble(wrap, bubbleSelector);
  if (!bubble) return;
  if (isPopoverOpen(bubble)) {
    bubble.hidePopover();
  } else {
    bubble.style.removeProperty("--tooltip-shift-x");
  }
}

/**
 * Check whether a trigger is still visible inside the viewport and any scrolling ancestors.
 *
 * @param {Element} trigger
 * @param {number} viewportWidth
 * @param {number} viewportHeight
 * @returns {boolean}
 */
function isTriggerVisibleInViewport(trigger, viewportWidth, viewportHeight) {
  if (typeof trigger.getBoundingClientRect !== "function") return true;
  const rect = trigger.getBoundingClientRect();
  if (rect.width <= 0 && rect.height <= 0) return false;
  if (rect.bottom <= 0 || rect.top >= viewportHeight || rect.right <= 0 || rect.left >= viewportWidth) {
    return false;
  }
  if (typeof window === "undefined" || typeof window.getComputedStyle !== "function") return true;
  for (let parent = trigger.parentElement; parent && parent !== document.body; parent = parent.parentElement) {
    const style = window.getComputedStyle(parent);
    const clipsY = style.overflowY !== "visible";
    const clipsX = style.overflowX !== "visible";
    if (!clipsY && !clipsX) continue;
    const parentRect = parent.getBoundingClientRect();
    if (clipsY && (rect.bottom <= parentRect.top || rect.top >= parentRect.bottom)) return false;
    if (clipsX && (rect.right <= parentRect.left || rect.left >= parentRect.right)) return false;
  }
  return true;
}

/**
 * Promote a tooltip bubble to the top layer (when supported) and position it inside the viewport,
 * or fall back to horizontal viewport shift clamping on browsers without the Popover API.
 *
 * @param {Element | null | undefined} wrap
 * @param {string} [bubbleSelector=DEFAULT_TOOLTIP_BUBBLE_SELECTOR]
 * @param {string} [buttonSelector=DEFAULT_TOOLTIP_BUTTON_SELECTOR]
 * @returns {number}
 */
function positionTooltip(
  wrap,
  bubbleSelector = DEFAULT_TOOLTIP_BUBBLE_SELECTOR,
  buttonSelector = DEFAULT_TOOLTIP_BUTTON_SELECTOR,
) {
  const bubble = findTooltipBubble(wrap, bubbleSelector);
  if (!bubble || typeof window === "undefined") return 0;
  const viewportWidth = document.documentElement?.clientWidth || window.innerWidth || 0;
  const viewportHeight = document.documentElement?.clientHeight || window.innerHeight || 0;

  if (supportsNativePopover(bubble)) {
    if (bubble.getAttribute("popover") !== "manual") {
      bubble.setAttribute("popover", "manual");
    }
    if (!isPopoverOpen(bubble)) {
      bubble.showPopover();
    }

    const trigger = wrap.querySelector(buttonSelector) || wrap;
    bubble.style.removeProperty("--tooltip-left");
    bubble.style.removeProperty("--tooltip-top");
    const triggerRect = typeof trigger.getBoundingClientRect === "function"
      ? trigger.getBoundingClientRect()
      : null;
    const bubbleRect = bubble.getBoundingClientRect();
    const alignEnd = bubble.classList.contains("ui-tooltip-bubble--end")
      || (viewportWidth <= MOBILE_WIDE_ALIGN_END_MAX_WIDTH && bubble.classList.contains("ui-tooltip-bubble--wide"));
    const pos = computeTooltipViewportPosition(
      triggerRect,
      bubbleRect,
      { width: viewportWidth, height: viewportHeight },
      { alignEnd },
    );
    if (pos) {
      bubble.style.setProperty("--tooltip-left", `${pos.left}px`);
      bubble.style.setProperty("--tooltip-top", `${pos.top}px`);
      bubble.classList.toggle("ui-tooltip-bubble--top", pos.placement === "top");
    }
    return 0;
  }

  bubble.style.removeProperty("--tooltip-shift-x");
  const rect = bubble.getBoundingClientRect();
  const shift = computeViewportHorizontalShift(rect, viewportWidth);
  if (shift !== 0) {
    bubble.style.setProperty("--tooltip-shift-x", `${shift}px`);
  }
  return shift;
}

function buildStateSelector(selectorList, stateClass) {
  return selectorList
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => `${s}.${stateClass}`)
    .join(", ");
}

// After the pointer leaves a tooltip, neighbours open without the hover intent delay for a moment.
const TOOLTIP_WARM_MS = 400;
let tooltipWarmthBound = false;
let lastTooltipPointerType = "";

/**
 * Toggles `tooltips-warm` on <html> while the pointer moves between tooltip triggers.
 * @param {string} wrapSelector
 */
function bindTooltipWarmth(wrapSelector) {
  if (tooltipWarmthBound) return;
  tooltipWarmthBound = true;
  let coolTimer = null;
  document.addEventListener("pointerdown", (evt) => {
    if (typeof evt.pointerType === "string" && evt.pointerType) {
      lastTooltipPointerType = evt.pointerType;
    }
  }, { capture: true, passive: true });
  document.addEventListener("pointerout", (evt) => {
    const wrap = evt.target instanceof Element ? evt.target.closest(wrapSelector) : null;
    if (!wrap || (evt.relatedTarget instanceof Node && wrap.contains(evt.relatedTarget))) return;
    document.documentElement.classList.add("tooltips-warm");
    clearTimeout(coolTimer);
    coolTimer = setTimeout(() => document.documentElement.classList.remove("tooltips-warm"), TOOLTIP_WARM_MS);
  });
}

/**
 * Determine whether activating a tooltip trigger should pin `.is-open` (touch/stylus taps)
 * rather than relying on transient desktop hover or keyboard focus.
 *
 * @param {{ pointerType?: string, detail?: number } | null | undefined} evt
 * @param {string} [fallbackPointerType=""]
 * @param {{ matchMedia?: (query: string) => { matches: boolean } } | null} [win]
 * @returns {boolean}
 */
export function shouldPinTooltipOnClick(
  evt,
  fallbackPointerType = "",
  win = typeof window !== "undefined" ? window : null,
) {
  const pointerType = typeof evt?.pointerType === "string" && evt.pointerType
    ? evt.pointerType
    : fallbackPointerType;
  if (pointerType === "touch" || pointerType === "pen") return true;
  if (pointerType === "mouse") return false;
  if (evt?.detail === 0) return false;
  return Boolean(win?.matchMedia?.("(hover: none), (pointer: coarse)")?.matches);
}

/**
 * Whether a click on a tooltip trigger inside a clickable university card should be consumed
 * by the tooltip (touch/stylus taps and keyboard Enter/Space on the focused trigger) instead
 * of letting desktop mouse clicks activate the card.
 *
 * @param {{ pointerType?: string, detail?: number } | null | undefined} evt
 * @param {string} [fallbackPointerType=lastTooltipPointerType]
 * @param {{ matchMedia?: (query: string) => { matches: boolean } } | null} [win]
 * @returns {boolean}
 */
export function shouldConsumeCardTooltipClick(
  evt,
  fallbackPointerType = lastTooltipPointerType,
  win = typeof window !== "undefined" ? window : null,
) {
  if (evt?.detail === 0) return true;
  return shouldPinTooltipOnClick(evt, fallbackPointerType, win);
}

export function bindInfoTooltips(options = {}) {
  if (typeof document === "undefined") return;

  const root = options.root && typeof options.root.querySelectorAll === "function"
    ? options.root
    : document;
  const wrapSelector = String(options.wrapSelector || DEFAULT_TOOLTIP_WRAP_SELECTOR).trim() || DEFAULT_TOOLTIP_WRAP_SELECTOR;
  const buttonSelector = String(options.buttonSelector || DEFAULT_TOOLTIP_BUTTON_SELECTOR).trim() || DEFAULT_TOOLTIP_BUTTON_SELECTOR;
  const bubbleSelector = String(options.bubbleSelector || DEFAULT_TOOLTIP_BUBBLE_SELECTOR).trim() || DEFAULT_TOOLTIP_BUBBLE_SELECTOR;
  const openClass = "is-open";
  const closedClass = "is-closed";
  const holdDelayMs = 420;
  if (__boundTooltipRoots.has(root)) return;
  __boundTooltipRoots.add(root);
  bindTooltipWarmth(wrapSelector);

  const holdTimers = new WeakMap();
  const activeTooltipWraps = new Set();
  let trackingListenersBound = false;
  let repositionFrame = 0;
  let triggerPress = null;

  const openWrapsSelector = buildStateSelector(wrapSelector, openClass);
  const closedWrapsSelector = buildStateSelector(wrapSelector, closedClass);
  const allStateWrapsSelector = `${openWrapsSelector}, ${closedWrapsSelector}`;
  const transientActiveWrapsSelector = wrapSelector
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => `${s}:not(.${closedClass}):is(:hover, :focus-within)`)
    .join(", ");

  const isWrapActive = (wrap, { ignoreHover = false, ignoreFocus = false } = {}) => {
    if (!(wrap instanceof Element) || wrap.classList.contains(closedClass)) return false;
    if (wrap.classList.contains(openClass)) return true;
    if (typeof wrap.matches === "function") {
      if (!ignoreFocus && wrap.matches(":focus-within")) return true;
      if (!ignoreHover && canHoverFinePointer() && wrap.matches(":hover")) return true;
    }
    return false;
  };

  function repositionActiveTooltips() {
    repositionFrame = 0;
    const viewportWidth = document.documentElement?.clientWidth || window.innerWidth || 0;
    const viewportHeight = document.documentElement?.clientHeight || window.innerHeight || 0;
    for (const wrap of activeTooltipWraps) {
      if (!wrap.isConnected || !isWrapActive(wrap)) {
        deactivateTooltip(wrap);
        continue;
      }
      const trigger = wrap.querySelector(buttonSelector) || wrap;
      if (!isTriggerVisibleInViewport(trigger, viewportWidth, viewportHeight)) {
        wrap.classList.remove(openClass);
        const btn = wrap.querySelector(buttonSelector);
        if (btn?.hasAttribute("aria-expanded")) btn.setAttribute("aria-expanded", "false");
        deactivateTooltip(wrap);
        continue;
      }
      positionTooltip(wrap, bubbleSelector, buttonSelector);
    }
  }

  function scheduleReposition() {
    if (repositionFrame || activeTooltipWraps.size === 0) return;
    if (typeof window !== "undefined" && typeof window.requestAnimationFrame === "function") {
      repositionFrame = window.requestAnimationFrame(repositionActiveTooltips);
    } else {
      repositionActiveTooltips();
    }
  }

  function syncTrackingListeners() {
    if (typeof window === "undefined" || typeof window.addEventListener !== "function") return;
    if (activeTooltipWraps.size > 0 && !trackingListenersBound) {
      trackingListenersBound = true;
      window.addEventListener("scroll", scheduleReposition, { capture: true, passive: true });
      window.addEventListener("resize", scheduleReposition, { passive: true });
    } else if (activeTooltipWraps.size === 0 && trackingListenersBound) {
      trackingListenersBound = false;
      window.removeEventListener("scroll", scheduleReposition, { capture: true });
      window.removeEventListener("resize", scheduleReposition);
      if (repositionFrame && typeof window.cancelAnimationFrame === "function") {
        window.cancelAnimationFrame(repositionFrame);
        repositionFrame = 0;
      }
    }
  }

  function deactivateTooltip(wrap) {
    activeTooltipWraps.delete(wrap);
    hideTooltipPopover(wrap, bubbleSelector);
    syncTrackingListeners();
  }

  function activateTooltip(wrap) {
    positionTooltip(wrap, bubbleSelector, buttonSelector);
    const bubble = findTooltipBubble(wrap, bubbleSelector);
    if (isPopoverOpen(bubble)) {
      activeTooltipWraps.add(wrap);
      syncTrackingListeners();
      // Re-measure after the browser commits the popover to the top layer.
      scheduleReposition();
    }
  }

  const closeAll = (exceptWrap = null) => {
    root.querySelectorAll(allStateWrapsSelector).forEach((wrap) => {
      if (wrap === exceptWrap) return;
      wrap.classList.remove(openClass);
      wrap.classList.remove(closedClass);
      resetTooltipShift(wrap, bubbleSelector);
      deactivateTooltip(wrap);
      const btn = wrap.querySelector(buttonSelector);
      if (btn?.hasAttribute("aria-expanded")) btn.setAttribute("aria-expanded", "false");
    });
    for (const wrap of activeTooltipWraps) {
      if (wrap === exceptWrap) continue;
      deactivateTooltip(wrap);
    }
  };

  root.addEventListener("pointerdown", (evt) => {
    if (typeof evt.pointerType === "string" && evt.pointerType) {
      lastTooltipPointerType = evt.pointerType;
    }
    const btn = evt.target instanceof Element ? evt.target.closest(buttonSelector) : null;
    triggerPress = btn && btn.closest(wrapSelector) ? { button: btn, pointerType: evt.pointerType } : null;
    // Keep hover tooltips transient for mouse users.
    if (evt.pointerType === "mouse" && triggerPress) evt.preventDefault();
  }, { capture: true });

  root.addEventListener("pointercancel", () => { triggerPress = null; }, { capture: true });

  root.addEventListener("click", (evt) => {
    const press = triggerPress;
    triggerPress = null;
    const target = evt.target;
    if (!(target instanceof Element)) return;

    const btn = target.closest(buttonSelector);
    if (btn) {
      const wrap = btn.closest(wrapSelector);
      if (!wrap) return;
      if (btn.matches("a[href]")) {
        closeAll();
        return;
      }
      // WebKit can report a touch-generated click as a mouse event.
      const pointerType = evt.detail > 0 && press?.button === btn ? press.pointerType : evt.pointerType;
      const fallbackPointer = evt.detail > 0 ? lastTooltipPointerType : "";
      if (!shouldPinTooltipOnClick({ detail: evt.detail, pointerType }, fallbackPointer)) {
        if (evt.detail === 0) {
          evt.preventDefault();
          evt.stopPropagation();
          if (typeof evt.stopImmediatePropagation === "function") {
            evt.stopImmediatePropagation();
          }
          closeAll(wrap);
          wrap.classList.remove(closedClass);
          activateTooltip(wrap);
          return;
        }
        closeAll(wrap);
        safeBlur(btn);
        if (isWrapActive(wrap)) {
          activateTooltip(wrap);
        }
        return;
      }
      evt.preventDefault();
      evt.stopPropagation();
      if (typeof evt.stopImmediatePropagation === "function") {
        evt.stopImmediatePropagation();
      }
      const willOpen = !wrap.classList.contains(openClass);
      closeAll();
      if (willOpen) {
        wrap.classList.remove(closedClass);
        wrap.classList.add(openClass);
        btn.setAttribute("aria-expanded", "true");
        activateTooltip(wrap);
      } else {
        wrap.classList.remove(openClass);
        wrap.classList.add(closedClass);
        resetTooltipShift(wrap, bubbleSelector);
        deactivateTooltip(wrap);
        btn.setAttribute("aria-expanded", "false");
        safeBlur(btn);
      }
      return;
    }

    if (!target.closest(wrapSelector) && !target.closest(DEFAULT_TOOLTIP_WRAP_SELECTOR) && !target.closest(DEFAULT_TOOLTIP_BUTTON_SELECTOR)) {
      closeAll();
    }
  });

  const createLeaveHandler = (leaveOptions) => (evt) => {
    const target = evt.target;
    if (!(target instanceof Element)) return;
    const wrap = target.closest(wrapSelector);
    if (!wrap) return;
    const related = evt.relatedTarget;
    if (!related || !(related instanceof Node) || !wrap.contains(related)) {
      wrap.classList.remove(closedClass);
      if (!isWrapActive(wrap, leaveOptions)) {
        resetTooltipShift(wrap, bubbleSelector);
        deactivateTooltip(wrap);
      }
    }
  };

  root.addEventListener("pointerover", (evt) => {
    if (evt.pointerType === "touch" || !canHoverFinePointer()) return;
    const target = evt.target;
    if (!(target instanceof Element)) return;
    const wrap = target.closest(wrapSelector);
    if (!wrap || wrap.classList.contains(closedClass)) return;
    const related = evt.relatedTarget;
    if (related instanceof Node && wrap.contains(related)) return;
    activateTooltip(wrap);
  });

  root.addEventListener("pointerout", createLeaveHandler({ ignoreHover: true }));

  root.addEventListener("focusin", (evt) => {
    const target = evt.target;
    if (!(target instanceof Element)) return;
    const wrap = target.closest(wrapSelector);
    if (!wrap || wrap.classList.contains(closedClass)) return;
    activateTooltip(wrap);
  });

  root.addEventListener("focusout", createLeaveHandler({ ignoreFocus: true }));

  root.addEventListener("keydown", (evt) => {
    if (evt.key === "Escape") {
      const openWraps = root.querySelectorAll(openWrapsSelector);
      if (openWraps.length) {
        const lastOpen = openWraps[openWraps.length - 1];
        const btn = lastOpen.querySelector(buttonSelector);
        closeAll();
        lastOpen.classList.add(closedClass);
        deactivateTooltip(lastOpen);
        if (btn) {
          safeFocus(btn);
        }
        return;
      }
      const transientWraps = root.querySelectorAll(transientActiveWrapsSelector);
      if (!transientWraps.length) return;
      transientWraps.forEach((wrap) => {
        wrap.classList.add(closedClass);
        resetTooltipShift(wrap, bubbleSelector);
        deactivateTooltip(wrap);
      });
    }
  });

  root.addEventListener("touchstart", (evt) => {
    const target = evt.target;
    if (!(target instanceof Element)) return;
    const btn = target.closest(buttonSelector);
    if (!btn || btn.matches("a[href]")) return;
    const wrap = btn.closest(wrapSelector);
    if (!wrap) return;
    const timer = window.setTimeout(() => {
      closeAll();
      wrap.classList.remove(closedClass);
      wrap.classList.add(openClass);
      btn.setAttribute("aria-expanded", "true");
      activateTooltip(wrap);
      holdTimers.delete(btn);
    }, holdDelayMs);
    holdTimers.set(btn, timer);
  }, { passive: true });

  const clearHold = (evt) => {
    const target = evt.target;
    if (!(target instanceof Element)) return;
    const btn = target.closest(buttonSelector);
    if (!btn) return;
    const timer = holdTimers.get(btn);
    if (!timer) return;
    window.clearTimeout(timer);
    holdTimers.delete(btn);
  };

  root.addEventListener("touchend", clearHold, { passive: true });
  root.addEventListener("touchcancel", clearHold, { passive: true });
}
