import { loadProfileForApi } from "../../utils.js";
import { APP_EVENTS, emitAppEvent } from "../../utils/app-events.js";
import { saveSelectedAdmissionChoice } from "../../utils/persistence.js";
import { updateInPageHistoryState } from "../../utils/runtime.js";
import { programProfileSuggestions } from "./program-filters.js";
import {
  admissionContextFields,
  admissionContextFromPage,
  admissionContextIsSaved,
  admissionContextUrl,
  admissionsRequest,
  getApplicationLink,
  hasReadableAdmissionContext,
  normalizeAdmissionCycle,
  programRestriction,
} from "./admissions-context.js";
import { clearAdmissionContextReadings, readAdmissionContext } from "./admissions-context-reader.js";
import {
  mountAdmissionsControls,
  mountAdmissionsSections,
  mountRequirementsHosts,
  openUniversityTab,
  setupReviewedCardHeadings,
} from "./admissions-sections-mount.js";
import { mountAdmissionsProgramsPanel } from "./admissions-programs-panel.js";
import { initialAdmissionState, nextAdmissionState } from "./admission-context-machine.js";

export {
  admissionContextFields,
  admissionContextFromPage,
  admissionContextIsSaved,
  admissionContextUrl,
  admissionsRequest,
  getApplicationLink,
  hasReadableAdmissionContext,
  normalizeAdmissionCycle,
  programProfileSuggestions,
  programRestriction,
};

const browsingByInstitution = new Map();

/** Clears the session cache of admission context readings. */
export function clearAdmissionsContextCache() {
  clearAdmissionContextReadings();
}

const contextFromPage = (institutionId) => admissionContextFromPage(new URL(window.location.href), loadProfileForApi(), institutionId);

function dispatchAdmissionContextEvent(institutionId, context, resolved, extra = {}) {
  emitAppEvent(APP_EVENTS.admissionContextChanged, {
    institutionId,
    context: { ...context },
    resolved,
    ...extra,
  });
}

/**
 * Runs the admission context machine for one page: applies each event, then the effects it asks for.
 * `state` is replaced only here; `ui` holds what the page draws (open disclosures, the calendar, custom selects).
 */
function createAdmissionContextRunner({ institutionId, state, ui, currentPage, selectionSummary, render }) {
  let contextAbort = null;
  // Saving the choice updates the profile, which announces itself; that announcement is this page's own save.
  let savingOwnChoice = false;

  async function read({ revealSelection }) {
    ui.calendarState = {};
    contextAbort?.abort();
    const request = contextAbort = new AbortController();
    dispatch({ type: "readingStarted" });
    try {
      const reading = await readAdmissionContext(institutionId, state.context, { signal: request.signal });
      if (request !== contextAbort || !currentPage()) return;
      contextAbort = null;
      dispatch({ type: "readingLoaded", resolved: reading.resolved, autoFilled: reading.autoFilled, revealSelection });
    } catch (error) {
      if (request.signal.aborted || request !== contextAbort || !currentPage()) return;
      contextAbort = null;
      console.error(error);
      dispatch({ type: "readingFailed" });
    }
  }

  function run(effect) {
    switch (effect.type) {
      case "pushUrl": updateInPageHistoryState(admissionContextUrl(window.location.href, state.context)); break;
      case "read": void read(effect); break;
      case "render": render(effect.parts); break;
      case "broadcast":
        dispatchAdmissionContextEvent(institutionId, state.context,
          !effect.failed && hasReadableAdmissionContext(state.resolved) ? state.resolved : null, effect.failed ? { failed: true } : {});
        break;
      case "reveal": selectionSummary?.scrollIntoView({ block: "start" }); break;
      case "save": {
        savingOwnChoice = true;
        let persisted;
        try {
          persisted = saveSelectedAdmissionChoice(institutionId, effect.choice);
        } finally {
          savingOwnChoice = false;
        }
        dispatch({ type: "saved", persisted });
        break;
      }
      default: throw new TypeError(`Unknown admission context effect: ${effect.type}`);
    }
  }

  function dispatch(event) {
    const next = nextAdmissionState(state, event);
    Object.assign(state, next.state);
    next.effects.forEach(run);
    return state;
  }

  return {
    dispatch,
    isSavingOwnChoice: () => savingOwnChoice,
    abort: () => contextAbort?.abort(),
  };
}

function bindLifecycleAndInitialLoad({ institutionId, state, programsPanel, runner, currentPage }) {
  const onProfile = () => {
    const context = contextFromPage(institutionId);
    programsPanel.resetForProfileReload(context.study_option_id);
    runner.dispatch({ type: "reload", context });
  };
  const onProfileUpdated = () => {
    clearAdmissionsContextCache();
    programsPanel.syncProfileFilters(loadProfileForApi());
    // The page's own save changes no part of the context; its controls are redrawn by the machine.
    if (!runner.isSavingOwnChoice()) onProfile();
  };
  const onPopState = () => {
    const tab = window.location.hash.match(/^#(tab-(?:general|programs|admission|deadlines|finance))$/)?.[1];
    if (tab) document.querySelector(`[data-tab="${tab}"]`)?.click();
    onProfile();
  };
  const onOnlineReconnect = () => {
    if (!currentPage() || state.reading !== "error") return;
    runner.dispatch({ type: "retry" });
  };
  window.addEventListener("profileUpdated", onProfileUpdated);
  window.addEventListener("popstate", onPopState);
  window.addEventListener("app:online-reconnect", onOnlineReconnect);

  // Older links carried an applicant category; the selected route implies it now, so the link drops it.
  if (new URL(window.location.href).searchParams.has("admission_route")) {
    window.history.replaceState(window.history.state, "", admissionContextUrl(window.location.href, state.context));
  }
  // The server reads the default shared route when nothing is chosen, so the context does not wait for the programs.
  const programs = programsPanel.refreshPrograms();
  runner.dispatch({ type: "retry" });
  void programs.catch((error) => console.error(error));

  return () => {
    window.removeEventListener("profileUpdated", onProfileUpdated);
    window.removeEventListener("popstate", onPopState);
    window.removeEventListener("app:online-reconnect", onOnlineReconnect);
  };
}

export function mountAdmissionsCatalog(institutionId) {
  const hosts = mountRequirementsHosts(document.getElementById("detailRequirements"));
  setupReviewedCardHeadings(document.getElementById("detailCard"));

  const selectionSummary = document.getElementById("admissionsReferenceSummary");
  const state = initialAdmissionState(contextFromPage(institutionId));
  const ui = { calendarState: {}, advancedOpen: false, contextSelectDisposers: [], disposed: false };
  const currentPage = () => !ui.disposed && hosts.root.isConnected && document.body.dataset.page === "university";
  let programsPanel = null;

  const selectStudyOption = (option, { expand = true } = {}) => {
    const { previousOption, previousPreview } = programsPanel.prepareSelectionTransition(option, { expand });
    ui.advancedOpen = false;
    hosts.root.querySelector("#admissionsAdvanced").open = false;
    runner.dispatch({ type: "chooseOption", option, filterLevel: programsPanel.getState().filterLevel });
    if (previousPreview) programsPanel.loadPreview(previousOption, previousPreview);
  };
  const actions = {
    dispatch: (event) => runner.dispatch(event),
    selectStudyOption,
    focusProgramSearch: () => programsPanel.focusSearch(),
  };
  const renderControls = () => mountAdmissionsControls({
    root: hosts.root, selectionSummary, institutionId, state, ui, items: programsPanel.getState().items, status: state.reading, actions,
  });
  const renderSections = () => mountAdmissionsSections({
    assessmentHost: hosts.assessmentHost, requirementsContent: hosts.requirementsContent, root: hosts.root, programsPanel, state, ui, status: state.reading, actions,
  });
  const runner = createAdmissionContextRunner({
    institutionId, state, ui, currentPage, selectionSummary,
    render: (parts) => { renderControls(); if (parts === "all") renderSections(); },
  });

  programsPanel = mountAdmissionsProgramsPanel({
    institutionId,
    programs: document.getElementById("detailPrograms"),
    browsing: browsingByInstitution.get(institutionId) || null,
    getContext: () => state.context,
    getResolved: () => state.resolved,
    getControlState: () => (state.reading === "idle" ? undefined : state.reading),
    onSelectOption: selectStudyOption,
    onProgramsLoaded: ({ sharedRoutes, preparationEntries }) => {
      const { filterMajor, search } = programsPanel.getState();
      runner.dispatch({ type: "programsLoaded", sharedRoutes, preparationEntries, promptsForMajor: Boolean(filterMajor && !search) });
    },
    onOpenAdmissionTab: ({ replace }) => {
      openUniversityTab("tab-admission", { replace });
      (selectionSummary && !selectionSummary.hidden ? selectionSummary : hosts.root).scrollIntoView({ block: "start" });
    },
    onRetryContext: () => runner.dispatch({ type: "retry" }),
    isCurrentPage: currentPage,
  });
  const disposeWindowListeners = bindLifecycleAndInitialLoad({ institutionId, state, programsPanel, runner, currentPage });

  return {
    dispose() {
      ui.disposed = true;
      runner.abort();
      ui.contextSelectDisposers.forEach((disposeSelect) => disposeSelect());
      ui.contextSelectDisposers = [];
      browsingByInstitution.set(institutionId, programsPanel.dispose());
      hosts.dispose();
      disposeWindowListeners();
    },
  };
}
