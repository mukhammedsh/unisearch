// @ts-check
/* cover-video-pip.js - Draggable, corner-snapping, resizable floating PiP mini-player on scroll */

/**
 * @typedef {"top-left" | "top-right" | "bottom-left" | "bottom-right"} PipCorner
 * @typedef {"sm" | "md"} PipSize
 * @typedef {{ top: number, right: number, bottom: number, left: number }} ViewportInsets
 */

const DRAG_THRESHOLD_PX = 4;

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
 * Binds scroll-triggered floating PiP behavior, Pointer Events dragging, and size toggle
 * onto an existing video shell without reparenting the iframe in the DOM.
 * @param {{
 *   slot: HTMLElement,
 *   shell: HTMLElement,
 *   dragHandle: HTMLElement,
 *   onFloatChange?: (floating: boolean) => void,
 * }} options
 */
export function bindFloatingVideoPlayer({ slot, shell, dragHandle, onFloatChange }) {
  let armed = false;
  let visible = false;
  let dismissed = false;
  let outOfView = false;
  let floating = false;
  /** @type {PipCorner} */
  let corner = "bottom-right";
  /** @type {PipSize} */
  let size = "sm";
  /** @type {{ pointerId: number, startX: number, startY: number, offsetX: number, offsetY: number, width: number, height: number, dragging: boolean } | null} */
  let dragState = null;

  const listeners = new AbortController();

  function clearDragPosition() {
    shell.classList.remove("is-dragging");
    shell.style.removeProperty("--pip-x");
    shell.style.removeProperty("--pip-y");
  }

  function syncFloatingState() {
    const shouldFloat = armed && visible && !dismissed && outOfView;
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

  /** @type {IntersectionObserver | null} */
  let observer = null;
  if (typeof IntersectionObserver === "function") {
    observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        if (!entry) return;
        outOfView = !entry.isIntersecting && entry.boundingClientRect.top < 0;
        syncFloatingState();
      },
      { threshold: 0.15 },
    );
    observer.observe(slot);
  }

  dragHandle.addEventListener("pointerdown", (event) => {
    if (!floating) return;
    if (event.button !== 0 && event.pointerType === "mouse") return;
    const target = event.target;
    if (target instanceof Element && target.closest("button, a")) return;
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
    corner = computeSnapCorner(
      { left: rect.left, top: rect.top, width: rect.width, height: rect.height },
      { width: window.innerWidth, height: window.innerHeight },
      readViewportInsets(),
    );
    shell.dataset.pipCorner = corner;
    clearDragPosition();
  }

  dragHandle.addEventListener("pointerup", finishDrag, { signal: listeners.signal });
  dragHandle.addEventListener("pointercancel", finishDrag, { signal: listeners.signal });

  return {
    arm() {
      armed = true;
      dismissed = false;
      const rect = slot.getBoundingClientRect();
      outOfView = rect.height > 0 && rect.bottom < 0;
      syncFloatingState();
    },
    disarm() {
      armed = false;
      dismissed = false;
      syncFloatingState();
    },
    /** @param {boolean} nextVisible */
    setVisible(nextVisible) {
      visible = Boolean(nextVisible);
      syncFloatingState();
    },
    dismiss() {
      dismissed = true;
      armed = false;
      syncFloatingState();
    },
    toggleSize() {
      size = size === "sm" ? "md" : "sm";
      shell.dataset.pipSize = size;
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
