import {
  getExamDisplayName,
  initCustomSelect,
  loadProfile,
} from "../../utils.js";
import { applyTranslations, getCurrentLanguage, t, tFormat } from "../../i18n.js";
import { formatPlural } from "../../utils/format.js";
import { formatMoney } from "../../currency.js";
import { fillBudgetCurrencyOptions, syncBudgetCurrencySelect } from "./budget-currency.js";
import { buildSectionFillStates, parseSummaryBudget, studyLevelLabel } from "./profile-summary.js";
import { translateProgramName } from "../../university-translations.js";
import {
  applyBudgetEntry,
  budgetInCurrency,
  ensureProfileShape,
  getBudgetCurrency,
  getBudgetPlaceholderValue,
  getMaxBudgetForCurrency,
  normalizeAmountRaw,
  normalizeGpaRaw,
  setFieldInvalid,
  stableProfileSignature,
} from "./profile-utils.js";

export const initCommonSelects = (selectIds = []) => {
    if (typeof initCustomSelect !== "function") return;
    selectIds.forEach((id) => {
        if (id) initCustomSelect(id);
    });
};

export const isProfileDirty = (state) =>
    !!(state.examEditorDirty || state.languageEditorDirty)
    || stableProfileSignature(state.profile) !== state.savedSignature;

export const updateBudgetUI = (els) => {
    const currency = getBudgetCurrency();
    const maxBudget = getMaxBudgetForCurrency(currency);
    if (els.profileBudgetUnit) els.profileBudgetUnit.textContent = t("profile.unit.per_year", "/ year");
    if (els.profileBudgetCurrency) {
        const select = els.profileBudgetCurrency;
        if (fillBudgetCurrencyOptions(select)) applyTranslations(select);
        syncBudgetCurrencySelect(select, currency);
        select.setAttribute("aria-label", t("profile.budget_currency_label", "Budget currency"));
        initCommonSelects(["profileBudgetCurrency"]);
    }
    if (els.budgetInput) {
        els.budgetInput.removeAttribute("data-i18n-placeholder");
        const exampleVal = getBudgetPlaceholderValue(currency);
        els.budgetInput.placeholder = tFormat("profile.placeholder.budget", { example: String(exampleVal) }, `e.g. ${exampleVal}`);
        els.budgetInput.maxLength = String(maxBudget).length * 2;
    }
};

export const renderProfileSummary = (els, state) => {
    const saved = state.savedProfile || state.profile;
    const fillStates = buildSectionFillStates(saved);
    const budget = parseSummaryBudget(saved);
    const preferredCurrency = state.budgetInputCurrency || getBudgetCurrency();
    const displayedBudget = budgetInCurrency(saved, preferredCurrency);
    const locale = getCurrentLanguage();
    const examIds = saved.exams.map((exam) => exam?.exam || exam?.id).filter(Boolean);
    const visibleExams = examIds.slice(0, examIds.length > 2 ? 1 : 2);
    const moreExams = examIds.length - visibleExams.length;
    const moreExamLabel = moreExams ? tFormat("profile.overview.more_exams", {
        count: moreExams,
        results: formatPlural(moreExams, [
            t("profile.overview.exam_result.one"),
            t("profile.overview.exam_result.few"),
            t("profile.overview.exam_result.many"),
        ], locale),
    }) : "";
    const details = {
        basics: [
            String(saved.studyLevel).toLowerCase() !== "any" ? studyLevelLabel(saved.studyLevel, t) : "",
            saved.major ? translateProgramName(saved.major, saved.major) : "",
        ].filter(Boolean).join(" · "),
        preferences: budget.state !== "empty" ? formatMoney(displayedBudget, preferredCurrency) : "",
        scores: [
            saved.gpa === "" ? "" : `${t("profile.ux2.summary.requirements.gpa")} ${saved.gpa} ${t(saved.gpaScale === 5 ? "profile.unit.gpa_5" : "profile.unit.gpa_4")}`,
            ...visibleExams.map((exam) => getExamDisplayName(exam, { locale })),
            moreExamLabel,
        ].filter(Boolean).join(" · "),
        languages: saved.languages.slice(0, 2).map((language) => language.code || language.lang).filter(Boolean)
            .map((code) => t(`languages.name.${code}`, String(code).toUpperCase())).join(" · "),
    };

    els.profileSectionTabs.forEach((tab) => {
        const section = tab.dataset.profileTab;
        const filled = !!fillStates[section];
        tab.dataset.filled = filled ? "true" : "false";
        const status = tab.querySelector(".profile-outline__status");
        const label = details[section] || (filled
            ? t("profile.ux2.nav.filled")
            : t(`profile.overview.empty.${section}`));
        if (status.textContent !== label) status.textContent = label;
    });
    if (els.profileStorageNote) {
        els.profileStorageNote.removeAttribute("data-i18n");
        const label = state.profileStoragePersistent
            ? t("profile.overview.storage")
            : t("profile.state.saved_session");
        if (els.profileStorageNote.textContent !== label) els.profileStorageNote.textContent = label;
    }
};

export const refreshSaveState = (els, state) => {
    const dirty = isProfileDirty(state);
    if (els.profileSaveState) {
        els.profileSaveState.removeAttribute("data-i18n");
        let label = t(state.profileStoragePersistent ? "profile.state.saved_local" : "profile.state.saved_session");
        if (dirty) label = t(state.examEditorDirty || state.languageEditorDirty ? "profile.report_draft_pending" : "profile.state.unsaved");
        if (els.profileSaveState.textContent !== label) els.profileSaveState.textContent = label;
        els.profileSaveState.classList.toggle("is-dirty", dirty);
    }
    if (els.saveProfileBtn) {
        els.saveProfileBtn.hidden = !dirty;
        els.saveProfileBtn.disabled = !dirty;
    }
    els.profileSaveState?.classList.toggle("sr-only", !dirty && !state.showSavedStatus);
    renderProfileSummary(els, state);
    return dirty;
};

export const getInterestsDraft = (els) => String(els.profileInterestsInput?.value || "").trim().slice(0, 1200);

export const syncInputsToDraft = (els, state) => {
    if (els.budgetInput) {
        state.profile = applyBudgetEntry(state.profile, normalizeAmountRaw(els.budgetInput.value), state.budgetInputCurrency || getBudgetCurrency());
    }
    if (els.gpaInput) state.profile.gpa = normalizeGpaRaw(els.gpaInput.value || "");
    state.profile.gpaScale = Number(state.profile.gpaScale) === 5 ? 5 : 4;
    if (els.studyModeSelect) state.profile.studyMode = String(els.studyModeSelect.value || "Any").trim() || "Any";
    if (els.profileMajorSelect) state.profile.major = String(els.profileMajorSelect.value || "").trim();
    if (els.profileInterestsInput) state.profile.interests = getInterestsDraft(els);
    if (els.studyLevelSelect) state.profile.studyLevel = String(els.studyLevelSelect.value || "Any").trim() || "Any";
    // University choices are edited separately and may have changed in another tab.
    state.profile.selectedAdmissionChoices = ensureProfileShape(loadProfile()).selectedAdmissionChoices;
    state.profile = ensureProfileShape(state.profile);
};

const reportFieldValidationError = (inputEl, message) => {
    setFieldInvalid(inputEl, true, message);
    inputEl?.focus();
    return { ok: false, value: "" };
};

export const validateBudgetInput = (els) => {
    const rawVal = normalizeAmountRaw(els.budgetInput?.value);
    if (!rawVal) {
        setFieldInvalid(els.budgetInput, false);
        return { ok: true, value: "" };
    }
    if (rawVal.includes(".") || rawVal.includes(",")) {
        return reportFieldValidationError(els.budgetInput, t("profile.budget_integers_only", "Integers only (no dots/commas)"));
    }
    const val = Number(rawVal);
    if (!Number.isFinite(val)) {
        return reportFieldValidationError(els.budgetInput, t("profile.budget_must_number", "Budget must be a number"));
    }
    const currency = getBudgetCurrency();
    const maxBudget = getMaxBudgetForCurrency(currency);
    if (val < 0 || val > maxBudget) {
        const formattedMax = new Intl.NumberFormat("en-US").format(maxBudget);
        return reportFieldValidationError(
            els.budgetInput,
            tFormat("profile.budget_limit", { max: `${formattedMax} ${currency}` }, `Limit: 0–${formattedMax} ${currency}`)
        );
    }
    setFieldInvalid(els.budgetInput, false);
    return { ok: true, value: val };
};

// Warns while typing when a 5-point grade is entered on the 4.0 scale, instead of only failing on save.
export const renderGpaHint = (els, state) => {
    if (!els.gpaHint) return;
    const scale = Number(state.profile.gpaScale) === 5 ? 5 : 4;
    const value = Number(normalizeGpaRaw(els.gpaInput?.value || ""));
    const overScale = scale === 4 && Number.isFinite(value) && value > 4 && value <= 5;
    els.gpaHint.removeAttribute("data-i18n");
    els.gpaHint.setAttribute("aria-live", "polite");
    els.gpaHint.classList.toggle("is-warning", overScale);
    els.gpaHint.textContent = overScale
        ? tFormat("profile.ux2.gpa.over_scale", { value: String(value) }, `${value} is above 4.0. If your school uses a 5-point scale, press "/ 4.0" next to the field to switch to 5.0.`)
        : scale === 5 && state.gpaScaleAutoSwitched ? t("profile.ux2.gpa.auto_switched")
        : "";
};

export const updateGpaScaleUI = (els, state, scale) => {
    const s = scale === 5 ? 5 : 4;
    state.profile.gpaScale = s;
    if (els.gpaInput) {
        els.gpaInput.max = String(s);
        els.gpaInput.placeholder = s === 5 ? "4.80" : "3.80";
    }
    if (els.gpaUnit) {
        const unitKey = s === 5 ? "profile.unit.gpa_5" : "profile.unit.gpa_4";
        els.gpaUnit.setAttribute("data-i18n", unitKey);
        els.gpaUnit.textContent = s === 5 ? "/ 5.0" : "/ 4.0";
    }
    document.querySelectorAll('#gpaScaleChoice input[name="gpaScale"]').forEach((radio) => {
        radio.checked = Number(radio.value) === s;
    });
    renderGpaHint(els, state);
};

export const validateGpaInput = (els, state) => {
    const rawVal = normalizeGpaRaw(els.gpaInput?.value || "");
    if (!rawVal) {
        setFieldInvalid(els.gpaInput, false);
        return { ok: true, value: "" };
    }

    const val = Number(rawVal);
    if (!Number.isFinite(val)) {
        return reportFieldValidationError(els.gpaInput, t("profile.gpa_must_number", "GPA must be a number"));
    }

    const scale = Number(state.profile.gpaScale) === 5 ? 5 : 4;
    const min = 0;
    const max = scale;

    if (val < min || val > max) {
        return reportFieldValidationError(els.gpaInput, tFormat("profile.gpa_range", { min, max }, `GPA must be between ${min} and ${max}`));
    }
    setFieldInvalid(els.gpaInput, false);
    return { ok: true, value: Number(Math.round(val * 100) / 100) };
};

export const setGpaScale = (els, state, scale) => {
    const nextScale = scale === 5 ? 5 : 4;
    if (Number(state.profile.gpaScale) === nextScale) return;
    updateGpaScaleUI(els, state, nextScale);
    refreshSaveState(els, state);
};
