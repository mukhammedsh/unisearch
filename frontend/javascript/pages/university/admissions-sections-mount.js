import { initCustomSelect, loadProfile, loadProfileForApi } from "../../utils.js";
import { formatSavedBudget } from "../../utils/persistence.js";
import { applyPercentWidths } from "../../university-detail-helpers.js";
import { html, raw, setHtml } from "../../utils/html.js";
import { renderApplicantSection } from "./admissions-presentation.js";
import { renderAdmissionsKeyFacts, renderTabAnswers, requirementsCheckDetails } from "./admissions-key-facts.js";
import { coveredRequirementFactIds } from "./admissions-checklist.js";
import { getReviewedDeadlineEvents } from "./reviewed-dates.js";
import { mountDeadlineCalendar } from "./deadline-calendar-view.js";
import {
  ADMISSIONS_TARGETS,
  admissionContextIsSaved,
  getApplicationLink,
  hasReadableAdmissionContext,
  isRecognizedAdmissionCycle,
  normalizeAdmissionCycle,
} from "./admissions-context.js";
import { updateInPageHistoryState } from "../../utils/runtime.js";
import { withAutoFilled } from "./admissions-context-reader.js";
import {
  admissionsLabel,
  renderAdmissionsControlsHtml,
  renderAdmissionsFailureHtml,
  renderAdmissionsLoadingHtml,
  renderAssessmentPromptHtml,
  renderSelectionSummaryHtml,
  renderTabPromptHtml,
} from "./admissions-controls-render.js";

/**
 * Switches the university detail tab and synchronizes the URL hash.
 * @param {string} id
 * @param {{ replace?: boolean }} [options]
 */
export function openUniversityTab(id, { replace = false } = {}) {
  const nextUrl = new URL(window.location.href);
  if (nextUrl.hash !== `#${id}`) {
    nextUrl.hash = `#${id}`;
    updateInPageHistoryState(nextUrl, { replace });
  }
  document.querySelector(`[data-tab="${id}"]`)?.click();
}

/**
 * Updates reviewed university card section headings and hides legacy summary blocks.
 * @param {HTMLElement} card
 */
export function setupReviewedCardHeadings(card) {
  card.querySelector(".finance-summary-container").hidden = true;
  card.querySelector(".qualification-guidance").hidden = true;
  card.querySelector("#tab-admission .d-box-title").hidden = true;
  for (const [selector, key] of [
    ["#tab-programs .d-box-title", "study_options_title"],
    ["#tab-programs > .d-box > .d-box-note", "browse_note"],
    ["#tab-admission .d-box-title", "admission_title"],
    ["#tab-deadlines .d-box-title", "deadlines_title"],
    ["#tab-deadlines > .d-box > .d-box-note", "deadlines_intro"],
    ["#tab-finance .finance-section-header .d-box-note", "finance_intro"],
  ]) {
    const element = card.querySelector(selector);
    element.removeAttribute("data-i18n");
    if (key === "deadlines_intro" || key === "finance_intro") element.hidden = true;
    else element.textContent = admissionsLabel(key);
  }
}

/**
 * Creates the assessment, controls, and requirements content hosts inside `#detailRequirements`
 * and delegates assessment record jumps to their disclosure elements.
 * @param {HTMLElement} requirements
 */
export function mountRequirementsHosts(requirements) {
  let root = document.getElementById("admissionsContext");
  if (!root) {
    root = document.createElement("section");
    root.id = "admissionsContext";
    root.className = "admissions-context";
  }
  const assessmentHost = document.createElement("div");
  const requirementsContent = document.createElement("div");
  requirements.replaceChildren(assessmentHost, root, requirementsContent);

  // Assessment checks point at their full source record instead of repeating it; open the record's disclosures and show it.
  const onRequirementRecordClick = (event) => {
    const link = event.target.closest("[data-admissions-record-link]");
    if (!link) return;
    const record = [...requirementsContent.querySelectorAll("[data-admissions-fact]")]
      .find((node) => node.dataset.admissionsFact === link.dataset.admissionsRecordLink);
    if (!record) return;
    for (let node = record; node && node !== requirementsContent; node = node.parentElement) {
      if (node.tagName === "DETAILS") node.open = true;
    }
    record.scrollIntoView({ block: "center" });
    (record.querySelector(":scope > summary") || record).focus?.({ preventScroll: true });
  };
  requirements.addEventListener("click", onRequirementRecordClick);

  return {
    root,
    assessmentHost,
    requirementsContent,
    dispose: () => requirements.removeEventListener("click", onRequirementRecordClick),
  };
}

function bindSelectionSummaryToggle(selectionSummary, root) {
  selectionSummary.querySelectorAll("[data-admissions-open-tab]").forEach((button) => {
    button.onclick = () => {
      const currentEditor = root.querySelector("#admissionsSelectionEditor");
      const admissionPane = document.getElementById("tab-admission");
      const onAdmissionTab = admissionPane
        ? Boolean(admissionPane.classList.contains("active") || admissionPane.classList.contains("is-active") || (!admissionPane.hidden && !root.closest("[hidden]")))
        : Boolean(window.location.hash === "#tab-admission" || !root.closest("[hidden]"));
      if (onAdmissionTab && currentEditor && !currentEditor.hidden) {
        currentEditor.hidden = true;
        button.setAttribute("aria-expanded", "false");
        return;
      }
      openUniversityTab(button.dataset.admissionsOpenTab);
      if (!currentEditor) return;
      currentEditor.hidden = false;
      button.setAttribute("aria-expanded", "true");
      selectionSummary.scrollIntoView({ block: "start" });
      const firstControl = [...currentEditor.querySelectorAll("button:not([disabled]), [href], input:not([type='hidden']):not([disabled]), select:not([disabled]), summary")]
        .find((element) => !element.closest("[hidden]"));
      firstControl?.focus?.();
    };
  });
}

function bindControlsFormAndActions({ root, institutionId, canSave, actions }) {
  const { dispatch } = actions;
  root.querySelectorAll("[data-shared-route]").forEach((button) => {
    button.onclick = () => dispatch({ type: "chooseSharedRoute", routeId: button.dataset.sharedRoute });
  });
  root.querySelectorAll("[data-preparation-entry]").forEach((button) => {
    button.onclick = () => dispatch({ type: "choosePreparation", entryId: button.dataset.preparationEntry });
  });
  root.querySelectorAll("[data-read-route]").forEach((button) => {
    button.onclick = () => dispatch({ type: "pickRoute", routeId: button.dataset.readRoute });
  });
  root.querySelector("#admissionsChooseProgram")?.addEventListener("click", () => {
    openUniversityTab("tab-programs");
    actions.focusProgramSearch();
  });

  // The machine leaves out a field still showing the value the server filled in: the reader did not choose it.
  const readFormDraft = () => ({
    application_route_id: root.querySelector("#admissionsRoute").value,
    intended_entry_cycle: normalizeAdmissionCycle(root.querySelector("#admissionsCycle").value),
    fee_status_context: root.querySelector("#admissionsFee").value,
  });
  const updateDraftState = () => {
    const state = dispatch({ type: "editDraft", draft: readFormDraft() });
    const saveButton = root.querySelector("#admissionsSaveChoice");
    if (saveButton) {
      saveButton.disabled = !canSave || state.contextDirty
        || admissionContextIsSaved(state.context, loadProfileForApi().selectedAdmissionChoices?.[institutionId]);
    }
    const saveStatusNode = root.querySelector("#admissionsSaveStatus");
    if (saveStatusNode) saveStatusNode.textContent = state.saveStatus ? admissionsLabel(state.saveStatus) : "";
  };
  const applyFormContext = () => dispatch({ type: "applyForm", draft: readFormDraft() });

  root.querySelector("#admissionsContextForm").onsubmit = (event) => {
    event.preventDefault();
    applyFormContext();
  };
  root.querySelector("#admissionsRoute").addEventListener("change", applyFormContext);
  root.querySelectorAll("#admissionsContextForm input, #admissionsContextForm select").forEach((field) => {
    field.addEventListener("input", updateDraftState);
    field.addEventListener("change", updateDraftState);
  });
  const cycleInput = root.querySelector("#admissionsCycle");
  const updateCycleNotice = () => {
    const value = normalizeAdmissionCycle(cycleInput.value);
    root.querySelector("#admissionsCycleNotice").hidden = !value || isRecognizedAdmissionCycle(value);
  };
  cycleInput.addEventListener("input", updateCycleNotice);
  updateCycleNotice();

  const saveChoiceButton = root.querySelector("#admissionsSaveChoice");
  if (saveChoiceButton) saveChoiceButton.onclick = () => dispatch({ type: "save" });
  const contextRetry = root.querySelector('[data-admissions-retry="context"]');
  if (contextRetry) contextRetry.onclick = () => dispatch({ type: "retry" });
}

/**
 * Renders the admissions context picker, updates the selection summary bar, and binds all control events.
 */
export function mountAdmissionsControls({ root, selectionSummary, institutionId, state, ui, items, status = "ready", actions }) {
  ui.advancedOpen = root.querySelector("#admissionsAdvanced")?.open ?? ui.advancedOpen;
  ui.contextSelectDisposers.forEach((disposeSelect) => disposeSelect());
  ui.contextSelectDisposers = [];

  const shownContext = withAutoFilled(state.context, state.autoFilled);
  const rendered = renderAdmissionsControlsHtml({
    context: shownContext,
    ownContext: state.context,
    resolved: state.resolved,
    sharedRoutes: state.sharedRoutes,
    preparationEntries: state.preparationEntries,
    items,
    status,
    advancedOpen: ui.advancedOpen,
    saveStatus: state.saveStatus,
    contextDirty: state.contextDirty,
    savedChoice: loadProfileForApi().selectedAdmissionChoices?.[institutionId],
    resetPending: loadProfile()?.admissionChoiceResetNotices?.includes(institutionId),
    legacyPending: !state.context.study_option_id && new URL(window.location.href).searchParams.has("admission_program"),
  });

  root.dataset.state = status;
  root.hidden = rendered.rootHidden;
  setHtml(root, rendered.markup);

  if (selectionSummary) {
    selectionSummary.hidden = !rendered.option && !hasReadableAdmissionContext(state.resolved);
    if (!selectionSummary.hidden) {
      const editor = root.querySelector("#admissionsSelectionEditor");
      setHtml(selectionSummary, renderSelectionSummaryHtml({
        option: rendered.option,
        route: rendered.route,
        resolved: state.resolved,
        context: shownContext,
        status,
        editorHidden: Boolean(editor?.hidden),
      }));
      bindSelectionSummaryToggle(selectionSummary, root);
    }
  }

  if (status === "loading") root.querySelectorAll("select, input").forEach((element) => { element.disabled = true; });
  ui.contextSelectDisposers = ["admissionsRoute", "admissionsFee"]
    .filter((id) => root.querySelector(`#${id}`)?.tagName === "SELECT")
    .map(initCustomSelect);
  bindControlsFormAndActions({ root, institutionId, canSave: rendered.canSave, actions });
}

function bindKeyFactsInteractions(host, root, dispatch) {
  host.querySelectorAll("[data-open-tab]").forEach((button) => {
    button.onclick = () => openUniversityTab(button.dataset.openTab);
  });
  host.querySelectorAll("[data-key-facts-route]").forEach((button) => {
    // Opening a funding application remembers the way back; the way back is a route choice like any other.
    button.onclick = () => dispatch({ type: "pickRoute", routeId: button.dataset.keyFactsRoute });
  });
  host.querySelector("[data-key-facts-fee-status]")?.addEventListener("click", () => {
    openUniversityTab("tab-admission");
    root.querySelector("#admissionsSelectionEditor").hidden = false;
    root.querySelector("#admissionsAdvanced").open = true;
    root.scrollIntoView({ block: "start" });
    const field = root.querySelector("#admissionsFee")?.closest(".admissions-context__field");
    (field?.querySelector(".custom-select-trigger, select") || root.querySelector("#admissionsFee"))?.focus?.();
  });
  host.querySelector("[data-key-facts-cycle]")?.addEventListener("click", () => {
    root.querySelector("#admissionsSelectionEditor").hidden = false;
    root.querySelector("#admissionsAdvanced").open = true;
    root.scrollIntoView({ block: "start" });
    root.querySelector("#admissionsCycle").focus();
  });
}

function renderAssessmentHost({ assessmentHost, root, state, status, apiProfile, budgetLabel, programsState, actions }) {
  const option = state.resolved?.selected_option;
  if (status === "loading") {
    setHtml(assessmentHost, renderAdmissionsLoadingHtml());
    return;
  }
  if (status === "error") {
    assessmentHost.replaceChildren();
    return;
  }
  if (hasReadableAdmissionContext(state.resolved)) {
    const onSupportRoute = state.resolved.selected_route?.classification === "financial_support_application";
    const returnRoute = onSupportRoute
      ? (state.resolved.available_routes || []).find((route) => route.id === state.fundingReturnRouteId) || null
      : null;
    setHtml(assessmentHost, raw(renderAdmissionsKeyFacts(state.resolved, {
      budgetUsd: apiProfile.budget,
      budgetLabel,
      profileExamIds: (apiProfile.exams || []).map((exam) => exam.id),
      applicationUrl: getApplicationLink(state.resolved),
      profile: apiProfile,
      returnRoute,
    })));
    actions.bindKeyFacts(assessmentHost);
    return;
  }
  const promptResult = renderAssessmentPromptHtml({
    option,
    resolved: state.resolved,
    sharedRoutes: state.sharedRoutes,
    preparationEntries: state.preparationEntries,
    items: programsState.items,
    filterMajor: programsState.filterMajor,
    search: programsState.search,
  });
  setHtml(assessmentHost, promptResult.markup);
  if (promptResult.kind === "shared") {
    assessmentHost.querySelector("button").onclick = () => actions.dispatch({ type: "chooseSharedRoute", routeId: promptResult.mainRoute.id });
    return;
  }
  actions.bindProfileProgramButtons(assessmentHost);
  assessmentHost.querySelector("[data-prompt-browse]").onclick = () => {
    if (!promptResult.canChooseRoute) {
      openUniversityTab("tab-programs");
      actions.focusProgramSearch();
      return;
    }
    const editor = root.querySelector("#admissionsSelectionEditor");
    editor.hidden = false;
    const picker = editor.querySelector("[data-read-route], [data-shared-route], .custom-select-trigger, select");
    picker?.scrollIntoView({ block: "center" });
    picker?.focus();
  };
}

function renderTabTargets({ requirementsContent, root, programsEl, state, ui, status, apiProfile, budgetLabel, programsState, actions }) {
  const option = state.resolved?.selected_option;
  const readable = hasReadableAdmissionContext(state.resolved);
  for (const [id, domains] of Object.entries(ADMISSIONS_TARGETS)) {
    if (id === "admissionsStudyInfo") continue;
    const target = id === "detailRequirements" ? requirementsContent : document.getElementById(id);
    if (id === "detailRequirements" && status !== "ready") target.replaceChildren();
    else if (status === "loading") setHtml(target, renderAdmissionsLoadingHtml());
    else if (status === "error") {
      setHtml(target, renderAdmissionsFailureHtml("context"));
      target.querySelector("button").onclick = () => actions.dispatch({ type: "retry" });
    } else if (id === "detailRequirements" && !readable) target.replaceChildren();
    else if ((!option && !readable) || !state.resolved?.selected_route) {
      const promptResult = renderTabPromptHtml({
        option,
        resolved: state.resolved,
        sharedRoutes: state.sharedRoutes,
        items: programsState.items,
        filterMajor: programsState.filterMajor,
        search: programsState.search,
      });
      setHtml(target, promptResult.markup);
      if (promptResult.kind === "shared") {
        actions.bindSharedRoutePrompt(target);
        target.querySelector("[data-prompt-programs]").onclick = () => {
          openUniversityTab("tab-programs");
          programsEl.scrollIntoView({ block: "start" });
        };
      } else {
        actions.bindProfileProgramButtons(target);
        target.querySelector("[data-prompt-browse]").onclick = () => {
          openUniversityTab(`tab-${promptResult.canChooseRoute ? "admission" : "programs"}`);
          (promptResult.canChooseRoute ? root : programsEl).scrollIntoView({ block: "start" });
        };
      }
    } else {
      const answers = id === "detailRequirements" ? "" : renderTabAnswers(state.resolved, id === "detailDeadlines" ? "deadlines" : "finance", {
        budgetUsd: apiProfile.budget,
        budgetLabel,
        profileExamIds: (apiProfile.exams || []).map((exam) => exam.id),
      });
      const checkDetails = id === "detailRequirements" ? requirementsCheckDetails(state.resolved) : "";
      const coveredFactIds = id === "detailRequirements" ? coveredRequirementFactIds(state.resolved, apiProfile) : null;
      setHtml(target, html`${raw(answers)}${id === "detailDeadlines" ? raw('<div data-reviewed-calendar></div>') : ""}${raw(renderApplicantSection(state.resolved, domains, { checkDetails, coveredFactIds }))}`);
      applyPercentWidths(target);
      actions.bindKeyFacts(target);
      if (id === "detailDeadlines") {
        mountDeadlineCalendar(target.querySelector("[data-reviewed-calendar]"), getReviewedDeadlineEvents(state.resolved), ui.calendarState, { emptyNote: false });
      }
    }
  }
}

/**
 * Renders the Admissions key facts, study details, program selection state, and Dates/Costs tabs.
 */
export function mountAdmissionsSections({ assessmentHost, requirementsContent, root, programsPanel, state, ui, status, actions }) {
  const apiProfile = loadProfileForApi();
  const budgetLabel = formatSavedBudget();
  const programsState = programsPanel.getState();
  const boundActions = {
    ...actions,
    bindKeyFacts: (host) => bindKeyFactsInteractions(host, root, actions.dispatch),
    bindSharedRoutePrompt: (host) => host.querySelectorAll("[data-prompt-shared-route]").forEach((button) => {
      button.onclick = () => actions.dispatch({ type: "chooseSharedRoute", routeId: button.dataset.promptSharedRoute, revealSelection: false });
    }),
    bindProfileProgramButtons: (host) => host.querySelectorAll("[data-prompt-program]").forEach((button) => {
      button.onclick = () => {
        const option = programsPanel.getState().items.find((item) => item.id === button.dataset.promptProgram);
        if (option) actions.selectStudyOption(option, { expand: false });
      };
    }),
  };
  renderAssessmentHost({ assessmentHost, root, state, status, apiProfile, budgetLabel, programsState, actions: boundActions });
  programsPanel.renderSelectedStudyDetails(state.resolved, status);
  programsPanel.renderProgramSelection(status);
  renderTabTargets({
    requirementsContent,
    root,
    programsEl: programsPanel.getElement(),
    state,
    ui,
    status,
    apiProfile,
    budgetLabel,
    programsState,
    actions: boundActions,
  });
}
