import { initCustomSelect, motionPress, showToast } from "./utils.js";
import { setRevealed } from "./utils/motion-reveal.js";
import { SHOW_PROFILE_SECTION_EVENT } from "./components/profile/profile-sections.js";
import { t } from "./i18n.js";
import {
  KIND_EXAM,
  findEditedLanguageIndex,
  findExistingExamEntry,
  formatLanguageExamValue,
  formatLanguageValidationToast,
  getConfigOrNull,
  getExam,
  getProfileDraftBridge,
  loadEditableProfile,
  normalizeKind,
  saveEditableProfile,
} from "./components/profile/language-helpers.js";
import {
  buildLanguageDraftFromValues,
  findExistingLanguageEntryIndex,
  formatLanguageSavedToast,
  getNormalizedLanguageEntries,
  isLanguageEditorDirty,
  mergeValidatedLanguageEntry,
  postLanguageValidation,
  removeLanguageEntryByKey,
  resolveDeepLinkLanguageTarget,
  validateLanguageSubmission,
} from "./components/profile/languages-model.js";
import {
  applyLanguageEntryToForm,
  bindLanguagePanelEvents,
  collectLanguagePanelElements,
  focusLanguageValidationError,
  initLanguageCustomSelects,
  mountLanguageList,
  populateAllLanguageSelects,
  readBreakdownInputValues,
  resetLanguageExamFields,
  restoreLanguageDraftInputs,
  scheduleDeepLinkFocus,
  syncExamFieldUi,
  syncLanguageActionButton,
} from "./components/profile/languages-render.js";

export { findEditedLanguageIndex };

async function showLanguagesSection(replaceHistory) {
  const detail = { section: "languages", replaceHistory };
  window.dispatchEvent(new CustomEvent(SHOW_PROFILE_SECTION_EVENT, { detail }));
  return detail.result ? detail.result : true;
}

/**
 * Wires form state, validation submission, deep links, and lifecycle cleanup for the Languages panel.
 * @param {Record<string, any>} cfg
 * @param {Record<string, any>} els
 */
function createLanguagesController(cfg, els) {
  let disposed = false;
  let isSubmitting = false;
  let draftRevision = 0;
  let editorResetRevision = 0;
  let editingEntry = null;
  let linkPending = true;
  let cancelPendingFocus = null;
  let submitFetchController = null;
  const abortController = new AbortController();

  const currentLangCode = () => String(els.langCode.value || "").trim().toLowerCase();
  const selectedExamObject = () => (
    normalizeKind(els.langKind.value) === KIND_EXAM
      ? getExam(cfg, currentLangCode(), String(els.langExam.value || "").trim())
      : null
  );

  function setEditorDirty(dirty) {
    getProfileDraftBridge()?.setLanguageEditorDirty?.(dirty);
    if (els.clearLanguageDraftBtn) els.clearLanguageDraftBtn.hidden = !els.langKind.value;
  }

  function markEditorChanged() {
    draftRevision += 1;
    const examValues = [
      els.langExamScore?.value,
      els.langExamTakenOn?.value,
      ...Object.values(readBreakdownInputValues(els.langExamSpecialContainer)),
    ];
    setEditorDirty(isLanguageEditorDirty({ kind: els.langKind.value, examValues }));
  }

  function refreshActionButton() {
    const entries = getNormalizedLanguageEntries(loadEditableProfile());
    const draft = buildLanguageDraftFromValues({
      code: els.langCode.value, kind: els.langKind.value, exam: els.langExam.value, takenOn: els.langExamTakenOn?.value,
    });
    syncLanguageActionButton(els, findExistingLanguageEntryIndex(entries, draft) >= 0);
  }

  function syncExamUi() {
    const examObj = selectedExamObject();
    const code = currentLangCode();
    const existingEntry = examObj
      ? findExistingExamEntry(loadEditableProfile(), code, String(examObj.id || "").trim(), String(els.langExamTakenOn?.value || "").trim())
      : null;
    syncExamFieldUi(els, cfg, { langCode: code, kind: els.langKind.value, examObj, existingEntry });
  }

  function renderList() {
    const prof = loadEditableProfile();
    const arr = getNormalizedLanguageEntries(prof);
    if (JSON.stringify(prof.languages) !== JSON.stringify(arr)) {
      prof.languages = arr;
      saveEditableProfile(prof);
    }
    mountLanguageList(els.langList, cfg, arr);
    refreshActionButton();
  }

  function renderForm({ preserveDraft = false } = {}) {
    const draft = preserveDraft
      ? { score: els.langExamScore.value, takenOn: els.langExamTakenOn?.value, breakdown: readBreakdownInputValues(els.langExamSpecialContainer) }
      : null;
    populateAllLanguageSelects(els, cfg, currentLangCode());
    renderList();
    initLanguageCustomSelects();
    syncExamUi();
    if (draft) restoreLanguageDraftInputs(els, draft);
    refreshActionButton();
  }

  function resetExamInputs() {
    editingEntry = null;
    resetLanguageExamFields(els);
    syncExamUi();
    refreshActionButton();
  }

  function clearEditor() {
    editorResetRevision += 1;
    draftRevision += 1;
    els.langKind.value = "";
    resetExamInputs();
    initCustomSelect("langKind");
    setEditorDirty(false);
  }

  function loadIntoEditor(entry) {
    applyLanguageEntryToForm(els, cfg, entry);
    syncExamUi();
    setEditorDirty(false);
    refreshActionButton();
  }

  async function openExamEditor(exam, code = "", { fromLink = false } = {}) {
    const resolved = resolveDeepLinkLanguageTarget(
      cfg,
      getNormalizedLanguageEntries(loadEditableProfile()),
      { exam, code, fallbackCode: els.langCode.value }
    );
    if (!resolved || !(await showLanguagesSection(fromLink)) || disposed) return;
    loadIntoEditor(resolved.entry);
    cancelPendingFocus?.();
    cancelPendingFocus = scheduleDeepLinkFocus(els, resolved, () => disposed);
  }

  async function submitLanguage() {
    if (isSubmitting) return;
    const submittedDraftRevision = draftRevision;
    const submittedResetRevision = editorResetRevision;
    const submittedEditingEntry = editingEntry;
    isSubmitting = true;
    els.langAddBtn.disabled = true;
    if (els.clearLanguageDraftBtn) els.clearLanguageDraftBtn.disabled = true;

    try {
      const result = validateLanguageSubmission({
        cfg, code: els.langCode.value, kind: els.langKind.value, cefrLevel: els.langCefr.value,
        examId: els.langExam.value, overallScoreRaw: els.langExamScore.value, takenOn: els.langExamTakenOn?.value,
        takenOnBadInput: Boolean(els.langExamTakenOn?.validity?.badInput),
        breakdownValues: readBreakdownInputValues(els.langExamSpecialContainer),
      });
      if (!result.ok) {
        focusLanguageValidationError(els, result);
        showToast(result.error, "error");
        return;
      }

      submitFetchController?.abort();
      const fetchController = new AbortController();
      submitFetchController = fetchController;
      try {
        const entry = await postLanguageValidation(result.payload, fetchController.signal);
        if (disposed || editorResetRevision !== submittedResetRevision) return;
        const prof = loadEditableProfile();
        const { entries, isUpdate } = mergeValidatedLanguageEntry(prof.languages, submittedEditingEntry, entry);
        prof.languages = entries;
        saveEditableProfile(prof);
        renderList();
        showToast(formatLanguageSavedToast(cfg, entry, { isUpdate, valueLabel: formatLanguageExamValue(cfg, entry) }), "success");
        if (draftRevision === submittedDraftRevision) { resetExamInputs(); setEditorDirty(false); }
      } catch (error) {
        if (error?.name === "AbortError") return;
        if (!disposed && editorResetRevision === submittedResetRevision && draftRevision === submittedDraftRevision) {
          showToast(formatLanguageValidationToast(result.payload.code, result.payload.exam || "", error?.detail || error?.message || ""), "error");
        }
      } finally {
        if (submitFetchController === fetchController) submitFetchController = null;
      }
    } finally {
      isSubmitting = false;
      els.langAddBtn.disabled = false;
      if (els.clearLanguageDraftBtn) els.clearLanguageDraftBtn.disabled = false;
    }
  }

  function handleListClick(event) {
    const editBtn = event.target.closest("button[data-edit-idx]");
    if (editBtn) {
      motionPress(editBtn);
      const entry = getNormalizedLanguageEntries(loadEditableProfile())[Number(editBtn.dataset.editIdx)];
      if (!entry) return;
      loadIntoEditor(entry);
      editingEntry = entry;
      (entry.kind === KIND_EXAM ? els.langExamTakenOn : els.langCefr)?.focus();
      return;
    }
    const btn = event.target.closest("button[data-idx]");
    if (!btn) return;
    motionPress(btn);
    const idx = Number(btn.dataset.idx);
    const row = btn.closest(".lang-item");
    const removedKey = Number.isFinite(idx) ? JSON.stringify(getNormalizedLanguageEntries(loadEditableProfile())[idx]) : undefined;
    if (!row || removedKey === undefined) return;
    setRevealed(row, false, {
      onHidden: () => {
        if (disposed) return;
        const latest = loadEditableProfile();
        const { entries: nextEntries, removed } = removeLanguageEntryByKey(getNormalizedLanguageEntries(latest), removedKey);
        if (!removed) return;
        latest.languages = nextEntries;
        saveEditableProfile(latest);
        renderList();
        showToast(t("languages.removed", "Removed"), "success");
      },
    });
  }

  renderForm();
  let ownedBinding = false;
  if (els.languagesBlock.dataset.bound !== "1") {
    els.languagesBlock.dataset.bound = "1";
    ownedBinding = true;
    bindLanguagePanelEvents(els, cfg, abortController.signal, {
      currentLangCode, syncExamUi, refreshActionButton, markEditorChanged,
      onClearClick: () => { if (!isSubmitting) clearEditor(); },
      onAddClick: (ev) => { ev.preventDefault(); if (!isSubmitting) { motionPress(els.langAddBtn); void submitLanguage(); } },
      onSubmitEnter: () => { if (!isSubmitting) void submitLanguage(); },
      onListClick: handleListClick,
      onProfileModalOpened: () => {
        renderForm();
        if (linkPending) {
          const params = new URLSearchParams(window.location.search);
          void openExamEditor(String(params.get("language_exam") || "").trim(), String(params.get("language") || "").trim().toLowerCase(), { fromLink: true });
        }
        linkPending = false;
      },
      onPreserveRefresh: () => renderForm({ preserveDraft: true }),
      onResetDraft: clearEditor,
      onOpenExamEvent: (event) => { void openExamEditor(String(event.detail?.exam || "").trim()); },
    });
  }

  return function dispose() {
    if (disposed) return;
    disposed = true;
    abortController.abort();
    submitFetchController?.abort();
    submitFetchController = null;
    cancelPendingFocus?.();
    cancelPendingFocus = null;
    if (ownedBinding) delete els.languagesBlock.dataset.bound;
  };
}

/** Boots the profile Languages panel once `LANG_CONFIG` is available and returns a cleanup callback. */
export function initLanguagesPanel() {
  let disposed = false;
  let disposeController = null;
  let configHandler = null;

  const boot = () => {
    if (disposed || disposeController) return;
    const cfg = getConfigOrNull();
    const els = cfg ? collectLanguagePanelElements() : null;
    if (cfg && els) disposeController = createLanguagesController(cfg, els);
  };

  const dispose = () => {
    if (disposed) return;
    disposed = true;
    if (configHandler) { window.removeEventListener("languageConfigLoaded", configHandler); configHandler = null; }
    disposeController?.();
    disposeController = null;
  };

  if (!getConfigOrNull()) {
    configHandler = () => boot();
    window.addEventListener("languageConfigLoaded", configHandler, { once: true });
    return dispose;
  }
  boot();
  return dispose;
}
