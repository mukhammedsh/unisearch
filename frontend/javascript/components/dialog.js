/**
 * Shared modal dialog behaviour: opening, animated closing, and dismissal.
 *
 * Every `<dialog>` opts into `.motion-top-layer`, so the exit fade runs from CSS when the browser
 * can transition `overlay` and `display`. Elsewhere (Firefox, Safari) `closeDialog()` sets
 * `data-closing` to play the same exit while the dialog is still open, then closes it.
 */

const MOTION_SETTLE_LIMIT_MS = 2000;
const DISMISS_MOVE_TOLERANCE_PX = 8;

/**
 * Native top-layer exits need `overlay`; every engine that supports it also transitions `display`
 * (Firefox and Safari support neither yet, so they take the `data-closing` path).
 */
function supportsTopLayerExit() {
  return Boolean(window.CSS?.supports?.("overlay", "auto"));
}

/**
 * Resolves once the element's finite transitions and animations end, including its backdrop
 * (looping spinners inside are skipped, and a cap keeps a stuck animation from holding it open).
 * @param {Element} element
 * @returns {Promise<void>}
 */
export async function settleDialogMotion(element) {
  const running = typeof element?.getAnimations === "function"
    ? element.getAnimations({ subtree: true }).filter((animation) => animation.effect?.getComputedTiming().endTime !== Infinity)
    : [];
  if (!running.length) return;
  await Promise.race([
    Promise.allSettled(running.map((animation) => animation.finished)),
    new Promise((resolve) => { window.setTimeout(resolve, MOTION_SETTLE_LIMIT_MS); }),
  ]);
}

/**
 * Opens a dialog modally; reopening during an exit cancels the exit.
 * @param {HTMLDialogElement} dialog
 */
export function openDialog(dialog) {
  if (!dialog) return;
  dialog.removeAttribute("data-closing");
  if (!dialog.open) dialog.showModal();
}

/**
 * Closes a dialog with the shared exit motion. Resolves once the dialog is closed; browsers that
 * animate the top layer natively close at once and finish the fade on their own.
 * @param {HTMLDialogElement} dialog
 * @param {string} [returnValue]
 * @returns {Promise<void>}
 */
export async function closeDialog(dialog, returnValue) {
  if (!dialog?.open || dialog.hasAttribute("data-closing")) return;
  if (!supportsTopLayerExit()) {
    dialog.setAttribute("data-closing", "");
    await settleDialogMotion(dialog);
    // Reopened while the exit was running.
    if (!dialog.hasAttribute("data-closing")) return;
    dialog.removeAttribute("data-closing");
  }
  if (dialog.open) dialog.close(returnValue);
}

/**
 * Wires every way of dismissing a modal dialog to one handler: Escape and native light dismiss
 * (both fire `cancel`), buttons marked `data-dialog-close`, and a press that starts and ends outside
 * the dialog. The pointer check runs where `closedby="any"` is unsupported, or always when
 * `isOutside` is given for a dialog that fills the viewport.
 * @param {HTMLDialogElement} dialog
 * @param {{ isOutside?: (event: MouseEvent) => boolean, onDismiss?: () => void }} [options]
 *   `onDismiss` replaces the default animated close, for example to confirm unsaved changes.
 * @returns {() => void} Removes the listeners.
 */
export function bindDialogDismiss(dialog, { isOutside, onDismiss } = {}) {
  const listeners = new AbortController();
  const { signal } = listeners;
  const dismiss = () => {
    if (!dialog.open || dialog.hasAttribute("data-closing")) return;
    if (onDismiss) onDismiss();
    else void closeDialog(dialog);
  };

  dialog.addEventListener("cancel", (event) => {
    event.preventDefault();
    dismiss();
  }, { signal });

  dialog.addEventListener("click", (event) => {
    if (event.target?.closest?.("[data-dialog-close]")) dismiss();
  }, { signal });

  if (!isOutside && "closedBy" in HTMLDialogElement.prototype) return () => listeners.abort();

  const outside = isOutside || ((event) => {
    const rect = dialog.getBoundingClientRect();
    return event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom;
  });
  /** @type {{ x: number, y: number } | null} */
  let press = null;
  dialog.addEventListener("pointerdown", (event) => {
    press = event.isPrimary && event.button === 0 && outside(event) ? { x: event.clientX, y: event.clientY } : null;
  }, { signal });
  dialog.addEventListener("pointercancel", () => { press = null; }, { signal });
  // Dismiss on the click that ends the press, so a drag (text selection, pan, swipe) never counts
  // and the release cannot click through to the page underneath.
  dialog.addEventListener("click", (event) => {
    const start = press;
    press = null;
    if (!start || Math.hypot(event.clientX - start.x, event.clientY - start.y) > DISMISS_MOVE_TOLERANCE_PX) return;
    if (outside(event)) dismiss();
  }, { signal });
  return () => listeners.abort();
}
