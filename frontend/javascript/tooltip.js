import { safeBlur, safeFocus } from "./utils/runtime.js";
import {
  DEFAULT_TOOLTIP_BUBBLE_SELECTOR,
  DEFAULT_TOOLTIP_BUTTON_SELECTOR,
  canHoverFinePointer,
  findTooltipBubble,
  hideTooltipPopover,
  isPopoverOpen,
  isTriggerVisibleInViewport,
  positionTooltip,
  resetTooltipShift,
} from "./tooltip-position.js";

export { computeTooltipViewportPosition, computeViewportHorizontalShift } from "./tooltip-position.js";

const __boundTooltipRoots = new WeakSet();

const DEFAULT_TOOLTIP_WRAP_SELECTOR = ".ui-tooltip-wrap";
const OPEN_CLASS = "is-open";
const CLOSED_CLASS = "is-closed";
const HOLD_DELAY_MS = 420;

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

function collapseButton(wrap, buttonSelector) {
  const button = wrap.querySelector(buttonSelector);
  if (button?.hasAttribute("aria-expanded")) button.setAttribute("aria-expanded", "false");
}

/**
 * Open, closed and on-screen state of the tooltips under one root. Visible bubbles are repositioned on scroll and
 * resize, and those listeners exist only while something is visible.
 */
function createTooltipController(root, { wrapSelector, buttonSelector, bubbleSelector }) {
  const activeWraps = new Set();
  let trackingListenersBound = false;
  let repositionFrame = 0;
  const stateWrapsSelector = `${buildStateSelector(wrapSelector, OPEN_CLASS)}, ${buildStateSelector(wrapSelector, CLOSED_CLASS)}`;

  const isActive = (wrap, { ignoreHover = false, ignoreFocus = false } = {}) => {
    if (!(wrap instanceof Element) || wrap.classList.contains(CLOSED_CLASS)) return false;
    if (wrap.classList.contains(OPEN_CLASS)) return true;
    if (!ignoreFocus && wrap.matches(":focus-within")) return true;
    return !ignoreHover && canHoverFinePointer() && wrap.matches(":hover");
  };

  function repositionActive() {
    repositionFrame = 0;
    const viewportWidth = document.documentElement?.clientWidth || window.innerWidth || 0;
    const viewportHeight = document.documentElement?.clientHeight || window.innerHeight || 0;
    for (const wrap of activeWraps) {
      if (!wrap.isConnected || !isActive(wrap)) {
        deactivate(wrap);
        continue;
      }
      const trigger = wrap.querySelector(buttonSelector) || wrap;
      if (!isTriggerVisibleInViewport(trigger, viewportWidth, viewportHeight)) {
        wrap.classList.remove(OPEN_CLASS);
        collapseButton(wrap, buttonSelector);
        deactivate(wrap);
        continue;
      }
      positionTooltip(wrap, bubbleSelector, buttonSelector);
    }
  }

  function scheduleReposition() {
    if (repositionFrame || activeWraps.size === 0) return;
    if (typeof window !== "undefined" && typeof window.requestAnimationFrame === "function") {
      repositionFrame = window.requestAnimationFrame(repositionActive);
    } else {
      repositionActive();
    }
  }

  function syncTrackingListeners() {
    if (typeof window === "undefined" || typeof window.addEventListener !== "function") return;
    if (activeWraps.size > 0 && !trackingListenersBound) {
      trackingListenersBound = true;
      window.addEventListener("scroll", scheduleReposition, { capture: true, passive: true });
      window.addEventListener("resize", scheduleReposition, { passive: true });
    } else if (activeWraps.size === 0 && trackingListenersBound) {
      trackingListenersBound = false;
      window.removeEventListener("scroll", scheduleReposition, { capture: true });
      window.removeEventListener("resize", scheduleReposition);
      if (repositionFrame && typeof window.cancelAnimationFrame === "function") {
        window.cancelAnimationFrame(repositionFrame);
        repositionFrame = 0;
      }
    }
  }

  function deactivate(wrap) {
    activeWraps.delete(wrap);
    hideTooltipPopover(wrap, bubbleSelector);
    syncTrackingListeners();
  }

  function activate(wrap) {
    positionTooltip(wrap, bubbleSelector, buttonSelector);
    if (isPopoverOpen(findTooltipBubble(wrap, bubbleSelector))) {
      activeWraps.add(wrap);
      syncTrackingListeners();
      // Re-measure after the browser commits the popover to the top layer.
      scheduleReposition();
    }
  }

  /** Removes the bubble from view and forgets any horizontal correction it had. */
  function hide(wrap) {
    resetTooltipShift(wrap, bubbleSelector);
    deactivate(wrap);
  }

  function closeAll(exceptWrap = null) {
    root.querySelectorAll(stateWrapsSelector).forEach((wrap) => {
      if (wrap === exceptWrap) return;
      wrap.classList.remove(OPEN_CLASS);
      wrap.classList.remove(CLOSED_CLASS);
      hide(wrap);
      collapseButton(wrap, buttonSelector);
    });
    for (const wrap of activeWraps) {
      if (wrap !== exceptWrap) deactivate(wrap);
    }
  }

  /** Keeps one tooltip open until it is dismissed. */
  function pin(wrap, button) {
    wrap.classList.remove(CLOSED_CLASS);
    wrap.classList.add(OPEN_CLASS);
    button.setAttribute("aria-expanded", "true");
    activate(wrap);
  }

  return { isActive, activate, deactivate, hide, closeAll, pin };
}

function bindTooltipClicks(root, tooltips, { wrapSelector, buttonSelector }) {
  let triggerPress = null;
  const consume = (event) => {
    event.preventDefault();
    event.stopPropagation();
    event.stopImmediatePropagation();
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
    if (!btn) {
      if (!target.closest(wrapSelector) && !target.closest(DEFAULT_TOOLTIP_WRAP_SELECTOR) && !target.closest(DEFAULT_TOOLTIP_BUTTON_SELECTOR)) {
        tooltips.closeAll();
      }
      return;
    }
    const wrap = btn.closest(wrapSelector);
    if (!wrap) return;
    if (btn.matches("a[href]")) {
      tooltips.closeAll();
      return;
    }
    // WebKit can report a touch-generated click as a mouse event.
    const pointerType = evt.detail > 0 && press?.button === btn ? press.pointerType : evt.pointerType;
    const fallbackPointer = evt.detail > 0 ? lastTooltipPointerType : "";
    if (!shouldPinTooltipOnClick({ detail: evt.detail, pointerType }, fallbackPointer)) {
      if (evt.detail === 0) {
        consume(evt);
        tooltips.closeAll(wrap);
        wrap.classList.remove(CLOSED_CLASS);
        tooltips.activate(wrap);
        return;
      }
      tooltips.closeAll(wrap);
      safeBlur(btn);
      if (tooltips.isActive(wrap)) tooltips.activate(wrap);
      return;
    }

    consume(evt);
    const willOpen = !wrap.classList.contains(OPEN_CLASS);
    tooltips.closeAll();
    if (willOpen) {
      tooltips.pin(wrap, btn);
      return;
    }
    wrap.classList.remove(OPEN_CLASS);
    wrap.classList.add(CLOSED_CLASS);
    tooltips.hide(wrap);
    btn.setAttribute("aria-expanded", "false");
    safeBlur(btn);
  });
}

function bindTooltipHoverAndFocus(root, tooltips, { wrapSelector }) {
  const wrapOf = (event) => (event.target instanceof Element ? event.target.closest(wrapSelector) : null);
  const staysInside = (wrap, event) => event.relatedTarget instanceof Node && wrap.contains(event.relatedTarget);
  const enter = (event) => {
    const wrap = wrapOf(event);
    if (wrap && !wrap.classList.contains(CLOSED_CLASS)) tooltips.activate(wrap);
  };
  const createLeaveHandler = (leaveOptions) => (event) => {
    const wrap = wrapOf(event);
    if (!wrap || staysInside(wrap, event)) return;
    wrap.classList.remove(CLOSED_CLASS);
    if (!tooltips.isActive(wrap, leaveOptions)) tooltips.hide(wrap);
  };

  root.addEventListener("pointerover", (event) => {
    if (event.pointerType === "touch" || !canHoverFinePointer()) return;
    const wrap = wrapOf(event);
    if (wrap && !staysInside(wrap, event)) enter(event);
  });
  root.addEventListener("pointerout", createLeaveHandler({ ignoreHover: true }));
  root.addEventListener("focusin", enter);
  root.addEventListener("focusout", createLeaveHandler({ ignoreFocus: true }));
}

/** Escape dismisses the pinned tooltip first; with none pinned it hides whatever hover or focus is showing. */
function bindTooltipEscape(root, tooltips, { wrapSelector, buttonSelector }) {
  const openWrapsSelector = buildStateSelector(wrapSelector, OPEN_CLASS);
  const transientWrapsSelector = wrapSelector
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => `${s}:not(.${CLOSED_CLASS}):is(:hover, :focus-within)`)
    .join(", ");

  root.addEventListener("keydown", (evt) => {
    if (evt.key !== "Escape") return;
    const openWraps = root.querySelectorAll(openWrapsSelector);
    if (openWraps.length) {
      const lastOpen = openWraps[openWraps.length - 1];
      const btn = lastOpen.querySelector(buttonSelector);
      tooltips.closeAll();
      lastOpen.classList.add(CLOSED_CLASS);
      tooltips.deactivate(lastOpen);
      if (btn) safeFocus(btn);
      return;
    }
    root.querySelectorAll(transientWrapsSelector).forEach((wrap) => {
      wrap.classList.add(CLOSED_CLASS);
      tooltips.hide(wrap);
    });
  });
}

/** A long press pins the tooltip on touch screens. */
function bindTooltipTouchHold(root, tooltips, { wrapSelector, buttonSelector }) {
  const holdTimers = new WeakMap();
  const triggerOf = (event) => (event.target instanceof Element ? event.target.closest(buttonSelector) : null);

  root.addEventListener("touchstart", (event) => {
    const btn = triggerOf(event);
    if (!btn || btn.matches("a[href]")) return;
    const wrap = btn.closest(wrapSelector);
    if (!wrap) return;
    holdTimers.set(btn, window.setTimeout(() => {
      tooltips.closeAll();
      tooltips.pin(wrap, btn);
      holdTimers.delete(btn);
    }, HOLD_DELAY_MS));
  }, { passive: true });

  const clearHold = (event) => {
    const btn = triggerOf(event);
    const timer = btn && holdTimers.get(btn);
    if (!timer) return;
    window.clearTimeout(timer);
    holdTimers.delete(btn);
  };
  root.addEventListener("touchend", clearHold, { passive: true });
  root.addEventListener("touchcancel", clearHold, { passive: true });
}

export function bindInfoTooltips(options = {}) {
  if (typeof document === "undefined") return;

  const root = options.root || document;
  if (__boundTooltipRoots.has(root)) return;
  __boundTooltipRoots.add(root);
  const selectors = {
    wrapSelector: String(options.wrapSelector || DEFAULT_TOOLTIP_WRAP_SELECTOR).trim() || DEFAULT_TOOLTIP_WRAP_SELECTOR,
    buttonSelector: String(options.buttonSelector || DEFAULT_TOOLTIP_BUTTON_SELECTOR).trim() || DEFAULT_TOOLTIP_BUTTON_SELECTOR,
    bubbleSelector: String(options.bubbleSelector || DEFAULT_TOOLTIP_BUBBLE_SELECTOR).trim() || DEFAULT_TOOLTIP_BUBBLE_SELECTOR,
  };
  bindTooltipWarmth(selectors.wrapSelector);

  const tooltips = createTooltipController(root, selectors);
  bindTooltipClicks(root, tooltips, selectors);
  bindTooltipHoverAndFocus(root, tooltips, selectors);
  bindTooltipEscape(root, tooltips, selectors);
  bindTooltipTouchHold(root, tooltips, selectors);
}
