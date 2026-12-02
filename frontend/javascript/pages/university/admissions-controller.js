import { API_BASE, loadProfileForApi } from "../../utils.js";
import { getCurrentLanguage } from "../../i18n.js";
import { updateInPageHistoryState } from "../../utils/runtime.js";
import { programProfileSuggestions } from "./program-filters.js";
import {
  admissionContextFields,
  admissionContextIsSaved,
  admissionContextUrl,
  admissionsRequest,
  applyStudyOptionToContext,
  clearStaleAutoCycle,
  firstYearSharedRoute,
  getApplicationLink,
  hasReadableAdmissionContext,
  normalizeAdmissionCycle,
  programRestriction,
  readAdmissionContext,
  resolveAutoSingleCycle,
  resolveAutoSingleRoute,
  singlePublishedCycle,
} from "./admissions-context.js";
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
  admissionContextIsSaved,
  admissionContextUrl,
  admissionsRequest,
  firstYearSharedRoute,
  getApplicationLink,
  hasReadableAdmissionContext,
  normalizeAdmissionCycle,
  programProfileSuggestions,
  programRestriction,
  readAdmissionContext,
  singlePublishedCycle,
};

const browsingByInstitution = new Map();
const ADMISSIONS_CONTEXT_CACHE_MAX = 30;
const ADMISSIONS_CONTEXT_CACHE_TTL_MS = 5 * 60 * 1000;
const ADMISSIONS_CONTEXT_CACHE = new Map();
let admissionsCacheInvalidationBound = false;

/** Clears the session cache of resolved admissions-context payloads. */
export function clearAdmissionsContextCache() {
  ADMISSIONS_CONTEXT_CACHE.clear();
}

function bindAdmissionsContextCacheInvalidation() {
  if (admissionsCacheInvalidationBound || typeof window === "undefined" || typeof window.addEventListener !== "function") {
    return;
  }
  admissionsCacheInvalidationBound = true;
  for (const eventName of ["profileUpdated", "languageChanged", "unisearch:data-imported", "unisearch:data-cleared"]) {
    window.addEventListener(eventName, clearAdmissionsContextCache);
  }
}
bindAdmissionsContextCacheInvalidation();

function buildContextCacheKey(institutionId, payload) {
  return `${institutionId}::${getCurrentLanguage() || "eng"}::${JSON.stringify(payload)}`;
}

function getCachedAdmissionsContext(key) {
  const entry = ADMISSIONS_CONTEXT_CACHE.get(key);
  if (!entry) return null;
  if ((Date.now() - entry.ts) > ADMISSIONS_CONTEXT_CACHE_TTL_MS) {
    ADMISSIONS_CONTEXT_CACHE.delete(key);
    return null;
  }
  ADMISSIONS_CONTEXT_CACHE.delete(key);
  ADMISSIONS_CONTEXT_CACHE.set(key, entry);
  return entry;
}

function setCachedAdmissionsContext(key, entry) {
  if (!key) return;
  if (ADMISSIONS_CONTEXT_CACHE.has(key)) ADMISSIONS_CONTEXT_CACHE.delete(key);
  ADMISSIONS_CONTEXT_CACHE.set(key, entry);
  while (ADMISSIONS_CONTEXT_CACHE.size > ADMISSIONS_CONTEXT_CACHE_MAX) {
    const oldestKey = ADMISSIONS_CONTEXT_CACHE.keys().next().value;
    if (!oldestKey) break;
    ADMISSIONS_CONTEXT_CACHE.delete(oldestKey);
  }
}

function createInitialState(institutionId) {
  return {
    context: readAdmissionContext(new URL(window.location.href), loadProfileForApi(), institutionId),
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
    autoCycle: null,
    defaultRouteId: "",
  };
}

function applyDefaultSharedRoute(state) {
  const route = !state.context.study_option_id && !state.context.application_route_id
    ? firstYearSharedRoute(state.sharedRoutes)
    : null;
  if (!route) return false;
  state.context.application_route_id = state.defaultRouteId = route.id;
  state.context.study_level = "undergraduate";
  return true;
}

function dispatchAdmissionContextEvent(institutionId, context, resolved, extra = {}) {
  window.dispatchEvent(new CustomEvent("unisearch:admission-context", {
    detail: { institutionId, context: { ...context }, resolved, ...extra },
  }));
}

async function fetchAdmissionsContext(institutionId, context, signal) {
  const response = await fetch(`${API_BASE}/universities/${encodeURIComponent(institutionId)}/admissions-context`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    signal,
    body: JSON.stringify(admissionsRequest(loadProfileForApi(), context, institutionId)),
  });
  if (!response.ok) throw new Error(`Admissions context HTTP ${response.status}`);
  return response.json();
}

function createRefreshContext({ institutionId, state, selectionSummary, currentPage, renderAll }) {
  return async function refreshContext({ revealSelection = false, aliasKeys = [] } = {}) {
    state.autoCycle = clearStaleAutoCycle(state.context, state.autoCycle);
    state.calendarState = {};
    state.contextAbort?.abort();
    state.contextAbort = null;

    const requestPayload = admissionsRequest(loadProfileForApi(), state.context, institutionId);
    const cacheKey = buildContextCacheKey(institutionId, requestPayload);
    const cached = getCachedAdmissionsContext(cacheKey);
    if (cached) {
      let urlChanged = false;
      if (cached.resolvedRouteId && cached.resolvedRouteId !== state.context.application_route_id) {
        state.context.application_route_id = cached.resolvedRouteId;
        urlChanged = true;
      }
      if (cached.resolvedCycle && cached.resolvedCycle !== state.context.intended_entry_cycle) {
        state.context.intended_entry_cycle = cached.resolvedCycle;
        state.autoCycle = cached.autoCycle ? { ...cached.autoCycle } : null;
        urlChanged = true;
      }
      if (urlChanged) {
        window.history.replaceState(window.history.state, "", admissionContextUrl(window.location.href, state.context));
      }
      state.resolved = cached.data;
      renderAll("ready");
      const readableResolved = hasReadableAdmissionContext(cached.data) ? cached.data : null;
      dispatchAdmissionContextEvent(institutionId, state.context, readableResolved);
      if (revealSelection && readableResolved) selectionSummary?.scrollIntoView({ block: "start" });
      return;
    }

    const request = state.contextAbort = new AbortController();
    renderAll("loading");
    try {
      const data = await fetchAdmissionsContext(institutionId, state.context, request.signal);
      if (request !== state.contextAbort || !currentPage()) return;
      const onlyRoute = resolveAutoSingleRoute(state.context, data);
      if (onlyRoute) {
        state.context.application_route_id = onlyRoute.id;
        window.history.replaceState(window.history.state, "", admissionContextUrl(window.location.href, state.context));
        return refreshContext({ revealSelection, aliasKeys: [...aliasKeys, cacheKey] });
      }
      const onlyCycle = resolveAutoSingleCycle(state.context, data);
      if (onlyCycle) {
        state.context.intended_entry_cycle = onlyCycle;
        state.autoCycle = { cycle: onlyCycle, route: state.context.application_route_id, option: state.context.study_option_id };
        window.history.replaceState(window.history.state, "", admissionContextUrl(window.location.href, state.context));
        return refreshContext({ revealSelection, aliasKeys: [...aliasKeys, cacheKey] });
      }
      const entry = {
        data,
        resolvedRouteId: state.context.application_route_id,
        resolvedCycle: state.context.intended_entry_cycle,
        autoCycle: state.autoCycle ? { ...state.autoCycle } : null,
        ts: Date.now(),
      };
      for (const key of new Set([...aliasKeys, cacheKey])) {
        setCachedAdmissionsContext(key, entry);
      }
      state.resolved = data;
      renderAll("ready");
      const readableResolved = hasReadableAdmissionContext(data) ? data : null;
      dispatchAdmissionContextEvent(institutionId, state.context, readableResolved);
      if (revealSelection && readableResolved) selectionSummary?.scrollIntoView({ block: "start" });
    } catch (error) {
      if (request.signal.aborted || request !== state.contextAbort || !currentPage()) return;
      console.error(error);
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
      defaultRouteId: state.defaultRouteId,
      sharedRoutes: state.sharedRoutes,
      filterLevel: programsPanel.getState().filterLevel,
    });
    state.defaultRouteId = "";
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

function handleProgramsLoaded({ state, root, programsPanel, sharedRoutes, preparationEntries, renderControls, renderSections, refreshContext }) {
  const entryIds = () => [...state.sharedRoutes, ...state.preparationEntries].map((row) => row.id).join(",");
  const previousSharedIds = entryIds();
  state.sharedRoutes = sharedRoutes;
  state.preparationEntries = preparationEntries;
  if (applyDefaultSharedRoute(state)) {
    void refreshContext();
    return;
  }
  const { filterMajor, search } = programsPanel.getState();
  if (!state.resolved?.selected_option && (previousSharedIds !== entryIds() || (filterMajor && !search && !state.sharedRoutes.length))) {
    renderControls(root.dataset.state);
    if (root.dataset.state === "ready") renderSections("ready");
  }
}

function bindLifecycleAndInitialLoad({ institutionId, root, state, programsPanel, refreshContext, currentPage }) {
  const onProfile = () => {
    state.context = readAdmissionContext(new URL(window.location.href), loadProfileForApi(), institutionId);
    applyDefaultSharedRoute(state);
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

  const initialLoad = async () => {
    if (state.context.study_option_id || state.context.application_route_id) {
      await Promise.all([programsPanel.refreshPrograms(), refreshContext()]);
      return;
    }
    await programsPanel.refreshPrograms();
    if (!currentPage() || state.contextAbort || state.resolved) return;
    await refreshContext();
  };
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
      state, root: hosts.root, programsPanel, sharedRoutes, preparationEntries, renderControls, renderSections, refreshContext,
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
