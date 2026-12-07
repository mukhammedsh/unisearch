import { API_BASE, initCustomSelect, loadProfileForApi } from "../../utils.js";
import { setHtml } from "../../utils/html.js";
import { loadStaticStudyOptions } from "../../utils/static-snapshot.js";
import { bindSearchFieldControls, isImeComposingEnter } from "../../utils/search-field.js";
import { getCurrentLanguage, tFormat } from "../../i18n.js";
import { translateProgramName } from "../../university-translations.js";
import { queryStaticStudyOptions } from "../universities/snapshot-filter.js";
import {
  ADMISSION_LEVELS,
  buildMajorFilterOptions,
  normalizeProgramFilterLevel,
  normalizeProgramFilterMajor,
  programProfileSuggestions,
  resolveInitialProgramFilters,
  saveProgramFilters,
} from "./program-filters.js";
import {
  admissionsLabel,
  renderAdmissionsFailureHtml,
  renderAdmissionsLoadingHtml,
  renderSelectOptionsHtml,
} from "./admissions-controls-render.js";
import {
  renderProfileSuggestionsHtml,
  renderProgramListHtml,
  renderProgramsShellHtml,
} from "./admissions-programs-render.js";
import { createStudyCards, moveToFront } from "./admissions-study-cards.js";

const PAGE_LIMIT = 8;

async function fetchStudyOptions({ institutionId, search, searchLanguage, filterMajor, filterLevel, page, signal }) {
  const staticPayload = await loadStaticStudyOptions(institutionId, { signal }).catch((err) => {
    if (err?.name === "AbortError") throw err;
    return null;
  });
  if (staticPayload) {
    return queryStaticStudyOptions(staticPayload, {
      search,
      major: filterMajor,
      study_level: filterLevel,
      page,
      limit: PAGE_LIMIT,
      translateTitle: translateProgramName,
    });
  }
  const query = new URLSearchParams({ search, page, limit: PAGE_LIMIT, lang: searchLanguage });
  if (filterMajor) query.set("major", filterMajor);
  if (filterLevel) query.set("study_level", filterLevel);
  const response = await fetch(`${API_BASE}/universities/${encodeURIComponent(institutionId)}/study-options?${query}`, { signal });
  if (!response.ok) throw new Error(`Study options HTTP ${response.status}`);
  return response.json();
}

function syncCustomSelectValue(select, value, setSuppress) {
  if (!select) return;
  setSuppress(true);
  select.value = value;
  select.dispatchEvent(new Event("change", { bubbles: false }));
  setSuppress(false);
}

/**
 * Mounts and manages the Programs tab: search/filter toolbar, expandable program cards,
 * inline study-option previews, pinned selected program card, and pagination.
 * @param {{
 *   institutionId: string,
 *   programs: HTMLElement,
 *   browsing: object|null,
 *   getContext: () => object,
 *   getResolved: () => object|null,
 *   getControlState: () => string|undefined,
 *   onSelectOption: (option: object, options: { expand: boolean }) => void,
 *   onProgramsLoaded: (payload: { sharedRoutes: Array<object>, preparationEntries: Array<object> }) => void,
 *   onOpenAdmissionTab: (options: { replace: boolean }) => void,
 *   onRetryContext: () => void,
 *   isCurrentPage: () => boolean,
 * }} config
 */
export function mountAdmissionsProgramsPanel({
  institutionId,
  programs,
  browsing,
  getContext,
  getResolved,
  getControlState,
  onSelectOption,
  onProgramsLoaded,
  onOpenAdmissionTab,
  onRetryContext,
  isCurrentPage,
}) {
  const initialFilters = resolveInitialProgramFilters({ institutionId, profile: loadProfileForApi(), browsing });
  const state = {
    filterMajor: initialFilters.major,
    majorFromProfile: initialFilters.majorFromProfile,
    filterLevel: initialFilters.level,
    levelFromProfile: initialFilters.levelFromProfile,
    search: browsing?.search || "",
    searchLanguage: browsing?.language || getCurrentLanguage(),
    page: browsing?.page || 1,
    total: 0,
    items: [],
    catalogAbort: null,
    searchDebounceTimer: null,
    suppressFilterChange: false,
  };

  const majorOptions = () => buildMajorFilterOptions(state.filterMajor, admissionsLabel("all_majors"), translateProgramName);
  programs.classList.add("admissions-programs");
  setHtml(programs, renderProgramsShellHtml({
    search: state.search,
    filterMajor: state.filterMajor,
    filterLevel: state.filterLevel,
    majorOptions: majorOptions(),
    levels: ADMISSION_LEVELS,
  }));

  const disposeMajorSelect = initCustomSelect("admissionsMajor");
  const disposeProgramSelect = initCustomSelect("admissionsStudyLevel");
  const majorSelect = programs.querySelector("#admissionsMajor");
  const levelSelect = programs.querySelector("#admissionsStudyLevel");
  const searchInput = programs.querySelector("#admissionsSearch");
  const list = programs.querySelector("#admissionsProgramList");
  const previous = programs.querySelector("#admissionsPrevious");
  const next = programs.querySelector("#admissionsNext");
  const syncSelect = (select, value) => syncCustomSelectValue(select, value, (flag) => { state.suppressFilterChange = flag; });
  const cards = createStudyCards({
    institutionId,
    programs,
    items: () => state.items,
    sourcesOpenOptionId: browsing?.studySourcesOpenOptionId || "",
    getContext,
    getResolved,
    getControlState,
    onRetryContext,
    isCurrentPage,
  });

  const clearSearchDebounce = () => {
    if (state.searchDebounceTimer !== null) {
      clearTimeout(state.searchDebounceTimer);
      state.searchDebounceTimer = null;
    }
  };

  // A changed query starts again from the first page with every card closed.
  const restartResults = () => {
    state.page = 1;
    cards.closeAll();
    void refreshPrograms();
  };

  function renderProfileSuggestions() {
    const host = programs.querySelector("#admissionsProfileSuggestions");
    host.hidden = !setHtml(host, renderProfileSuggestionsHtml({
      search: state.search,
      filterLevel: state.filterLevel,
      filterMajor: state.filterMajor,
    }));
    host.querySelector("[data-show-all-programs]")?.addEventListener("click", () => {
      clearSearchDebounce();
      state.search = "";
      state.filterMajor = "";
      state.filterLevel = "";
      state.majorFromProfile = false;
      state.levelFromProfile = false;
      saveProgramFilters(institutionId, { major: "", level: "" });
      searchInput.value = "";
      searchControls.sync();
      syncSelect(majorSelect, "");
      syncSelect(levelSelect, "");
      restartResults();
    });
  }

  async function refreshPrograms() {
    state.catalogAbort?.abort();
    const request = state.catalogAbort = new AbortController();
    cards.detachFromList();
    setHtml(list, renderAdmissionsLoadingHtml());
    list.setAttribute("aria-busy", "true");
    previous.disabled = next.disabled = true;
    try {
      const data = await fetchStudyOptions({
        institutionId,
        search: state.search,
        searchLanguage: state.searchLanguage,
        filterMajor: state.filterMajor,
        filterLevel: state.filterLevel,
        page: state.page,
        signal: request.signal,
      });
      if (request !== state.catalogAbort || !isCurrentPage()) return;
      state.items = data.items;
      state.total = data.total;
      onProgramsLoaded({
        sharedRoutes: data.shared_routes || [],
        preparationEntries: data.preparation_entries || [],
      });
      const selectedId = getContext().study_option_id;
      moveToFront(state.items, selectedId);
      cards.forgetUnlisted(state.items);
      setHtml(list, renderProgramListHtml(state.items, selectedId));
      renderProfileSuggestions();
      cards.renderSelection();
      programs.querySelector("#admissionsProgramCount").textContent = tFormat("university.admissions.catalog.results", {
        from: state.total ? (state.page - 1) * PAGE_LIMIT + 1 : 0,
        to: Math.min(state.page * PAGE_LIMIT, state.total),
        total: state.total,
      });
      previous.disabled = state.page === 1;
      next.disabled = state.page * PAGE_LIMIT >= state.total;
    } catch (error) {
      if (request.signal.aborted || request !== state.catalogAbort || !isCurrentPage()) return;
      console.warn("Failed to load study options for %s:", institutionId, error);
      setHtml(list, renderAdmissionsFailureHtml("programs"));
      list.querySelector("button").onclick = refreshPrograms;
      programs.querySelector("#admissionsProgramCount").textContent = "";
    } finally {
      if (request === state.catalogAbort && isCurrentPage()) list.removeAttribute("aria-busy");
    }
  }

  const onProgramClick = (event) => {
    const context = getContext();
    const resolved = getResolved();
    const selectButton = event.target.closest("[data-select-study-option]");
    if (selectButton) {
      const targetId = selectButton.dataset.selectStudyOption;
      const option = state.items.find((row) => row.id === targetId)
        || (resolved?.selected_option?.id === targetId ? resolved.selected_option : null);
      if (!option) return;
      const changedOption = option.id !== context.study_option_id;
      if (changedOption) onSelectOption(option, { expand: cards.isOpen(option.id) });
      onOpenAdmissionTab({ replace: changedOption });
      return;
    }
    const button = event.target.closest("[data-study-option]");
    if (!button) return;
    const option = state.items.find((row) => row.id === button.dataset.studyOption) || resolved?.selected_option;
    if (option) cards.toggle(button, option);
  };

  programs.addEventListener("click", onProgramClick);
  const searchForm = programs.querySelector("#admissionsSearchForm");
  searchForm.onsubmit = (event) => {
    event.preventDefault();
    clearSearchDebounce();
    const nextSearch = searchInput.value.trim();
    if (nextSearch !== state.search) state.searchLanguage = getCurrentLanguage();
    state.search = nextSearch;
    const nextMajor = normalizeProgramFilterMajor(majorSelect.value);
    const nextLevel = normalizeProgramFilterLevel(levelSelect.value);
    const savedPatch = {};
    if (nextMajor !== state.filterMajor) {
      state.filterMajor = nextMajor;
      state.majorFromProfile = false;
      savedPatch.major = state.filterMajor;
    }
    if (nextLevel !== state.filterLevel) {
      state.filterLevel = nextLevel;
      state.levelFromProfile = false;
      savedPatch.level = state.filterLevel;
    }
    if (Object.keys(savedPatch).length) saveProgramFilters(institutionId, savedPatch);
    restartResults();
  };
  const submitOnFilterChange = () => {
    if (!state.suppressFilterChange) searchForm.requestSubmit();
  };
  majorSelect.addEventListener("change", submitOnFilterChange);
  levelSelect.addEventListener("change", submitOnFilterChange);
  const searchControls = bindSearchFieldControls({
    input: searchInput,
    clearBtn: programs.querySelector("#admissionsSearchForm .ui-search__clear"),
    onClear: () => {
      clearSearchDebounce();
      searchForm.requestSubmit();
    },
  });
  searchInput.addEventListener("input", () => {
    clearSearchDebounce();
    state.searchDebounceTimer = setTimeout(() => {
      state.searchDebounceTimer = null;
      if (isCurrentPage() && searchInput.value.trim() !== state.search) searchForm.requestSubmit();
    }, 250);
  });
  // Results follow typing; Enter only skips the debounce and never relies on implicit form submission.
  searchInput.addEventListener("keydown", (event) => {
    if (event.key !== "Enter" || isImeComposingEnter(event)) return;
    event.preventDefault();
    searchForm.requestSubmit();
  });
  searchInput.addEventListener("search", (event) => {
    searchControls.sync();
    if (!event.target.value) searchForm.requestSubmit();
  });
  previous.onclick = () => { state.page -= 1; void refreshPrograms(); };
  next.onclick = () => { state.page += 1; void refreshPrograms(); };

  return {
    getElement: () => programs,
    getState: () => ({ items: state.items, filterMajor: state.filterMajor, search: state.search, filterLevel: state.filterLevel }),
    refreshPrograms,
    renderSelectedStudyDetails: cards.renderSelectedDetails,
    renderProgramSelection: cards.renderSelection,
    focusSearch: () => searchInput?.focus(),
    prepareSelectionTransition: cards.prepareSelectionTransition,
    loadPreview: cards.loadPreview,
    resetForProfileReload: cards.reset,
    syncProfileFilters(profile) {
      const hints = programProfileSuggestions(profile);
      let filtersChanged = false;
      if (state.majorFromProfile && hints.major !== state.filterMajor) {
        state.filterMajor = hints.major;
        setHtml(majorSelect, renderSelectOptionsHtml(majorOptions(), state.filterMajor));
        syncSelect(majorSelect, state.filterMajor);
        filtersChanged = true;
      }
      if (state.levelFromProfile && hints.level !== state.filterLevel) {
        state.filterLevel = hints.level;
        syncSelect(levelSelect, state.filterLevel);
        filtersChanged = true;
      }
      if (filtersChanged) {
        state.page = 1;
        void refreshPrograms();
      }
      return filtersChanged;
    },
    dispose() {
      clearSearchDebounce();
      state.catalogAbort?.abort();
      cards.dispose();
      disposeMajorSelect();
      disposeProgramSelect();
      programs.removeEventListener("click", onProgramClick);
      return {
        search: state.search,
        language: state.searchLanguage,
        major: state.filterMajor,
        level: state.filterLevel,
        majorFromProfile: state.majorFromProfile,
        levelFromProfile: state.levelFromProfile,
        page: state.page,
        studySourcesOpenOptionId: cards.sourcesOpenOptionId(),
      };
    },
  };
}
