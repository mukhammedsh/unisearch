// @ts-check
/* reorder-list.js - Accessible single-axis vertical drag-and-drop + move-button reorder controller */

const SUPPORTS_MOVE_BEFORE = typeof Element !== "undefined" && "moveBefore" in Element.prototype;
const FLIP_DURATION_MS = 180;
const FLIP_EASING = "cubic-bezier(0.2, 0, 0, 1)";
const FALLBACK_ANNOUNCE_DELAY_MS = 500;

/**
 * Checks whether reduced motion is preferred.
 * @returns {boolean}
 */
function prefersReducedMotion() {
  return typeof window !== "undefined" && Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches);
}

/**
 * Atomically moves `item` before `referenceNode` (or to the end when `null`), using `moveBefore()` when available.
 * @param {HTMLElement} list
 * @param {HTMLElement} item
 * @param {Element | null} referenceNode
 */
function moveNodePreservingState(list, item, referenceNode) {
  if (SUPPORTS_MOVE_BEFORE) {
    /** @type {HTMLElement & { moveBefore: (node: Node, child: Node | null) => void }} */ (list).moveBefore(item, referenceNode);
    return;
  }
  if (referenceNode) referenceNode.before(item);
  else list.append(item);
}

/**
 * Finishes any running Web Animations on an element so layout measurements reflect settled geometry.
 * @param {HTMLElement} el
 */
function finishAnimations(el) {
  if (typeof el.getAnimations !== "function") return;
  for (const anim of el.getAnimations()) anim.finish();
}

/**
 * Animates a list item from `previousRect` to its new bounding rect (FLIP) unless reduced motion is requested.
 * @param {HTMLElement} item
 * @param {DOMRect} previousRect
 * @param {{ onFinish?: () => void }} [options]
 */
function animateFlip(item, previousRect, { onFinish } = {}) {
  if (prefersReducedMotion() || typeof item.animate !== "function") {
    onFinish?.();
    return;
  }
  finishAnimations(item);
  const nextRect = item.getBoundingClientRect();
  const dx = previousRect.left - nextRect.left;
  const dy = previousRect.top - nextRect.top;
  if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) {
    onFinish?.();
    return;
  }
  const anim = item.animate(
    [{ translate: `${dx}px ${dy}px` }, { translate: "0px 0px" }],
    { duration: FLIP_DURATION_MS, easing: FLIP_EASING },
  );
  if (onFinish) {
    anim.addEventListener("finish", onFinish, { once: true });
    anim.addEventListener("cancel", onFinish, { once: true });
  }
}

/**
 * Resolves the target drop reference node from layout midpoints (`offsetTop + offsetHeight / 2`)
 * so in-flight transforms and padding gaps never skew hit testing.
 * @param {HTMLElement} list
 * @param {HTMLElement[]} items
 * @param {number} clientY
 * @returns {HTMLElement | null}
 */
function findDropReferenceByMidpoint(list, items, clientY) {
  const listRect = list.getBoundingClientRect();
  const pointerInList = Math.min(
    Math.max(clientY - listRect.top - list.clientTop + list.scrollTop, 0),
    list.scrollHeight,
  );
  for (const sibling of items) {
    const midpoint = sibling.offsetTop + sibling.offsetHeight / 2;
    if (pointerInList < midpoint) return sibling;
  }
  return null;
}

/**
 * Updates the fixed drop marker custom properties on `list` centered in the gap before `referenceNode`.
 * Skips no-op drops (when the drop target equals the dragged item's own slot).
 * @param {HTMLElement} list
 * @param {HTMLElement[]} items
 * @param {HTMLElement} draggedItem
 * @param {HTMLElement | null} referenceNode
 */
function updateDropMarker(list, items, draggedItem, referenceNode) {
  if (referenceNode === draggedItem || referenceNode === draggedItem.nextElementSibling) {
    list.removeAttribute("data-drop");
    return;
  }
  const listRect = list.getBoundingClientRect();
  let markerY = listRect.top;
  if (referenceNode) {
    const nextRect = referenceNode.getBoundingClientRect();
    const prev = referenceNode.previousElementSibling;
    markerY = prev instanceof HTMLElement
      ? (prev.getBoundingClientRect().bottom + nextRect.top) / 2
      : nextRect.top;
  } else {
    const last = items[items.length - 1];
    markerY = last ? last.getBoundingClientRect().bottom : listRect.bottom;
  }
  list.setAttribute("data-drop", "1");
  list.style.setProperty("--drop-x", `${listRect.left.toFixed(1)}px`);
  list.style.setProperty("--drop-y", `${markerY.toFixed(1)}px`);
  list.style.setProperty("--drop-w", `${listRect.width.toFixed(1)}px`);
}

/**
 * Clears the active drop marker state from `list`.
 * @param {HTMLElement} list
 */
function clearDropMarker(list) {
  list.removeAttribute("data-drop");
  list.style.removeProperty("--drop-x");
  list.style.removeProperty("--drop-y");
  list.style.removeProperty("--drop-w");
}

/**
 * Binds accessible single-axis vertical drag-and-drop and Up/Down move buttons to an `<ol>` priority list.
 * @param {HTMLElement} list
 * @param {{
 *   statusEl?: HTMLElement | null,
 *   onChange: (order: string[]) => void,
 *   formatMoved?: (label: string, position: number, total: number) => string,
 *   formatCancelled?: (label: string) => string,
 * }} options
 * @returns {{ syncOrder: (order: string[]) => void, getOrder: () => string[] }}
 */
export function mountReorderList(list, { statusEl = null, onChange, formatMoved, formatCancelled }) {
  /** @type {number | null} */
  let announceTimer = null;

  const getItems = () => /** @type {HTMLElement[]} */ (
    Array.from(list?.children || []).filter((child) => child instanceof HTMLElement && child.dataset.orderValue)
  );
  const getOrder = () => getItems().map((item) => String(item.dataset.orderValue || ""));
  const getItemLabel = (/** @type {HTMLElement} */ item) => (
    item.querySelector(".settings-priority-label")?.textContent?.trim() || String(item.dataset.orderValue || "")
  );

  /** @param {string} message */
  const announce = (message) => {
    if (!statusEl || !message) return;
    if (announceTimer !== null) window.clearTimeout(announceTimer);
    statusEl.textContent = "";
    const delay = SUPPORTS_MOVE_BEFORE ? 20 : FALLBACK_ANNOUNCE_DELAY_MS;
    announceTimer = window.setTimeout(() => {
      announceTimer = null;
      statusEl.textContent = message;
    }, delay);
  };

  const syncItemDecorations = () => {
    const items = getItems();
    items.forEach((item, index) => {
      const rankEl = item.querySelector(".settings-priority-rank");
      if (rankEl) rankEl.textContent = String(index + 1);
      item.classList.toggle("is-primary", index === 0);
      const upBtn = /** @type {HTMLButtonElement | null} */ (item.querySelector('[data-move="-1"]'));
      const downBtn = /** @type {HTMLButtonElement | null} */ (item.querySelector('[data-move="1"]'));
      if (upBtn) upBtn.disabled = index === 0;
      if (downBtn) downBtn.disabled = index === items.length - 1;
    });
  };

  /**
   * Moves `item` before `referenceNode`, runs FLIP animations, updates badges, and fires `onChange`.
   * @param {HTMLElement} item
   * @param {HTMLElement | null} referenceNode
   * @param {{ focusButton?: HTMLButtonElement | null, releasedRect?: DOMRect | null }} [opts]
   */
  const commitMove = (item, referenceNode, { focusButton = null, releasedRect = null } = {}) => {
    if (referenceNode === item || referenceNode === item.nextElementSibling) return false;
    const beforeItems = getItems();
    const beforeRects = new Map(beforeItems.map((el) => {
      finishAnimations(el);
      return [el, el.getBoundingClientRect()];
    }));
    const itemStartRect = releasedRect || beforeRects.get(item) || null;

    moveNodePreservingState(list, item, referenceNode);
    syncItemDecorations();

    if (focusButton) {
      const siblingDir = focusButton.dataset.move === "-1" ? "1" : "-1";
      const nextFocus = focusButton.disabled
        ? /** @type {HTMLButtonElement | null} */ (item.querySelector(`[data-move="${siblingDir}"]`))
        : focusButton;
      nextFocus?.focus({ preventScroll: true });
    }

    for (const el of getItems()) {
      const prevRect = el === item ? itemStartRect : beforeRects.get(el);
      if (prevRect) animateFlip(el, prevRect);
    }

    const updated = getItems();
    const pos = updated.indexOf(item) + 1;
    if (formatMoved && pos > 0) announce(formatMoved(getItemLabel(item), pos, updated.length));
    onChange(getOrder());
    return true;
  };

  /** @type {{ item: HTMLElement, handle: HTMLElement, pointerId: number, startY: number, dropRef: HTMLElement | null } | null} */
  let drag = null;

  const endDrag = ({ commit = false, cancelled = false } = {}) => {
    if (!drag) return;
    const { item, handle, pointerId, dropRef } = drag;
    const releasedRect = item.getBoundingClientRect();
    drag = null;

    document.documentElement.classList.remove("is-reordering-drag");
    clearDropMarker(list);
    item.classList.remove("is-dragging");
    item.style.removeProperty("--drag-y");
    if (typeof handle.hasPointerCapture === "function" && handle.hasPointerCapture(pointerId)) {
      try { handle.releasePointerCapture(pointerId); } catch { /* already released */ }
    }

    if (commit) {
      const moved = commitMove(item, dropRef, { releasedRect });
      if (!moved) animateFlip(item, releasedRect);
      return;
    }
    animateFlip(item, releasedRect);
    if (cancelled && formatCancelled) announce(formatCancelled(getItemLabel(item)));
  };

  list.addEventListener("pointerdown", (event) => {
    if (drag || !event.isPrimary || event.button !== 0) return;
    const handle = event.target instanceof Element ? event.target.closest("[data-drag-handle]") : null;
    if (!(handle instanceof HTMLElement)) return;
    const item = handle.closest(".settings-priority-item");
    if (!(item instanceof HTMLElement) || item.parentElement !== list) return;
    event.preventDefault();
    finishAnimations(item);
    drag = { item, handle, pointerId: event.pointerId, startY: event.clientY, dropRef: item };
    item.classList.add("is-dragging");
    document.documentElement.classList.add("is-reordering-drag");
    try { handle.setPointerCapture(event.pointerId); } catch { /* synthetic test event */ }
  });

  document.addEventListener("pointermove", (event) => {
    if (!drag || event.pointerId !== drag.pointerId) return;
    const dy = event.clientY - drag.startY;
    drag.item.style.setProperty("--drag-y", `${dy.toFixed(1)}px`);
    const items = getItems();
    drag.dropRef = findDropReferenceByMidpoint(list, items, event.clientY);
    updateDropMarker(list, items, drag.item, drag.dropRef);
  });

  document.addEventListener("pointerup", (event) => {
    if (!drag || event.pointerId !== drag.pointerId) return;
    endDrag({ commit: true });
  });

  document.addEventListener("pointercancel", (event) => {
    if (!drag || event.pointerId !== drag.pointerId) return;
    endDrag({ commit: false });
  });

  list.addEventListener("lostpointercapture", (event) => {
    if (!drag || event.pointerId !== drag.pointerId) return;
    endDrag({ commit: false });
  });

  document.addEventListener("keydown", (event) => {
    if (!drag || event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation();
    endDrag({ commit: false, cancelled: true });
  }, { capture: true });

  list.addEventListener("click", (event) => {
    const moveBtn = event.target instanceof Element ? event.target.closest("[data-move]") : null;
    if (!(moveBtn instanceof HTMLButtonElement) || moveBtn.disabled) return;
    const item = moveBtn.closest(".settings-priority-item");
    if (!(item instanceof HTMLElement) || item.parentElement !== list) return;
    const dir = Number(moveBtn.dataset.move);
    if (dir === -1 && item.previousElementSibling instanceof HTMLElement) {
      commitMove(item, item.previousElementSibling, { focusButton: moveBtn });
    } else if (dir === 1 && item.nextElementSibling instanceof HTMLElement) {
      commitMove(item, /** @type {HTMLElement | null} */ (item.nextElementSibling.nextElementSibling), { focusButton: moveBtn });
    }
  });

  /** @param {string[]} desiredOrder */
  const syncOrder = (desiredOrder) => {
    if (!Array.isArray(desiredOrder) || !desiredOrder.length) {
      syncItemDecorations();
      return;
    }
    const byValue = new Map(getItems().map((item) => [String(item.dataset.orderValue || ""), item]));
    for (const key of desiredOrder) {
      const node = byValue.get(key);
      if (node) list.append(node);
    }
    syncItemDecorations();
  };

  syncItemDecorations();
  return { syncOrder, getOrder };
}
