import { loadProfileForApi } from "../../utils.js";
import { updateInPageHistoryState } from "../../utils/runtime.js";
import { programProfileSuggestions } from "./program-filters.js";
import {
  admissionContextFields,
  admissionContextFromPage,
  admissionContextIsSaved,
  admissionContextUrl,
  admissionsRequest,
  applyStudyOptionToContext,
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

function createInitialState(institutionId) {
  return {
    context: admissionContextFromPage(new URL(window.location.href), loadProfileForApi(), institutionId),
    resolved: null,
    calendarState: {},
    contextAbort: null,
    disposed: false,
    contextSelectDisposers: [],
    saveStatus: "",
    contextDirty: false,
    fundingReturnRouteId: "",
    advancedOpen: false,
    sharedRoutes: [],
    preparationEntries: [],
    // Values the server filled in for the last reading; they are shown but never stored as the reader's choice.
    autoFilled: {},
  };
}

function dispatchAdmissionContextEvent(institutionId, context, resolved, extra = {}) {
  window.dispatchEvent(new CustomEvent("unisearch:admission-context", {
    detail: { institutionId, context: { ...context }, resolved, ...extra },
  }));
}

function createRefreshContext({ institutionId, state, selectionSummary, currentPage, renderAll }) {
  return async function refreshContext({ revealSelection = false } = {}) {
    state.calendarState = {};
    state.contextAbort?.abort();
    const request = state.contextAbort = new AbortController();
    renderAll("loading");
    try {
      const reading = await readAdmissionContext(institutionId, state.context, { signal: request.signal });
      if (request !== state.contextAbort || !currentPage()) return;
      state.contextAbort = null;
      state.autoFilled = reading.autoFilled;
      state.resolved = reading.resolved;
      renderAll("ready");
      const readableResolved = hasReadableAdmissionContext(reading.resolved) ? reading.resolved : null;
      dispatchAdmissionContextEvent(institutionId, state.context, readableResolved);
      if (revealSelection && readableResolved) selectionSummary?.scrollIntoView({ block: "start" });
    } catch (error) {
      if (request.signal.aborted || request !== state.contextAbort || !currentPage()) return;
      state.contextAbort = null;
      console.error(error);
      state.autoFilled = {};
      state.resolved = null;
      renderAll("error");
      dispatchAdmissionContextEvent(institutionId, state.context, null, { failed: true });
    }
  };
}

function createSelectStudyOption({ state, root, getProgramsPanel, pushContextUrl, refreshContext }) {
  return function selectStudyOption(option, { expand = true } = {}) {
    const programsPanel = getProgramsPanel();
    const { previousOption, previousPreview } = programsPanel.prepareSelectionTransition(option, { expand });
    state.context = applyStudyOptionToContext(state.context, option, {
      sharedRoutes: state.sharedRoutes,
      filterLevel: programsPanel.getState().filterLevel,
    });
    state.autoFilled = {};
    state.fundingReturnRouteId = "";
    state.contextDirty = false;
    state.advancedOpen = false;
    root.querySelector("#admissionsAdvanced").open = false;
    state.saveStatus = "";
    state.resolved = { selected_option: option, available_routes: [], context_applicability: {} };
    pushContextUrl();
    void refreshContext();
    if (previousPreview) programsPanel.loadPreview(previousOption, previousPreview);
  };
}

function handleProgramsLoaded({ state, root, programsPanel, sharedRoutes, preparationEntries, renderControls, renderSections }) {
  const entryIds = () => [...state.sharedRoutes, ...state.preparationEntries].map((row) => row.id).join(",");
  const previousSharedIds = entryIds();
  state.sharedRoutes = sharedRoutes;
  state.preparationEntries = preparationEntries;
  const { filterMajor, search } = programsPanel.getState();
  // The shared paths are offered beside a chosen program too, so they are drawn whenever they arrive after the reading.
  if (previousSharedIds !== entryIds() || (!state.resolved?.selected_option && filterMajor && !search && !state.sharedRoutes.length)) {
    renderControls(root.dataset.state);
    if (root.dataset.state === "ready") renderSections("ready");
  }
}

function bindLifecycleAndInitialLoad({ institutionId, root, state, programsPanel, refreshContext, currentPage }) {
  const onProfile = () => {
    state.context = admissionContextFromPage(new URL(window.location.href), loadProfileForApi(), institutionId);
    state.contextDirty = false;
    state.saveStatus = "";
    programsPanel.resetForProfileReload(state.context.study_option_id);
    void refreshContext();
  };
  const onProfileUpdated = () => {
    clearAdmissionsContextCache();
    programsPanel.syncProfileFilters(loadProfileForApi());
    onProfile();
  };
  const onPopState = () => {
    const tab = window.location.hash.match(/^#(tab-(?:general|programs|admission|deadlines|finance))$/)?.[1];
    if (tab) document.querySelector(`[data-tab="${tab}"]`)?.click();
    onProfile();
  };
  const onOnlineReconnect = () => {
    if (!currentPage() || root.dataset.state !== "error") return;
    void refreshContext();
  };
  window.addEventListener("profileUpdated", onProfileUpdated);
  window.addEventListener("popstate", onPopState);
  window.addEventListener("app:online-reconnect", onOnlineReconnect);

  // Older links carried an applicant category; the selected route implies it now, so the link drops it.
  if (new URL(window.location.href).searchParams.has("admission_route")) {
    window.history.replaceState(window.history.state, "", admissionContextUrl(window.location.href, state.context));
  }
  // The server reads the default shared route when nothing is chosen, so the context no longer waits for the programs.
  const initialLoad = () => Promise.all([programsPanel.refreshPrograms(), refreshContext()]);
  void initialLoad().catch((error) => console.error(error));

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
  const state = createInitialState(institutionId);
  const currentPage = () => !state.disposed && hosts.root.isConnected && document.body.dataset.page === "university";
  const pushContextUrl = () => updateInPageHistoryState(admissionContextUrl(window.location.href, state.context));
  let programsPanel = null;

  const commitContextChange = ({ revealSelection = false } = {}) => {
    state.contextDirty = false;
    state.saveStatus = "";
    pushContextUrl();
    void refreshContext({ revealSelection });
  };
  const chooseSharedRoute = (routeId, { revealSelection = false } = {}) => {
    state.context.study_option_id = "";
    state.context.application_route_id = routeId;
    state.context.study_level = "undergraduate";
    commitContextChange({ revealSelection });
  };
  const renderControls = (status = "ready") => mountAdmissionsControls({
    root: hosts.root,
    selectionSummary,
    institutionId,
    state,
    items: programsPanel.getState().items,
    status,
    actions: { chooseSharedRoute, commitContextChange, refreshContext, focusProgramSearch: () => programsPanel.focusSearch() },
  });
  const renderSections = (status) => mountAdmissionsSections({
    assessmentHost: hosts.assessmentHost,
    requirementsContent: hosts.requirementsContent,
    root: hosts.root,
    programsPanel,
    state,
    status,
    actions: { chooseSharedRoute, commitContextChange, refreshContext, selectStudyOption, focusProgramSearch: () => programsPanel.focusSearch() },
  });
  const refreshContext = createRefreshContext({
    institutionId,
    state,
    selectionSummary,
    currentPage,
    renderAll: (status) => { renderControls(status); renderSections(status); },
  });
  const selectStudyOption = createSelectStudyOption({
    state,
    root: hosts.root,
    getProgramsPanel: () => programsPanel,
    pushContextUrl,
    refreshContext,
  });

  programsPanel = mountAdmissionsProgramsPanel({
    institutionId,
    programs: document.getElementById("detailPrograms"),
    browsing: browsingByInstitution.get(institutionId) || null,
    getContext: () => state.context,
    getResolved: () => state.resolved,
    getControlState: () => hosts.root.dataset.state,
    onSelectOption: selectStudyOption,
    onProgramsLoaded: ({ sharedRoutes, preparationEntries }) => handleProgramsLoaded({
      state, root: hosts.root, programsPanel, sharedRoutes, preparationEntries, renderControls, renderSections,
    }),
    onOpenAdmissionTab: ({ replace }) => {
      openUniversityTab("tab-admission", { replace });
      (selectionSummary && !selectionSummary.hidden ? selectionSummary : hosts.root).scrollIntoView({ block: "start" });
    },
    onRetryContext: () => void refreshContext(),
    isCurrentPage: currentPage,
  });
  const disposeWindowListeners = bindLifecycleAndInitialLoad({ institutionId, root: hosts.root, state, programsPanel, refreshContext, currentPage });

  return {
    dispose() {
      state.disposed = true;
      state.contextAbort?.abort();
      state.contextSelectDisposers.forEach((disposeSelect) => disposeSelect());
      state.contextSelectDisposers = [];
      browsingByInstitution.set(institutionId, programsPanel.dispose());
      hosts.dispose();
      disposeWindowListeners();
    },
  };
}
