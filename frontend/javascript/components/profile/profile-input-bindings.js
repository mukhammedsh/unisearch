// Keeps the profile draft in step with the exam editor and the preference fields.
import { EXAM_CONFIG, canonicalizeExamId, getExamInputMode, motionPress } from "../../utils.js";
import { applyBudgetCurrencyChoice, reinterpretBudgetCurrency } from "./budget-currency.js";
import {
  LANGUAGE_EXAM_PREFIX,
  examDraftControls,
  findExistingExamEntry,
  handleAddExam,
  handleExamListClick,
  populateExamSelect,
  refreshExamActionButton,
  renderSpecialExamInput,
  syncExamScoreInputState,
} from "./profile-exam-editor.js";
import {
  getInterestsDraft,
  initCommonSelects,
  refreshSaveState,
  renderGpaHint,
  setGpaScale,
  updateBudgetUI,
} from "./profile-form-fields.js";
import {
  applyBudgetEntry,
  budgetInCurrency,
  enforceGpaMaxLength,
  getBudgetCurrency,
  normalizeAmountRaw,
  normalizeGpaRaw,
  setFieldInvalid,
} from "./profile-utils.js";

const hasExamDraftValue = (els) => examDraftControls(els).some((control) => String(control.value || "").trim());

const isPlainEnter = (event) => !(event.key !== "Enter" || event.isComposing || event.keyCode === 229);

/**
 * @param {(target: EventTarget, type: string, handler: EventListener) => void} listen Registers a disposable listener.
 * @returns {() => void} Releases the handlers assigned as element properties.
 */
export function bindExamEditor(els, state, listen) {
  const examForm = els.modal.querySelector(".profile-exam-form");
  const markExamDraftChanged = (event) => {
    state.examDraftRevision += 1;
    if (event.target !== els.examNameSelect) {
      state.examEditorDirty = !!els.examNameSelect?.value && hasExamDraftValue(els);
    }
    if (event.target?.matches("[data-breakdown-value]")) setFieldInvalid(event.target, false);
    refreshSaveState(els, state);
  };
  examForm?.addEventListener("input", markExamDraftChanged);
  examForm?.addEventListener("change", markExamDraftChanged);
  examForm?.addEventListener("keydown", (event) => {
    if (!isPlainEnter(event) || event.defaultPrevented || event.repeat || event.shiftKey || event.ctrlKey || event.altKey || event.metaKey) return;
    if (event.target.closest(".custom-select-wrapper.open, button")) return;
    event.preventDefault();
    void handleAddExam(els, state);
  });

  if (Object.keys(EXAM_CONFIG).length > 0) {
    populateExamSelect(els, state);
  }
  listen(window, "examConfigLoaded", () => populateExamSelect(els, state));

  els.examNameSelect?.addEventListener("change", () => {
    const value = String(els.examNameSelect.value || "");
    if (value.startsWith(LANGUAGE_EXAM_PREFIX)) {
      els.examNameSelect.value = "";
      initCommonSelects(["examNameSelect"]);
      void state.navigateSection("languages").then((opened) => {
        if (opened) window.dispatchEvent(new CustomEvent("unisearch:open-language-exam", { detail: { exam: value.slice(LANGUAGE_EXAM_PREFIX.length) } }));
      });
      return;
    }
    syncExamScoreInputState(els, state);
    // Values restored from an already added report are not an unfinished draft.
    state.examEditorDirty = !!els.examNameSelect.value
      && !findExistingExamEntry(els.examNameSelect.value, els, state)
      && hasExamDraftValue(els);
    refreshExamActionButton(els, state);
    refreshSaveState(els, state);
  });
  els.examTakenOnInput?.addEventListener("change", () => refreshExamActionButton(els, state));
  els.examSpecialInputContainer?.addEventListener("change", (event) => {
    const target = event?.target;
    if (!(target instanceof Element) || !target.matches("[data-breakdown-subject-select]")) return;
    const selectedExam = canonicalizeExamId(els.examNameSelect?.value);
    if (getExamInputMode(selectedExam) !== "subject_breakdown") return;
    renderSpecialExamInput(selectedExam, els, state);
  });
  els.examScoreInput?.addEventListener("input", () => setFieldInvalid(els.examScoreInput, false));

  els.clearExamDraftBtn?.addEventListener("click", () => {
    if (state.examValidationPending) return;
    els.examNameSelect.value = "";
    els.examScoreInput.value = "";
    if (els.examTakenOnInput) els.examTakenOnInput.value = "";
    state.examEditorDirty = false;
    state.examDraftRevision += 1;
    syncExamScoreInputState(els, state);
    initCommonSelects(["examNameSelect"]);
    refreshExamActionButton(els, state);
    refreshSaveState(els, state);
  });
  if (els.addExamBtn) els.addExamBtn.onclick = () => handleAddExam(els, state);
  if (els.examList) els.examList.onclick = (event) => handleExamListClick(event, els, state);

  return () => {
    if (els.addExamBtn?.onclick) els.addExamBtn.onclick = null;
    if (els.examList?.onclick) els.examList.onclick = null;
  };
}

/** Major, study mode, study level and interests copy straight into the draft. */
function bindChoiceFields(els, state) {
  const copyToDraft = (control, type, key, read) => {
    control?.addEventListener(type, () => {
      state.profile[key] = read();
      refreshSaveState(els, state);
    });
  };
  copyToDraft(els.profileMajorSelect, "change", "major", () => els.profileMajorSelect.value);
  copyToDraft(els.studyModeSelect, "change", "studyMode", () => String(els.studyModeSelect.value || "Any").trim() || "Any");
  copyToDraft(els.studyLevelSelect, "change", "studyLevel", () => String(els.studyLevelSelect.value || "Any").trim() || "Any");
  copyToDraft(els.profileInterestsInput, "input", "interests", () => getInterestsDraft(els));

  if (!els.profileInterestsInput) return;
  els.modal.querySelectorAll("[data-interest-chip]").forEach((chip) => {
    chip.addEventListener("click", () => {
      motionPress(chip);
      const text = String(chip.getAttribute("data-interest-chip") || "").trim();
      if (!text) return;
      const current = getInterestsDraft(els);
      els.profileInterestsInput.value = current ? `${current}, ${text}` : text;
      state.profile.interests = getInterestsDraft(els);
      refreshSaveState(els, state);
    });
  });
}

function bindGpaFields(els, state, onEnter) {
  els.gpaInput?.addEventListener("input", () => {
    enforceGpaMaxLength(els.gpaInput);
    setFieldInvalid(els.gpaInput, false);
    state.profile.gpa = normalizeGpaRaw(els.gpaInput.value || "");
    // A grade above 4 cannot be on the 4.0 scale; a 4–5 grade is a Kazakhstan/CIS five-point grade, so the scale follows it.
    const value = Number(state.profile.gpa);
    if (Number(state.profile.gpaScale) !== 5 && Number.isFinite(value) && value > 4 && value <= 5) {
      state.gpaScaleAutoSwitched = true;
      setGpaScale(els, state, 5);
    }
    renderGpaHint(els, state);
    refreshSaveState(els, state);
  });
  els.gpaInput?.addEventListener("keydown", onEnter);

  // The radio options choose the scale shown next to the GPA input.
  document.querySelectorAll('#gpaScaleChoice input[name="gpaScale"]').forEach((radio) => {
    radio.addEventListener("change", () => {
      if (!radio.checked) return;
      state.gpaScaleAutoSwitched = false;
      setGpaScale(els, state, Number(radio.value) === 5 ? 5 : 4);
    });
  });
}

function bindBudgetFields(els, state, onEnter, listen) {
  els.budgetInput?.addEventListener("input", () => {
    setFieldInvalid(els.budgetInput, false);
    state.profile.budget = normalizeAmountRaw(els.budgetInput.value);
    refreshSaveState(els, state);
  });
  els.budgetInput?.addEventListener("keydown", onEnter);

  els.profileBudgetCurrency?.addEventListener("change", () => {
    // The select is the unit of the typed number: keep the number and read it in the chosen currency.
    const code = String(els.profileBudgetCurrency.value || "").trim().toUpperCase();
    if (els.budgetInput && code) {
      state.profile = reinterpretBudgetCurrency(state.profile, els.budgetInput.value, code);
      state.budgetInputCurrency = code;
    }
    applyBudgetCurrencyChoice(els.profileBudgetCurrency);
  });

  // The field follows the display currency, while the stored budget keeps the amount and currency it was entered in.
  const handleCurrencyChanged = () => {
    const activeCurrency = getBudgetCurrency();
    if (els.budgetInput) {
      const typed = normalizeAmountRaw(els.budgetInput.value);
      // A typed edit belongs to the currency the field showed when it was typed.
      if (/^\d*$/.test(typed)) state.profile = applyBudgetEntry(state.profile, typed, state.budgetInputCurrency || activeCurrency);
      state.budgetInputCurrency = activeCurrency;
      els.budgetInput.value = String(budgetInCurrency(state.profile, activeCurrency));
    }
    updateBudgetUI(els);
    refreshSaveState(els, state);
  };
  listen(window, "currencyChanged", handleCurrencyChanged);
}

/**
 * @param {{ listen: (target: EventTarget, type: string, handler: EventListener) => void, onSave: () => void }} actions
 */
export function bindPreferenceFields(els, state, { listen, onSave }) {
  const saveOnEnter = (event) => {
    if (!isPlainEnter(event)) return;
    event.preventDefault();
    onSave();
  };
  bindChoiceFields(els, state);
  bindBudgetFields(els, state, saveOnEnter, listen);
  bindGpaFields(els, state, saveOnEnter);
}
