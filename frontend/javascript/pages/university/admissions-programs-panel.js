import { API_BASE, initCustomSelect, loadProfileForApi, stabilizeNumericRanges } from "../../utils.js";
import { prefersReducedMotion } from "../../utils/runtime.js";
import { setHtml } from "../../utils/html.js";
import { loadStaticStudyOptions } from "../../utils/static-snapshot.js";
import { bindSearchFieldControls, isImeComposingEnter } from "../../utils/search-field.js";
import { getCurrentLanguage, tFormat } from "../../i18n.js";
import { translateProgramName } from "../../university-translations.js";
import { queryStaticStudyOptions } from "../universities/snapshot-filter.js";
import { admissionsProgramLabel } from "./admissions-render.js";
import {
  ADMISSION_LEVELS,
  buildMajorFilterOptions,
  normalizeProgramFilterLevel,
  normalizeProgramFilterMajor,
  programProfileSuggestions,
  resolveInitialProgramFilters,
  saveProgramFilters,
} from "./program-filters.js";
import { ADMISSIONS_TARGETS, admissionsRequest, buildPreviewContext } from "./admissions-context.js";
import {
  admissionsLabel,
  renderAdmissionsFailureHtml,
  renderAdmissionsLoadingHtml,
  renderSelectOptionsHtml,
} from "./admissions-controls-render.js";
import {
  renderProfileSuggestionsHtml,
  renderProgramListHtml,
  renderProgramPreviewBodyHtml,
  renderProgramSelectActionHtml,
  renderProgramsShellHtml,
  renderProgramToggleHtml,
  renderStudyInfoHtml,
  renderStudyOverviewHtml,
  renderStudySourcesHtml,
} from "./admissions-programs-render.js";

const PAGE_LIMIT = 8;

function animateStudyHeight(body, optionId, openProgramIds, from, to, close = false) {
  body.getAnimations().forEach((animation) => animation.cancel());
  if (prefersReducedMotion() || from === to) {
    if (close) body.hidden = true;
    return;
  }
  const duration = Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--motion-medium")) || 240;
  const animation = body.animate(
    [{ height: `${from}px`, opacity: close ? 1 : 0 }, { height: `${to}px`, opacity: close ? 0 : 1 }],
    { duration, easing: "ease-in-out" },
  );
  animation.onfinish = () => {
    if (close && !openProgramIds.has(optionId)) body.hidden = true;
  };
}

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

function updateBodyOpenState(body, open) {
  if (open) body.hidden = false;
  else if (!body.getAnimations().length) body.hidden = true;
  body.inert = !open;
  body.setAttribute("aria-hidden", String(!open));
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
    studySourcesOpenOptionId: browsing?.studySourcesOpenOptionId || "",
    openProgramIds: new Set(getContext().study_option_id ? [getContext().study_option_id] : []),
    previews: new Map(),
    previewSerial: 0,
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
  const studyDetails = programs.querySelector("#admissionsStudyDetails");
  const selectedProgramHost = programs.querySelector("#admissionsSelectedProgram");
  const pinnedSelectAction = selectedProgramHost.querySelector("[data-pinned-select-action]");
  const list = programs.querySelector("#admissionsProgramList");
  const previous = programs.querySelector("#admissionsPrevious");
  const next = programs.querySelector("#admissionsNext");
  const syncSelect = (select, value) => syncCustomSelectValue(select, value, (flag) => { state.suppressFilterChange = flag; });

  const clearSearchDebounce = () => {
    if (state.searchDebounceTimer !== null) {
      clearTimeout(state.searchDebounceTimer);
      state.searchDebounceTimer = null;
    }
  };

  const clearAllPreviews = () => {
    state.previews.forEach((entry) => {
      entry.abort?.abort();
      entry.body.remove();
    });
    state.previews.clear();
  };

  const findProgramCard = (id) => [...programs.querySelectorAll("[data-study-option]")]
    .find((button) => button.dataset.studyOption === id)?.closest(".program-card") || null;

  function renderStudyDetails(body, data, status, retry = onRetryContext) {
    const option = data?.selected_option;
    const optionId = String(option?.id || "");
    const studyInfo = body.querySelector("[data-study-info]");
    const sourceHost = body.querySelector("[data-study-sources]");
    const prevReferences = sourceHost.querySelector(".admissions-programs__references");
    const prevOptionId = body.dataset.renderedStudyOptionId || "";
    if (body === studyDetails && prevReferences && prevOptionId) {
      state.studySourcesOpenOptionId = prevReferences.open
        ? prevOptionId
        : (state.studySourcesOpenOptionId === prevOptionId ? "" : state.studySourcesOpenOptionId);
    }
    const keepSourcesOpen = Boolean(optionId && (
      (body === studyDetails && state.studySourcesOpenOptionId === optionId)
      || (prevReferences?.open && prevOptionId === optionId)
    ));
    if (optionId) body.dataset.renderedStudyOptionId = optionId;
    body.querySelector(".program-card__body-inner").insertBefore(studyInfo, sourceHost);
    const heading = body.querySelector("h3");
    if (heading) heading.textContent = stabilizeNumericRanges(option ? admissionsProgramLabel(option, { includeAward: true }).title : admissionsLabel("study_info"));
    const overview = body.querySelector("[data-study-overview]");
    setHtml(overview, renderStudyOverviewHtml(data, status));
    overview.querySelector("[data-admissions-retry]")?.addEventListener("click", retry);
    studyInfo.hidden = !setHtml(studyInfo, renderStudyInfoHtml(data, status, ADMISSIONS_TARGETS.admissionsStudyInfo)).trim();
    setHtml(sourceHost, renderStudySourcesHtml(data, status, !studyInfo.hidden));
    sourceHost.querySelector(".admissions-programs__references-body")?.append(studyInfo);
    const nextReferences = sourceHost.querySelector(".admissions-programs__references");
    if (nextReferences && optionId) {
      if (keepSourcesOpen) nextReferences.open = true;
      if (body === studyDetails) {
        nextReferences.addEventListener("toggle", () => {
          state.studySourcesOpenOptionId = nextReferences.open ? optionId : "";
        });
      }
    }
  }

  function ensurePreview(option) {
    let entry = state.previews.get(option.id);
    if (entry) return entry;
    const body = document.createElement("section");
    body.id = `admissionsPreview${++state.previewSerial}`;
    body.className = "admissions-study program-card__body";
    body.setAttribute("role", "region");
    body.setAttribute("aria-label", admissionsProgramLabel(option).title);
    body.hidden = true;
    setHtml(body, renderProgramPreviewBodyHtml());
    entry = { body, abort: null, data: null };
    state.previews.set(option.id, entry);
    renderStudyDetails(body, null, "loading");
    return entry;
  }

  async function previewStudyOption(option, entry) {
    entry.abort?.abort();
    const request = entry.abort = new AbortController();
    entry.body.setAttribute("aria-busy", "true");
    try {
      const previewContext = buildPreviewContext(getContext(), option);
      const response = await fetch(`${API_BASE}/universities/${encodeURIComponent(institutionId)}/admissions-context`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: request.signal,
        body: JSON.stringify(admissionsRequest({}, previewContext, institutionId)),
      });
      if (!response.ok) throw new Error(`Study preview HTTP ${response.status}`);
      const data = await response.json();
      if (request !== entry.abort || state.previews.get(option.id) !== entry || !state.openProgramIds.has(option.id) || !isCurrentPage()) return;
      const height = entry.body.getBoundingClientRect().height;
      entry.data = data;
      entry.abort = null;
      renderStudyDetails(entry.body, data, "ready");
      entry.body.removeAttribute("aria-busy");
      animateStudyHeight(entry.body, option.id, state.openProgramIds, height, entry.body.scrollHeight);
    } catch (error) {
      if (request.signal.aborted || request !== entry.abort || state.previews.get(option.id) !== entry || !state.openProgramIds.has(option.id) || !isCurrentPage()) return;
      console.warn(`Failed to preview study option "${option.id}":`, error);
      entry.abort = null;
      renderStudyDetails(entry.body, null, "error", () => void previewStudyOption(option, entry));
      entry.body.removeAttribute("aria-busy");
    }
  }

  function renderProgramSelection(status = getControlState()) {
    const selectedId = getContext().study_option_id;
    const option = getResolved()?.selected_option || state.items.find((row) => row.id === selectedId);
    const selectedButton = [...list.querySelectorAll("[data-study-option]")].find((button) => button.dataset.studyOption === selectedId);
    selectedProgramHost.hidden = !selectedId || Boolean(selectedButton);
    const heading = selectedProgramHost.querySelector("[data-selected-program-heading]");
    if (selectedProgramHost.hidden) {
      heading.replaceChildren();
      pinnedSelectAction.replaceChildren();
    } else {
      if (heading.querySelector("[data-study-option]")?.dataset.studyOption !== option?.id) {
        setHtml(heading, option ? renderProgramToggleHtml(option) : "");
      }
      setHtml(pinnedSelectAction, option ? renderProgramSelectActionHtml(option, selectedId) : "");
    }
    const selectedCard = findProgramCard(selectedId);
    if (selectedCard) {
      const parentList = selectedCard.parentElement;
      if (parentList?.classList.contains("program-list") && parentList.firstElementChild !== selectedCard) parentList.prepend(selectedCard);
      const selectedIndex = state.items.findIndex((row) => row.id === selectedId);
      if (selectedIndex > 0) state.items.unshift(state.items.splice(selectedIndex, 1)[0]);
      selectedCard.querySelector(".program-card__select-actions").before(studyDetails);
      const restrictionDisclosure = selectedButton?.closest(".admissions-programs__restricted");
      if (restrictionDisclosure) restrictionDisclosure.open = true;
    } else {
      selectedProgramHost.insertBefore(studyDetails, pinnedSelectAction);
    }
    const selectedOpen = Boolean(selectedCard && state.openProgramIds.has(selectedId));
    updateBodyOpenState(studyDetails, selectedOpen);
    for (const [id, entry] of state.previews) {
      if (id === selectedId) {
        entry.abort?.abort();
        entry.body.remove();
        state.previews.delete(id);
        continue;
      }
      const card = findProgramCard(id);
      if (!card) continue;
      card.querySelector(".program-card__select-actions").before(entry.body);
      updateBodyOpenState(entry.body, state.openProgramIds.has(id));
    }
    programs.querySelectorAll("[data-study-option]").forEach((button) => {
      const id = button.dataset.studyOption;
      const open = state.openProgramIds.has(id);
      button.setAttribute("aria-expanded", String(open));
      if (!open) button.removeAttribute("aria-controls");
      else button.setAttribute("aria-controls", id === selectedId ? studyDetails.id : state.previews.get(id)?.body.id || "");
      const card = button.closest(".program-card");
      card.classList.toggle("is-open", open);
      const action = card.querySelector(".program-card__select-actions");
      if (action && Boolean(action.querySelector("[data-selected-study-option]")) !== (id === selectedId)) {
        const cardOption = state.items.find((row) => row.id === id) || option;
        if (cardOption) setHtml(action, renderProgramSelectActionHtml(cardOption, selectedId));
      }
    });
    selectedProgramHost.classList.toggle("is-open", selectedOpen && selectedCard === selectedProgramHost);
    if (status === "loading") studyDetails.setAttribute("aria-busy", "true");
    else studyDetails.removeAttribute("aria-busy");
  }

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
      state.page = 1;
      state.openProgramIds.clear();
      clearAllPreviews();
      void refreshPrograms();
    });
  }

  async function refreshPrograms() {
    state.catalogAbort?.abort();
    const request = state.catalogAbort = new AbortController();
    studyDetails.getAnimations().forEach((animation) => animation.cancel());
    state.previews.forEach((entry) => entry.body.getAnimations().forEach((animation) => animation.cancel()));
    selectedProgramHost.insertBefore(studyDetails, pinnedSelectAction);
    selectedProgramHost.hidden = !getContext().study_option_id;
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
      const selectedIndex = state.items.findIndex((option) => option.id === selectedId);
      if (selectedIndex > 0) state.items.unshift(state.items.splice(selectedIndex, 1)[0]);
      for (const [id, entry] of state.previews) {
        if (state.items.some((option) => option.id === id)) continue;
        entry.abort?.abort();
        state.previews.delete(id);
        state.openProgramIds.delete(id);
      }
      setHtml(list, renderProgramListHtml(state.items, selectedId));
      renderProfileSuggestions();
      renderProgramSelection();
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
      if (changedOption) onSelectOption(option, { expand: state.openProgramIds.has(option.id) });
      onOpenAdmissionTab({ replace: changedOption });
      return;
    }
    const button = event.target.closest("[data-study-option]");
    if (!button) return;
    const option = state.items.find((row) => row.id === button.dataset.studyOption) || resolved?.selected_option;
    if (!option) return;
    const id = option.id;
    const existing = id === context.study_option_id ? studyDetails : state.previews.get(id)?.body;
    if (state.openProgramIds.has(id)) {
      state.openProgramIds.delete(id);
      const preview = state.previews.get(id);
      preview?.abort?.abort();
      if (preview) preview.abort = null;
      button.setAttribute("aria-expanded", "false");
      button.removeAttribute("aria-controls");
      button.closest(".program-card").classList.remove("is-open");
      existing.inert = true;
      existing.setAttribute("aria-hidden", "true");
      animateStudyHeight(existing, id, state.openProgramIds, existing.getBoundingClientRect().height, 0, true);
      return;
    }
    state.openProgramIds.add(id);
    const preview = id === context.study_option_id ? null : ensurePreview(option);
    const body = preview?.body || studyDetails;
    const wasHidden = body.hidden;
    if (!preview) renderStudyDetails(body, resolved, getControlState());
    else if (!preview.data && !preview.abort) {
      renderStudyDetails(body, null, "loading");
      void previewStudyOption(option, preview);
    }
    renderProgramSelection(id === context.study_option_id ? getControlState() : "ready");
    animateStudyHeight(body, id, state.openProgramIds, wasHidden ? 0 : body.getBoundingClientRect().height, body.scrollHeight);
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
    state.page = 1;
    state.openProgramIds.clear();
    clearAllPreviews();
    void refreshPrograms();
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
    renderSelectedStudyDetails: (data, status) => renderStudyDetails(studyDetails, data, status),
    renderProgramSelection,
    focusSearch: () => searchInput?.focus(),
    prepareSelectionTransition(option, { expand = true } = {}) {
      const previousId = getContext().study_option_id;
      const previousOption = getResolved()?.selected_option || state.items.find((row) => row.id === previousId);
      const keepPreviousOpen = previousId && previousId !== option.id && state.openProgramIds.has(previousId)
        && state.items.some((row) => row.id === previousId) && previousOption;
      const previousPreview = keepPreviousOpen ? ensurePreview(previousOption) : null;
      if (previousId && previousId !== option.id && !keepPreviousOpen) state.openProgramIds.delete(previousId);
      const selectedPreview = state.previews.get(option.id);
      selectedPreview?.abort?.abort();
      selectedPreview?.body.remove();
      state.previews.delete(option.id);
      studyDetails.getAnimations().forEach((animation) => animation.cancel());
      if (expand) state.openProgramIds.add(option.id);
      else state.openProgramIds.delete(option.id);
      return { previousOption, previousPreview };
    },
    loadPreview: (option, entry) => { if (entry) void previewStudyOption(option, entry); },
    resetForProfileReload(selectedOptionId) {
      clearAllPreviews();
      studyDetails.getAnimations().forEach((animation) => animation.cancel());
      state.openProgramIds.clear();
      if (selectedOptionId) state.openProgramIds.add(selectedOptionId);
    },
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
      state.previews.forEach((entry) => {
        entry.abort?.abort();
        entry.body.getAnimations?.().forEach((animation) => animation.cancel());
      });
      studyDetails.getAnimations?.().forEach((animation) => animation.cancel());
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
        studySourcesOpenOptionId: state.studySourcesOpenOptionId,
      };
    },
  };
}
