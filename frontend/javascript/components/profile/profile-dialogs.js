import { closeDialog, openDialog } from "../dialog.js";
import { safeSessionStorage } from "../../utils/safe-storage.js";
import { t } from "../../i18n.js";
import { isProfilePath, navigateToAppRoute, routeUniversities } from "../../routes.js";
import { isProfileEditorHistoryEntry } from "./profile-sections.js";

const PROFILE_RETURN_URL_KEY = "unisearch_profile_return_url";

export const getProfileReturnUrl = () => {
    const candidates = [safeSessionStorage.get(PROFILE_RETURN_URL_KEY, ""), document.referrer];
    for (const candidate of candidates) {
        if (!candidate) continue;
        try {
            const url = new URL(candidate, window.location.href);
            if (url.origin === window.location.origin && !isProfilePath(url.pathname)) return url;
        } catch (error) {
            if (!(error instanceof TypeError)) throw error;
        }
    }
    return null;
};

export const profileValidationFocusTarget = (els, state) => {
    if (state.examEditorDirty) return els.addExamBtn || null;
    if (state.languageEditorDirty) return document.getElementById("langAddBtn");
    if (els.budgetInput?.getAttribute("aria-invalid") === "true") return els.budgetInput;
    if (els.gpaInput?.getAttribute("aria-invalid") === "true") return els.gpaInput;
    return null;
};

const closeAndFocus = (dialog, focusTarget) => {
    if (!dialog?.open) return;
    void closeDialog(dialog).then(() => {
        if (!dialog.open && focusTarget?.isConnected) focusTarget.focus();
    });
};

export const closeUnsavedDialog = (els, state, focusCloseButton = false, focusTarget = null) => {
    closeAndFocus(els.unsavedModal, focusTarget || (focusCloseButton ? state.unsavedTrigger || els.closeBtn : null));
};

export const closeResetDialog = (els, state, focusResetButton = false) => {
    closeAndFocus(els.resetModal, focusResetButton ? els.resetProfileBtn : null);
};

export const closeImmediately = (els, state) => {
    state.isDiscarding = true;
    closeUnsavedDialog(els, state, false);
    closeResetDialog(els, state, false);
    window.dispatchEvent(new Event("profileModalClosed"));
    const returnUrl = getProfileReturnUrl();
    safeSessionStorage.remove(PROFILE_RETURN_URL_KEY);
    if (!returnUrl) {
        navigateToAppRoute(routeUniversities());
        return;
    }
    const backSteps = isProfileEditorHistoryEntry() ? 2 : 1;
    if (window.history.length > backSteps) window.history.go(-backSteps);
    else navigateToAppRoute(returnUrl.href);
};

export const openUnsavedDialog = (els, state) => {
    if (!els.unsavedModal) return;
    if (!els.unsavedModal.open) state.unsavedTrigger = document.activeElement;
    openDialog(els.unsavedModal);
    els.cancelCloseBtn?.focus();
};

export const openResetDialog = (els, state, { onResetProfileData } = {}) => {
    if (!els.resetModal) {
        if (window.confirm(t("profile.reset.confirm_message", "This will remove all saved profile data on this device and set the profile back to empty values."))) {
            onResetProfileData?.();
        }
        return;
    }
    openDialog(els.resetModal);
    els.resetCancelBtn?.focus();
};

export const requestClose = (els, state, { syncInputsToDraft, refreshSaveState } = {}) => {
    syncInputsToDraft?.();
    if (!refreshSaveState?.()) {
        closeImmediately(els, state);
        return;
    }
    openUnsavedDialog(els, state);
};
