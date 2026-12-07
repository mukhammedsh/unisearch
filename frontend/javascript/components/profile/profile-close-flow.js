// Closing the profile, or navigating away from it, while the draft has unsaved changes.
import { motionPress } from "../../utils.js";
import { bindDialogDismiss } from "../dialog.js";
import {
  closeImmediately,
  closeResetDialog,
  closeUnsavedDialog,
  openUnsavedDialog,
  profileValidationFocusTarget,
  requestClose,
} from "./profile-dialogs.js";
import { isProfileDirty, refreshSaveState, syncInputsToDraft } from "./profile-form-fields.js";

const onPress = (button, handler) => {
  button?.addEventListener("click", () => {
    motionPress(button);
    handler();
  });
};

/**
 * @param {object} els
 * @param {object} state
 * @param {{
 *   listen: (target: EventTarget, type: string, handler: EventListener) => void,
 *   disposers: Array<() => void>,
 *   saveChanges: () => boolean,
 *   discardChanges: () => void,
 *   resetData: () => void,
 * }} actions
 */
export function bindProfileCloseFlow(els, state, { listen, disposers, saveChanges, discardChanges, resetData }) {
  /** @type {PromiseWithResolvers<boolean> | null} The navigation waiting for the applicant's answer. */
  let pending = null;

  const settleNavigation = (allowed) => {
    if (!pending) return;
    if (allowed && els.unsavedModal?.open && els.unsavedModal.hasAttribute("data-closing")) {
      els.unsavedModal.addEventListener("close", () => settleNavigation(true), { once: true });
      return;
    }
    const { resolve } = pending;
    pending = null;
    resolve(allowed);
  };
  const keepEditing = () => {
    closeUnsavedDialog(els, state, true);
    settleNavigation(false);
  };
  // Lets the waiting navigation continue; without one, the profile itself closes.
  const leave = () => {
    if (!pending) {
      closeImmediately(els, state);
      return;
    }
    closeUnsavedDialog(els, state, false);
    settleNavigation(true);
  };

  const hasUnsavedChanges = () => {
    if (state.isDiscarding) return false;
    if (!state.isDedicatedPage && !els.modal.classList.contains("is-open")) return false;
    syncInputsToDraft(els, state);
    return isProfileDirty(state);
  };
  const requestNavigationClose = () => {
    if (!hasUnsavedChanges()) return true;
    if (pending) return pending.promise;
    pending = Promise.withResolvers();
    const { promise } = pending;
    openUnsavedDialog(els, state);
    return promise;
  };

  const requestCloseHandler = () => requestClose(els, state, {
    syncInputsToDraft: () => syncInputsToDraft(els, state),
    refreshSaveState: () => refreshSaveState(els, state),
  });
  if (els.closeBtn) els.closeBtn.onclick = requestCloseHandler;

  onPress(els.discardBtn, () => {
    if (pending) {
      state.isDiscarding = false;
      discardChanges();
    }
    leave();
  });
  onPress(els.cancelCloseBtn, keepEditing);
  onPress(els.saveAndCloseBtn, () => {
    syncInputsToDraft(els, state);
    if (isProfileDirty(state) && !saveChanges()) {
      closeUnsavedDialog(els, state, false, profileValidationFocusTarget(els, state));
      settleNavigation(false);
      return;
    }
    leave();
  });
  if (els.unsavedModal) {
    disposers.push(bindDialogDismiss(els.unsavedModal, { onDismiss: keepEditing }));
  }
  if (els.resetModal) {
    disposers.push(bindDialogDismiss(els.resetModal, { onDismiss: () => closeResetDialog(els, state, true) }));
  }
  onPress(els.resetCancelBtn, () => closeResetDialog(els, state, true));
  onPress(els.resetConfirmBtn, resetData);

  // The listener names below are what the end-to-end disposal check looks for.
  const handleBeforeUnload = (event) => {
    if (!hasUnsavedChanges()) return undefined;
    event.preventDefault();
    event.returnValue = "";
    return "";
  };
  listen(window, "beforeunload", handleBeforeUnload);

  return {
    requestNavigationClose,
    dispose() {
      settleNavigation(false);
      if (els.closeBtn?.onclick === requestCloseHandler) els.closeBtn.onclick = null;
    },
  };
}
