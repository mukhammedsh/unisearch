/* frontend/javascript/pages/universities/catalog-view-state.js */

import { loadProfile, motionPress } from "../../utils.js";
import { updateInPageHistoryState } from "../../utils/runtime.js";
import { hideGlobalSearchSuggestions } from "../../components/navbar-search.js";
import { rememberCoverSource } from "../../components/cover-transition.js";
import { rememberUniversitySeed } from "../university/seed-preview.js";
import { t } from "../../i18n.js";
import { navigateToAppRoute, routeCompare, routeUniversities } from "../../routes.js";
import { shouldConsumeCardTooltipClick } from "../../tooltip.js";
import {
  MAX_COMPARE_UNIVERSITIES,
  consumeUniversitiesTourOpenRequest,
  hasSeenUniversitiesTour,
  rememberRecentUniversity,
  shouldOpenUniversitiesInNewTab,
} from "../shared/cache.js";
import { bindSavedViewSwitch } from "./saved-view.js";
import { showUniversitiesTour } from "./tour-modals.js";
import { bindUnifitPreferencesTip } from "./unifit-preferences-tip.js";
import {
    buildCatalogAiSortPayload,
    buildCatalogParams,
    buildSectionUrlParams,
    hasProfileForRanking,
    parseCompareIds,
} from "./query-state.js";

/**
 * Determine if legacy compare query params on the catalog URL should redirect to the compare route.
 * @param {URLSearchParams} pageParams
 * @returns {string | null}
 */
export function resolveCompareRedirectUrl(pageParams) {
    const redirectCompareIds = parseCompareIds(pageParams.get("ids"));
    const initialCompareParam = String(pageParams.get("compare") || "").trim().toLowerCase();
    if (redirectCompareIds.length !== MAX_COMPARE_UNIVERSITIES || !["configure", "results"].includes(initialCompareParam)) {
        return null;
    }
    const choices = String(pageParams.get("choices") || "").split(",").filter(Boolean);
    const stage = (initialCompareParam === "configure" || choices.length === 0) ? "configure" : "results";
    return routeCompare(redirectCompareIds, choices, stage === "configure" ? { stage: "configure" } : "");
}

/**
 * Determine whether the active sort mode should switch between `name_asc` and `relevance`
 * when a search query is entered or cleared.
 * @param {{ prevQuery: string, nextQuery: string, currentSort: string }} input
 * @returns {{ sort: string, syncRelevance: boolean }}
 */
export function resolveSortAfterSearchChange({ prevQuery, nextQuery, currentSort }) {
    const hadQuery = Boolean(prevQuery);
    const hasQuery = Boolean(nextQuery);
    if (!hadQuery && hasQuery) {
        return {
            sort: currentSort === "name_asc" ? "relevance" : currentSort,
            syncRelevance: true,
        };
    }
    if (hadQuery && !hasQuery) {
        return {
            sort: currentSort === "relevance" ? "name_asc" : currentSort,
            syncRelevance: true,
        };
    }
    return { sort: currentSort, syncRelevance: false };
}

/**
 * Decide whether the catalog onboarding tour should auto-open after initial results settle.
 * @param {{
 *   tourOpenRequested: boolean,
 *   firstVisitTourPending: boolean,
 *   hasSeenTour: boolean,
 *   isCompareMode: boolean,
 *   state: Record<string, any>,
 *   hasProfile: boolean,
 * }} input
 * @returns {boolean}
 */
export function shouldOpenFirstVisitTour({
    tourOpenRequested,
    firstVisitTourPending,
    hasSeenTour,
    isCompareMode,
    state,
    hasProfile,
}) {
    if (!tourOpenRequested && !firstVisitTourPending) return false;
    if (tourOpenRequested) return true;
    return !hasSeenTour
        && !isCompareMode
        && !state.q
        && !state.country
        && !state.region
        && !state.city
        && !state.study_level
        && !state.only_saved
        && !state.only_reviewed
        && !hasProfile;
}

/**
 * Coordinate view-mode controls (list/map/saved), search bar, URL sync, card click routing,
 * initial scroll restoration, and first-visit tour scheduling.
 * @param {{
 *   el: Record<string, any>,
 *   state: Record<string, any>,
 *   catalogQuery: ReturnType<import("./catalog-query.js").createCatalogQuery>,
 *   getCurrentCurrency: () => string,
 *   getCurrentLimits: () => { min: number, max: number, step: number },
 *   getFocusUniId: () => string,
 *   isCurrentCatalog: () => boolean,
 *   getCompareController: () => any,
 *   getFilterControls: () => any,
 *   getLayoutSync: () => any,
 *   getUnifitBanner: () => any,
 *   switchView: (mode: string, save?: boolean, options?: Record<string, any>) => Promise<void>,
 *   fetchAndRender: (options?: Record<string, any>) => Promise<void>,
 *   logTranslationDebug?: ((label: string, payload?: Record<string, unknown>) => void) | null,
 * }} options
 */
export function createCatalogViewState({
    el,
    state,
    catalogQuery,
    getCurrentCurrency,
    getCurrentLimits,
    getFocusUniId,
    isCurrentCatalog,
    getCompareController,
    getFilterControls,
    getLayoutSync,
    getUnifitBanner,
    switchView,
    fetchAndRender,
    logTranslationDebug = null,
}) {
    let viewModesReady = false;
    let hasRestoredInitialScroll = false;
    let tourOpenRequested = consumeUniversitiesTourOpenRequest();
    let firstVisitTourPending = !hasSeenUniversitiesTour();
    let searchBlurTimer = 0;
    let tourTimer = 0;
    let listenersController = null;

    const hideSearchSuggestions = () => hideGlobalSearchSuggestions();

    const syncViewModeControls = () => {
        const isMap = state.viewMode === "map";
        if (el.btnList) {
            el.btnList.disabled = !viewModesReady;
            el.btnList.classList.toggle("active", !isMap);
            el.btnList.setAttribute("aria-pressed", !isMap ? "true" : "false");
        }
        if (el.btnMap) {
            el.btnMap.disabled = !viewModesReady;
            el.btnMap.classList.toggle("active", isMap);
            el.btnMap.setAttribute("aria-pressed", isMap ? "true" : "false");
        }
    };

    const syncSavedFilterButtons = () => {
        const mode = state.only_saved ? "favorites" : "all";
        el.savedFilterButtons.forEach((btn) => {
            const active = String(btn.getAttribute("data-saved-filter") || "") === mode;
            btn.setAttribute("aria-pressed", active ? "true" : "false");
        });
    };

    const syncSearchClearButton = () => {
        if (!el.searchClearBtn) return;
        const hasText = Boolean(String(el.qInput?.value || "").trim().length);
        el.searchClearBtn.hidden = !hasText;
    };

    const syncHeaderSearchContext = () => {
        const search = document.getElementById("universitySearch");
        if (!search || !el.qInput) return;
        search.hidden = false;
        const placeholderKey = "universities.search_placeholder";
        const placeholderFallback = "Search university...";
        el.qInput.placeholder = t(placeholderKey, placeholderFallback);
        el.qInput.setAttribute("data-i18n-placeholder", placeholderKey);
        el.qInput.setAttribute("aria-label", t(placeholderKey, placeholderFallback));
        el.qInput.setAttribute("data-i18n-aria-label", placeholderKey);
    };

    const queryOptions = () => ({
        minSlider: el.minSlider,
        maxSlider: el.maxSlider,
        currentCurrency: getCurrentCurrency(),
        currentLimits: getCurrentLimits(),
    });

    const buildParams = (forApi = false) => buildCatalogParams(state, {
        ...queryOptions(),
        forApi,
        focusUniId: getFocusUniId(),
    });

    const sectionUrlParams = () => buildSectionUrlParams(state, {
        ...queryOptions(),
        focusUniId: getFocusUniId(),
    });

    const buildAiSortPayload = (debugLogger = logTranslationDebug) => buildCatalogAiSortPayload(state, {
        ...queryOptions(),
        logTranslationDebug: debugLogger,
    });

    const setSectionUrl = (replace = true) => {
        if (!isCurrentCatalog()) return;
        const url = new URL(window.location.href);
        url.search = sectionUrlParams().toString();
        updateInPageHistoryState(url, { replace });
    };

    const syncSectionVisibility = async ({
        shouldFetch = false,
        updateUrl = true,
        replaceUrl = true,
        fetchOptions = {},
    } = {}) => {
        const compareController = getCompareController();
        if (el.workspaceLayout) el.workspaceLayout.hidden = false;
        if (el.catalogPane) el.catalogPane.hidden = false;
        document.body.classList.toggle("universities-compare-mode", compareController.isCompareSelectionMode());
        if (el.viewToggles) el.viewToggles.hidden = false;
        if (el.total) {
            el.total.textContent = String(state.lastCatalogTotal ?? el.total.textContent ?? "0");
        }
        syncHeaderSearchContext();
        compareController.syncCompareModeControls();
        compareController.renderCompareTray();
        getUnifitBanner().update();
        if (updateUrl) setSectionUrl(replaceUrl);

        await switchView(state.viewMode || "list", false);
        if (shouldFetch) await fetchAndRender(fetchOptions);
    };

    const restoreInitialScrollOnce = () => {
        if (hasRestoredInitialScroll) return;
        hasRestoredInitialScroll = true;
        getLayoutSync().restoreScrollPosition();
    };

    const maybeScheduleFirstVisitTour = () => {
        if (!tourOpenRequested && !firstVisitTourPending) return;
        const shouldOpen = shouldOpenFirstVisitTour({
            tourOpenRequested,
            firstVisitTourPending,
            hasSeenTour: hasSeenUniversitiesTour(),
            isCompareMode: getCompareController().isCompareSelectionMode(),
            state,
            hasProfile: hasProfileForRanking(loadProfile()),
        });
        tourOpenRequested = false;
        firstVisitTourPending = false;
        if (shouldOpen) {
            tourTimer = window.setTimeout(() => {
                tourTimer = 0;
                if (isCurrentCatalog()) void showUniversitiesTour();
            }, 80);
        }
    };

    const handleListClick = (event) => {
        const target = event.target instanceof Element ? event.target : null;
        if (!target) return;
        if (target.closest(".uni-status-overflow, .ui-tooltip-bubble")) return;
        if (target.closest(".ui-tooltip-trigger, .ui-tooltip-wrap") && shouldConsumeCardTooltipClick(event)) return;

        const compareController = getCompareController();
        const detailLink = target.closest(".uni-card-link-overlay");
        if (detailLink) {
            const card = detailLink.closest("[data-uni-id]");
            const uniId = card?.getAttribute("data-uni-id");
            if (compareController.isCompareSelectionMode()) {
                event.preventDefault();
                event.stopPropagation();
                compareController.toggleCompareUniversity(uniId);
                return;
            }
            rememberRecentUniversity(uniId);
            if (shouldOpenUniversitiesInNewTab()) {
                event.preventDefault();
                compareController.openUniversityDetail(uniId);
            } else {
                rememberUniversitySeed(compareController.getRenderedUniversityById?.(uniId), detailLink.href);
            }
            return;
        }
        const actionBtn = target.closest("[data-card-action]");
        if (actionBtn) {
            event.preventDefault();
            event.stopPropagation();
            compareController.handleCardAction(actionBtn, { compensateLayoutShift: true });
            return;
        }
        const card = target.closest("[data-uni-id]");
        if (!card || target.tagName === "A") return;
        const uniId = card.getAttribute("data-uni-id");
        if (compareController.isCompareSelectionMode()) {
            event.preventDefault();
            event.stopPropagation();
            compareController.toggleCompareUniversity(uniId);
            return;
        }
        rememberRecentUniversity(uniId);
        const overlayLink = card.querySelector("a.uni-card-link-overlay");
        if (event.metaKey || event.ctrlKey) {
            if (overlayLink instanceof HTMLAnchorElement && overlayLink.href) {
                window.open(overlayLink.href, "_blank", "noopener,noreferrer");
            }
            return;
        }
        if (!shouldOpenUniversitiesInNewTab() && overlayLink instanceof HTMLAnchorElement) {
            rememberCoverSource(overlayLink);
        }
        compareController.openUniversityDetail(uniId);
    };

    const handleStateActionClick = (event) => {
        const target = event.target instanceof Element ? event.target : null;
        const filterControls = getFilterControls();
        const clearPriceBtn = target?.closest('[data-action="clear-price-filter"]');
        if (clearPriceBtn) {
            motionPress(clearPriceBtn);
            filterControls.handleClearPriceFilter();
            return;
        }
        if (target?.closest('[data-action="open-catalog"]')) {
            navigateToAppRoute(routeUniversities());
            return;
        }
        const btn = target?.closest('[data-action="reset-filters"]');
        if (!btn) return;
        motionPress(btn);
        filterControls.handleResetAllFilters({ keepSaved: btn.hasAttribute("data-keep-saved") });
    };

    const dispose = () => {
        if (searchBlurTimer) {
            clearTimeout(searchBlurTimer);
            searchBlurTimer = 0;
        }
        if (tourTimer) {
            clearTimeout(tourTimer);
            tourTimer = 0;
        }
        listenersController?.abort();
        listenersController = null;
    };

    const bindInteractionEvents = () => {
        dispose();
        listenersController = new AbortController();
        const { signal } = listenersController;
        const opts = { signal };
        const commit = catalogQuery.commitFilterChange;
        const onPreferencesSortChange = bindUnifitPreferencesTip(el.unifitPreferences, signal);

        el.qInput?.addEventListener("input", () => {
            if (!isCurrentCatalog()) return;
            const prevQuery = state.q;
            state.q = el.qInput.value.trim();
            syncSearchClearButton();
            hideSearchSuggestions();
            const next = resolveSortAfterSearchChange({ prevQuery, nextQuery: state.q, currentSort: state.sort });
            state.sort = next.sort;
            if (next.syncRelevance) getFilterControls().syncRelevanceSortOption();
            if (state.activeTab !== "catalog" && !getCompareController().isCompareSelectionMode()) return;
            commit();
        }, opts);

        el.qInput?.addEventListener("blur", () => {
            if (searchBlurTimer) clearTimeout(searchBlurTimer);
            searchBlurTimer = window.setTimeout(() => {
                searchBlurTimer = 0;
                if (isCurrentCatalog()) hideSearchSuggestions();
            }, 160);
        }, opts);

        el.searchClearBtn?.addEventListener("click", () => {
            if (!isCurrentCatalog() || !el.qInput) return;
            el.qInput.value = "";
            state.q = "";
            syncSearchClearButton();
            hideSearchSuggestions();
            el.qInput.focus();
            if (state.sort === "relevance") state.sort = "name_asc";
            getFilterControls().syncRelevanceSortOption();
            if (state.activeTab !== "catalog" && !getCompareController().isCompareSelectionMode()) return;
            commit();
        }, opts);

        bindSavedViewSwitch(el.savedFilterButtons, state, opts);

        el.sortSelect?.addEventListener("change", () => {
            const nextSort = el.sortSelect.value;
            el.sortSelect.value = nextSort;
            state.sort = nextSort;
            const filterControls = getFilterControls();
            filterControls.updateSliderVisibility();
            filterControls.updateMobileFilterUi();
            onPreferencesSortChange(nextSort === "uni_ai");
            commit();
        }, opts);

        el.state?.addEventListener("click", handleStateActionClick, opts);
        el.list?.addEventListener("click", handleListClick, opts);
        el.btnList?.addEventListener("click", () => {
            switchView("list", true, { animate: true }).catch((err) => console.error(err));
        }, opts);
        el.btnMap?.addEventListener("click", () => {
            switchView("map", true, { animate: true }).catch((err) => console.error(err));
        }, opts);
        window.addEventListener("unisearch:open-tour", () => {
            if (isCurrentCatalog()) void showUniversitiesTour();
        }, opts);
    };

    return {
        setViewModesReady: (ready) => { viewModesReady = ready; },
        syncViewModeControls,
        syncSavedFilterButtons,
        syncSearchClearButton,
        hideSearchSuggestions,
        buildParams,
        sectionUrlParams,
        setSectionUrl,
        buildAiSortPayload,
        syncSectionVisibility,
        restoreInitialScrollOnce,
        maybeScheduleFirstVisitTour,
        bindInteractionEvents,
        dispose,
    };
}
