import { escapeHtmlAttr, getExamDisplayName, initCustomSelect } from "../../utils.js";
import { html, joinHtml, raw, setHtml } from "../../utils/html.js";
import { enterNewRows, readRowKeys } from "../../utils/motion-reveal.js";
import { getCurrentLanguage, t } from "../../i18n.js";
import {
  CEFR_LABEL,
  KIND_CEFR,
  KIND_EXAM,
  clearNumericInputLimits,
  formatLanguageExamValue,
  formatValuePart,
  getBreakdownScheme,
  getExam,
  getExamInputMode,
  getKindLabel,
  getLangLabel,
  getLocalizedKindLabel,
  getVisibleExamList,
  normalizeBreakdownDefs,
  normalizeKind,
  setNumericInputLimits,
  usesOverallScoreInput,
} from "./language-helpers.js";

/**
 * Formats an optional numeric HTML attribute fragment for safe template interpolation.
 * @param {string} name
 * @param {unknown} value
 */
function optionalNumericAttr(name, value) {
  if (value === undefined) return null;
  return raw(` ${name}="${escapeHtmlAttr(String(value))}"`);
}

/**
 * Computes field visibility, label keys, and placeholder copy for the current language proof type/exam.
 * @param {string} kindRaw
 * @param {Record<string, any> | null} examObj
 */
export function computeExamUiState(kindRaw, examObj) {
  const kind = normalizeKind(kindRaw);
  const examMode = getExamInputMode(examObj);
  const usesParentScore = examMode === "number" || usesOverallScoreInput(examObj);
  const showScoreField = kind === KIND_EXAM && Boolean(examObj) && usesParentScore;
  const hasSectionBreakdown = showScoreField && examMode === "subject_breakdown";
  return {
    kind,
    showCefr: kind === KIND_CEFR,
    showExam: kind === KIND_EXAM,
    showScoreField,
    showTakenOn: kind === KIND_EXAM,
    hasSectionBreakdown,
    scoreLabelKey: hasSectionBreakdown ? "languages.exam_overall_score_label" : "profile.score",
    scoreLabelFallback: hasSectionBreakdown ? "Overall score" : "Score",
    scorePlaceholder: hasSectionBreakdown
      ? t("profile.exam_total_placeholder", "Overall total")
      : t("profile.placeholder.lang_score", "Score (e.g. 7.5)"),
  };
}

/**
 * Renders a single saved language row using auto-escaping HTML templates.
 * @param {Record<string, any>} cfg
 * @param {Record<string, any>} entry
 * @param {number} idx
 * @param {{ locale?: string }} [options]
 */
export function renderLanguageListItemHtml(cfg, entry, idx, { locale = getCurrentLanguage() } = {}) {
  const langName = getLangLabel(cfg, entry.code);
  const kindName = getKindLabel(cfg, entry.kind);
  let meta = "";

  if (entry.kind === KIND_CEFR) {
    meta = ` — ${CEFR_LABEL[entry.level] || String(entry.level)}`;
  } else if (entry.kind === KIND_EXAM) {
    const exLabel = getExamDisplayName(entry.exam, { langCode: entry.code, locale });
    const valueLabel = formatLanguageExamValue(cfg, entry);
    const dateLabel = entry.taken_on ? ` · ${entry.taken_on}` : "";
    meta = `${valueLabel ? ` — ${exLabel}: ${valueLabel}` : ` — ${exLabel}`}${dateLabel}`;
  }

  return html`
    <div class="lang-item" data-row-key="${JSON.stringify(entry)}">
      <div class="lang-item__main">
        <strong>${langName}</strong>
        <small>${kindName}${meta}</small>
      </div>
      <div class="profile-list-actions">
        <button class="ui-btn ui-btn--sm ui-btn--subtle profile-button-subtle" data-edit-idx="${String(idx)}" type="button">${t("profile.edit", "Edit")}</button>
        <button class="ui-btn ui-btn--sm ui-btn--danger-soft profile-delete" data-idx="${String(idx)}" type="button">${t("profile.delete", "Delete")}</button>
      </div>
    </div>
  `;
}

/**
 * Renders the complete list of saved language proofs.
 * @param {Record<string, any>} cfg
 * @param {Array<Record<string, any>>} entries
 * @param {{ locale?: string }} [options]
 */
export function renderLanguageListHtml(cfg, entries, options = {}) {
  const list = Array.isArray(entries) ? entries : [];
  return joinHtml(list.map((entry, idx) => renderLanguageListItemHtml(cfg, entry, idx, options)));
}

/**
 * Renders the optional section-score fieldset for subject-breakdown language exams (e.g. IELTS).
 * @param {Record<string, any>} cfg
 * @param {{
 *   langCode: string,
 *   examObj: Record<string, any>,
 *   existingEntry?: Record<string, any> | null,
 *   locale?: string,
 * }} options
 */
export function renderBreakdownSectionFieldsHtml(cfg, { langCode, examObj, existingEntry = null, locale = getCurrentLanguage() }) {
  const defs = normalizeBreakdownDefs(getBreakdownScheme(examObj).fixed_components);
  if (!defs.length) return null;

  const existingComponents = new Map(
    (Array.isArray(existingEntry?.details?.components) ? existingEntry.details.components : [])
      .filter((row) => row && typeof row === "object")
      .map((row) => [String(row.exam || row.id || row.exam_id || "").trim(), row])
  );

  const fields = joinHtml(defs.map((def) => {
    const childExam = getExam(cfg, langCode, def.exam);
    const name = getExamDisplayName(def.exam, { langCode, locale });
    const valueText = formatValuePart(existingComponents.get(def.exam));
    return html`
      <label class="profile-exam-special-field" data-lang-breakdown-row="${def.exam}">
        <span class="mini-label">${name}</span>
        <input
          type="text"
          inputmode="decimal"
          class="ui-input ui-input--lg profile-input"
          value="${valueText}"
          placeholder="${t("profile.placeholder.score", "Score")}"
          data-lang-breakdown-input="${def.exam}"${optionalNumericAttr("min", childExam?.min)}${optionalNumericAttr("max", childExam?.max)}${optionalNumericAttr("step", childExam?.step)}
        />
      </label>
    `;
  }));

  // One labelled group of short section fields under the overall score, as on a score report.
  return html`
    <fieldset class="profile-lang-sections">
      <legend class="profile-form-label">${t("languages.exam_sections_label", "Section scores (if your report shows them)")}</legend>
      <div class="profile-exam-special-grid profile-exam-special-grid--grades">
        ${fields}
        <div class="profile-exam-special-hint">${t(
          "languages.exam_breakdown_optional_hint",
          "Section scores are optional: enter the overall score, or fill every section and it is calculated automatically. Sections allow a more precise check."
        )}</div>
      </div>
    </fieldset>
  `;
}

/**
 * Atomically repopulates a `<select>` element with options and an optional disabled placeholder.
 * @param {HTMLSelectElement} selectEl
 * @param {Array<{ value: string, label: string }>} options
 * @param {{ selectedValue?: string, placeholderText?: string, emptyText?: string }} [config]
 */
export function populateSelectOptions(selectEl, options, { selectedValue = "", placeholderText = "", emptyText = "" } = {}) {
  const nodes = [];
  if (!options.length && emptyText) {
    const emptyOpt = document.createElement("option");
    emptyOpt.value = "";
    emptyOpt.textContent = emptyText;
    selectEl.disabled = true;
    selectEl.replaceChildren(emptyOpt);
    return;
  }

  selectEl.disabled = false;
  let placeholder = null;
  if (placeholderText) {
    placeholder = document.createElement("option");
    placeholder.value = "";
    placeholder.textContent = placeholderText;
    placeholder.disabled = true;
    placeholder.selected = true;
    nodes.push(placeholder);
  }

  for (const row of options) {
    const opt = document.createElement("option");
    opt.value = row.value;
    opt.textContent = row.label;
    if (row.value === selectedValue) {
      if (placeholder) placeholder.selected = false;
      opt.selected = true;
    }
    nodes.push(opt);
  }
  selectEl.replaceChildren(...nodes);
}

/**
 * Renders or hides the breakdown section container for the currently selected exam.
 * @param {HTMLElement | null | undefined} container
 * @param {Record<string, any>} cfg
 * @param {{ langCode: string, examObj: Record<string, any> | null, existingEntry?: Record<string, any> | null, locale?: string }} options
 */
function renderSpecialExamContainer(container, cfg, { langCode, examObj, existingEntry = null, locale = getCurrentLanguage() }) {
  if (!container) return;
  if (!examObj || getExamInputMode(examObj) !== "subject_breakdown") {
    container.hidden = true;
    container.replaceChildren();
    return;
  }

  const markup = renderBreakdownSectionFieldsHtml(cfg, { langCode, examObj, existingEntry, locale });
  if (!markup) {
    container.hidden = true;
    container.replaceChildren();
    return;
  }

  container.hidden = false;
  container.dataset.examId = String(examObj.id || "");
  setHtml(container, markup);
}

/**
 * Synchronizes visibility, labels, limits, and breakdown section inputs for the language proof form.
 * @param {Record<string, any>} els
 * @param {Record<string, any>} cfg
 * @param {{ langCode: string, kind: string, examObj: Record<string, any> | null, existingEntry?: Record<string, any> | null }} state
 */
export function syncExamFieldUi(els, cfg, { langCode, kind, examObj, existingEntry = null }) {
  const ui = computeExamUiState(kind, examObj);

  if (els.cefrContainer) els.cefrContainer.hidden = !ui.showCefr;
  if (els.examContainer) els.examContainer.hidden = !ui.showExam;
  if (els.scoreContainer) els.scoreContainer.hidden = !ui.showScoreField;
  if (els.langExamTakenOnContainer) {
    els.langExamTakenOnContainer.hidden = !ui.showTakenOn;
    if (!ui.showTakenOn && els.langExamTakenOn) els.langExamTakenOn.value = "";
  }

  if (els.langExamScoreLabel) {
    els.langExamScoreLabel.setAttribute("data-i18n", ui.scoreLabelKey);
    els.langExamScoreLabel.textContent = t(ui.scoreLabelKey, ui.scoreLabelFallback);
  }
  if (els.langExamScoreHint) {
    els.langExamScoreHint.hidden = !ui.hasSectionBreakdown;
  }
  if (ui.hasSectionBreakdown && els.langExamScoreHint) {
    els.langExamScore.setAttribute("aria-describedby", "langExamScoreHint");
  } else {
    els.langExamScore.removeAttribute("aria-describedby");
  }

  if (ui.showScoreField) {
    setNumericInputLimits(els.langExamScore, examObj);
  } else {
    clearNumericInputLimits(els.langExamScore);
  }
  els.langExamScore.placeholder = ui.scorePlaceholder;

  renderSpecialExamContainer(els.langExamSpecialContainer, cfg, { langCode, examObj, existingEntry });
}

/**
 * Queries the DOM controls required by the profile Languages panel.
 * @returns {Record<string, any> | null}
 */
export function collectLanguagePanelElements() {
  const els = {
    langCode: document.getElementById("langCode"),
    langKind: document.getElementById("langKind"),
    langCefr: document.getElementById("langCefr"),
    langExam: document.getElementById("langExam"),
    langExamScore: document.getElementById("langExamScore"),
    langExamScoreLabel: document.getElementById("langExamScoreLabel"),
    langExamScoreHint: document.getElementById("langExamScoreHint"),
    langExamTakenOn: document.getElementById("langExamTakenOn"),
    langExamTakenOnContainer: document.getElementById("langExamTakenOnContainer"),
    cefrContainer: document.getElementById("cefrContainer"),
    examContainer: document.getElementById("examContainer"),
    scoreContainer: document.getElementById("scoreContainer"),
    langExamSpecialContainer: document.getElementById("langExamSpecialContainer"),
    langAddBtn: document.getElementById("langAddBtn"),
    clearLanguageDraftBtn: document.getElementById("clearLanguageDraftBtn"),
    langList: document.getElementById("langList"),
    languagesBlock: document.getElementById("languagesBlock"),
  };
  if (
    !els.langCode || !els.langKind || !els.langCefr || !els.langExam || !els.langExamScore
    || !els.langAddBtn || !els.langList || !els.languagesBlock
  ) {
    return null;
  }
  if (els.langExamTakenOn) els.langExamTakenOn.max = new Date().toISOString().slice(0, 10);
  return els;
}

/**
 * Repopulates the exam `<select>` for the active language code.
 * @param {HTMLSelectElement} selectEl
 * @param {Record<string, any>} cfg
 * @param {string} langCode
 */
function populateLanguageExamSelect(selectEl, cfg, langCode) {
  const list = getVisibleExamList(cfg, langCode);
  populateSelectOptions(
    selectEl,
    list.map((examObj) => ({
      value: examObj.id,
      label: getExamDisplayName(examObj.id, { langCode, locale: getCurrentLanguage() }),
    })),
    {
      selectedValue: String(selectEl.value || "").trim(),
      placeholderText: t("languages.select_exam", "Select exam"),
      emptyText: t("languages.no_exams", "No exams"),
    }
  );
}

/**
 * Repopulates all three language form `<select>` controls and refreshes their custom dropdowns.
 * @param {Record<string, any>} els
 * @param {Record<string, any>} cfg
 * @param {string} langCode
 */
export function populateAllLanguageSelects(els, cfg, langCode) {
  populateSelectOptions(
    els.langCode,
    (cfg.languages || []).map((row) => ({ value: row.code, label: getLangLabel(cfg, row.code) })),
    { selectedValue: langCode }
  );
  populateSelectOptions(
    els.langKind,
    (cfg.proof_kinds || []).map((row) => ({ value: row.id, label: getLocalizedKindLabel(row.id, row.label) })),
    { selectedValue: normalizeKind(els.langKind.value), placeholderText: t("languages.select_type", "Select type") }
  );
  populateLanguageExamSelect(els.langExam, cfg, langCode);
}

/**
 * Refreshes the four custom select wrappers used in the Languages panel.
 */
export function initLanguageCustomSelects() {
  initCustomSelect("langCode");
  initCustomSelect("langKind");
  initCustomSelect("langCefr");
  initCustomSelect("langExam");
}

/**
 * Updates the Add/Edit button label and Clear button visibility.
 * @param {Record<string, any>} els
 * @param {boolean} isUpdate
 */
export function syncLanguageActionButton(els, isUpdate) {
  const key = isUpdate ? "profile.edit" : "profile.add";
  els.langAddBtn.setAttribute("data-i18n", key);
  els.langAddBtn.textContent = t(key, isUpdate ? "Edit" : "Add");
  if (els.clearLanguageDraftBtn) els.clearLanguageDraftBtn.hidden = !els.langKind.value;
}

/**
 * Renders the saved languages list into `langList` with enter animations for newly added rows.
 * @param {HTMLElement} listEl
 * @param {Record<string, any>} cfg
 * @param {Array<Record<string, any>>} entries
 */
export function mountLanguageList(listEl, cfg, entries) {
  const previousKeys = readRowKeys(listEl);
  setHtml(listEl, renderLanguageListHtml(cfg, entries));
  enterNewRows(listEl, ".lang-item", previousKeys);
}

/**
 * Reads all section-score input values keyed by child exam ID.
 * @param {HTMLElement | null | undefined} container
 * @returns {Record<string, string>}
 */
export function readBreakdownInputValues(container) {
  return Object.fromEntries(
    Array.from(container?.querySelectorAll("[data-lang-breakdown-input]") || [], (input) => [
      input.dataset.langBreakdownInput,
      input.value,
    ])
  );
}

/**
 * Restores preserved draft score, date, and breakdown input values after a form re-render.
 * @param {Record<string, any>} els
 * @param {{ score: string, takenOn: string | undefined, breakdown: Record<string, string> }} draft
 */
export function restoreLanguageDraftInputs(els, draft) {
  els.langExamScore.value = draft.score;
  if (els.langExamTakenOn && draft.takenOn !== undefined) els.langExamTakenOn.value = draft.takenOn;
  els.langExamSpecialContainer?.querySelectorAll("[data-lang-breakdown-input]").forEach((input) => {
    const key = input.dataset.langBreakdownInput;
    if (key && Object.hasOwn(draft.breakdown, key)) input.value = draft.breakdown[key];
  });
}

/**
 * Loads a saved or deep-linked language entry into the form controls.
 * @param {Record<string, any>} els
 * @param {Record<string, any>} cfg
 * @param {Record<string, any>} entry
 */
export function applyLanguageEntryToForm(els, cfg, entry) {
  els.langCode.value = entry.code;
  els.langKind.value = entry.kind || "";
  populateLanguageExamSelect(els.langExam, cfg, String(entry.code || "").trim().toLowerCase());
  if (entry.kind === KIND_CEFR) els.langCefr.value = String(entry.level);
  if (entry.kind === KIND_EXAM) {
    els.langExam.value = entry.exam;
    if (els.langExamTakenOn) els.langExamTakenOn.value = entry.taken_on || "";
    els.langExamScore.value = entry.score != null && Number.isFinite(Number(entry.score)) ? String(entry.score) : "";
  }
  initLanguageCustomSelects();
}

/**
 * Clears exam-specific input fields and hides the section breakdown container.
 * @param {Record<string, any>} els
 */
export function resetLanguageExamFields(els) {
  els.langExam.value = "";
  els.langExamScore.value = "";
  if (els.langExamTakenOn) els.langExamTakenOn.value = "";
  if (els.langExamSpecialContainer) {
    els.langExamSpecialContainer.replaceChildren();
    els.langExamSpecialContainer.hidden = true;
  }
  initCustomSelect("langExam");
}

/**
 * Moves focus to the invalid field indicated by a failed validation result.
 * @param {Record<string, any>} els
 * @param {{ focusTarget?: "takenOn" | "breakdown", focusExam?: string }} result
 */
export function focusLanguageValidationError(els, result) {
  if (result.focusTarget === "takenOn") {
    els.langExamTakenOn?.focus();
  } else if (result.focusTarget === "breakdown" && result.focusExam) {
    els.langExamSpecialContainer?.querySelector(`[data-lang-breakdown-input="${result.focusExam}"]`)?.focus();
  }
}

/**
 * Resolves which form control should receive focus after opening the editor via a deep link.
 * @param {Record<string, any>} els
 * @param {{ isNativePicker: boolean, saved: Record<string, any> | null }} resolved
 */
function resolveDeepLinkFocusTarget(els, resolved) {
  if (resolved.isNativePicker) {
    return els.langCode.parentElement?.querySelector(".custom-select-trigger") || els.langCode;
  }
  const emptySection = [...(els.langExamSpecialContainer?.querySelectorAll("[data-lang-breakdown-input]") || [])]
    .find((input) => resolved.saved && !input.value);
  return emptySection || els.langExamScore;
}

/**
 * Returns true when a keydown event is an unmodified Enter press outside buttons and open custom selects.
 * @param {KeyboardEvent} ev
 * @returns {boolean}
 */
export function shouldSubmitLanguageOnEnter(ev) {
  if (ev.key !== "Enter" || ev.isComposing || ev.keyCode === 229 || ev.defaultPrevented || ev.repeat) return false;
  if (ev.shiftKey || ev.ctrlKey || ev.altKey || ev.metaKey) return false;
  if (typeof Element !== "undefined" && ev.target instanceof Element && ev.target.closest(".custom-select-wrapper.open, button")) return false;
  return true;
}

/**
 * Replaces decimal commas with dots in numeric text inputs.
 * @param {HTMLInputElement | null | undefined} input
 */
export function normalizeDecimalInput(input) {
  if (input && input.value.includes(",")) {
    input.value = input.value.replaceAll(",", ".");
  }
}

/**
 * Scrolls the Languages section into view and focuses the resolved field after two animation frames.
 * Returns a cancellation callback for disposal or superseded requests.
 * @param {Record<string, any>} els
 * @param {{ isNativePicker: boolean, saved: Record<string, any> | null }} resolved
 * @param {() => boolean} isDisposed
 * @returns {() => void}
 */
export function scheduleDeepLinkFocus(els, resolved, isDisposed) {
  let frameA = 0;
  let frameB = 0;
  frameA = window.requestAnimationFrame(() => {
    frameA = 0;
    if (isDisposed()) return;
    frameB = window.requestAnimationFrame(() => {
      frameB = 0;
      if (isDisposed()) return;
      els.languagesBlock.scrollIntoView({ block: "center" });
      resolveDeepLinkFocusTarget(els, resolved).focus({ preventScroll: true });
    });
  });
  return () => {
    if (frameA) { window.cancelAnimationFrame(frameA); frameA = 0; }
    if (frameB) { window.cancelAnimationFrame(frameB); frameB = 0; }
  };
}

/**
 * Binds all Languages panel DOM and window listeners under a single AbortSignal.
 * @param {Record<string, any>} els
 * @param {Record<string, any>} cfg
 * @param {AbortSignal} signal
 * @param {Record<string, Function>} handlers
 */
export function bindLanguagePanelEvents(els, cfg, signal, handlers) {
  els.langCode.addEventListener("change", () => {
    populateLanguageExamSelect(els.langExam, cfg, handlers.currentLangCode());
    initCustomSelect("langExam");
    handlers.syncExamUi();
    handlers.refreshActionButton();
  }, { signal });
  els.langKind.addEventListener("change", () => { handlers.syncExamUi(); handlers.refreshActionButton(); }, { signal });
  els.langExam.addEventListener("change", () => { handlers.syncExamUi(); handlers.refreshActionButton(); }, { signal });
  els.langCefr.addEventListener("change", handlers.refreshActionButton, { signal });
  els.langExamTakenOn?.addEventListener("change", handlers.refreshActionButton, { signal });
  els.langExamScore.addEventListener("input", () => normalizeDecimalInput(els.langExamScore), { signal });
  els.langExamSpecialContainer?.addEventListener("input", (event) => {
    if (event?.target instanceof HTMLInputElement) normalizeDecimalInput(event.target);
  }, { signal });

  els.languagesBlock.addEventListener("input", handlers.markEditorChanged, { signal });
  els.languagesBlock.addEventListener("change", handlers.markEditorChanged, { signal });
  els.clearLanguageDraftBtn?.addEventListener("click", handlers.onClearClick, { signal });
  els.langAddBtn.addEventListener("click", handlers.onAddClick, { signal });

  const onKeyDown = (ev) => {
    if (!shouldSubmitLanguageOnEnter(ev)) return;
    ev.preventDefault();
    handlers.onSubmitEnter();
  };
  [els.langCode, els.langKind, els.langCefr, els.langExam, els.langExamScore, els.langExamTakenOn]
    .filter(Boolean)
    .forEach((control) => control.addEventListener("keydown", onKeyDown, { signal }));
  els.languagesBlock.addEventListener("keydown", onKeyDown, { signal });
  els.langList.addEventListener("click", handlers.onListClick, { signal });

  window.addEventListener("profileModalOpened", handlers.onProfileModalOpened, { signal });
  window.addEventListener("languageChanged", handlers.onPreserveRefresh, { signal });
  window.addEventListener("profileUpdated", handlers.onPreserveRefresh, { signal });
  window.addEventListener("profileReportDraftReset", handlers.onResetDraft, { signal });
  window.addEventListener("unisearch:open-language-exam", handlers.onOpenExamEvent, { signal });
}
