/* frontend/javascript/pages/universities/filter-controls.js */

import { $, motionPress, saveFilters } from "../../utils.js";
import { bindDialogDismiss, closeDialog, openDialog, settleDialogMotion } from "../../components/dialog.js";
import { setRevealed } from "../../utils/motion-reveal.js";
import { buildFilterResetPatch } from "./filter-reset.js";
import { clampPercent } from "./query-state.js";
import { createBudgetSliderController } from "./budget-slider.js";
import { createFilterStateUi, TRADEOFF_CONFIGS } from "./filter-state-ui.js";

/**
 * Mount the mobile/tablet filter drawer using the shared dialog and move the filter card
 * between the desktop sidebar and the modal dialog without duplicating controls.
 * @param {Record<string, any>} opts
 */
function setupMobileFilterDrawer(opts) {
    const { el, state, applyToForm, updateMobileFilterUi, resetFilterState, clearSavedScrollPosition, onFilterMutation, fetchAndRender, signal } = opts;
    const toggleBtn = $("mobileFilterToggle");
    const sidebar = $("uSidebar");
    const dialog = $("filterDialog");
    const card = sidebar?.querySelector(".u-filter-card");
    if (!toggleBtn || !card || !dialog) return null;

    let draftSnapshot = null;
    let isEditing = false;
    const isMobileViewport = () => window.innerWidth <= 1024;

    const open = () => {
        if (isEditing || !isMobileViewport()) return;
        draftSnapshot = { ...state };
        isEditing = true;
        dialog.append(card);
        openDialog(dialog);
        toggleBtn.classList.add("is-active");
        toggleBtn.setAttribute("aria-expanded", "true");
        el.mobileFilterClose?.focus({ preventScroll: true });
    };

    const close = async ({ apply = false, animate = true } = {}) => {
        if (!isEditing) return;
        if (!apply) {
            Object.assign(state, draftSnapshot);
            applyToForm();
        }
        isEditing = false;
        draftSnapshot = null;
        toggleBtn.classList.remove("is-active");
        toggleBtn.setAttribute("aria-expanded", "false");
        updateMobileFilterUi();
        if (animate) {
            await closeDialog(dialog);
            if (!isEditing) toggleBtn.focus({ preventScroll: true });
            await settleDialogMotion(dialog);
        } else {
            dialog.close();
        }
        // Reopened while the exit was running: the dialog still needs the card.
        if (!isEditing) sidebar.append(card);
    };

    toggleBtn.addEventListener("click", open, { signal });
    const disposeDismiss = bindDialogDismiss(dialog, { onDismiss: () => void close() });
    el.mobileResetFilters?.addEventListener("click", () => resetFilterState({ keepSaved: false, persistAndFetch: false }), { signal });
    el.mobileApplyFilters?.addEventListener("click", () => {
        if (!isEditing) return;
        state.page = 1;
        clearSavedScrollPosition();
        onFilterMutation?.();
        void close({ apply: true });
        saveFilters(state);
        void fetchAndRender();
    }, { signal });

    return {
        isEditing: () => isEditing,
        closeIfDesktop: () => { if (!isMobileViewport()) void close({ animate: false }); },
        dispose: disposeDismiss,
    };
}

const TRADEOFF_CENTER = 50;
const TRADEOFF_CENTER_SNAP_THRESHOLD = 3;

/**
 * Gently snap pointer drags near the neutral midpoint (50) back to 50 so users can clear
 * a criterion without fighting 1-unit precision, while leaving keyboard stepping unconstrained.
 * @param {unknown} rawValue
 * @param {{ center?: number, threshold?: number }} [options]
 * @returns {number}
 */
export function snapTradeoffPointerValue(rawValue, { center = TRADEOFF_CENTER, threshold = TRADEOFF_CENTER_SNAP_THRESHOLD } = {}) {
    const clamped = clampPercent(rawValue, center);
    return Math.abs(clamped - center) <= threshold ? center : clamped;
}

/**
 * Bind DOM change/input/click handlers for location selects, toggles, tradeoffs, budget slider, and reset.
 * @param {Record<string, any>} options
 */
function bindFilterControlInputs({ el, state, stateUi, budgetSlider, handleResetAllFilters, refetch, signal }) {
    const opts = { signal };

    el.countrySelect?.addEventListener("change", () => {
        state.country = el.countrySelect.value;
        state.region = "";
        state.city = "";
        if (el.stateSelect) el.stateSelect.value = "";
        if (el.citySelect) el.citySelect.value = "";
        stateUi.updateLocationLogic(state.country);
        refetch();
    }, opts);
    el.stateSelect?.addEventListener("change", () => {
        state.region = el.stateSelect.value;
        state.city = "";
        stateUi.updateCitiesForState(state.country, state.region);
        refetch();
    }, opts);
    el.citySelect?.addEventListener("change", () => {
        state.city = el.citySelect.value;
        refetch();
    }, opts);

    const bindSelectValue = (id, stateKey) => {
        const select = $(id);
        select?.addEventListener("change", () => {
            state[stateKey] = select.value;
            refetch();
        }, opts);
    };
    bindSelectValue("studyLevelSelect", "study_level");
    bindSelectValue("fundingTypeSelect", "funding_type");
    bindSelectValue("costBasisSelect", "cost_basis");

    el.reviewedOnlyToggle?.addEventListener("change", () => {
        state.only_reviewed = Boolean(el.reviewedOnlyToggle.checked);
        refetch();
    }, opts);

    TRADEOFF_CONFIGS.forEach((config) => {
        const sliderEl = el[config.sliderProp];
        const labelEl = el[config.labelProp];
        if (!sliderEl) return;
        let isPointerDrag = false;
        const syncTradeoff = ({ allowCenterSnap = false } = {}) => {
            const raw = clampPercent(sliderEl.value, TRADEOFF_CENTER);
            const nextValue = allowCenterSnap ? snapTradeoffPointerValue(raw) : raw;
            if (String(nextValue) !== String(sliderEl.value)) {
                sliderEl.value = String(nextValue);
            }
            state[config.sliderKey] = nextValue;
            stateUi.updateTradeoffLabel(sliderEl, labelEl, nextValue, config);
            stateUi.updateUnifitPrefsCount();
        };
        sliderEl.addEventListener("pointerdown", () => { isPointerDrag = true; }, opts);
        sliderEl.addEventListener("keydown", () => { isPointerDrag = false; }, opts);
        sliderEl.addEventListener("input", () => syncTradeoff({ allowCenterSnap: isPointerDrag }), opts);
        sliderEl.addEventListener("change", () => {
            syncTradeoff({ allowCenterSnap: isPointerDrag });
            isPointerDrag = false;
            refetch();
        }, opts);
        sliderEl.addEventListener("dblclick", () => {
            isPointerDrag = false;
            sliderEl.value = String(TRADEOFF_CENTER);
            syncTradeoff();
            refetch();
        }, opts);
    });

    budgetSlider.bindEvents(signal);
    el.resetBtn?.addEventListener("click", () => {
        motionPress(el.resetBtn);
        handleResetAllFilters();
    }, opts);
}

/**
 * Create reset and price-clear actions shared by desktop, mobile drawer, and empty-state buttons.
 * @param {Record<string, any>} options
 */
function createFilterResetActions({ el, state, getCurrentLimits, clearSavedScrollPosition, onFilterMutation, applyToForm, stateUi, reveal, fetchAndRender }) {
    const resetFilterState = ({ keepSaved = false, persistAndFetch = false } = {}) => {
        clearSavedScrollPosition();
        if (persistAndFetch) onFilterMutation?.();
        Object.assign(state, buildFilterResetPatch(state, {
            limits: getCurrentLimits(),
            // The saved view always lists saved universities; a reset there clears only its filters.
            onlySaved: Boolean(state.saved_view) || (keepSaved ? state.only_saved : false),
        }));
        if (persistAndFetch) saveFilters(state);
        applyToForm();
        if (el.stateDiv) reveal(el.stateDiv, false, { mode: "display" });
        stateUi.updateCityDropdown([]);
        stateUi.updateSliderVisibility();
        stateUi.updateMobileFilterUi();
        if (persistAndFetch) void fetchAndRender();
    };

    const handleResetAllFilters = ({ keepSaved = false } = {}) => resetFilterState({ keepSaved, persistAndFetch: true });

    /** Drop only the price range; every other filter stays as the visitor set it. */
    const handleClearPriceFilter = () => {
        const limits = getCurrentLimits();
        clearSavedScrollPosition();
        onFilterMutation?.();
        Object.assign(state, { min_tuition: limits.min, max_tuition: limits.max, page: 1 });
        saveFilters(state);
        applyToForm();
        void fetchAndRender();
    };

    return { resetFilterState, handleResetAllFilters, handleClearPriceFilter };
}

/**
 * Coordinate catalog filter controls: budget slider, UniFit tradeoffs,
 * cascading location selects, resets, currency conversions, and mobile filter drawer.
 * @param {{
 *   el: Record<string, any>,
 *   state: Record<string, any>,
 *   defaultSortMode: string,
 *   getCurrentCurrency: () => string,
 *   setCurrentCurrency: (currency: string) => void,
 *   getCurrentLimits: () => { min: number, max: number, step: number },
 *   setCurrentLimits: (limits: { min: number, max: number, step: number }) => void,
 *   syncSearchClearButton: () => void,
 *   syncSavedFilterButtons: () => void,
 *   clearSavedScrollPosition: () => void,
 *   refetch: () => void,
 *   fetchAndRender: () => Promise<void>|void,
 *   onFilterSummaryChange?: () => void,
 * }} options
 */
export function createFilterControls(options) {
    const { el, state, clearSavedScrollPosition, onFilterMutation, fetchAndRender, refetch } = options;
    let mobileFiltersApi = null;
    let listenersController = null;
    // Restoring filters on load, after cities arrive or on a language change must not animate;
    // only changes the user makes after that do.
    let revealMotionReady = false;
    const reveal = (node, visible, opts = {}) => setRevealed(node, visible, { ...opts, instant: !revealMotionReady });

    const budgetSlider = createBudgetSliderController(options);
    const stateUi = createFilterStateUi({ ...options, onFilterSummaryChange: options.onFilterSummaryChange || (() => {}), reveal });
    const applyToForm = () => stateUi.applyFormValues(budgetSlider.syncFromState);
    const resetActions = createFilterResetActions({
        el, state, getCurrentLimits: options.getCurrentLimits, clearSavedScrollPosition, onFilterMutation, applyToForm, stateUi, reveal, fetchAndRender,
    });

    const runInstant = (fn) => {
        revealMotionReady = false;
        try { fn(); } finally { revealMotionReady = true; }
    };
    const initLocations = () => runInstant(() => {
        stateUi.updateCountryOptions();
        if (state.country) stateUi.applySelectedCountryCascade();
        applyToForm();
    });
    const refreshLocationFilterLabels = () => runInstant(stateUi.refreshLocationLabels);

    const dispose = () => {
        listenersController?.abort();
        listenersController = null;
        mobileFiltersApi?.dispose?.();
        mobileFiltersApi = null;
    };

    const bindEvents = () => {
        dispose();
        listenersController = new AbortController();
        const { signal } = listenersController;
        window.addEventListener("citiesLoaded", initLocations, { signal });
        mobileFiltersApi = setupMobileFilterDrawer({
            el, state, applyToForm, updateMobileFilterUi: stateUi.updateMobileFilterUi,
            resetFilterState: resetActions.resetFilterState, clearSavedScrollPosition, onFilterMutation, fetchAndRender, signal,
        });
        bindFilterControlInputs({ el, state, stateUi, budgetSlider, handleResetAllFilters: resetActions.handleResetAllFilters, refetch, signal });
    };

    return {
        applySliderBounds: budgetSlider.applyBounds,
        updateSliderLabels: budgetSlider.updateLabels,
        fillTrack: budgetSlider.fillTrack,
        updateSliderVisibility: stateUi.updateSliderVisibility,
        syncRelevanceSortOption: stateUi.syncRelevanceSortOption,
        updateTradeoffLabels: stateUi.updateTradeoffLabels,
        updateMobileFilterUi: stateUi.updateMobileFilterUi,
        applyToForm,
        initLocations,
        refreshLocationFilterLabels,
        handleResetAllFilters: resetActions.handleResetAllFilters,
        handleClearPriceFilter: resetActions.handleClearPriceFilter,
        handleCurrencyChanged: budgetSlider.handleCurrencyChanged,
        isMobileEditing: () => Boolean(mobileFiltersApi?.isEditing()),
        closeMobileIfDesktop: () => mobileFiltersApi?.closeIfDesktop(),
        bindEvents,
        dispose,
    };
}
