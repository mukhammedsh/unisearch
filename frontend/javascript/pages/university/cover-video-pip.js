// @ts-check
/* cover-video-pip.js - Viewport-fixed, draggable, corner-snapping, resizable floating PiP mini-player on scroll */

import { readPipPrefs, writePipPrefs } from "./cover-video-storage.js";

/**
 * @typedef {"top-left" | "top-right" | "bottom-left" | "bottom-right"} PipCorner
 * @typedef {"sm" | "md"} PipSize
 * @typedef {{ top: number, right: number, bottom: number, left: number }} ViewportInsets
 */

const DRAG_THRESHOLD_PX = 4;
const SNAP_SETTLE_MS = 190;

/**
 * Clamps floating player coordinates so the mini-player stays completely inside viewport insets.
 * @param {number} x
 * @param {number} y
 * @param {{ width: number, height: number }} size
 * @param {{ width: number, height: number }} viewport
 * @param {ViewportInsets} insets
 * @returns {{ x: number, y: number }}
 */
export function clampFloatingPosition(x, y, size, viewport, insets) {
  const minX = Math.max(0, insets.left);
  const maxX = Math.max(minX, viewport.width - size.width - Math.max(0, insets.right));
  const minY = Math.max(0, insets.top);
  const maxY = Math.max(minY, viewport.height - size.height - Math.max(0, insets.bottom));
  return {
    x: Math.min(Math.max(x, minX), maxX),
    y: Math.min(Math.max(y, minY), maxY),
  };
}

/**
 * Computes which of the four viewport corners is closest to the mini-player's center.
 * @param {{ left: number, top: number, width: number, height: number }} rect
 * @param {{ width: number, height: number }} viewport
 * @param {ViewportInsets} insets
 * @returns {PipCorner}
 */
export function computeSnapCorner(rect, viewport, insets) {
  const centerX = rect.left + rect.width / 2;
  const centerY = rect.top + rect.height / 2;
  const midX = insets.left + (viewport.width - insets.left - insets.right) / 2;
  const midY = insets.top + (viewport.height - insets.top - insets.bottom) / 2;
  const vertical = centerY < midY ? "top" : "bottom";
  const horizontal = centerX < midX ? "left" : "right";
  return /** @type {PipCorner} */ (`${vertical}-${horizontal}`);
}

/**
 * Computes exact viewport coordinates `{ x, y }` for a snapped corner so drag release animates smoothly.
 * @param {PipCorner} corner
 * @param {{ width: number, height: number }} size
 * @param {{ width: number, height: number }} viewport
 * @param {ViewportInsets} insets
 * @returns {{ x: number, y: number }}
 */
export function computeCornerCoords(corner, size, viewport, insets) {
  const x = corner.endsWith("left")
    ? insets.left
    : Math.max(insets.left, viewport.width - size.width - insets.right);
  const y = corner.startsWith("top")
    ? insets.top
    : Math.max(insets.top, viewport.height - size.height - insets.bottom);
  return { x, y };
}

/**
 * Reads the effective top offset occupied by the fixed navbar plus any sticky video category strip.
 * @param {HTMLElement} slot
 * @returns {number}
 */
function readStickyTopOffset(slot) {
  const rootStyle = getComputedStyle(document.documentElement);
  const navHeight = Number.parseFloat(rootStyle.getPropertyValue("--nav-height")) || 64;
  const card = slot.closest(".d-card");
  const catOffset = card instanceof HTMLElement
    ? (Number.parseFloat(getComputedStyle(card).getPropertyValue("--cover-video-sticky-offset")) || 0)
    : 0;
  return navHeight + catOffset;
}

/**
 * Reads runtime safe viewport insets (navbar + sticky bar + mobile bottom bar + gutter).
 * @param {HTMLElement} slot
 * @returns {ViewportInsets}
 */
function readViewportInsets(slot) {
  const rootStyle = getComputedStyle(document.documentElement);
  const bottomNavSpace = Number.parseFloat(rootStyle.getPropertyValue("--bottom-nav-space")) || 0;
  const gutter = window.innerWidth <= 640 ? 12 : 20;
  return {
    top: readStickyTopOffset(slot) + gutter,
    right: gutter,
    bottom: bottomNavSpace + gutter,
    left: gutter,
  };
}

/**
 * Binds Pointer Events dragging with animated corner snapping onto the floating PiP shell.
 * @param {{
 *   slot: HTMLElement,
 *   shell: HTMLElement,
 *   dragHandle: HTMLElement,
 *   isFloating: () => boolean,
 *   onCornerChange: (corner: PipCorner) => void,
 *   signal: AbortSignal,
 * }} options
 */
function bindPipDrag({ slot, shell, dragHandle, isFloating, onCornerChange, signal }) {
  /** @type {number | null} */
  let snapTimer = null;
  /** @type {{ pointerId: number, startX: number, startY: number, offsetX: number, offsetY: number, width: number, height: number, dragging: boolean } | null} */
  let dragState = null;

  function clearSnapTimer() {
    if (snapTimer !== null) {
      window.clearTimeout(snapTimer);
      snapTimer = null;
    }
  }

  function clearDragPosition() {
    clearSnapTimer();
    dragState = null;
    shell.classList.remove("is-dragging", "is-snapping");
    shell.style.removeProperty("--pip-x");
    shell.style.removeProperty("--pip-y");
  }

  dragHandle.addEventListener("pointerdown", (event) => {
    if (!isFloating()) return;
    if (event.button !== 0 && event.pointerType === "mouse") return;
    const target = event.target;
    if (target instanceof Element && target.closest("button, a")) return;
    clearSnapTimer();
    shell.classList.remove("is-snapping");
    const rect = shell.getBoundingClientRect();
    dragState = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      offsetX: event.clientX - rect.left,
      offsetY: event.clientY - rect.top,
      width: rect.width,
      height: rect.height,
      dragging: false,
    };
    try {
      dragHandle.setPointerCapture(event.pointerId);
    } catch {
      // Synthetic pointer events in tests may not have an active pointer ID to capture.
    }
  }, { signal });

  dragHandle.addEventListener("pointermove", (event) => {
    if (!dragState || event.pointerId !== dragState.pointerId || !isFloating()) return;
    if (!dragState.dragging && Math.hypot(event.clientX - dragState.startX, event.clientY - dragState.startY) < DRAG_THRESHOLD_PX) {
      return;
    }
    dragState.dragging = true;
    shell.classList.add("is-dragging");
    const viewport = { width: window.innerWidth, height: window.innerHeight };
    const clamped = clampFloatingPosition(
      event.clientX - dragState.offsetX,
      event.clientY - dragState.offsetY,
      { width: dragState.width, height: dragState.height },
      viewport,
      readViewportInsets(slot),
    );
    shell.style.setProperty("--pip-x", `${Math.round(clamped.x)}px`);
    shell.style.setProperty("--pip-y", `${Math.round(clamped.y)}px`);
  }, { signal });

  /** @param {PointerEvent} event */
  function finishDrag(event) {
    if (!dragState || event.pointerId !== dragState.pointerId) return;
    const wasDragging = dragState.dragging;
    const boxSize = { width: dragState.width, height: dragState.height };
    dragState = null;
    try {
      if (dragHandle.hasPointerCapture?.(event.pointerId)) {
        dragHandle.releasePointerCapture(event.pointerId);
      }
    } catch {
      // Ignore capture release errors on detached pointers.
    }
    if (!wasDragging) return;
    const rect = shell.getBoundingClientRect();
    const viewport = { width: window.innerWidth, height: window.innerHeight };
    const insets = readViewportInsets(slot);
    const nextCorner = computeSnapCorner(
      { left: rect.left, top: rect.top, width: rect.width, height: rect.height },
      viewport,
      insets,
    );
    onCornerChange(nextCorner);

    if (window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches) {
      clearDragPosition();
      return;
    }
    const target = computeCornerCoords(nextCorner, boxSize, viewport, insets);
    shell.classList.add("is-snapping");
    shell.style.setProperty("--pip-x", `${Math.round(target.x)}px`);
    shell.style.setProperty("--pip-y", `${Math.round(target.y)}px`);
    snapTimer = window.setTimeout(() => {
      snapTimer = null;
      clearDragPosition();
    }, SNAP_SETTLE_MS);
  }

  dragHandle.addEventListener("pointerup", finishDrag, { signal });
  dragHandle.addEventListener("pointercancel", finishDrag, { signal });
  return { clearDragPosition };
}

/**
 * Binds scroll-triggered and manually pinnable floating PiP behavior, Pointer Events dragging with animated
 * corner snapping, and size toggle onto an existing video shell without reparenting the iframe in the DOM.
 * @param {{
 *   slot: HTMLElement,
 *   shell: HTMLElement,
 *   dragHandle: HTMLElement,
 *   onFloatChange?: (floating: boolean) => void,
 * }} options
 */
export function bindFloatingVideoPlayer({ slot, shell, dragHandle, onFloatChange }) {
  const savedPrefs = readPipPrefs();
  let armed = false;
  let pinned = false;
  let visible = false;
  let dismissed = false;
  let outOfView = false;
  let floating = false;
  /** @type {PipCorner} */
  let corner = savedPrefs.corner;
  /** @type {PipSize} */
  let size = savedPrefs.size;

  const listeners = new AbortController();
  shell.dataset.pipCorner = corner;
  shell.dataset.pipSize = size;

  const drag = bindPipDrag({
    slot,
    shell,
    dragHandle,
    isFloating: () => floating,
    onCornerChange: (nextCorner) => {
      corner = nextCorner;
      shell.dataset.pipCorner = corner;
      writePipPrefs({ corner });
    },
    signal: listeners.signal,
  });

  function isSlotScrolledPastTop() {
    const rect = slot.getBoundingClientRect();
    if (rect.height <= 0) return false;
    const stickyTop = readStickyTopOffset(slot);
    // Hysteresis prevents rapid dock/undock flicker right at the scroll boundary.
    const ratio = outOfView ? 0.62 : 0.5;
    return rect.top + rect.height * ratio <= stickyTop;
  }

  function syncFloatingState() {
    const shouldFloat = armed && visible && !dismissed && (pinned || outOfView);
    if (shouldFloat === floating) return;
    floating = shouldFloat;
    if (floating) {
      shell.dataset.pipCorner = corner;
      shell.dataset.pipSize = size;
      shell.classList.add("is-floating");
    } else {
      drag.clearDragPosition();
      shell.classList.remove("is-floating");
    }
    onFloatChange?.(floating);
  }

  function checkScrollVisibility() {
    if (!visible || !armed) return;
    const nextOut = isSlotScrolledPastTop();
    if (nextOut !== outOfView) {
      outOfView = nextOut;
      if (!outOfView) dismissed = false;
      syncFloatingState();
    }
  }

  /** @type {IntersectionObserver | null} */
  let observer = null;
  if (typeof IntersectionObserver === "function") {
    observer = new IntersectionObserver(
      () => checkScrollVisibility(),
      { threshold: [0, 0.15, 0.5, 1] },
    );
    observer.observe(slot);
  }
  window.addEventListener("scroll", checkScrollVisibility, { passive: true, signal: listeners.signal });
  window.addEventListener("resize", checkScrollVisibility, { passive: true, signal: listeners.signal });

  return {
    arm() {
      armed = true;
      dismissed = false;
      outOfView = isSlotScrolledPastTop();
      syncFloatingState();
    },
    disarm() {
      armed = false;
      pinned = false;
      dismissed = false;
      syncFloatingState();
    },
    pin() {
      if (!armed) return;
      pinned = true;
      dismissed = false;
      outOfView = isSlotScrolledPastTop();
      syncFloatingState();
    },
    unpin() {
      pinned = false;
      outOfView = isSlotScrolledPastTop();
      dismissed = outOfView;
      syncFloatingState();
    },
    /** @param {boolean} nextVisible */
    setVisible(nextVisible) {
      visible = Boolean(nextVisible);
      outOfView = visible ? isSlotScrolledPastTop() : false;
      syncFloatingState();
    },
    dismiss() {
      pinned = false;
      dismissed = true;
      syncFloatingState();
    },
    toggleSize() {
      size = size === "sm" ? "md" : "sm";
      shell.dataset.pipSize = size;
      writePipPrefs({ size });
      return size;
    },
    getSize() {
      return size;
    },
    isFloating() {
      return floating;
    },
    dispose() {
      listeners.abort();
      observer?.disconnect();
      observer = null;
      drag.clearDragPosition();
      shell.classList.remove("is-floating");
    },
  };
}
