/* frontend/javascript/pages/universities/budget-slider.js */

import { saveFilters } from "../../utils.js";
import { tFormat } from "../../i18n.js";
import {
    convert,
    formatMoney,
    getFilterLimits,
    getPreferredCurrency,
} from "../../currency.js";
import {
    clampTuition,
    formatTuitionInput,
    parseTuitionInput,
} from "./query-state.js";

const DEFAULT_THUMB_SIZE_PX = 18;

/**
 * Compute the CSS track offset position for a slider thumb ratio in [0, 1].
 * @param {number} ratio
 * @param {number} [thumbSize]
 * @returns {string}
 */
export function formatBudgetThumbPosition(ratio, thumbSize = DEFAULT_THUMB_SIZE_PX) {
    const clamped = Math.max(0, Math.min(1, Number(ratio) || 0));
    const pct = (clamped * 100).toFixed(2);
    const offset = (0.5 - clamped) * thumbSize;
    if (Math.abs(offset) < 0.001) return `${pct}%`;
    const sign = offset >= 0 ? "+" : "-";
    return `calc(${pct}% ${sign} ${Math.abs(offset).toFixed(2)}px)`;
}

/**
 * Compute normalized track ratios, thumb positions, and CSS linear-gradient string
 * for the dual-thumb tuition range slider.
 * @param {{
 *   minValue: number,
 *   maxValue: number,
 *   minLimit: number,
 *   maxLimit: number,
 *   inactiveColor: string,
 *   activeColor: string,
 *   thumbSize?: number,
 * }} input
 * @returns {{ r1: number, r2: number, pos1: string, pos2: string, background: string }}
 */
export function computeBudgetTrackGradient({
    minValue,
    maxValue,
    minLimit,
    maxLimit,
    inactiveColor,
    activeColor,
    thumbSize = DEFAULT_THUMB_SIZE_PX,
}) {
    const low = Number(minLimit) || 0;
    const high = Number(maxLimit) || 100000;
    const span = Math.max(1, high - low);
    const r1 = Math.max(0, Math.min(1, ((Number(minValue) || 0) - low) / span));
    const r2 = Math.max(0, Math.min(1, ((Number(maxValue) || 0) - low) / span));
    const pos1 = formatBudgetThumbPosition(r1, thumbSize);
    const pos2 = formatBudgetThumbPosition(r2, thumbSize);
    const background = `linear-gradient(to right, ${inactiveColor} 0%, ${inactiveColor} ${pos1}, ${activeColor} ${pos1}, ${activeColor} ${pos2}, ${inactiveColor} ${pos2}, ${inactiveColor} 100%)`;
    return { r1, r2, pos1, pos2, background };
}

/**
 * Enforce minimum step separation when dragging either the min or max slider thumb.
 * @param {{
 *   minValue: unknown,
 *   maxValue: unknown,
 *   limits: { min: number, max: number, step: number },
 *   activeThumb: "min" | "max",
 * }} input
 * @returns {{ min: number, max: number }}
 */
export function clampBudgetRangeOnSlide({ minValue, maxValue, limits, activeThumb }) {
    const gap = limits.step;
    let min = Number.parseInt(String(minValue), 10) || 0;
    let max = Number.parseInt(String(maxValue), 10) || limits.max;
    if (max - min < gap) {
        if (activeThumb === "min") {
            min = Math.max(limits.min, max - gap);
        } else {
            max = Math.min(limits.max, min + gap);
        }
    }
    return { min, max };
}

/**
 * Parse and clamp a typed tuition bound while maintaining at least one step gap
 * relative to the opposite bound.
 * @param {{
 *   rawValue: unknown,
 *   otherValue: unknown,
 *   limits: { min: number, max: number, step: number },
 *   side: "min" | "max",
 * }} input
 * @returns {{ value: number, formatted: string }}
 */
export function clampBudgetInputChange({ rawValue, otherValue, limits, side }) {
    const gap = limits.step;
    if (side === "min") {
        let value = clampTuition(parseTuitionInput(rawValue), limits, limits.min);
        const maxVal = Number.parseInt(String(otherValue), 10) || limits.max;
        if (value > maxVal - gap) {
            value = Math.max(limits.min, maxVal - gap);
        }
        return { value, formatted: formatTuitionInput(value) };
    }
    let value = clampTuition(parseTuitionInput(rawValue), limits, limits.max);
    const minVal = Number.parseInt(String(otherValue), 10) || 0;
    if (value < minVal + gap) {
        value = Math.min(limits.max, minVal + gap);
    }
    return { value, formatted: formatTuitionInput(value) };
}

/**
 * Format display labels and accessible aria-valuetext strings for the tuition slider bounds.
 * @param {{
 *   minValue: number,
 *   maxValue: number,
 *   limits: { min: number, max: number },
 *   currency: string,
 *   formatAmount?: (amount: number, currency: string) => string,
 *   formatMaxOpen?: (amount: string) => string,
 * }} input
 * @returns {{ minText: string, maxText: string, minAriaText: string, maxAriaText: string, openEnded: boolean }}
 */
export function computeBudgetSliderLabels({
    minValue,
    maxValue,
    limits,
    currency,
    formatAmount = formatMoney,
    formatMaxOpen = (amount) => tFormat("universities.cost.max_open", { amount }),
}) {
    const min = Number(minValue) || 0;
    const max = Number(maxValue) || limits.max;
    const formattedMin = formatAmount(min, currency);
    const formattedMax = formatAmount(max, currency);
    // At the right edge the filter has no upper limit, so pricier universities still match.
    const openEnded = max >= limits.max;
    return {
        minText: formattedMin,
        maxText: openEnded ? `${formattedMax}+` : formattedMax,
        minAriaText: formattedMin,
        maxAriaText: openEnded ? formatMaxOpen(formattedMax) : formattedMax,
        openEnded,
    };
}

/**
 * Convert an active tuition filter range from one currency to another while preserving
 * boundary saturation at min/max limits and step separation.
 * @param {{
 *   minValue: number,
 *   maxValue: number,
 *   oldCurrency: string,
 *   oldLimits: { min: number, max: number, step: number },
 *   newCurrency: string,
 *   newLimits: { min: number, max: number, step: number },
 *   convertAmount?: (amount: number, from: string, to: string) => number,
 * }} input
 * @returns {{ min: number, max: number }}
 */
export function convertBudgetRangeForCurrency({
    minValue,
    maxValue,
    oldCurrency,
    oldLimits,
    newCurrency,
    newLimits,
    convertAmount = convert,
}) {
    const wasAtMin = !Number.isFinite(minValue) || minValue <= oldLimits.min;
    const wasAtMax = !Number.isFinite(maxValue) || maxValue >= oldLimits.max;

    const usdMin = convertAmount(minValue, oldCurrency, "USD");
    const usdMax = convertAmount(maxValue, oldCurrency, "USD");
    const convertedMin = convertAmount(usdMin, "USD", newCurrency);
    const convertedMax = convertAmount(usdMax, "USD", newCurrency);

    const step = newLimits.step || 1;
    let clampedMin = wasAtMin
        ? newLimits.min
        : Math.max(newLimits.min, Math.min(newLimits.max, Math.round(convertedMin / step) * step));
    let clampedMax = wasAtMax
        ? newLimits.max
        : Math.max(newLimits.min, Math.min(newLimits.max, Math.round(convertedMax / step) * step));

    if (clampedMax - clampedMin < step) {
        if (clampedMin + step <= newLimits.max) {
            clampedMax = clampedMin + step;
        } else {
            clampedMin = Math.max(newLimits.min, clampedMax - step);
        }
    }

    return { min: clampedMin, max: clampedMax };
}

/**
 * DOM controller for the dual-thumb tuition range slider and paired numeric inputs.
 * @param {{
 *   el: Record<string, any>,
 *   state: Record<string, any>,
 *   getCurrentCurrency: () => string,
 *   setCurrentCurrency: (currency: string) => void,
 *   getCurrentLimits: () => { min: number, max: number, step: number },
 *   setCurrentLimits: (limits: { min: number, max: number, step: number }) => void,
 *   refetch: () => void,
 * }} options
 */
export function createBudgetSliderController({
    el,
    state,
    getCurrentCurrency,
    setCurrentCurrency,
    getCurrentLimits,
    setCurrentLimits,
    refetch,
}) {
    const updateLabels = () => {
        const limits = getCurrentLimits();
        const currency = getCurrentCurrency() || getPreferredCurrency();
        const labels = computeBudgetSliderLabels({
            minValue: el.minSlider ? el.minSlider.value : state.min_tuition,
            maxValue: el.maxSlider ? el.maxSlider.value : state.max_tuition,
            limits,
            currency,
        });
        if (el.minCostLabel) el.minCostLabel.textContent = labels.minText;
        if (el.maxCostLabel) el.maxCostLabel.textContent = labels.maxText;
        if (el.minSlider) el.minSlider.setAttribute("aria-valuetext", labels.minAriaText);
        if (el.maxSlider) el.maxSlider.setAttribute("aria-valuetext", labels.maxAriaText);
    };

    const applyBounds = (limits) => {
        setCurrentLimits(limits);
        [el.minSlider, el.maxSlider, el.minInput, el.maxInput].forEach((input) => {
            if (!input) return;
            input.min = String(limits.min);
            input.max = String(limits.max);
            input.step = String(limits.step);
        });
        if (el.minInput) el.minInput.placeholder = String(limits.min);
        if (el.maxInput) el.maxInput.placeholder = String(limits.max);
        updateLabels();
    };

    const fillTrack = () => {
        if (!el.minSlider || !el.maxSlider || !el.track) return;
        const limits = getCurrentLimits();
        const styles = getComputedStyle(el.track);
        const { background } = computeBudgetTrackGradient({
            minValue: Number(el.minSlider.value) || 0,
            maxValue: Number(el.maxSlider.value) || 0,
            minLimit: Number(el.minSlider.min) || limits.min || 0,
            maxLimit: Number(el.maxSlider.max) || limits.max || 100000,
            inactiveColor: styles.getPropertyValue("--slider-track-inactive").trim(),
            activeColor: styles.getPropertyValue("--slider-track-active").trim(),
        });
        el.track.style.background = background;
    };

    const syncFromState = () => {
        if (el.minSlider) el.minSlider.value = state.min_tuition;
        if (el.maxSlider) el.maxSlider.value = state.max_tuition;
        if (el.minInput) el.minInput.value = formatTuitionInput(state.min_tuition);
        if (el.maxInput) el.maxInput.value = formatTuitionInput(state.max_tuition);
        fillTrack();
        updateLabels();
    };

    const handleSlide = (activeThumb) => {
        const { min, max } = clampBudgetRangeOnSlide({
            minValue: el.minSlider.value,
            maxValue: el.maxSlider.value,
            limits: getCurrentLimits(),
            activeThumb,
        });
        if (activeThumb === "min") {
            el.minSlider.value = String(min);
            el.minInput.value = formatTuitionInput(el.minSlider.value);
            state.min_tuition = Number(el.minSlider.value);
        } else {
            el.maxSlider.value = String(max);
            el.maxInput.value = formatTuitionInput(el.maxSlider.value);
            state.max_tuition = Number(el.maxSlider.value);
        }
        fillTrack();
        updateLabels();
    };

    const handleInputChange = (side) => {
        const isMin = side === "min";
        const inputEl = isMin ? el.minInput : el.maxInput;
        const sliderEl = isMin ? el.minSlider : el.maxSlider;
        const otherSliderEl = isMin ? el.maxSlider : el.minSlider;
        const { value, formatted } = clampBudgetInputChange({
            rawValue: inputEl.value,
            otherValue: otherSliderEl?.value,
            limits: getCurrentLimits(),
            side,
        });
        inputEl.value = formatted;
        if (sliderEl) sliderEl.value = String(value);
        if (isMin) state.min_tuition = value;
        else state.max_tuition = value;
        fillTrack();
        updateLabels();
        refetch();
    };

    const handleCurrencyChanged = (event) => {
        const newCurrency = String(event?.detail?.currency || event?.detail?.preferredCurrency || getPreferredCurrency() || "USD").trim().toUpperCase();
        const oldCurrency = getCurrentCurrency() || "USD";
        if (newCurrency === oldCurrency) return false;

        const oldMin = Number(el.minSlider ? el.minSlider.value : state.min_tuition);
        const oldMax = Number(el.maxSlider ? el.maxSlider.value : state.max_tuition);
        const oldLimits = getCurrentLimits() || getFilterLimits(oldCurrency);
        const newLimits = getFilterLimits(newCurrency);
        setCurrentLimits(newLimits);
        setCurrentCurrency(newCurrency);

        const { min: clampedMin, max: clampedMax } = convertBudgetRangeForCurrency({
            minValue: oldMin,
            maxValue: oldMax,
            oldCurrency,
            oldLimits,
            newCurrency,
            newLimits,
        });

        applyBounds(newLimits);
        if (el.minSlider) el.minSlider.value = String(clampedMin);
        if (el.maxSlider) el.maxSlider.value = String(clampedMax);
        if (el.minInput) el.minInput.value = formatTuitionInput(clampedMin);
        if (el.maxInput) el.maxInput.value = formatTuitionInput(clampedMax);
        state.min_tuition = clampedMin;
        state.max_tuition = clampedMax;
        state.currency = newCurrency;
        saveFilters(state);
        fillTrack();
        updateLabels();
        return true;
    };

    const bindEvents = (signal) => {
        const listenerOpts = signal ? { signal } : undefined;
        if (el.minSlider && el.maxSlider) {
            el.minSlider.addEventListener("input", () => handleSlide("min"), listenerOpts);
            el.maxSlider.addEventListener("input", () => handleSlide("max"), listenerOpts);
            el.minSlider.addEventListener("change", () => refetch(), listenerOpts);
            el.maxSlider.addEventListener("change", () => refetch(), listenerOpts);
        }
        el.minInput?.addEventListener("change", () => handleInputChange("min"), listenerOpts);
        el.maxInput?.addEventListener("change", () => handleInputChange("max"), listenerOpts);
    };

    return {
        applyBounds,
        updateLabels,
        fillTrack,
        syncFromState,
        handleCurrencyChanged,
        bindEvents,
    };
}
