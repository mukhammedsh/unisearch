import "./setup.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
import { bindDialogDismiss, closeDialog, openDialog } from "../../frontend/javascript/components/dialog.js";

function fakeDialog() {
  const listeners = new Map();
  const attrs = new Map();
  const dialog = {
    open: false,
    returnValue: "",
    showModal() { dialog.open = true; },
    close(value) { dialog.open = false; if (value !== undefined) dialog.returnValue = value; },
    setAttribute: (name, value) => attrs.set(name, String(value)),
    removeAttribute: (name) => attrs.delete(name),
    hasAttribute: (name) => attrs.has(name),
    getBoundingClientRect: () => ({ left: 100, right: 300, top: 100, bottom: 300 }),
    addEventListener(type, handler) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(handler);
    },
    emit(type, event = {}) {
      for (const handler of listeners.get(type) || []) handler({ preventDefault() {}, isPrimary: true, button: 0, ...event });
    },
  };
  return dialog;
}

const tick = () => new Promise((resolve) => { setTimeout(resolve, 0); });

test("closeDialog closes an open dialog and ignores a closed one", async () => {
  const dialog = fakeDialog();
  await closeDialog(dialog);
  openDialog(dialog);
  assert.equal(dialog.open, true);
  await closeDialog(dialog, "done");
  assert.equal(dialog.open, false);
  assert.equal(dialog.returnValue, "done");
  assert.equal(dialog.hasAttribute("data-closing"), false);
});

test("the light-dismiss fallback needs a press and release outside without a drag", async () => {
  const nativeDialog = global.HTMLDialogElement;
  global.HTMLDialogElement = class {};
  try {
    const dialog = fakeDialog();
    bindDialogDismiss(dialog);
    openDialog(dialog);

    // A text selection that starts in a field and ends on the backdrop keeps the dialog open.
    dialog.emit("pointerdown", { clientX: 200, clientY: 200 });
    dialog.emit("click", { clientX: 20, clientY: 20 });
    await tick();
    assert.equal(dialog.open, true);

    // A drag across the backdrop is not a click.
    dialog.emit("pointerdown", { clientX: 20, clientY: 20 });
    dialog.emit("click", { clientX: 60, clientY: 20 });
    await tick();
    assert.equal(dialog.open, true);

    dialog.emit("pointerdown", { clientX: 20, clientY: 20 });
    dialog.emit("click", { clientX: 22, clientY: 21 });
    await tick();
    assert.equal(dialog.open, false);
  } finally {
    global.HTMLDialogElement = nativeDialog;
  }
});

test("Escape and close buttons go through onDismiss when a dialog guards its close", async () => {
  const dialog = fakeDialog();
  let dismissed = 0;
  bindDialogDismiss(dialog, { onDismiss: () => { dismissed += 1; } });
  openDialog(dialog);
  let prevented = false;
  dialog.emit("cancel", { preventDefault: () => { prevented = true; } });
  dialog.emit("click", { target: { closest: (selector) => (selector === "[data-dialog-close]" ? {} : null) } });
  await tick();
  assert.equal(prevented, true);
  assert.equal(dismissed, 2);
  assert.equal(dialog.open, true, "the guard decides whether to close");
});

test("the light-dismiss fallback also closes on an outside tap that never sends a click", async () => {
  const nativeDialog = global.HTMLDialogElement;
  global.HTMLDialogElement = class {};
  try {
    const dialog = fakeDialog();
    let dismissed = 0;
    const dispose = bindDialogDismiss(dialog, { onDismiss: () => { dismissed += 1; } });
    const release = (end) => {
      dialog.emit("pointerdown", { clientX: 20, clientY: 20 });
      dialog.emit("pointerup", end);
    };
    const wait = () => new Promise((resolve) => { setTimeout(resolve, 160); });
    openDialog(dialog);

    release({ clientX: 60, clientY: 20 });
    await wait();
    assert.equal(dismissed, 0, "a swipe keeps the dialog open");

    release({ clientX: 21, clientY: 20 });
    assert.equal(dismissed, 0, "the release waits for a click first");
    await wait();
    assert.equal(dismissed, 1);

    release({ clientX: 21, clientY: 20 });
    dialog.emit("click", { clientX: 21, clientY: 20 });
    await wait();
    assert.equal(dismissed, 2, "a tap with a click dismisses once");

    release({ clientX: 21, clientY: 20 });
    dispose();
    await wait();
    assert.equal(dismissed, 2, "disposing cancels a pending dismissal");
  } finally {
    global.HTMLDialogElement = nativeDialog;
  }
});
