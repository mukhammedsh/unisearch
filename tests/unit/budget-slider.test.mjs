import "./setup.mjs";
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  clampBudgetInputChange,
  clampBudgetRangeOnSlide,
  computeBudgetSliderLabels,
  computeBudgetTrackGradient,
  convertBudgetRangeForCurrency,
  createBudgetSliderController,
  formatBudgetThumbPosition,
  resolveActiveBudgetThumbLayer,
  resolveBudgetThumbFromPointer,
} from "../../frontend/javascript/pages/universities/budget-slider.js";

function createInputStub(initial = "") {
  const listeners = new Map();
  const attrs = new Map();
  return {
    value: String(initial),
    min: "",
    max: "",
    step: "",
    placeholder: "",
    attrs,
    setAttribute(k, v) { attrs.set(k, String(v)); },
    getAttribute(k) { return attrs.get(k) ?? null; },
    addEventListener(type, fn, opts) {
      const list = listeners.get(type) || [];
      const entry = { fn };
      list.push(entry);
      listeners.set(type, list);
      if (opts?.signal) {
        opts.signal.addEventListener("abort", () => {
          const cur = listeners.get(type) || [];
          const idx = cur.indexOf(entry);
          if (idx >= 0) cur.splice(idx, 1);
        }, { once: true });
      }
    },
    dispatch(type) {
      for (const entry of [...(listeners.get(type) || [])]) entry.fn();
    },
    listenerCount(type) {
      return (listeners.get(type) || []).length;
    },
  };
}

describe("budget-slider pure calculations", () => {
  test("formatBudgetThumbPosition centers midpoint and offsets ends by half thumb width", () => {
    assert.equal(formatBudgetThumbPosition(0.5, 18), "50.00%");
    assert.equal(formatBudgetThumbPosition(0, 18), "calc(0.00% + 9.00px)");
    assert.equal(formatBudgetThumbPosition(1, 18), "calc(100.00% - 9.00px)");
    assert.equal(formatBudgetThumbPosition(-0.5, 18), "calc(0.00% + 9.00px)");
    assert.equal(formatBudgetThumbPosition(1.5, 18), "calc(100.00% - 9.00px)");
  });

  test("computeBudgetTrackGradient computes ratios and active gradient span", () => {
    const result = computeBudgetTrackGradient({
      minValue: 25000,
      maxValue: 75000,
      minLimit: 0,
      maxLimit: 100000,
      inactiveColor: "#ccc",
      activeColor: "#06c",
    });
    assert.equal(result.r1, 0.25);
    assert.equal(result.r2, 0.75);
    assert.equal(result.pos1, "calc(25.00% + 4.50px)");
    assert.equal(result.pos2, "calc(75.00% - 4.50px)");
    assert.ok(result.background.startsWith("linear-gradient(to right, #ccc 0%, #ccc calc(25.00% + 4.50px), #06c"));
    assert.ok(result.background.endsWith("#ccc 100%)"));
  });

  test("clampBudgetRangeOnSlide preserves minimum step gap for both min and max thumbs", () => {
    const limits = { min: 0, max: 100000, step: 500 };
    assert.deepEqual(
      clampBudgetRangeOnSlide({ minValue: 20000, maxValue: 50000, limits, activeThumb: "min" }),
      { min: 20000, max: 50000 }
    );
    assert.deepEqual(
      clampBudgetRangeOnSlide({ minValue: 50000, maxValue: 50000, limits, activeThumb: "min" }),
      { min: 49500, max: 50000 }
    );
    assert.deepEqual(
      clampBudgetRangeOnSlide({ minValue: 49800, maxValue: 50000, limits, activeThumb: "max" }),
      { min: 49800, max: 50300 }
    );
    assert.deepEqual(
      clampBudgetRangeOnSlide({ minValue: 100000, maxValue: 100000, limits, activeThumb: "max" }),
      { min: 100000, max: 100000 }
    );
  });

  test("clampBudgetInputChange parses grouped digits, enforces gap, and falls back on invalid text", () => {
    const limits = { min: 0, max: 100000, step: 100 };
    const validMin = clampBudgetInputChange({ rawValue: "15 000", otherValue: 40000, limits, side: "min" });
    assert.equal(validMin.value, 15000);
    assert.ok(validMin.formatted.includes("15"));

    const collidingMin = clampBudgetInputChange({ rawValue: "45000", otherValue: 40000, limits, side: "min" });
    assert.equal(collidingMin.value, 39900);

    const collidingMax = clampBudgetInputChange({ rawValue: "10000", otherValue: 20000, limits, side: "max" });
    assert.equal(collidingMax.value, 20100);

    const invalidMax = clampBudgetInputChange({ rawValue: "abc", otherValue: 0, limits, side: "max" });
    assert.equal(invalidMax.value, 100000);
  });

  test("computeBudgetSliderLabels marks open-ended max at upper limit", () => {
    const limits = { min: 0, max: 100000 };
    const open = computeBudgetSliderLabels({
      minValue: 5000,
      maxValue: 100000,
      limits,
      currency: "USD",
      formatAmount: (n) => `$${n}`,
      formatMaxOpen: (amount) => `${amount} or more`,
    });
    assert.equal(open.openEnded, true);
    assert.equal(open.minText, "$5000");
    assert.equal(open.maxText, "$100000+");
    assert.equal(open.maxAriaText, "$100000 or more");

    const bounded = computeBudgetSliderLabels({
      minValue: 5000,
      maxValue: 40000,
      limits,
      currency: "USD",
      formatAmount: (n) => `$${n}`,
      formatMaxOpen: (amount) => `${amount} or more`,
    });
    assert.equal(bounded.openEnded, false);
    assert.equal(bounded.maxText, "$40000");
    assert.equal(bounded.maxAriaText, "$40000");
  });

  test("convertBudgetRangeForCurrency preserves boundary saturation and minimum step separation", () => {
    const oldLimits = { min: 0, max: 100000, step: 100 };
    const newLimits = { min: 0, max: 45000000, step: 50000 };
    const fakeConvert = (amount, from, to) => {
      if (from === to) return amount;
      if (from === "USD" && to === "KZT") return amount * 450;
      if (from === "KZT" && to === "USD") return amount / 450;
      return amount;
    };

    assert.deepEqual(
      convertBudgetRangeForCurrency({
        minValue: 0,
        maxValue: 100000,
        oldCurrency: "USD",
        oldLimits,
        newCurrency: "KZT",
        newLimits,
        convertAmount: fakeConvert,
      }),
      { min: 0, max: 45000000 }
    );

    const mid = convertBudgetRangeForCurrency({
      minValue: 10000,
      maxValue: 20000,
      oldCurrency: "USD",
      oldLimits,
      newCurrency: "KZT",
      newLimits,
      convertAmount: fakeConvert,
    });
    assert.equal(mid.min, 4500000);
    assert.equal(mid.max, 9000000);

    // Collapsing range near upper bound still preserves >= 1 step gap.
    const tightAtTop = convertBudgetRangeForCurrency({
      minValue: 99990,
      maxValue: 99995,
      oldCurrency: "USD",
      oldLimits,
      newCurrency: "KZT",
      newLimits,
      convertAmount: fakeConvert,
    });
    assert.equal(tightAtTop.max - tightAtTop.min, 50000);
    assert.equal(tightAtTop.max, 45000000);

    // Collapsing range in the middle bumps max up by 1 step.
    const tightInMiddle = convertBudgetRangeForCurrency({
      minValue: 5000,
      maxValue: 5001,
      oldCurrency: "USD",
      oldLimits,
      newCurrency: "KZT",
      newLimits,
      convertAmount: fakeConvert,
    });
    assert.equal(tightInMiddle.max - tightInMiddle.min, 50000);
  });

  test("resolveBudgetThumbFromPointer maps track clicks to nearest thumb and snaps to step", () => {
    const limits = { min: 0, max: 100000, step: 500 };
    const leftPick = resolveBudgetThumbFromPointer({
      clientX: 39,
      rectLeft: 10,
      rectWidth: 218,
      minValue: 10000,
      maxValue: 80000,
      limits,
    });
    assert.equal(leftPick.activeThumb, "min");
    assert.equal(leftPick.value, 10000);

    const rightPick = resolveBudgetThumbFromPointer({
      clientX: 199,
      rectLeft: 10,
      rectWidth: 218,
      minValue: 10000,
      maxValue: 80000,
      limits,
    });
    assert.equal(rightPick.activeThumb, "max");
    assert.equal(rightPick.value, 90000);

    const midCloserToMin = resolveBudgetThumbFromPointer({
      clientX: 69,
      rectLeft: 10,
      rectWidth: 218,
      minValue: 10000,
      maxValue: 80000,
      limits,
    });
    assert.equal(midCloserToMin.activeThumb, "min");
    assert.equal(midCloserToMin.value, 25000);
  });

  test("resolveActiveBudgetThumbLayer keeps overlapping edge thumbs separable", () => {
    const limits = { min: 0, max: 100000, step: 100 };
    assert.equal(
      resolveActiveBudgetThumbLayer({ minValue: 99900, maxValue: 100000, limits, preferredThumb: "max" }),
      "min"
    );
    assert.equal(
      resolveActiveBudgetThumbLayer({ minValue: 0, maxValue: 100, limits, preferredThumb: "min" }),
      "max"
    );
    assert.equal(
      resolveActiveBudgetThumbLayer({ minValue: 20000, maxValue: 70000, limits, preferredThumb: "min" }),
      "min"
    );
  });
});

describe("createBudgetSliderController DOM binding & lifecycle", () => {
  test("updates DOM bounds, handles slider/input changes, converts currency, and cleans up via AbortSignal", () => {
    const originalGetComputedStyle = global.getComputedStyle;
    global.getComputedStyle = () => ({
      getPropertyValue: (prop) => (prop === "--slider-track-active" ? "#111" : "#eee"),
    });

    let currency = "USD";
    let limits = { min: 0, max: 100000, step: 100 };
    let refetchCalls = 0;
    let persistCalls = 0;
    const state = { min_tuition: 0, max_tuition: 100000, currency: "USD" };
    const el = {
      minSlider: createInputStub("0"),
      maxSlider: createInputStub("100000"),
      minInput: createInputStub("0"),
      maxInput: createInputStub("100000"),
      minCostLabel: { textContent: "" },
      maxCostLabel: { textContent: "" },
      track: { style: { background: "" } },
    };

    const controller = createBudgetSliderController({
      el,
      state,
      catalogQuery: {
        state,
        commitFilterChange: () => { refetchCalls += 1; },
        persist: () => { persistCalls += 1; },
      },
      getCurrentCurrency: () => currency,
      setCurrentCurrency: (next) => { currency = next; },
      getCurrentLimits: () => limits,
      setCurrentLimits: (next) => { limits = next; },
    });

    const ac = new AbortController();
    try {
      controller.applyBounds(limits);
      controller.syncFromState();
      controller.bindEvents(ac.signal);

      assert.equal(el.minSlider.max, "100000");
      assert.ok(el.track.style.background.includes("#111"));
      assert.ok(el.maxCostLabel.textContent.endsWith("+"));

      // Slide min thumb past max thumb -> clamped to max - step.
      el.minSlider.value = "100000";
      el.minSlider.dispatch("input");
      assert.equal(state.min_tuition, 99900);

      // Edit max input -> updates slider, state, and calls refetch.
      el.minSlider.value = "10000";
      el.minSlider.dispatch("input");
      el.maxInput.value = "50 000";
      el.maxInput.dispatch("change");
      assert.equal(state.max_tuition, 50000);
      assert.equal(el.maxSlider.value, "50000");
      assert.equal(refetchCalls, 1);

      // Same currency is a no-op; switching currency converts and returns true.
      assert.equal(controller.handleCurrencyChanged({ detail: { currency: "USD" } }), false);
      assert.equal(controller.handleCurrencyChanged({ detail: { currency: "EUR" } }), true);
      assert.equal(currency, "EUR");
      assert.equal(state.currency, "EUR");
      assert.equal(persistCalls, 1);

      // Aborting removes all bound listeners.
      ac.abort();
      assert.equal(el.minSlider.listenerCount("input"), 0);
      assert.equal(el.maxSlider.listenerCount("change"), 0);
      assert.equal(el.minInput.listenerCount("change"), 0);
      assert.equal(el.maxInput.listenerCount("change"), 0);
    } finally {
      ac.abort();
      global.getComputedStyle = originalGetComputedStyle;
    }
  });
});
