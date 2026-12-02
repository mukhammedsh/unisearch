/* frontend/javascript/pages/universities.js */

import {
    CITY_OPTIONS_BY_COUNTRY,
    debounce,
    loadFilters,
    saveFilters,
    setupSlidingIndicator,
} from "../utils.js";
import {
    getFilterLimits,
    getPreferredCurrency,
    loadRates,
} from "../currency.js";
import { isUniversitiesListPath, navigateToAppRoute } from "../routes.js";
import {
    evictParkedCatalog,
    registerCatalogLifecycle,
    unregisterCatalogLifecycle,
} from "../components/catalog-keep-alive.js";
import { getCachedUniversityDetailSync } from "./shared/cache.js";
import { applySavedViewLabels } from "./universities/saved-view.js";
import { disposeUniversitiesTour } from "./universities/tour-modals.js";
import {
    abortUniversitiesApiRequests,
    createUniversitiesApiState,
    initTranslationDebugLogger,
} from "./universities/api-client.js";
import {
    renderUniversityCard,
    reviewedCardIndicators,
} from "./universities/card-renderer.js";
import { createRecentlyViewedController } from "./universities/recently-viewed.js";
import { createUniversitiesMapController } from "./universities/map-controller.js";
import {
    applyUrlParamsToState,
    createInitialCatalogState,
    readPageParams,
    reconcileFiltersForFocusedUniversity,
} from "./universities/query-state.js";
import { createLayoutSyncController } from "./universities/layout-sync.js";
import { createUnifitBannerController } from "./universities/unifit-banner.js";
import { createCompareController } from "./universities/compare-controller.js";
import { createFilterControls } from "./universities/filter-controls.js";
import { mountQuickFilters } from "./universities/quick-filters.js";
import {
    collectUniversitiesElements,
    createCatalogListView,
} from "./universities/catalog-list-view.js";
import {
    createCatalogViewState,
    resolveCompareRedirectUrl,
} from "./universities/catalog-view-state.js";
import { createCatalogDataFlow } from "./universities/catalog-data-flow.js";

export { reviewedCardIndicators };
export { universityCardPriceInfo, renderUniversityCardCosts, buildRankSourceTooltip } from "./universities/card-tooltips.js";

const CACHE_TTL_MS = 30000;

let activeSessionCleanup = null;
let activeLifecycleHooks = null;
let __universitiesWindowBindings = [];
let __universitiesApiState = null;

function bindWindowListener(eventName, handler) {
    window.addEventListener(eventName, handler);
    __universitiesWindowBindings.push([eventName, handler]);
}

export function disposeUniversitiesPage() {
    unregisterCatalogLifecycle(activeLifecycleHooks);
    activeLifecycleHooks = null;
    disposeUniversitiesTour();
    activeSessionCleanup?.();
    activeSessionCleanup = null;
    abortUniversitiesApiRequests(__universitiesApiState);
    __universitiesApiState = null;
    for (const [eventName, handler] of __universitiesWindowBindings) {
        window.removeEventListener(eventName, handler);
    }
    __universitiesWindowBindings = [];
}

export function initUniversitiesPage() {
    let currentCurrency = getPreferredCurrency();
    let currentLimits = getFilterLimits(currentCurrency);

    evictParkedCatalog();
    const el = collectUniversitiesElements();
    const logTranslationDebug = initTranslationDebugLogger();

    if (!el.list) return;
    const hydratedFromSnapshot = el.list.dataset.hydratedFromSnapshot === "1";
    delete el.list.dataset.hydratedFromSnapshot;
    disposeUniversitiesPage();

    const pageParams = readPageParams();
    const redirectUrl = resolveCompareRedirectUrl(pageParams);
    if (redirectUrl) {
        navigateToAppRoute(redirectUrl, { replace: true });
        return;
    }

    let catalogDisposed = false;
    let catalogPaused = false;
    const isCurrentCatalog = () => !catalogDisposed && !catalogPaused && el.list.isConnected && isUniversitiesListPath(window.location.pathname);

    setupSlidingIndicator(".u-saved-filter", ".ui-tabs__tab");

    const { state, defaultSortMode, initialCompareIds } = createInitialCatalogState({
        pageParams,
        savedState: loadFilters(),
        currentCurrency,
        currentLimits,
    });
    if (state.saved_view) applySavedViewLabels();

    let focusUniId = "";
    let focusUniDone = false;
    let focusUniReconciled = false;
    let focusUniDetail = null;
    const clearFocusUni = () => {
        focusUniId = "";
        focusUniDone = false;
    };
    const apiState = createUniversitiesApiState({ cacheTtlMs: CACHE_TTL_MS, useSessionCache: true });
    __universitiesApiState = apiState;

    const listView = createCatalogListView({
        el,
        state,
        hydratedFromSnapshot,
        getCurrentCurrency: () => currentCurrency,
        getCurrentLimits: () => currentLimits,
    });

    let mapController = null;
    let compareController = null;
    let filterControls = null;
    let quickFilters = null;
    let dataFlow = null;

    const layoutSync = createLayoutSyncController({
        el,
        state,
        onResize: () => {
            filterControls.closeMobileIfDesktop();
            // Map stage height follows the viewport, so tell Leaflet to re-fit tiles.
            mapController.scheduleInvalidateSize(150);
        },
    });
    const unifitBanner = createUnifitBannerController({ el, state });

    const scheduleRefetch = debounce(() => {
        if (!isCurrentCatalog()) return;
        state.page = 1;
        layoutSync.clearSavedScrollPosition();
        filterControls.updateMobileFilterUi();
        saveFilters(state);
        dataFlow.fetchAndRender();
    }, 250);

    const refetch = (...args) => {
        if (filterControls.isMobileEditing()) return;
        clearFocusUni();
        saveFilters(state);
        scheduleRefetch(...args);
    };

    const viewState = createCatalogViewState({
        el,
        state,
        getCurrentCurrency: () => currentCurrency,
        getCurrentLimits: () => currentLimits,
        getFocusUniId: () => focusUniId,
        isCurrentCatalog,
        getCompareController: () => compareController,
        getFilterControls: () => filterControls,
        getLayoutSync: () => layoutSync,
        getUnifitBanner: () => unifitBanner,
        switchView: (...args) => mapController.switchView(...args),
        refetch,
        fetchAndRender: (options) => dataFlow.fetchAndRender(options),
    });
    viewState.syncViewModeControls();

    let recentController = null;
    const renderRecentlyViewedBar = (options) => recentController.render(options);

    compareController = createCompareController({
        el,
        state,
        initialCompareIds,
        getLastRenderedItems: () => dataFlow.getLastRenderedItems(),
        onRenderRecentlyViewed: () => renderRecentlyViewedBar(),
        onHideSearchSuggestions: viewState.hideSearchSuggestions,
        onRefetch: () => refetch(),
        onSyncSectionVisibility: (options) => viewState.syncSectionVisibility(options),
    });

    recentController = createRecentlyViewedController({
        container: el.recentlyViewedBar,
        getUniversityDisplayNameById: compareController.getUniversityDisplayNameById,
        universityLinkAttrs: compareController.universityLinkAttrs,
        scheduleSyncWorkspaceDepth: layoutSync.scheduleSyncWorkspaceDepth,
    });

    filterControls = createFilterControls({
        el,
        state,
        defaultSortMode,
        getCurrentCurrency: () => currentCurrency,
        setCurrentCurrency: (currency) => { currentCurrency = currency; },
        getCurrentLimits: () => currentLimits,
        setCurrentLimits: (limits) => { currentLimits = limits; },
        syncSearchClearButton: viewState.syncSearchClearButton,
        syncSavedFilterButtons: viewState.syncSavedFilterButtons,
        clearSavedScrollPosition: layoutSync.clearSavedScrollPosition,
        onFilterMutation: clearFocusUni,
        refetch,
        fetchAndRender: (options) => dataFlow.fetchAndRender(options),
        // The chips mount right after the filter controls, so the first summary update can arrive before them.
        onFilterSummaryChange: () => quickFilters?.sync(),
    });
    quickFilters = mountQuickFilters({ container: document.getElementById("catalogQuickFilters"), state });

    const renderCard = (u, myBudget, idx = 99, options = {}) => renderUniversityCard(u, myBudget, idx, options, {
        costBasis: state.cost_basis,
        priceFilterActive: Number(state.min_tuition) > currentLimits.min || Number(state.max_tuition) < currentLimits.max,
        studyLevel: state.study_level,
        isCompareMode: compareController.isCompareSelectionMode(),
        compareUniversityIds: compareController.getCompareUniversityIds(),
        linkAttrs: compareController.universityLinkAttrs(),
    });

    dataFlow = createCatalogDataFlow({
        el,
        state,
        apiState,
        listView,
        viewState,
        getMapController: () => mapController,
        compareController,
        filterControls,
        layoutSync,
        unifitBanner,
        renderRecentlyViewedBar,
        quickFilters,
        logTranslationDebug,
        isCurrentCatalog,
        renderCard,
        defaultSortMode,
        pageParams,
        getCurrentLimits: () => currentLimits,
        getFocusUniId: () => focusUniId,
        getFocusUniReconciled: () => focusUniReconciled,
        getFocusUniDetail: () => focusUniDetail,
        markFocusUniReconciled: (detail) => {
            focusUniReconciled = true;
            if (detail) focusUniDetail = detail;
        },
    });

    mapController = createUniversitiesMapController({
        el,
        state,
        apiState,
        savedUniversityIds: compareController.getSavedUniversityIds(),
        getFocusUniId: () => focusUniId,
        isFocusUniDone: () => focusUniDone,
        setFocusUniDone: (done) => { focusUniDone = done; },
        getLastRenderedItems: () => dataFlow.getLastRenderedItems(),
        setLastRenderedItems: (items) => dataFlow.setLastRenderedItems(items),
        setViewModesReady: (ready) => viewState.setViewModesReady(ready),
        syncViewModeControls: viewState.syncViewModeControls,
        syncSectionUrl: () => viewState.setSectionUrl(true),
        scheduleSyncWorkspaceDepth: layoutSync.scheduleSyncWorkspaceDepth,
        updateUnifitWarningBanner: unifitBanner.update,
        renderCompareTray: compareController.renderCompareTray,
        syncCardActionState: compareController.syncCardActionState,
        renderRecentlyViewedBar,
        updateMobileFilterUi: filterControls.updateMobileFilterUi,
        isCompareSelectionMode: compareController.isCompareSelectionMode,
        toggleCompareUniversity: compareController.toggleCompareUniversity,
        openUniversityDetail: compareController.openUniversityDetail,
        universityLinkAttrs: compareController.universityLinkAttrs,
        renderCard,
        buildParams: viewState.buildParams,
        buildAiSortPayload: () => viewState.buildAiSortPayload(logTranslationDebug),
        fetchUniversities: dataFlow.fetchUniversities,
        fetchUniversitiesAiSort: dataFlow.fetchAiSort,
        fetchAndRender: (options) => dataFlow.fetchAndRender(options),
    });

    activeSessionCleanup = () => {
        catalogDisposed = true;
        listView.dispose();
        viewState.dispose();
        layoutSync.dispose();
        compareController.dispose();
        filterControls.dispose();
        mapController.dispose();
        recentController.dispose();
        quickFilters.dispose();
    };

    activeLifecycleHooks = {
        pause() {
            if (catalogDisposed || catalogPaused) return;
            catalogPaused = true;
            layoutSync.pause();
            mapController.pause();
            viewState.hideSearchSuggestions();
            if (el.compareTray) el.compareTray.hidden = true;
        },
        resume({ restoreScroll = true, scrollY = 0, mapState = null, snapToCoords = null } = {}) {
            if (catalogDisposed) return;
            catalogPaused = false;
            if (el.qInput) el.qInput.value = state.q || "";
            viewState.syncSearchClearButton();
            layoutSync.resume();
            mapController.resume({
                railScrollTop: mapState?.railScrollTop ?? null,
                restoreCamera: mapState,
                snapToCoords,
            });
            const savedChanged = compareController.syncSavedFromStorage();
            compareController.renderCompareTray();
            renderRecentlyViewedBar();
            if (state.only_saved && savedChanged) {
                dataFlow.fetchAndRender({ preserveVisibleResults: true, animateResults: false }).catch((err) => console.error(err));
            }
            if (restoreScroll && state.viewMode === "list") {
                window.scrollTo({ top: scrollY, left: 0, behavior: "instant" });
            }
        },
        dispose: disposeUniversitiesPage,
    };
    registerCatalogLifecycle(activeLifecycleHooks);

    ({ focusUniId } = applyUrlParamsToState(state, { currentCurrency, currentLimits }));
    if (focusUniId) {
        focusUniDetail = getCachedUniversityDetailSync(focusUniId);
        if (focusUniDetail) {
            reconcileFiltersForFocusedUniversity(state, focusUniDetail, {
                defaultSortMode,
                explicitUrlParams: pageParams,
            });
            focusUniReconciled = true;
        }
    }
    if (Object.keys(CITY_OPTIONS_BY_COUNTRY).length > 0) filterControls.initLocations();

    unifitBanner.applyAISortOptionLabel();
    compareController.bindEvents();
    filterControls.bindEvents();
    layoutSync.bindEvents();
    viewState.bindInteractionEvents();

    filterControls.applySliderBounds(currentLimits);
    filterControls.applyToForm();
    filterControls.updateSliderVisibility();
    layoutSync.syncSidebarMaxHeight();

    loadRates().then(() => {
        if (!isCurrentCatalog()) return;
        const pref = getPreferredCurrency();
        if (pref === currentCurrency) {
            const freshLimits = getFilterLimits(pref);
            currentLimits = freshLimits;
            filterControls.applySliderBounds(freshLimits);
            filterControls.fillTrack();
            filterControls.updateSliderLabels();
        }
    }).catch((error) => console.warn("Catalog currency rates refresh failed:", error));

    mapController.switchView(state.viewMode, false).catch((err) => console.error(err));
    viewState.hideSearchSuggestions();
    viewState.syncSectionVisibility({
        shouldFetch: true,
        updateUrl: true,
        replaceUrl: true,
        fetchOptions: hydratedFromSnapshot ? { preserveVisibleResults: true, animateResults: false } : undefined,
    }).catch((err) => console.error(err));

    dataFlow.bindWindowEvents(bindWindowListener);
    layoutSync.syncWorkspaceDepth();
}
