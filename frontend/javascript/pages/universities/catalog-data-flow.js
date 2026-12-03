import { rememberAdmissionsMembership } from "../../utils/admissions-membership.js";
/* frontend/javascript/pages/universities/catalog-data-flow.js */

import {
  prefersReducedMotion,
    loadProfile,
    loadProfileForApi,
    markMotionEnter,
    saveFilters,
    setUrlParams,
    showToast,
} from "../../utils.js";
import { renderErrorScreen } from "../../components.js";
import { classifyError } from "../../components/network-status.js";
import { isCoverTransitionActive, waitForCoverTransition } from "../../components/cover-transition.js";
import { setTextWithFade } from "../../utils/motion-reveal.js";
import { getCurrentLanguage, t } from "../../i18n.js";
import { updateCatalogCountLabels } from "./saved-view.js";
import { fetchUniversityDetailCached, ID_LIST_CHANGE_EVENT, RECENT_UNIVERSITIES_KEY } from "../shared/cache.js";
import { resolveAiSortResult } from "./compare-helpers.js";
import {
    fetchUniversitiesAiSort,
    fetchUniversitiesList,
} from "./api-client.js";
import { renderCatalogPagination } from "./card-renderer.js";
import { hydrateCardMapPreviews } from "./card-map-preview.js";
import {
    buildFallbackListParams,
    clearRemainingFocusBlockingFilters,
    reconcileFiltersForFocusedUniversity,
} from "./query-state.js";
import { applyProfileLevelDefault } from "./profile-filter-defaults.js";
import { catalogStudyLevelFromProfile } from "./unifit-explanation.js";
import {
    filterAndPaginateCatalogItems,
    reconcileCatalogCards,
    resolveMlWarningText,
} from "./catalog-list-view.js";

const AI_FAST_FALLBACK_MS = 450;

/**
 * Coordinate catalog fetching, stale-cache display, AI sort fallback, card/pagination rendering,
 * error handling, and reactive window event refreshes.
 * @param {{
 *   el: Record<string, any>,
 *   state: Record<string, any>,
 *   apiState: Record<string, any>,
 *   listView: ReturnType<import("./catalog-list-view.js").createCatalogListView>,
 *   viewState: ReturnType<import("./catalog-view-state.js").createCatalogViewState>,
 *   getMapController: () => any,
 *   compareController: any,
 *   filterControls: any,
 *   layoutSync: any,
 *   unifitBanner: any,
 *   renderRecentlyViewedBar: (options?: any) => void,
 *   quickFilters: { render: () => void, sync: () => void },
 *   logTranslationDebug: (label: string, payload?: Record<string, unknown>) => void,
 *   isCurrentCatalog: () => boolean,
 *   renderCard: (u: any, myBudget: number, idx?: number, options?: Record<string, any>) => string,
 * }} options
 */
export function createCatalogDataFlow({
    el,
    state,
    apiState,
    listView,
    viewState,
    getMapController,
    compareController,
    filterControls,
    layoutSync,
    unifitBanner,
    renderRecentlyViewedBar,
    quickFilters,
    logTranslationDebug,
    isCurrentCatalog,
    renderCard,
    defaultSortMode = "name_asc",
    pageParams = null,
    getCurrentLimits = null,
    getFocusUniId = () => "",
    getFocusUniReconciled = () => true,
    getFocusUniDetail = () => null,
    markFocusUniReconciled = () => {},
}) {
    let fetchRunSeq = 0;
    let lastRenderedItems = [];
    let lastPaginationKey = "";
    let lastFetchFailed = false;
    let showingStaleData = false;
    let focusUniFallbackTried = false;

    const fetchUniversities = (apiParams, extra = {}) => fetchUniversitiesList(apiParams, { apiState, logTranslationDebug, ...extra });
    const fetchAiSort = (payload, extra = {}) => fetchUniversitiesAiSort(payload, { apiState, logTranslationDebug, ...extra });

    const renderPagination = (total) => {
        const nextKey = `${total}:${state.page}:${state.limit}:${getCurrentLanguage()}`;
        const totalPages = Math.ceil(total / state.limit);
        const alreadyPopulated = totalPages <= 1
            ? !(el.pagination?.children?.length)
            : Boolean(el.pagination?.children?.length);
        if (nextKey === lastPaginationKey && alreadyPopulated) {
            return false;
        }
        lastPaginationKey = nextKey;
        renderCatalogPagination(el.pagination, {
            total,
            currentPage: state.page,
            pageSize: state.limit,
            onPageChange: (newPage) => {
                state.page = newPage;
                layoutSync.clearSavedScrollPosition();
                void fetchAndRender();
                window.scrollTo({ top: 0, behavior: prefersReducedMotion() ? "auto" : "smooth" });
            },
        });
        return true;
    };

    const renderCardList = (items) => {
        const profile = loadProfileForApi();
        const userBudget = Number.parseFloat(profile.budget);
        const renderedCards = items.map((u, idx) => ({
            id: String(u?.id || "").trim(),
            markup: renderCard(u, userBudget, idx),
        }));
        const result = reconcileCatalogCards(el.list, renderedCards);
        const hasUnhydratedMapPreview = typeof el.list?.querySelectorAll === "function"
            && Array.from(el.list.querySelectorAll(".uni-media-map")).some(
                (node) => typeof node.querySelector === "function" && !node.querySelector(".uni-media-map-tile"),
            );
        if (result.changed || hasUnhydratedMapPreview) {
            hydrateCardMapPreviews(el.list);
        }
        return result;
    };

    const renderFetchedData = (data, options = {}) => {
        const animateResults = options.animateResults !== false;
        const filtered = filterAndPaginateCatalogItems(data.items, {
            total: data.total || 0,
            onlySaved: state.only_saved,
            onlyReviewed: state.only_reviewed,
            savedIds: compareController.getSavedUniversityIds(),
            viewMode: state.viewMode,
            page: state.page,
            limit: state.limit,
        });
        const { items, total } = filtered;
        lastRenderedItems = filtered.lastRenderedItems;
        lastRenderedItems.forEach(rememberAdmissionsMembership);

        // Tray chips rendered before the list arrived pick up the short labels from the loaded cards.
        compareController.renderCompareTray();
        const warningText = resolveMlWarningText(
            data.warnings,
            state.sort,
            t("universities.state.ml_unavailable", "Interests from your profile are temporarily not affecting sorting.")
        );
        unifitBanner.update();
        const mapController = getMapController();

        if (state.viewMode === "list") {
            state.lastCatalogTotal = total;
            // The first count after load is placed as is; later changes settle with a fade.
            setTextWithFade(el.total, String(total), { instant: !listView.hasInitialPaint() });
            updateCatalogCountLabels(total, { savedView: Boolean(state.saved_view) });
            listView.markInitialPaint();

            if (!items.length) {
                if (el.list) el.list.replaceChildren();
                if (el.pagination) el.pagination.replaceChildren();
                lastPaginationKey = "";
                mapController.warmMapMode();
                listView.renderState({ warningText, emptyHtml: listView.buildCatalogEmptyState() });
            } else {
                listView.renderState({ warningText });
                const listPatch = renderCardList(items);
                mapController.warmMapMode();
                if (animateResults && listPatch.structureChanged) {
                    markMotionEnter(el.list, ".uni-card", { limit: 16, staggerMs: 24 });
                }
                const paginationChanged = renderPagination(total);
                if (animateResults && paginationChanged) {
                    markMotionEnter(el.pagination, ".page-btn", { limit: 10, staggerMs: 12 });
                }
            }
            compareController.renderCompareTray();
            renderRecentlyViewedBar();
            filterControls.updateMobileFilterUi();
            layoutSync.scheduleSyncWorkspaceDepth();
            return;
        }

        if (state.viewMode === "map") {
            state.lastCatalogTotal = items.length;
            setTextWithFade(el.total, String(items.length), { instant: !listView.hasInitialPaint() });
            updateCatalogCountLabels(items.length, { savedView: Boolean(state.saved_view) });
            mapController.updateMapMarkers(items);
            if (el.list) renderCardList(items);
            renderPagination(total);
            viewState.setViewModesReady(true);
            viewState.syncViewModeControls();
            if (animateResults) markMotionEnter(el.mapResults, ".u-map-results-list .uni-card", { limit: 12, staggerMs: 18 });
            listView.renderState({
                warningText,
                emptyHtml: items.length ? "" : listView.buildCatalogEmptyState(),
            });
            compareController.renderCompareTray();
            compareController.syncCardActionState();
            renderRecentlyViewedBar();
            filterControls.updateMobileFilterUi();
            layoutSync.scheduleSyncWorkspaceDepth();
        }
    };

    const resolveFocusedUniversityMetadata = async (uniId) => {
        const cachedDetail = getFocusUniDetail?.() || null;
        if (cachedDetail) {
            markFocusUniReconciled?.(cachedDetail);
            return cachedDetail;
        }
        try {
            const detail = await fetchUniversityDetailCached(uniId);
            markFocusUniReconciled?.(detail || null);
            return detail || null;
        } catch (error) {
            console.warn("Focused university metadata lookup failed:", error);
            markFocusUniReconciled?.(null);
            return null;
        }
    };

    const ensureFocusedUniversityReconciled = async (uniId) => {
        if (!uniId || getFocusUniReconciled?.()) return false;
        if (!(state.country || state.region || state.city || state.only_reviewed || state.q)) return false;
        const detail = await resolveFocusedUniversityMetadata(uniId);
        if (!detail) return false;
        return reconcileFiltersForFocusedUniversity(state, detail, {
            defaultSortMode,
            explicitUrlParams: pageParams,
        });
    };

    const fetchMapResults = async ({ savedIds, animateResults, preserveVisibleResults, runSeq }) => {
        const mapController = getMapController();
        mapController.invalidateSize({ pan: false, animate: false });
        if (state.only_saved && savedIds.size === 0) {
            mapController.resetForEmptySaved();
            // Nothing to load, so the list/map switch and the "nothing saved" card are ready now.
            viewState.setViewModesReady(true);
            viewState.syncViewModeControls();
            listView.renderState({ emptyHtml: listView.buildCatalogEmptyState() });
            return;
        }

        mapController.clearBoundsCache();
        await Promise.all([
            mapController.loadNextMapResults({ reset: true, animateResults, preserveVisibleResults }),
            mapController.refreshMapPoints({ force: true }).catch((error) => {
                console.warn("Map points failed to load", error);
                showToast(t("universities.map_panel.points_failed", "Map markers could not be refreshed."), "warning");
            }),
        ]);
        if (!isCurrentCatalog() || runSeq !== fetchRunSeq) return;

        const activeFocusId = getFocusUniId?.() || "";
        if (activeFocusId && !mapController.hasFocusedUniversity(activeFocusId)) {
            const limits = getCurrentLimits?.();
            if (!focusUniFallbackTried && limits) {
                focusUniFallbackTried = true;
                const detail = await resolveFocusedUniversityMetadata(activeFocusId);
                if (!isCurrentCatalog() || runSeq !== fetchRunSeq) return;
                if (detail) {
                    const locationChanged = reconcileFiltersForFocusedUniversity(state, detail, {
                        defaultSortMode,
                        explicitUrlParams: pageParams,
                    });
                    const blockingChanged = clearRemainingFocusBlockingFilters(state, {
                        currentLimits: limits,
                        defaultSortMode,
                    });
                    if (locationChanged || blockingChanged) {
                        saveFilters(state);
                        if (locationChanged) filterControls.refreshLocationFilterLabels();
                        filterControls.applyToForm();
                        setUrlParams(viewState.sectionUrlParams());
                        await fetchMapResults({ savedIds, animateResults, preserveVisibleResults, runSeq });
                        return;
                    }
                }
            }
            mapController.frameFallbackResults();
        }

        viewState.setViewModesReady(true);
        viewState.syncViewModeControls();
        listView.renderState({
            emptyHtml: mapController.getMapResultsCount() ? "" : listView.buildCatalogEmptyState(),
        });
    };

    const handleFetchError = (err, { staleShown }) => {
        if (err?.name === "AbortError") return;
        console.error(err);
        lastFetchFailed = true;
        if (staleShown) {
            showingStaleData = true;
            // The saved list stays on screen; replacing it with an error screen would lose what the visitor can still use.
            showToast(t("universities.stale_refresh_failed", "The server did not answer. Showing the last results saved on this device."), "warning");
            return;
        }
        const classified = classifyError(err);
        if (el.list) {
            const hasExistingCards = (Array.isArray(lastRenderedItems) && lastRenderedItems.length > 0)
                || Boolean(el.list.querySelector(".uni-card"));
            if (hasExistingCards && classified.isOffline) {
                showingStaleData = true;
                showToast(t("universities.offline_action_warning", "Cannot refresh catalog while offline. Showing cached results."), "warning");
            } else {
                renderErrorScreen({
                    type: classified.type,
                    containerId: "universitiesList",
                    onRetry: () => fetchAndRender(),
                });
            }
        } else if (el.state) {
            el.state.textContent = t("universities.state.failed", "Failed to load data.");
        }
    };

    async function fetchAndRender(options = {}) {
        if (!isCurrentCatalog()) return;
        const preserveVisibleResults = options.preserveVisibleResults === true;
        const animateResults = options.animateResults !== false;
        const runSeq = ++fetchRunSeq;
        logTranslationDebug("fetch cycle start", { runSeq, viewMode: state.viewMode, sort: state.sort });
        listView.setLoading(true, { preserveResults: preserveVisibleResults });
        if (!listView.hasInitialPaint()) {
            state.lastCatalogTotal = 0;
            if (el.total) el.total.textContent = "0";
            updateCatalogCountLabels(0, { savedView: Boolean(state.saved_view) });
            listView.renderState();
            if (state.viewMode === "list") el.list.replaceChildren();
            if (el.pagination) el.pagination.replaceChildren();
            lastPaginationKey = "";
        }
        const mapController = getMapController();
        const activeFocusId = getFocusUniId?.() || "";
        if (activeFocusId && !getFocusUniReconciled?.()) {
            const changed = await ensureFocusedUniversityReconciled(activeFocusId);
            if (!isCurrentCatalog() || runSeq !== fetchRunSeq) return;
            if (changed) {
                saveFilters(state);
                filterControls.refreshLocationFilterLabels();
                filterControls.applyToForm();
            }
        }
        if (state.viewMode === "map" && !mapController.hasMapInstance()) await mapController.initMap();
        if (!isCurrentCatalog() || runSeq !== fetchRunSeq) return;

        setUrlParams(viewState.sectionUrlParams());
        const apiParams = viewState.buildParams(true);
        const savedIds = compareController.getSavedUniversityIds();
        let staleShown = false;
        let renderedInRun = false;

        // A sleeping backend: show this browser's last result for the same request until the fresh one arrives.
        const showStaleResult = (staleData) => {
            if (runSeq !== fetchRunSeq || !isCurrentCatalog()) return;
            staleShown = true;
            renderedInRun = true;
            showingStaleData = true;
            renderFetchedData(staleData, { animateResults: false });
            listView.setLoading(false, { preserveResults: true });
        };

        try {
            if (state.viewMode === "map") {
                await fetchMapResults({ savedIds, animateResults, preserveVisibleResults, runSeq });
                lastFetchFailed = false;
                showingStaleData = false;
                return;
            }
            if (state.only_saved && savedIds.size === 0) {
                lastFetchFailed = false;
                showingStaleData = false;
                renderFetchedData({ items: [], total: 0 }, { animateResults });
                return;
            }
            if (state.sort === "uni_ai") {
                await resolveAiSortResult({
                    canUseFastFallback: state.viewMode === "list" && !listView.hasInitialPaint() && state.page === 1,
                    fastFallbackMs: AI_FAST_FALLBACK_MS,
                    fetchAi: () => fetchAiSort(viewState.buildAiSortPayload(logTranslationDebug), { onStale: showStaleResult }),
                    fetchFallback: () => fetchUniversities(buildFallbackListParams(apiParams, state)),
                    isCurrentRun: () => isCurrentCatalog() && runSeq === fetchRunSeq && state.sort === "uni_ai",
                    renderData: async (data) => {
                        if (preserveVisibleResults && isCoverTransitionActive()) {
                            await waitForCoverTransition();
                            if (!isCurrentCatalog() || runSeq !== fetchRunSeq || state.sort !== "uni_ai") return;
                        }
                        const shouldAnimate = animateResults && !renderedInRun;
                        renderedInRun = true;
                        lastFetchFailed = false;
                        showingStaleData = Boolean(data?.__staleFallback);
                        renderFetchedData(data, { animateResults: shouldAnimate });
                    },
                    onAiError: (err, mode) => {
                        const message = mode === "direct"
                            ? "AI sort failed, fallback list is used."
                            : "AI sort request failed, fallback list is kept.";
                        console.warn(message, err);
                    },
                });
                return;
            }

            const data = await fetchUniversities(apiParams, { onStale: showStaleResult });
            if (data?.__aborted || runSeq !== fetchRunSeq || !isCurrentCatalog()) return;
            if (preserveVisibleResults && isCoverTransitionActive()) {
                await waitForCoverTransition();
                if (runSeq !== fetchRunSeq || !isCurrentCatalog()) return;
            }
            const shouldAnimate = animateResults && !renderedInRun;
            renderedInRun = true;
            lastFetchFailed = false;
            showingStaleData = Boolean(data?.__staleFallback);
            renderFetchedData(data, { animateResults: shouldAnimate });
        } catch (err) {
            if (runSeq !== fetchRunSeq || !isCurrentCatalog()) return;
            handleFetchError(err, { staleShown });
        } finally {
            if (runSeq === fetchRunSeq && isCurrentCatalog()) {
                listView.setLoading(false, { preserveResults: preserveVisibleResults });
                viewState.restoreInitialScrollOnce();
                viewState.maybeScheduleFirstVisitTour();
            }
        }
    }

    const bindWindowEvents = (bindWindowListener) => {
        bindWindowListener("profileUpdated", () => {
            if (!isCurrentCatalog()) return;
            // A changed profile level refills the catalog's level filter.
            if (!state.saved_view) {
                Object.assign(state, applyProfileLevelDefault(state.study_level, state.profile_level_seed, catalogStudyLevelFromProfile(loadProfile())));
                filterControls.applyToForm();
            }
            state.page = 1;
            saveFilters(state);
            // The level chip follows the study level saved in the profile.
            quickFilters.render();
            fetchAndRender().catch((err) => console.error(err));
        });
        bindWindowListener("languageChangeVisualPending", () => {
            if (isCurrentCatalog()) listView.showLanguageCardSkeletons();
        });
        bindWindowListener("languageChangeFinished", () => {
            if (isCurrentCatalog()) listView.clearLanguageCardSkeletons();
        });
        bindWindowListener("languageChanged", (event) => {
            if (!isCurrentCatalog()) return;
            const refreshPromise = (async () => {
                updateCatalogCountLabels(state.lastCatalogTotal || 0, { savedView: Boolean(state.saved_view) });
                unifitBanner.applyAISortOptionLabel();
                filterControls.refreshLocationFilterLabels();
                filterControls.applyToForm();
                filterControls.updateTradeoffLabels();
                quickFilters.render();
                await viewState.syncSectionVisibility({
                    shouldFetch: true,
                    updateUrl: true,
                    replaceUrl: true,
                    fetchOptions: { preserveVisibleResults: true, animateResults: false },
                });
            })();
            event?.detail?.waitUntil?.(refreshPromise);
            refreshPromise.catch((err) => console.error(err));
        });
        bindWindowListener("settingsChanged", () => {
            if (isCurrentCatalog()) renderRecentlyViewedBar();
        });
        bindWindowListener(ID_LIST_CHANGE_EVENT, (event) => {
            if (!isCurrentCatalog()) return;
            if (!event?.detail?.key || event.detail.key === RECENT_UNIVERSITIES_KEY) {
                renderRecentlyViewedBar();
            }
        });
        bindWindowListener("storage", (event) => {
            if (!isCurrentCatalog()) return;
            if (!event?.key || event.key === RECENT_UNIVERSITIES_KEY) {
                renderRecentlyViewedBar();
            }
        });
        const refreshAfterBulkDataChange = () => {
            if (!isCurrentCatalog()) return;
            renderRecentlyViewedBar();
            compareController.renderCompareTray();
            fetchAndRender().catch((err) => console.error(err));
        };
        bindWindowListener("unisearch:data-imported", refreshAfterBulkDataChange);
        bindWindowListener("unisearch:data-cleared", refreshAfterBulkDataChange);
        bindWindowListener("app:online-reconnect", () => {
            if (!isCurrentCatalog() || (!lastFetchFailed && !showingStaleData)) return;
            fetchAndRender({ preserveVisibleResults: !lastFetchFailed, animateResults: false }).catch((err) => console.error(err));
        });
        // Live rates that arrive after the first render patch only changed cards quietly in place; filters stay as they are.
        bindWindowListener("currencyRatesUpdated", () => {
            if (!isCurrentCatalog()) return;
            fetchAndRender({ preserveVisibleResults: true, animateResults: false }).catch((err) => console.error(err));
        });
        bindWindowListener("currencyChanged", (event) => {
            if (!isCurrentCatalog()) return;
            filterControls.handleCurrencyChanged(event);
            fetchAndRender({ preserveVisibleResults: true, animateResults: false }).catch((err) => console.error(err));
        });
    };

    return {
        fetchUniversities,
        fetchAiSort,
        fetchAndRender,
        bindWindowEvents,
        getLastRenderedItems: () => lastRenderedItems,
        setLastRenderedItems: (items) => { lastRenderedItems = items; },
    };
}
