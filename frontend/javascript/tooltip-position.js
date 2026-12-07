// Where a tooltip bubble goes, and putting it in the browser's top layer.
export const DEFAULT_TOOLTIP_BUTTON_SELECTOR = ".ui-tooltip-trigger";
export const DEFAULT_TOOLTIP_BUBBLE_SELECTOR = ".ui-tooltip-bubble";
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
export function findTooltipBubble(wrap, bubbleSelector = DEFAULT_TOOLTIP_BUBBLE_SELECTOR) {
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
export function isPopoverOpen(bubble) {
  return Boolean(
    supportsNativePopover(bubble)
    && bubble.matches(":popover-open"),
  );
}

/**
 * @returns {boolean}
 */
export function canHoverFinePointer() {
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
export function resetTooltipShift(wrap, bubbleSelector = DEFAULT_TOOLTIP_BUBBLE_SELECTOR) {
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
export function hideTooltipPopover(wrap, bubbleSelector = DEFAULT_TOOLTIP_BUBBLE_SELECTOR) {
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
export function isTriggerVisibleInViewport(trigger, viewportWidth, viewportHeight) {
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
export function positionTooltip(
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
    const triggerRect = trigger.getBoundingClientRect();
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
