/* frontend/javascript/pages/universities/filter-state-ui.js */

import {
    $,
    CITY_OPTIONS_BY_COUNTRY,
    initCustomSelect,
} from "../../utils.js";
import { html, joinHtml, setHtml } from "../../utils/html.js";
import { t, tFormat } from "../../i18n.js";
import { formatTradeoffCaption } from "./unifit-explanation.js";
import { formatBudgetThumbPosition } from "./budget-slider.js";
import {
    clampPercent,
    countActiveFilters,
} from "./query-state.js";
import {
    normalizeSortMode,
    trCity,
    trCountry,
    trState,
} from "../_shared.js";

const TRADEOFF_STRENGTH_FALLBACKS = {
    slight: "slight",
    moderate: "moderate",
    strong: "strong",
};

export const TRADEOFF_CONFIGS = [
    {
        sliderKey: "practice_vs_science",
        sliderProp: "focusSlider",
        labelProp: "focusLabel",
        leftKey: "universities.tradeoff.focus.left",
        leftFallback: "Career & Practice",
        rightKey: "universities.tradeoff.focus.right",
        rightFallback: "Science & Research",
    },
    {
        sliderKey: "social_vs_hardcore",
        sliderProp: "atmosphereSlider",
        labelProp: "atmosphereLabel",
        leftKey: "universities.tradeoff.atmosphere.left",
        leftFallback: "Less competitive",
        rightKey: "universities.tradeoff.atmosphere.right",
        rightFallback: "More competitive",
    },
    {
        sliderKey: "budget_vs_prestige",
        sliderProp: "financeSlider",
        labelProp: "financeLabel",
        leftKey: "universities.tradeoff.finance.left",
        leftFallback: "Budget & Grants",
        rightKey: "universities.tradeoff.finance.right",
        rightFallback: "Prestige & Higher Cost",
    },
    {
        sliderKey: "city_vs_campus",
        sliderProp: "locationSlider",
        labelProp: "locationLabel",
        leftKey: "universities.tradeoff.location.left",
        leftFallback: "City",
        rightKey: "universities.tradeoff.location.right",
        rightFallback: "Outside City",
    },
];

const CUSTOM_SELECT_IDS = [
    "countrySelect",
    "stateSelect",
    "citySelect",
    "sortSelect",
    "studyLevelSelect",
    "fundingTypeSelect",
    "costBasisSelect",
];

/**
 * Count how many UniFit tradeoff sliders deviate from the neutral center (50).
 * @param {Record<string, unknown>} state
 * @returns {number}
 */
export function countActiveTradeoffs(state) {
    return TRADEOFF_CONFIGS.reduce(
        (acc, config) => acc + (clampPercent(state[config.sliderKey], 50) !== 50 ? 1 : 0),
        0
    );
}

/**
 * Compute active filter badge counts for mobile filters and UniFit preference toggles.
 * @param {Record<string, unknown>} state
 * @param {{ min: number, max: number }} limits
 * @returns {{ activeFilters: number, activeTradeoffs: number }}
 */
export function computeFilterBadgeCounts(state, limits) {
    return {
        activeFilters: countActiveFilters(state, limits),
        activeTradeoffs: countActiveTradeoffs(state),
    };
}

/**
 * Compute formatted caption and CSS fill bounds for a single UniFit tradeoff slider.
 * @param {unknown} value
 * @param {(typeof TRADEOFF_CONFIGS)[number]} config
 * @param {{
 *   translate?: (key: string, fallback: string) => string,
 *   translateFormat?: (key: string, params: Record<string, unknown>, fallback?: string) => string,
 * }} [i18n]
 * @returns {{ value: number, text: string, fillStart: string, fillEnd: string }}
 */
export function buildTradeoffViewState(value, config, { translate = t, translateFormat = tFormat } = {}) {
    const clamped = clampPercent(value, 50);
    const caption = formatTradeoffCaption(clamped, {
        leftText: translate(config.leftKey, config.leftFallback),
        rightText: translate(config.rightKey, config.rightFallback),
        balancedText: translate("universities.tradeoff.balanced", "Doesn't matter"),
        tierLabel: (tier) => translate(`universities.tradeoff.strength.${tier}`, TRADEOFF_STRENGTH_FALLBACKS[tier]),
        formatSelected: ({ side, level, percent }) => translateFormat(
            "universities.tradeoff.selected",
            { side, level, percent },
            `${side} · ${level} (${percent}%)`
        ),
    });
    return {
        value: clamped,
        text: caption.text,
        fillStart: formatBudgetThumbPosition(Math.min(50, clamped) / 100),
        fillEnd: formatBudgetThumbPosition(Math.max(50, clamped) / 100),
    };
}

/**
 * Resolve sorted state/region and city lists for the selected country and region.
 * @param {string} country
 * @param {string} region
 * @param {Record<string, string[] | Record<string, string[]>>} optionsByCountry
 * @returns {{ hasStates: boolean, states: string[], cities: string[] }}
 */
export function resolveLocationOptions(country, region, optionsByCountry = CITY_OPTIONS_BY_COUNTRY) {
    if (!country) return { hasStates: false, states: [], cities: [] };
    const countryData = optionsByCountry?.[country];
    if (!countryData) return { hasStates: false, states: [], cities: [] };
    if (Array.isArray(countryData)) {
        return {
            hasStates: false,
            states: [],
            cities: countryData.toSorted((a, b) => a.localeCompare(b)),
        };
    }
    if (typeof countryData === "object") {
        const states = Object.keys(countryData).sort((a, b) => a.localeCompare(b));
        const rawCities = region
            ? (countryData[region] || [])
            : [...new Set(Object.values(countryData).flatMap((items) => (Array.isArray(items) ? items : [])))];
        return {
            hasStates: true,
            states,
            cities: rawCities.toSorted((a, b) => a.localeCompare(b)),
        };
    }
    return { hasStates: false, states: [], cities: [] };
}

/**
 * Render an `<option>` list for a catalog `<select>` element using auto-escaped HTML templates.
 * @param {{
 *   placeholderLabel: string,
 *   items: Array<{ value: string, label: string }>,
 *   selectedValue?: string,
 * }} input
 */
export function renderSelectOptionsHtml({ placeholderLabel, items, selectedValue = "" }) {
    return html`<option value="">${placeholderLabel}</option>${joinHtml(items.map((item) => (
        selectedValue && item.value === selectedValue
            ? html`<option value="${item.value}" selected>${item.label}</option>`
            : html`<option value="${item.value}">${item.label}</option>`
    )))}`;
}

/**
 * Manage filter form synchronization, badges, UniFit tradeoff captions,
 * relevance sort option visibility, and cascading country/state/city dropdowns.
 * @param {{
 *   el: Record<string, any>,
 *   state: Record<string, any>,
 *   defaultSortMode: string,
 *   getCurrentLimits: () => { min: number, max: number, step: number },
 *   syncSearchClearButton: () => void,
 *   syncSavedFilterButtons: () => void,
 *   onFilterSummaryChange: () => void,
 *   reveal: (node: Element | null, visible: boolean, options?: Record<string, unknown>) => void,
 * }} options
 */
export function createFilterStateUi({
    el,
    state,
    defaultSortMode,
    getCurrentLimits,
    syncSearchClearButton,
    syncSavedFilterButtons,
    onFilterSummaryChange,
    reveal,
}) {
    let initialPrefsSyncDone = false;

    const updateUnifitPrefsCount = () => {
        const count = countActiveTradeoffs(state);
        if (el.unifitPrefsCount) {
            el.unifitPrefsCount.hidden = count <= 0;
            el.unifitPrefsCount.textContent = String(count);
        }
    };

    const updateMobileFilterUi = () => {
        const { activeFilters } = computeFilterBadgeCounts(state, getCurrentLimits());
        if (el.mobileFilterCount) {
            el.mobileFilterCount.hidden = activeFilters <= 0;
            el.mobileFilterCount.textContent = String(activeFilters);
        }
        onFilterSummaryChange();
    };

    const updateTradeoffLabel = (sliderEl, labelEl, value, config) => {
        const view = buildTradeoffViewState(value, config);
        if (labelEl) labelEl.textContent = view.text;
        if (sliderEl) {
            sliderEl.setAttribute("aria-valuetext", view.text);
            sliderEl.style.setProperty("--tradeoff-fill-start", view.fillStart);
            sliderEl.style.setProperty("--tradeoff-fill-end", view.fillEnd);
            sliderEl.classList?.toggle("is-centered", view.value === 50);
        }
    };

    const updateTradeoffLabels = () => {
        TRADEOFF_CONFIGS.forEach((config) => {
            updateTradeoffLabel(el[config.sliderProp], el[config.labelProp], state[config.sliderKey], config);
        });
    };

    const updateSliderVisibility = () => {
        if (el.unifitPrefsPanel) {
            reveal(el.unifitPrefsPanel, state.sort === "uni_ai");
        }
        updateUnifitPrefsCount();
        if (!el.sliderContainer) return;
        if (state.sort === "uni_ai") {
            el.sliderContainer.style.display = "block";
            updateTradeoffLabels();
        } else {
            el.sliderContainer.style.display = "none";
        }
    };

    /**
     * Show the "Relevance" sort option only while a search query is active; without a query
     * it behaves identically to Name A-Z.
     */
    const syncRelevanceSortOption = () => {
        if (!el.sortSelect) return;
        const hasQuery = Boolean(String(state.q || "").trim());
        let relOpt = el.sortSelect.querySelector('option[value="relevance"]');
        if (hasQuery) {
            if (!relOpt) {
                relOpt = document.createElement("option");
                relOpt.value = "relevance";
                relOpt.dataset.i18n = "universities.sort_relevance";
                const nameAscOpt = el.sortSelect.querySelector('option[value="name_asc"]');
                el.sortSelect.insertBefore(relOpt, nameAscOpt ? nameAscOpt.nextSibling : el.sortSelect.firstChild);
            }
            relOpt.textContent = t("universities.sort_relevance", "Relevance");
        } else {
            if (relOpt) relOpt.remove();
            if (state.sort === "relevance") state.sort = "name_asc";
        }
        el.sortSelect.value = state.sort;
        if (el.sortSelect.value !== state.sort) {
            state.sort = defaultSortMode;
            el.sortSelect.value = state.sort;
        }
        initCustomSelect("sortSelect");
    };

    const updateCityDropdown = (cities) => {
        if (!el.citySelect) return;
        const sortedCities = Array.isArray(cities) ? cities.toSorted((a, b) => a.localeCompare(b)) : [];
        const hasCities = sortedCities.length > 0;
        el.citySelect.disabled = !hasCities;
        setHtml(el.citySelect, renderSelectOptionsHtml({
            placeholderLabel: t("universities.all_cities", "All Cities"),
            items: sortedCities.map((city) => {
                const value = String(city || "");
                return { value, label: trCity(value) };
            }),
        }));
        if (el.cityDiv) {
            reveal(el.cityDiv, hasCities, hasCities ? { mode: "display", display: "block" } : { mode: "display" });
        }
        initCustomSelect("citySelect");
    };

    const updateCitiesForState = (country, region) => {
        const { cities } = resolveLocationOptions(country, region);
        updateCityDropdown(cities);
    };

    const updateLocationLogic = (country) => {
        if (!el.stateDiv) return;
        const { hasStates, states, cities } = resolveLocationOptions(country, "");
        if (!hasStates) {
            reveal(el.stateDiv, false, { mode: "display" });
            updateCityDropdown(cities);
            return;
        }
        reveal(el.stateDiv, true, { mode: "display", display: "block" });
        setHtml(el.stateSelect, renderSelectOptionsHtml({
            placeholderLabel: t("universities.any_state", "Any State"),
            items: states.map((stateName) => {
                const value = String(stateName || "");
                return { value, label: trState(value) };
            }),
        }));
        initCustomSelect("stateSelect");
        updateCityDropdown(cities);
    };

    const updateCountryOptions = () => {
        if (!el.countrySelect) return;
        const countries = Object.keys(CITY_OPTIONS_BY_COUNTRY).sort((a, b) => a.localeCompare(b));
        const currentVal = el.countrySelect.value || state.country;
        setHtml(el.countrySelect, renderSelectOptionsHtml({
            placeholderLabel: t("universities.global", "All countries"),
            items: countries.map((countryName) => {
                const value = String(countryName || "");
                return { value, label: trCountry(value) };
            }),
            selectedValue: currentVal,
        }));
        initCustomSelect("countrySelect");
    };

    const applySelectedCountryCascade = () => {
        if (el.countrySelect) el.countrySelect.value = state.country;
        updateLocationLogic(state.country);
        if (state.region && el.stateSelect) {
            el.stateSelect.value = state.region;
            updateCitiesForState(state.country, state.region);
        }
        if (state.city && el.citySelect) {
            el.citySelect.value = state.city;
        }
    };

    const refreshLocationLabels = () => {
        updateCountryOptions();
        if (!state.country) {
            if (el.countrySelect) el.countrySelect.value = "";
            if (el.stateSelect) el.stateSelect.value = "";
            if (el.citySelect) el.citySelect.value = "";
            updateLocationLogic("");
            return;
        }
        applySelectedCountryCascade();
        ["countrySelect", "stateSelect", "citySelect"].forEach((id) => initCustomSelect(id));
    };

    const applyFormValues = (syncBudgetSlider) => {
        if (el.qInput) el.qInput.value = state.q;
        syncSearchClearButton();
        if (el.countrySelect) el.countrySelect.value = state.country;
        if (el.stateSelect) el.stateSelect.value = state.region;
        if (el.citySelect) el.citySelect.value = state.city;
        if (el.sortSelect) {
            state.sort = normalizeSortMode(state.sort);
            syncRelevanceSortOption();
        }
        const studyLevelSelect = $("studyLevelSelect");
        if (studyLevelSelect) studyLevelSelect.value = state.study_level || "";
        const fundingTypeSelect = $("fundingTypeSelect");
        if (fundingTypeSelect) fundingTypeSelect.value = state.funding_type || "";
        const costBasisSelect = $("costBasisSelect");
        if (costBasisSelect) costBasisSelect.value = state.cost_basis;
        TRADEOFF_CONFIGS.forEach(({ sliderKey, sliderProp }) => {
            if (el[sliderProp]) el[sliderProp].value = state[sliderKey];
        });
        if (el.reviewedOnlyToggle) el.reviewedOnlyToggle.checked = Boolean(state.only_reviewed);
        if (!initialPrefsSyncDone) {
            initialPrefsSyncDone = true;
            if (el.unifitPrefsPanel && countActiveTradeoffs(state) > 0) {
                el.unifitPrefsPanel.open = true;
            }
        }
        syncSavedFilterButtons();
        syncBudgetSlider();
        CUSTOM_SELECT_IDS.forEach((id) => initCustomSelect(id));
        updateSliderVisibility();
        updateTradeoffLabels();
        updateMobileFilterUi();
    };

    return {
        updateUnifitPrefsCount,
        updateMobileFilterUi,
        updateTradeoffLabel,
        updateTradeoffLabels,
        updateSliderVisibility,
        syncRelevanceSortOption,
        updateCityDropdown,
        updateCitiesForState,
        updateLocationLogic,
        updateCountryOptions,
        applySelectedCountryCascade,
        refreshLocationLabels,
        applyFormValues,
    };
}
