import { APP_EVENTS } from "../utils/app-events.js";
import {
  MAJOR_OPTIONS,
  clearProfile,
  escapeHtml,
  isFutureProfile,
  loadFilters,
  loadProfile,
  motionPress,
  replayMotion,
  saveFilters,
  saveProfile,
  showToast,
} from "../utils.js";
import { applyTranslations, t } from "../i18n.js";
import { translateProgramName } from "../university-translations.js";
import { hydrateHeroIcons } from "../icons.js";
import { isProfilePath } from "../routes.js";
import { bindProfileSections } from "./profile/profile-sections.js";
import { renderAdmissionEvidence } from "./profile/admission-evidence.js";
import { bindProfileCloseFlow } from "./profile/profile-close-flow.js";
import { bindExamEditor, bindPreferenceFields } from "./profile/profile-input-bindings.js";
import {
  applyBudgetEntry,
  budgetInCurrency,
  cloneProfile,
  ensureProfileShape,
  getBudgetCurrency,
  hasProfileForRanking,
  setFieldInvalid,
  stableProfileSignature,
} from "./profile/profile-utils.js";
import {
  closeResetDialog,
  openResetDialog,
} from "./profile/profile-dialogs.js";
import {
  getInterestsDraft,
  initCommonSelects,
  refreshSaveState,
  renderProfileSummary,
  syncInputsToDraft,
  updateBudgetUI,
  updateGpaScaleUI,
  validateBudgetInput,
  validateGpaInput,
} from "./profile/profile-form-fields.js";
import {
  examDraftControls,
  populateExamSelect,
  refreshExamActionButton,
  renderProfileData,
} from "./profile/profile-exam-editor.js";

let activeProfileNavigationClose = null;

export function requestProfileNavigationClose() {
    return activeProfileNavigationClose ? activeProfileNavigationClose() : true;
}

const queryProfileElements = (modal) => {
    const unsavedModal = document.getElementById("profileUnsavedModal");
    const resetModal = document.getElementById("profileResetModal");
    const budgetInput = document.getElementById("budgetInput");

    return {
        modal,
        unsavedModal,
        discardBtn: document.getElementById("profileDiscardBtn"),
        cancelCloseBtn: document.getElementById("profileCancelCloseBtn"),
        saveAndCloseBtn: document.getElementById("profileSaveAndCloseBtn"),
        resetModal,
        resetCancelBtn: document.getElementById("profileResetCancelBtn"),
        resetConfirmBtn: document.getElementById("profileResetConfirmBtn"),
        closeBtn: document.getElementById("profileCloseBtn"),
        sectionBackBtn: document.getElementById("profileSectionBackBtn"),
        budgetInput,
        profileBudgetUnit: document.getElementById("profileBudgetUnit"),
        profileBudgetCurrency: document.getElementById("profileBudgetCurrency"),
        gpaInput: document.getElementById("gpaInput"),
        gpaUnit: document.getElementById("gpaUnit"),
        gpaHint: document.getElementById("gpaHint"),
        examNameSelect: document.getElementById("examNameSelect"),
        studyModeSelect: document.getElementById("studyModeSelect"),
        examScoreInput: document.getElementById("examScoreInput"),
        examTakenOnInput: document.getElementById("examTakenOnInput"),
        admissionEvidenceFields: document.getElementById("admissionEvidenceFields"),
        examSpecialInputContainer: document.getElementById("examSpecialInputContainer"),
        addExamBtn: document.getElementById("addExamBtn"),
        clearExamDraftBtn: document.getElementById("clearExamDraftBtn"),
        examList: document.getElementById("examList"),
        profileMajorSelect: document.getElementById("profileMajorSelect"),
        profileInterestsInput: document.getElementById("profileInterestsInput"),
        saveProfileBtn: document.getElementById("saveProfileBtn"),
        resetProfileBtn: document.getElementById("resetProfileBtn"),
        profileSaveState: document.getElementById("profileSaveState"),
        studyLevelSelect: document.getElementById("studyLevelSelect"),
        profileStorageNote: document.getElementById("profileStorageNote"),
        profileSectionTabs: Array.from(modal.querySelectorAll(".profile-section-tab")),
        profileSectionNodes: Array.from(modal.querySelectorAll("[data-profile-section]")),
    };
};

const setProfileDraft = (state, els, next, options = {}) => {
    state.profile = ensureProfileShape(next);
    if (options.markAsSaved) {
        state.savedSignature = stableProfileSignature(state.profile);
        state.savedProfile = cloneProfile(state.profile);
        state.showSavedStatus = false;
    }
    refreshSaveState(els, state);
};

const populateMajors = (select) => {
    if (!select) return;
    select.innerHTML = `<option value="">${escapeHtml(t("profile.option.major_any", "Undecided / Any"))}</option>`;
    MAJOR_OPTIONS.forEach((m) => {
        const opt = document.createElement("option");
        opt.value = m;
        opt.textContent = translateProgramName(m, m);
        select.appendChild(opt);
    });
};

const applyDraftToInputs = (els, state, { preserveExam = false } = {}) => {
    setFieldInvalid(els.budgetInput, false);
    setFieldInvalid(els.gpaInput, false);
    setFieldInvalid(els.examScoreInput, false);

    state.budgetInputCurrency = getBudgetCurrency();
    if (els.budgetInput) els.budgetInput.value = String(budgetInCurrency(state.profile, state.budgetInputCurrency));
    updateGpaScaleUI(els, state, Number(state.profile.gpaScale) === 5 ? 5 : 4);
    if (els.gpaInput) els.gpaInput.value = state.profile.gpa === "" ? "" : String(state.profile.gpa);
    if (els.studyModeSelect) els.studyModeSelect.value = state.profile.studyMode || "Any";
    if (els.profileMajorSelect) els.profileMajorSelect.value = state.profile.major || "";
    if (els.profileInterestsInput) els.profileInterestsInput.value = state.profile.interests || "";
    if (els.studyLevelSelect) els.studyLevelSelect.value = state.profile.studyLevel || "Any";
    renderAdmissionEvidence(els.admissionEvidenceFields, state.profile, (next) => {
        state.profile = ensureProfileShape({
            ...state.profile,
            languageEvidence: next.languageEvidence,
            institutionalEvidence: next.institutionalEvidence,
        });
        refreshSaveState(els, state);
    });
    applyTranslations(els.admissionEvidenceFields);
    if (!preserveExam) {
        state.editorResetRevision += 1;
        state.examEditorDirty = state.languageEditorDirty = false;
        window.dispatchEvent(new Event("profileReportDraftReset"));
        if (els.examNameSelect) els.examNameSelect.value = "";
        if (els.examScoreInput) els.examScoreInput.value = "";
        if (els.examTakenOnInput) {
            els.examTakenOnInput.value = "";
            els.examTakenOnInput.max = new Date().toISOString().slice(0, 10);
        }
        if (els.examSpecialInputContainer) {
            els.examSpecialInputContainer.replaceChildren();
            els.examSpecialInputContainer.style.display = "none";
            delete els.examSpecialInputContainer.dataset.breakdownExam;
        }
    }
    initCommonSelects([
        "studyModeSelect",
        "profileMajorSelect",
        "examNameSelect",
        "studyLevelSelect",
    ]);
    renderProfileData(els, state);
    updateBudgetUI(els);
    refreshSaveState(els, state);
};

const resetFields = (els, state) => {
    state.gpaScaleAutoSwitched = false;
    const savedProfile = ensureProfileShape(loadProfile());
    setProfileDraft(state, els, savedProfile, { markAsSaved: true });
    applyDraftToInputs(els, state);
};

const saveAllProfileChanges = (els, state) => {
    if (state.examEditorDirty || state.languageEditorDirty) {
        state.showSection(state.examEditorDirty ? "scores" : "languages", { focusHeading: false });
        (state.examEditorDirty ? els.addExamBtn : document.getElementById("langAddBtn"))?.focus();
        showToast(t("profile.report_draft_pending"), "error");
        return false;
    }
    syncInputsToDraft(els, state);

    const budgetCheck = validateBudgetInput(els);
    if (!budgetCheck.ok) {
        state.showSection("preferences", { focusHeading: false });
        els.budgetInput?.focus();
        return false;
    }
    const gpaCheck = validateGpaInput(els, state);
    if (!gpaCheck.ok) {
        state.showSection("scores", { focusHeading: false });
        els.gpaInput?.focus();
        return false;
    }

    state.profile = applyBudgetEntry(state.profile, budgetCheck.value, state.budgetInputCurrency || getBudgetCurrency());
    // A draft keeps the typed text; the saved profile stores the budget as a whole number, as before.
    if (/^\d+$/.test(String(state.profile.budget))) state.profile.budget = Number(state.profile.budget);
    state.profile.gpa = gpaCheck.value;
    state.profile.gpaScale = Number(state.profile.gpaScale) === 5 ? 5 : 4;
    state.profile.interests = getInterestsDraft(els);
    state.profile.studyMode = String(els.studyModeSelect?.value || state.profile.studyMode || "Any").trim() || "Any";
    state.profile.major = String(els.profileMajorSelect?.value || state.profile.major || "").trim();
    state.profile.studyLevel = String(els.studyLevelSelect?.value || state.profile.studyLevel || "Any").trim() || "Any";
    state.profile = ensureProfileShape(state.profile);

    if (els.budgetInput) els.budgetInput.value = String(budgetInCurrency(state.profile, state.budgetInputCurrency || getBudgetCurrency()));
    if (els.gpaInput) els.gpaInput.value = state.profile.gpa === "" ? "" : String(state.profile.gpa);

    const hadRankingProfile = hasProfileForRanking(loadProfile());
    state.profileStoragePersistent = saveProfile(state.profile);
    if (!hadRankingProfile && hasProfileForRanking(state.profile)) {
        const savedFilters = loadFilters();
        if (savedFilters && savedFilters.sort === "name_asc") {
            saveFilters({ ...savedFilters, sort: "uni_ai" });
        }
    }
    state.savedSignature = stableProfileSignature(state.profile);
    state.savedProfile = cloneProfile(state.profile);
    state.showSavedStatus = true;
    refreshSaveState(els, state);
    replayMotion(els.profileSaveState, "motion-state-pulse", { timeoutMs: 520 });
    replayMotion(els.saveProfileBtn, "motion-state-pulse", { timeoutMs: 520 });

    return true;
};

const resetProfileData = (els, state) => {
    state.profileStoragePersistent = clearProfile();
    const emptyProfile = ensureProfileShape({});
    setProfileDraft(state, els, emptyProfile, { markAsSaved: true });
    applyDraftToInputs(els, state);
    closeResetDialog(els, state, false);
    window.dispatchEvent(new Event(APP_EVENTS.profileUpdated));
    showToast(t("profile.reset.done", "Profile data reset"), "success");
};

const retranslateProfileUi = (els, state) => {
    const selectedExam = els.examNameSelect ? String(els.examNameSelect.value || "") : "";
    const examValues = examDraftControls(els).map(control => control.value);
    const selectedLangCode = document.getElementById("langCode");
    const selectedLangKind = document.getElementById("langKind");
    const selectedLangCefr = document.getElementById("langCefr");
    const selectedLangExam = document.getElementById("langExam");
    const prevLangCode = selectedLangCode ? String(selectedLangCode.value || "") : "";
    const prevLangKind = selectedLangKind ? String(selectedLangKind.value || "") : "";
    const prevLangCefr = selectedLangCefr ? String(selectedLangCefr.value || "") : "";
    const prevLangExam = selectedLangExam ? String(selectedLangExam.value || "") : "";

    populateMajors(els.profileMajorSelect);
    populateExamSelect(els, state);
    if (els.examNameSelect && selectedExam) {
        els.examNameSelect.value = selectedExam;
    }

    applyTranslations(els.modal);
    if (els.unsavedModal) applyTranslations(els.unsavedModal);
    if (els.resetModal) applyTranslations(els.resetModal);
    updateBudgetUI(els);
    applyDraftToInputs(els, state, { preserveExam: true });
    examDraftControls(els).forEach((control, index) => { if (examValues[index] !== undefined) control.value = examValues[index]; });
    refreshExamActionButton(els, state);

    if (selectedLangCode && prevLangCode) selectedLangCode.value = prevLangCode;
    if (selectedLangKind && prevLangKind) selectedLangKind.value = prevLangKind;
    if (selectedLangCefr && prevLangCefr) selectedLangCefr.value = prevLangCefr;
    if (selectedLangExam && prevLangExam) selectedLangExam.value = prevLangExam;

    initCommonSelects([
        "examNameSelect",
        "studyModeSelect",
        "profileMajorSelect",
        selectedLangCode ? "langCode" : null,
        selectedLangKind ? "langKind" : null,
        selectedLangCefr ? "langCefr" : null,
        selectedLangExam ? "langExam" : null,
    ]);
};

const openProfile = (els, state) => {
    state.isDiscarding = false;
    resetFields(els, state);
    retranslateProfileUi(els, state);

    initCommonSelects([
        "examNameSelect",
        "studyModeSelect",
        "profileMajorSelect",
    ]);
    refreshExamActionButton(els, state);
    renderProfileSummary(els, state);
    hydrateHeroIcons(els.modal);

    window.dispatchEvent(new Event("profileModalOpened"));
    els.modal.classList.add("is-open");
    els.modal.removeAttribute("aria-hidden");
};

const bindProfileEvents = (els, state) => {
    const disposers = [];
    const listen = (target, type, handler) => {
        target.addEventListener(type, handler);
        disposers.push(() => target.removeEventListener(type, handler));
    };

    const releaseExamEditor = bindExamEditor(els, state, listen);
    bindPreferenceFields(els, state, { listen, onSave: () => saveAllProfileChanges(els, state) });
    els.saveProfileBtn?.addEventListener("click", () => {
        motionPress(els.saveProfileBtn);
        if (saveAllProfileChanges(els, state)) els.profileSaveState?.focus({ preventScroll: true });
    });
    els.resetProfileBtn?.addEventListener("click", () => {
        motionPress(els.resetProfileBtn);
        openResetDialog(els, state, { onResetProfileData: () => resetProfileData(els, state) });
    });
    const closeFlow = bindProfileCloseFlow(els, state, {
        listen,
        disposers,
        saveChanges: () => saveAllProfileChanges(els, state),
        discardChanges: () => resetFields(els, state),
        resetData: () => resetProfileData(els, state),
    });
    const handleLanguageChanged = () => retranslateProfileUi(els, state);
    listen(window, "languageChanged", handleLanguageChanged);

    activeProfileNavigationClose = closeFlow.requestNavigationClose;
    Object.assign(state, bindProfileSections(els, {
        requestNavigationClose: closeFlow.requestNavigationClose,
        listen,
        onSectionChange: () => {
            state.showSavedStatus = false;
            refreshSaveState(els, state);
        },
    }));
    return () => {
        state.disposed = true;
        closeFlow.dispose();
        disposers.splice(0).forEach((dispose) => dispose());
        if (activeProfileNavigationClose === closeFlow.requestNavigationClose) activeProfileNavigationClose = null;
        releaseExamEditor();
    };
};

export function initProfileUI() {
    const modal = document.getElementById("profileModal");
    if (!modal) {
        console.error("initProfileUI: profile modal is missing");
        return () => {};
    }

    if (modal.dataset.bound === "1") return () => {};
    modal.dataset.bound = "1";

    const isDedicatedPage = Boolean(
        document.body.dataset.page === "profile" ||
        isProfilePath(window.location.pathname) ||
        document.getElementById("profilePage")
    );

    if (!isDedicatedPage) {
        modal.setAttribute("aria-hidden", "true");
    } else {
        modal.removeAttribute("aria-hidden");
    }

    hydrateHeroIcons(modal);

    const els = queryProfileElements(modal);

    const state = {
        isDedicatedPage,
        modal,
        profile: ensureProfileShape(loadProfile()),
        savedSignature: "",
        profileStoragePersistent: true,
        isDiscarding: false,
        examValidationPending: false,
        examDraftRevision: 0,
        editorResetRevision: 0,
        examEditorDirty: false,
        languageEditorDirty: false,
        disposed: false,
    };
    state.profileStoragePersistent = !isFutureProfile(state.profile);

    const draftBridge = {
        isActive: () => !state.disposed && (isDedicatedPage || modal.classList.contains("is-open")),
        get: () => cloneProfile(state.profile),
        set: (nextProfile) => {
            setProfileDraft(state, els, nextProfile);
        },
        setLanguageEditorDirty: (dirty) => {
            state.languageEditorDirty = dirty;
            refreshSaveState(els, state);
        },
    };
    window.__unisearchProfileDraft = draftBridge;

    populateMajors(els.profileMajorSelect);
    const disposeEvents = bindProfileEvents(els, state);

    if (isDedicatedPage) {
        openProfile(els, state);
    } else {
        resetFields(els, state);
    }
    return () => {
        disposeEvents();
        if (window.__unisearchProfileDraft === draftBridge) {
            delete window.__unisearchProfileDraft;
        }
        if (modal.dataset.bound === "1") delete modal.dataset.bound;
    };
}
