import "./setup.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  closeResetDialog,
  closeUnsavedDialog,
  openResetDialog,
  openUnsavedDialog,
  profileValidationFocusTarget,
} from "../../frontend/javascript/components/profile/profile-dialogs.js";

function fakeModal() {
  const attrs = new Map();
  const modal = {
    open: false,
    setAttribute: (name, value) => attrs.set(name, String(value)),
    removeAttribute: (name) => attrs.delete(name),
    hasAttribute: (name) => attrs.has(name),
    showModal: () => { modal.open = true; },
    close: () => { modal.open = false; },
  };
  return modal;
}

const focusable = () => ({ isConnected: true, focusCalls: 0, focus() { this.focusCalls += 1; } });

test("profile dialogs open modally and focus their safe action", () => {
  const unsaved = fakeModal();
  const cancel = focusable();
  const state = {};
  openUnsavedDialog({ unsavedModal: unsaved, cancelCloseBtn: cancel }, state);
  assert.equal(unsaved.open, true);
  assert.equal(cancel.focusCalls, 1);

  const reset = fakeModal();
  const resetCancel = focusable();
  openResetDialog({ resetModal: reset, resetCancelBtn: resetCancel }, {});
  assert.equal(reset.open, true);
  assert.equal(resetCancel.focusCalls, 1);
});

test("closing the unsaved dialog focuses the validation target before the close button", async () => {
  const closeBtn = focusable();
  const validationTarget = focusable();
  const first = fakeModal();
  first.open = true;
  closeUnsavedDialog({ unsavedModal: first, closeBtn }, {}, true, validationTarget);
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(first.open, false);
  assert.equal(validationTarget.focusCalls, 1);
  assert.equal(closeBtn.focusCalls, 0);

  const second = fakeModal();
  second.open = true;
  closeUnsavedDialog({ unsavedModal: second, closeBtn }, {}, true);
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(closeBtn.focusCalls, 1);
  closeUnsavedDialog({ unsavedModal: null }, {});

  const resetProfileBtn = focusable();
  const reset = fakeModal();
  reset.open = true;
  closeResetDialog({ resetModal: reset, resetProfileBtn }, {}, true);
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(reset.open, false);
  assert.equal(resetProfileBtn.focusCalls, 1);
  closeResetDialog({ resetModal: null }, {});
});

test("profile validation focus goes to the first invalid editor or field", () => {
  const original = global.document.getElementById;
  const langAdd = focusable();
  global.document.getElementById = (id) => (id === "langAddBtn" ? langAdd : null);
  try {
    const invalid = { getAttribute: (name) => (name === "aria-invalid" ? "true" : null) };
    const valid = { getAttribute: () => "false" };
    const addExamBtn = focusable();
    assert.equal(profileValidationFocusTarget({ addExamBtn }, { examEditorDirty: true }), addExamBtn);
    assert.equal(profileValidationFocusTarget({}, { examEditorDirty: true }), null);
    assert.equal(profileValidationFocusTarget({}, { languageEditorDirty: true }), langAdd);
    assert.equal(profileValidationFocusTarget({ budgetInput: invalid, gpaInput: invalid }, {}), invalid);
    assert.equal(profileValidationFocusTarget({ budgetInput: valid, gpaInput: invalid }, {}), invalid);
    assert.equal(profileValidationFocusTarget({ budgetInput: valid, gpaInput: valid }, {}), null);
  } finally {
    global.document.getElementById = original;
  }
});
