/* frontend/javascript/pages/universities/budget-slider.js */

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
 * Pick which thumb a track pointer coordinate targets and snap that coordinate to the active step.
 * @param {{
 *   clientX: number,
 *   rectLeft: number,
 *   rectWidth: number,
 *   minValue: number,
 *   maxValue: number,
 *   limits: { min: number, max: number, step: number },
 *   thumbSize?: number,
 *   isRtl?: boolean,
 * }} input
 * @returns {{ activeThumb: "min" | "max", value: number }}
 */
export function resolveBudgetThumbFromPointer({
    clientX,
    rectLeft,
    rectWidth,
    minValue,
    maxValue,
    limits,
    thumbSize = DEFAULT_THUMB_SIZE_PX,
    isRtl = false,
}) {
    const minLimit = Number(limits.min) || 0;
    const maxLimit = Number(limits.max) || 100000;
    const step = Math.max(1, Number(limits.step) || 1);
    const usableWidth = Math.max(1, Number(rectWidth) - thumbSize);
    const rawRatio = Math.max(0, Math.min(1, (Number(clientX) - (Number(rectLeft) + thumbSize / 2)) / usableWidth));
    const ratio = isRtl ? 1 - rawRatio : rawRatio;
    const rawValue = minLimit + ratio * (maxLimit - minLimit);
    const value = Math.max(
        minLimit,
        Math.min(maxLimit, Math.round((rawValue - minLimit) / step) * step + minLimit)
    );
    const curMin = Number.isFinite(Number(minValue)) ? Number(minValue) : minLimit;
    const curMax = Number.isFinite(Number(maxValue)) ? Number(maxValue) : maxLimit;
    let activeThumb;
    if (value <= curMin) {
        activeThumb = "min";
    } else if (value >= curMax) {
        activeThumb = "max";
    } else {
        activeThumb = Math.abs(value - curMin) <= Math.abs(curMax - value) ? "min" : "max";
    }
    return { activeThumb, value };
}

/**
 * Decide which thumb input sits on top so overlapping thumbs at track edges stay separable.
 * @param {{
 *   minValue: number,
 *   maxValue: number,
 *   limits: { min: number, max: number, step: number },
 *   preferredThumb?: "min" | "max",
 * }} input
 * @returns {"min" | "max"}
 */
export function resolveActiveBudgetThumbLayer({
    minValue,
    maxValue,
    limits,
    preferredThumb = "max",
}) {
    const minLimit = Number(limits.min) || 0;
    const maxLimit = Number(limits.max) || 100000;
    const step = Math.max(1, Number(limits.step) || 1);
    const curMin = Number(minValue);
    const curMax = Number(maxValue);
    if (curMax >= maxLimit && curMin >= maxLimit - step * 2) return "min";
    if (curMin <= minLimit && curMax <= minLimit + step * 2) return "max";
    return preferredThumb === "min" ? "min" : "max";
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
 * Create a track pointerdown handler that jumps the closest thumb and supports continuous drag.
 * @param {{
 *   sliderContainer: Element,
 *   minSlider: HTMLInputElement,
 *   maxSlider: HTMLInputElement,
 *   getCurrentLimits: () => { min: number, max: number, step: number },
 *   onThumbValue: (activeThumb: "min" | "max", value: number) => void,
 *   onCommit: () => void,
 *   signal?: AbortSignal,
 * }} options
 */
function createTrackPointerDownHandler({
    sliderContainer,
    minSlider,
    maxSlider,
    getCurrentLimits,
    onThumbValue,
    onCommit,
    signal,
}) {
    const readIsRtl = () => (typeof getComputedStyle === "function"
        ? getComputedStyle(sliderContainer).direction === "rtl"
        : false);

    const resolveAt = (clientX, rect) => resolveBudgetThumbFromPointer({
        clientX,
        rectLeft: rect.left,
        rectWidth: rect.width,
        minValue: Number(minSlider.value) || 0,
        maxValue: Number(maxSlider.value) || getCurrentLimits().max,
        limits: getCurrentLimits(),
        isRtl: readIsRtl(),
    });

    return (event) => {
        if (event.target === minSlider || event.target === maxSlider) return;
        if (event.pointerType === "mouse" && event.button !== 0) return;
        event.preventDefault();
        const rect = sliderContainer.getBoundingClientRect();
        if (!rect || rect.width <= 0) return;
        const { activeThumb, value } = resolveAt(event.clientX, rect);
        onThumbValue(activeThumb, value);
        const targetSlider = activeThumb === "min" ? minSlider : maxSlider;
        targetSlider.focus?.({ preventScroll: true });

        const dragAc = new AbortController();
        const onAbort = () => dragAc.abort();
        signal?.addEventListener("abort", onAbort, { once: true });
        const onMove = (moveEvent) => {
            if (moveEvent.pointerId !== event.pointerId) return;
            const liveRect = sliderContainer.getBoundingClientRect();
            if (!liveRect || liveRect.width <= 0) return;
            onThumbValue(activeThumb, resolveAt(moveEvent.clientX, liveRect).value);
        };
        const onFinish = (endEvent) => {
            if (endEvent.pointerId !== event.pointerId) return;
            dragAc.abort();
            signal?.removeEventListener("abort", onAbort);
            onCommit();
        };
        window.addEventListener("pointermove", onMove, { signal: dragAc.signal });
        window.addEventListener("pointerup", onFinish, { signal: dragAc.signal });
        window.addEventListener("pointercancel", onFinish, { signal: dragAc.signal });
    };
}

/**
 * DOM controller for the dual-thumb tuition range slider and paired numeric inputs.
 * @param {{
 *   el: Record<string, any>,
 *   state: Record<string, any>,
 *   catalogQuery: ReturnType<import("./catalog-query.js").createCatalogQuery>,
 *   getCurrentCurrency: () => string,
 *   setCurrentCurrency: (currency: string) => void,
 *   getCurrentLimits: () => { min: number, max: number, step: number },
 *   setCurrentLimits: (limits: { min: number, max: number, step: number }) => void,
 * }} options
 */
export function createBudgetSliderController({
    el,
    state,
    catalogQuery,
    getCurrentCurrency,
    setCurrentCurrency,
    getCurrentLimits,
    setCurrentLimits,
}) {
    const commit = catalogQuery.commitFilterChange;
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

    let preferredThumb = "max";

    const syncThumbLayer = () => {
        if (!el.minSlider || !el.maxSlider) return;
        const activeLayer = resolveActiveBudgetThumbLayer({
            minValue: Number(el.minSlider.value) || 0,
            maxValue: Number(el.maxSlider.value) || 0,
            limits: getCurrentLimits(),
            preferredThumb,
        });
        el.minSlider.classList?.toggle("is-active-thumb", activeLayer === "min");
        el.maxSlider.classList?.toggle("is-active-thumb", activeLayer === "max");
    };

    const syncFromState = () => {
        if (el.minSlider) el.minSlider.value = state.min_tuition;
        if (el.maxSlider) el.maxSlider.value = state.max_tuition;
        if (el.minInput) el.minInput.value = formatTuitionInput(state.min_tuition);
        if (el.maxInput) el.maxInput.value = formatTuitionInput(state.max_tuition);
        fillTrack();
        updateLabels();
        syncThumbLayer();
    };

    const handleSlide = (activeThumb) => {
        preferredThumb = activeThumb;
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
        syncThumbLayer();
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
        preferredThumb = side;
        fillTrack();
        updateLabels();
        syncThumbLayer();
        commit();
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
        catalogQuery.persist();
        fillTrack();
        updateLabels();
        syncThumbLayer();
        return true;
    };

    const bindEvents = (signal) => {
        const listenerOpts = signal ? { signal } : undefined;
        if (el.minSlider && el.maxSlider) {
            el.minSlider.addEventListener("input", () => handleSlide("min"), listenerOpts);
            el.maxSlider.addEventListener("input", () => handleSlide("max"), listenerOpts);
            el.minSlider.addEventListener("change", () => commit(), listenerOpts);
            el.maxSlider.addEventListener("change", () => commit(), listenerOpts);
            el.minSlider.addEventListener("pointerdown", () => { preferredThumb = "min"; syncThumbLayer(); }, listenerOpts);
            el.maxSlider.addEventListener("pointerdown", () => { preferredThumb = "max"; syncThumbLayer(); }, listenerOpts);
            el.minSlider.addEventListener("focus", () => { preferredThumb = "min"; syncThumbLayer(); }, listenerOpts);
            el.maxSlider.addEventListener("focus", () => { preferredThumb = "max"; syncThumbLayer(); }, listenerOpts);
        }
        const sliderContainer = el.budgetSliderContainer || el.track?.parentElement;
        if (sliderContainer && el.minSlider && el.maxSlider) {
            const onTrackPointerDown = createTrackPointerDownHandler({
                sliderContainer,
                minSlider: el.minSlider,
                maxSlider: el.maxSlider,
                getCurrentLimits,
                onThumbValue: (activeThumb, value) => {
                    const targetSlider = activeThumb === "min" ? el.minSlider : el.maxSlider;
                    targetSlider.value = String(value);
                    handleSlide(activeThumb);
                },
                onCommit: () => commit(),
                signal,
            });
            sliderContainer.addEventListener("pointerdown", onTrackPointerDown, listenerOpts);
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
