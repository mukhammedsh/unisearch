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
 * Reads runtime safe viewport insets (navbar height + mobile bottom bar space + gutter).
 * @returns {ViewportInsets}
 */
function readViewportInsets() {
  const rootStyle = getComputedStyle(document.documentElement);
  const navHeight = Number.parseFloat(rootStyle.getPropertyValue("--nav-height")) || 64;
  const bottomNavSpace = Number.parseFloat(rootStyle.getPropertyValue("--bottom-nav-space")) || 0;
  const gutter = window.innerWidth <= 640 ? 12 : 20;
  return {
    top: navHeight + gutter,
    right: gutter,
    bottom: bottomNavSpace + gutter,
    left: gutter,
  };
}

/**
 * Binds scroll-triggered floating PiP behavior, Pointer Events dragging with animated corner snapping,
 * and size toggle onto an existing video shell without reparenting the iframe in the DOM.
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
  let playing = false;
  let visible = false;
  let dismissed = false;
  let outOfView = false;
  let floating = false;
  /** @type {PipCorner} */
  let corner = savedPrefs.corner;
  /** @type {PipSize} */
  let size = savedPrefs.size;
  /** @type {number | null} */
  let snapTimer = null;
  /** @type {{ pointerId: number, startX: number, startY: number, offsetX: number, offsetY: number, width: number, height: number, dragging: boolean } | null} */
  let dragState = null;

  const listeners = new AbortController();
  shell.dataset.pipCorner = corner;
  shell.dataset.pipSize = size;

  function clearSnapTimer() {
    if (snapTimer !== null) {
      window.clearTimeout(snapTimer);
      snapTimer = null;
    }
  }

  function clearDragPosition() {
    clearSnapTimer();
    shell.classList.remove("is-dragging", "is-snapping");
    shell.style.removeProperty("--pip-x");
    shell.style.removeProperty("--pip-y");
  }

  function isSlotScrolledAboveNavbar() {
    const rect = slot.getBoundingClientRect();
    if (rect.height <= 0) return false;
    const navHeight = Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--nav-height")) || 64;
    return rect.bottom <= navHeight + 24;
  }

  function syncFloatingState() {
    const shouldFloat = armed && playing && visible && !dismissed && outOfView;
    if (shouldFloat === floating) return;
    floating = shouldFloat;
    if (floating) {
      shell.dataset.pipCorner = corner;
      shell.dataset.pipSize = size;
      shell.classList.add("is-floating");
    } else {
      clearDragPosition();
      shell.classList.remove("is-floating");
    }
    onFloatChange?.(floating);
  }

  function checkScrollVisibility() {
    if (!visible || !armed) return;
    const nextOut = isSlotScrolledAboveNavbar();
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

  dragHandle.addEventListener("pointerdown", (event) => {
    if (!floating) return;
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
  }, { signal: listeners.signal });

  dragHandle.addEventListener("pointermove", (event) => {
    if (!dragState || event.pointerId !== dragState.pointerId || !floating) return;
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
      readViewportInsets(),
    );
    shell.style.setProperty("--pip-x", `${Math.round(clamped.x)}px`);
    shell.style.setProperty("--pip-y", `${Math.round(clamped.y)}px`);
  }, { signal: listeners.signal });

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
    const insets = readViewportInsets();
    corner = computeSnapCorner(
      { left: rect.left, top: rect.top, width: rect.width, height: rect.height },
      viewport,
      insets,
    );
    shell.dataset.pipCorner = corner;
    writePipPrefs({ corner });

    const reducedMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
    if (reducedMotion) {
      clearDragPosition();
      return;
    }
    const target = computeCornerCoords(corner, boxSize, viewport, insets);
    shell.classList.add("is-snapping");
    shell.style.setProperty("--pip-x", `${Math.round(target.x)}px`);
    shell.style.setProperty("--pip-y", `${Math.round(target.y)}px`);
    snapTimer = window.setTimeout(() => {
      snapTimer = null;
      clearDragPosition();
    }, SNAP_SETTLE_MS);
  }

  dragHandle.addEventListener("pointerup", finishDrag, { signal: listeners.signal });
  dragHandle.addEventListener("pointercancel", finishDrag, { signal: listeners.signal });

  return {
    arm() {
      armed = true;
      playing = true;
      dismissed = false;
      outOfView = isSlotScrolledAboveNavbar();
      syncFloatingState();
    },
    disarm() {
      armed = false;
      playing = false;
      dismissed = false;
      syncFloatingState();
    },
    /** @param {boolean} isPlaying */
    setPlaying(isPlaying) {
      playing = Boolean(isPlaying);
      if (playing) dismissed = false;
      outOfView = isSlotScrolledAboveNavbar();
      syncFloatingState();
    },
    /** @param {boolean} nextVisible */
    setVisible(nextVisible) {
      visible = Boolean(nextVisible);
      outOfView = visible ? isSlotScrolledAboveNavbar() : false;
      syncFloatingState();
    },
    dismiss() {
      dismissed = true;
      playing = false;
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
      dragState = null;
      clearDragPosition();
      shell.classList.remove("is-floating");
    },
  };
}
