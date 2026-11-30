import "./setup.mjs";
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { LANG_CONFIG } from "../../frontend/javascript/utils.js";
import {
  buildLanguageDraftFromValues,
  computeBreakdownAutoScore,
  findExistingLanguageEntryIndex,
  formatLanguageSavedToast,
  getNormalizedLanguageEntries,
  isLanguageEditorDirty,
  isValidLanguageTakenOn,
  mergeValidatedLanguageEntry,
  postLanguageValidation,
  removeLanguageEntryByKey,
  resolveDeepLinkLanguageTarget,
  validateLanguageSubmission,
} from "../../frontend/javascript/components/profile/languages-model.js";
import {
  computeExamUiState,
  normalizeDecimalInput,
  populateSelectOptions,
  renderBreakdownSectionFieldsHtml,
  renderLanguageListHtml,
  renderLanguageListItemHtml,
  shouldSubmitLanguageOnEnter,
} from "../../frontend/javascript/components/profile/languages-render.js";
import { initLanguagesPanel } from "../../frontend/javascript/languages.js";

const SAMPLE_CFG = {
  languages: [
    { code: "en", name: "English" },
    { code: "de", name: "German" },
  ],
  proof_kinds: [
    { id: "native", label: "Native" },
    { id: "cefr", label: "CEFR" },
    { id: "exam", label: "Exam" },
  ],
  language_exams: {
    en: [
      {
        id: "IELTS",
        min: 0,
        max: 9,
        step: 0.5,
        input_mode: "subject_breakdown",
        breakdown_scheme: {
          parent_score_label: "Overall",
          total_strategy: "use_parent_score",
          auto_total_strategy: "average",
          fixed_components: [
            { exam: "IELTS_LISTENING", label: "Listening" },
            { exam: "IELTS_READING", label: "Reading" },
            { exam: "IELTS_WRITING", label: "Writing" },
            { exam: "IELTS_SPEAKING", label: "Speaking" },
          ],
        },
      },
      { id: "IELTS_LISTENING", min: 0, max: 9, step: 0.5, hidden: true },
      { id: "IELTS_READING", min: 0, max: 9, step: 0.5, hidden: true },
      { id: "IELTS_WRITING", min: 0, max: 9, step: 0.5, hidden: true },
      { id: "IELTS_SPEAKING", min: 0, max: 9, step: 0.5, hidden: true },
      { id: "Cambridge_C2_Proficiency", min: 162, max: 230, step: 1, type: "int", input_mode: "number" },
      {
        id: "STRICT_BREAKDOWN",
        min: 0,
        max: 120,
        step: 1,
        input_mode: "subject_breakdown",
        breakdown_scheme: {
          total_strategy: "sum_required",
          auto_total_strategy: "sum",
          fixed_components: [
            { exam: "SEC_A", label: "Section A", required: true },
            { exam: "SEC_B", label: "Section B", required: true },
          ],
        },
      },
      { id: "SEC_A", min: 0, max: 60, step: 1, type: "int", hidden: true },
      { id: "SEC_B", min: 0, max: 60, step: 1, type: "int", hidden: true },
    ],
  },
};

function createTrackedTarget() {
  const listeners = [];
  return {
    listeners,
    addEventListener(type, fn, opts) {
      const signal = opts && typeof opts === "object" ? opts.signal : undefined;
      if (signal?.aborted) return;
      const rec = { type, fn, opts, signal };
      if (signal) {
        rec.onAbort = () => {
          const i = listeners.indexOf(rec);
          if (i >= 0) listeners.splice(i, 1);
        };
        signal.addEventListener("abort", rec.onAbort, { once: true });
      }
      listeners.push(rec);
    },
    removeEventListener(type, fn) {
      const i = listeners.findIndex((rec) => rec.type === type && rec.fn === fn);
      if (i >= 0) listeners.splice(i, 1);
    },
    dispatch(type, event = {}) {
      for (const rec of [...listeners]) {
        if (rec.type !== type) continue;
        rec.fn(event);
        if (rec.opts && typeof rec.opts === "object" && rec.opts.once) {
          this.removeEventListener(type, rec.fn);
        }
      }
    },
  };
}

function createControl(tagName = "div", id = "") {
  const target = createTrackedTarget();
  const attrs = new Map();
  const classes = new Set();
  let children = [];
  const node = {
    tagName: tagName.toUpperCase(),
    id,
    className: "",
    value: "",
    textContent: "",
    innerHTML: "",
    hidden: false,
    disabled: false,
    selected: false,
    tabIndex: 0,
    placeholder: "",
    dataset: {},
    style: {},
    validity: { badInput: false },
    parentElement: null,
    parentNode: null,
    nextSibling: null,
    focusCalls: 0,
    scrollCalls: 0,
    _target: target,
    classList: {
      add: (...names) => names.forEach((n) => classes.add(n)),
      remove: (...names) => names.forEach((n) => classes.delete(n)),
      contains: (n) => classes.has(n),
      toggle: (n, force) => {
        const next = force === undefined ? !classes.has(n) : Boolean(force);
        if (next) classes.add(n);
        else classes.delete(n);
        return next;
      },
    },
    getAttribute: (k) => attrs.get(k) ?? null,
    setAttribute: (k, v) => attrs.set(k, String(v)),
    removeAttribute: (k) => attrs.delete(k),
    appendChild(child) {
      if (child && typeof child === "object") {
        child.parentNode = node;
        child.parentElement = node;
      }
      children.push(child);
      return child;
    },
    insertBefore(child) {
      return node.appendChild(child);
    },
    replaceChildren: (...nodes) => {
      children = [...nodes];
      nodes.forEach((child) => {
        if (child && typeof child === "object") {
          child.parentNode = node;
          child.parentElement = node;
        }
      });
    },
    get children() { return children; },
    get options() { return children; },
    get selectedIndex() {
      const idx = children.findIndex((opt) => opt.selected || (opt.value && opt.value === node.value));
      return idx >= 0 ? idx : (children.length ? 0 : -1);
    },
    querySelector: () => null,
    querySelectorAll: () => [],
    closest: () => null,
    focus() { node.focusCalls += 1; },
    scrollIntoView() { node.scrollCalls += 1; },
    addEventListener: target.addEventListener.bind(target),
    removeEventListener: target.removeEventListener.bind(target),
    dispatch: target.dispatch.bind(target),
  };
  return node;
}

describe("languages-model pure logic", () => {
  test("getNormalizedLanguageEntries filters invalid rows and keeps valid native/cefr/exam entries", () => {
    const entries = getNormalizedLanguageEntries({
      languages: [
        null,
        { code: "EN", kind: "native" },
        { code: "de", kind: "cefr", level: 4 },
        { code: "de", kind: "cefr", level: 9 },
        { code: "en", kind: "exam", exam: "IELTS", score: 7.5, taken_on: "2026-01-10" },
        { code: "en", kind: "exam", exam: "IELTS", score: 7.0, taken_on: "2099-01-01" },
        { code: "en", kind: "exam", exam: "" },
      ],
    });
    assert.deepEqual(entries, [
      { code: "en", kind: "native" },
      { code: "de", kind: "cefr", level: 4 },
      { code: "en", kind: "exam", exam: "IELTS", score: 7.5, taken_on: "2026-01-10" },
      { code: "en", kind: "exam", exam: "IELTS", score: 7 },
    ]);
  });

  test("buildLanguageDraftFromValues and findExistingLanguageEntryIndex match by identity and exam date", () => {
    const entries = [
      { code: "en", kind: "native" },
      { code: "en", kind: "exam", exam: "IELTS", score: 7.5, taken_on: "2026-02-01" },
      { code: "en", kind: "exam", exam: "IELTS", score: 7.0 },
    ];
    const nativeDraft = buildLanguageDraftFromValues({ code: " EN ", kind: "native" });
    assert.equal(findExistingLanguageEntryIndex(entries, nativeDraft), 0);

    const datedDraft = buildLanguageDraftFromValues({ code: "en", kind: "exam", exam: "IELTS", takenOn: "2026-02-01" });
    assert.equal(findExistingLanguageEntryIndex(entries, datedDraft), 1);

    const undatedDraft = buildLanguageDraftFromValues({ code: "en", kind: "exam", exam: "IELTS", takenOn: "" });
    assert.equal(findExistingLanguageEntryIndex(entries, undatedDraft), 2);

    assert.equal(buildLanguageDraftFromValues({ code: "en", kind: "exam", exam: "" }), null);
    assert.equal(findExistingLanguageEntryIndex(entries, null), -1);
  });

  test("isLanguageEditorDirty and isValidLanguageTakenOn enforce draft and date rules", () => {
    assert.equal(isLanguageEditorDirty({ kind: "native" }), true);
    assert.equal(isLanguageEditorDirty({ kind: "cefr" }), true);
    assert.equal(isLanguageEditorDirty({ kind: "exam", examValues: ["", "   "] }), false);
    assert.equal(isLanguageEditorDirty({ kind: "exam", examValues: ["", "7.5"] }), true);
    assert.equal(isLanguageEditorDirty({ kind: "" }), false);

    assert.equal(isValidLanguageTakenOn("", { todayIso: "2026-11-30" }), true);
    assert.equal(isValidLanguageTakenOn("2026-11-30", { todayIso: "2026-11-30" }), true);
    assert.equal(isValidLanguageTakenOn("2026-12-01", { todayIso: "2026-11-30" }), false);
    assert.equal(isValidLanguageTakenOn("30-11-2026", { todayIso: "2026-11-30" }), false);
    assert.equal(isValidLanguageTakenOn("", { badInput: true, todayIso: "2026-11-30" }), false);
  });

  test("computeBreakdownAutoScore rounds IELTS averages to 0.5 and sums non-average exams", () => {
    const ielts = SAMPLE_CFG.language_exams.en[0];
    const avg = computeBreakdownAutoScore(ielts, "IELTS", [
      { score: 8.0 }, { score: 7.5 }, { score: 7.0 }, { score: 7.0 },
    ]);
    assert.equal(avg, 7.5);

    const strict = SAMPLE_CFG.language_exams.en[6];
    const sum = computeBreakdownAutoScore(strict, "STRICT_BREAKDOWN", [{ score: 45 }, { score: 50 }]);
    assert.equal(sum, 95);
  });

  test("validateLanguageSubmission validates native, CEFR, numeric exam, and breakdown exam flows", () => {
    assert.equal(validateLanguageSubmission({ cfg: SAMPLE_CFG, code: "", kind: "" }).ok, false);

    const nativeRes = validateLanguageSubmission({ cfg: SAMPLE_CFG, code: "EN", kind: "native" });
    assert.deepEqual(nativeRes, { ok: true, payload: { code: "en", kind: "native" } });

    assert.equal(validateLanguageSubmission({ cfg: SAMPLE_CFG, code: "en", kind: "cefr", cefrLevel: "9" }).ok, false);
    assert.deepEqual(
      validateLanguageSubmission({ cfg: SAMPLE_CFG, code: "en", kind: "cefr", cefrLevel: "5" }),
      { ok: true, payload: { code: "en", kind: "cefr", level: 5 } }
    );

    const badDate = validateLanguageSubmission({
      cfg: SAMPLE_CFG, code: "en", kind: "exam", examId: "IELTS", takenOn: "2099-05-01", todayIso: "2026-11-30",
    });
    assert.equal(badDate.ok, false);
    assert.equal(badDate.focusTarget, "takenOn");

    assert.equal(validateLanguageSubmission({ cfg: SAMPLE_CFG, code: "en", kind: "exam", examId: "UNKNOWN" }).ok, false);

    const outOfRange = validateLanguageSubmission({
      cfg: SAMPLE_CFG, code: "en", kind: "exam", examId: "Cambridge_C2_Proficiency", overallScoreRaw: "231",
    });
    assert.equal(outOfRange.ok, false);

    const validNumeric = validateLanguageSubmission({
      cfg: SAMPLE_CFG, code: "en", kind: "exam", examId: "Cambridge_C2_Proficiency", overallScoreRaw: "220", takenOn: "2026-05-10", todayIso: "2026-11-30",
    });
    assert.deepEqual(validNumeric, {
      ok: true,
      payload: { code: "en", kind: "exam", exam: "Cambridge_C2_Proficiency", taken_on: "2026-05-10", score: 220 },
    });

    const fullIelts = validateLanguageSubmission({
      cfg: SAMPLE_CFG,
      code: "en",
      kind: "exam",
      examId: "IELTS",
      breakdownValues: {
        IELTS_LISTENING: "8,0",
        IELTS_READING: "7.5",
        IELTS_WRITING: "7",
        IELTS_SPEAKING: "7",
      },
    });
    assert.equal(fullIelts.ok, true);
    assert.equal(fullIelts.payload.score, 7.5);
    assert.equal(fullIelts.payload.details.components.length, 4);

    const partialIeltsWithOverall = validateLanguageSubmission({
      cfg: SAMPLE_CFG,
      code: "en",
      kind: "exam",
      examId: "IELTS",
      overallScoreRaw: "7.5",
      breakdownValues: { IELTS_WRITING: "7.0" },
    });
    assert.equal(partialIeltsWithOverall.ok, true);
    assert.equal(partialIeltsWithOverall.payload.score, 7.5);
    assert.deepEqual(partialIeltsWithOverall.payload.details, { components: [{ exam: "IELTS_WRITING", score: 7 }] });

    const invalidSection = validateLanguageSubmission({
      cfg: SAMPLE_CFG,
      code: "en",
      kind: "exam",
      examId: "IELTS",
      breakdownValues: { IELTS_WRITING: "9.5" },
    });
    assert.equal(invalidSection.ok, false);
    assert.equal(invalidSection.focusTarget, "breakdown");
    assert.equal(invalidSection.focusExam, "IELTS_WRITING");

    const requiredBreakdownMissing = validateLanguageSubmission({
      cfg: SAMPLE_CFG,
      code: "en",
      kind: "exam",
      examId: "STRICT_BREAKDOWN",
      breakdownValues: { SEC_A: "40" },
    });
    assert.equal(requiredBreakdownMissing.ok, false);
  });

  test("mergeValidatedLanguageEntry and removeLanguageEntryByKey preserve immutability and merge date collisions", () => {
    const rowA = { code: "en", kind: "exam", exam: "IELTS", score: 6.5 };
    const rowB = { code: "en", kind: "exam", exam: "IELTS", score: 7.0, taken_on: "2026-03-15" };
    const original = [rowA, rowB];

    // Editing rowA to date 2026-03-15 replaces rowA and collapses colliding rowB.
    const merged = mergeValidatedLanguageEntry(original, rowA, { ...rowA, score: 8.0, taken_on: "2026-03-15" });
    assert.equal(merged.isUpdate, true);
    assert.equal(original.length, 2);
    assert.deepEqual(merged.entries, [{ code: "en", kind: "exam", exam: "IELTS", score: 8.0, taken_on: "2026-03-15" }]);

    const appended = mergeValidatedLanguageEntry(original, null, { code: "de", kind: "native" });
    assert.equal(appended.isUpdate, false);
    assert.equal(appended.entries.length, 3);

    const removed = removeLanguageEntryByKey(appended.entries, JSON.stringify({ code: "de", kind: "native" }));
    assert.equal(removed.removed, true);
    assert.equal(removed.entries.length, 2);
    assert.equal(removeLanguageEntryByKey(removed.entries, JSON.stringify({ code: "fr", kind: "native" })).removed, false);
  });

  test("formatLanguageSavedToast and resolveDeepLinkLanguageTarget handle exam, native, and unknown links", () => {
    const addedToast = formatLanguageSavedToast(
      SAMPLE_CFG,
      { code: "en", kind: "exam", exam: "IELTS", score: 7.5 },
      { isUpdate: false, valueLabel: "Overall 7.5", locale: "eng" }
    );
    assert.ok(addedToast.includes("Overall 7.5"));

    const updatedNative = formatLanguageSavedToast(SAMPLE_CFG, { code: "en", kind: "native" }, { isUpdate: true });
    assert.ok(updatedNative.length > 0);

    const saved = { code: "en", kind: "exam", exam: "IELTS", score: 7.5 };
    const existingHit = resolveDeepLinkLanguageTarget(SAMPLE_CFG, [saved], { exam: "IELTS", code: "en" });
    assert.deepEqual(existingHit, { entry: saved, saved, isNativePicker: false });

    const nativePick = resolveDeepLinkLanguageTarget(SAMPLE_CFG, [], { code: "en", fallbackCode: "de" });
    assert.deepEqual(nativePick, { entry: { code: "de", kind: "native" }, saved: null, isNativePicker: true });

    assert.equal(resolveDeepLinkLanguageTarget(SAMPLE_CFG, [], { exam: "UNKNOWN", code: "en" }), null);
    assert.equal(resolveDeepLinkLanguageTarget(SAMPLE_CFG, [], { code: "zz" }), null);
  });

  test("postLanguageValidation normalizes successful responses and surfaces backend error details", async () => {
    const originalFetch = global.fetch;
    try {
      global.fetch = async () => ({
        ok: true,
        json: async () => ({ language: { code: "EN", kind: "exam", exam: "IELTS", score: 7.5 } }),
      });
      const entry = await postLanguageValidation({ code: "en", kind: "exam", exam: "IELTS", score: 7.5 });
      assert.deepEqual(entry, { code: "en", kind: "exam", exam: "IELTS", score: 7.5 });

      global.fetch = async () => ({
        ok: false,
        json: async () => ({ detail: "Score must be between 0 and 9" }),
      });
      await assert.rejects(
        () => postLanguageValidation({ code: "en", kind: "exam", exam: "IELTS", score: 12 }),
        (err) => err.message === "language_validate_failed" && err.detail === "Score must be between 0 and 9"
      );

      global.fetch = async () => ({ ok: true, json: async () => ({ language: null }) });
      await assert.rejects(() => postLanguageValidation({ code: "en", kind: "native" }), /invalid language data/i);
    } finally {
      global.fetch = originalFetch;
    }
  });
});

describe("languages-render pure renderers and helpers", () => {
  test("computeExamUiState derives visibility and labels for native, CEFR, numeric, and breakdown exams", () => {
    const cefrState = computeExamUiState("cefr", null);
    assert.equal(cefrState.showCefr, true);
    assert.equal(cefrState.showExam, false);
    assert.equal(cefrState.showScoreField, false);

    const ieltsState = computeExamUiState("exam", SAMPLE_CFG.language_exams.en[0]);
    assert.equal(ieltsState.showExam, true);
    assert.equal(ieltsState.showScoreField, true);
    assert.equal(ieltsState.hasSectionBreakdown, true);
    assert.equal(ieltsState.scoreLabelKey, "languages.exam_overall_score_label");

    const strictState = computeExamUiState("exam", SAMPLE_CFG.language_exams.en[6]);
    assert.equal(strictState.showScoreField, false);
    assert.equal(strictState.hasSectionBreakdown, false);
  });

  test("renderLanguageListHtml and renderLanguageListItemHtml format rows and escape untrusted content", () => {
    const entries = [
      { code: "en", kind: "native" },
      { code: "de", kind: "cefr", level: 5 },
      {
        code: "en",
        kind: "exam",
        exam: "IELTS",
        score: 7.5,
        taken_on: "2026-03-15",
        details: { components: [{ exam: "IELTS_WRITING", score: 7 }] },
      },
    ];
    const markup = renderLanguageListHtml(SAMPLE_CFG, entries, { locale: "eng" }).toString();
    assert.equal((markup.match(/class="lang-item"/g) || []).length, 3);
    assert.ok(markup.includes("C1"));
    assert.ok(markup.includes("2026-03-15"));
    assert.ok(markup.includes('data-edit-idx="2"'));
    assert.ok(markup.includes('data-idx="2"'));

    const xssMarkup = renderLanguageListItemHtml(
      { languages: [{ code: "x", name: '<img src=x onerror=alert(1)>' }], proof_kinds: [] },
      { code: "x", kind: "native" },
      0
    ).toString();
    assert.ok(!xssMarkup.includes("<img src=x"));
    assert.ok(xssMarkup.includes("&lt;img"));
  });

  test("renderBreakdownSectionFieldsHtml renders section inputs with limits and existing values", () => {
    const ielts = SAMPLE_CFG.language_exams.en[0];
    const markup = renderBreakdownSectionFieldsHtml(SAMPLE_CFG, {
      langCode: "en",
      examObj: ielts,
      existingEntry: { details: { components: [{ exam: "IELTS_LISTENING", score: 8.5 }] } },
      locale: "eng",
    }).toString();
    assert.ok(markup.includes('data-lang-breakdown-input="IELTS_LISTENING"'));
    assert.ok(markup.includes('value="8.5"'));
    assert.ok(markup.includes('min="0"'));
    assert.ok(markup.includes('max="9"'));
    assert.ok(markup.includes('step="0.5"'));
    assert.equal(renderBreakdownSectionFieldsHtml(SAMPLE_CFG, { langCode: "en", examObj: { id: "NO_SECTIONS" } }), null);
  });

  test("populateSelectOptions, normalizeDecimalInput, and shouldSubmitLanguageOnEnter behave deterministically", () => {
    const origCreate = global.document.createElement;
    global.document.createElement = (tag) => ({ tagName: tag.toUpperCase(), value: "", textContent: "", disabled: false, selected: false });
    try {
      const select = createControl("select", "langExam");
      populateSelectOptions(select, [], { emptyText: "No exams" });
      assert.equal(select.disabled, true);
      assert.equal(select.children.length, 1);
      assert.equal(select.children[0].textContent, "No exams");

      populateSelectOptions(
        select,
        [{ value: "IELTS", label: "IELTS" }, { value: "TOEFL", label: "TOEFL" }],
        { selectedValue: "TOEFL", placeholderText: "Select exam" }
      );
      assert.equal(select.disabled, false);
      assert.equal(select.children.length, 3);
      assert.equal(select.children[0].selected, false);
      assert.equal(select.children[2].selected, true);
    } finally {
      global.document.createElement = origCreate;
    }

    const input = { value: "7,5" };
    normalizeDecimalInput(input);
    assert.equal(input.value, "7.5");

    assert.equal(shouldSubmitLanguageOnEnter({ key: "Enter", isComposing: false, keyCode: 13, defaultPrevented: false, repeat: false }), true);
    assert.equal(shouldSubmitLanguageOnEnter({ key: "Enter", shiftKey: true }), false);
    assert.equal(shouldSubmitLanguageOnEnter({ key: "Escape" }), false);
  });
});

describe("initLanguagesPanel lifecycle and disposal", () => {
  test("waits for languageConfigLoaded when config is absent and cleans up listener on early dispose", () => {
    const winTarget = createTrackedTarget();
    const origAdd = global.window.addEventListener;
    const origRemove = global.window.removeEventListener;
    const snapshot = { ...LANG_CONFIG };
    for (const k of Object.keys(LANG_CONFIG)) delete LANG_CONFIG[k];
    global.window.addEventListener = winTarget.addEventListener.bind(winTarget);
    global.window.removeEventListener = winTarget.removeEventListener.bind(winTarget);
    try {
      const dispose = initLanguagesPanel();
      assert.equal(winTarget.listeners.filter((l) => l.type === "languageConfigLoaded").length, 1);
      dispose();
      assert.equal(winTarget.listeners.filter((l) => l.type === "languageConfigLoaded").length, 0);
    } finally {
      global.window.addEventListener = origAdd;
      global.window.removeEventListener = origRemove;
      Object.assign(LANG_CONFIG, snapshot);
    }
  });

  test("boots with DOM controls, binds events, and releases every listener and bound flag on dispose", async () => {
    const winTarget = createTrackedTarget();
    const origAdd = global.window.addEventListener;
    const origRemove = global.window.removeEventListener;
    const origGetById = global.document.getElementById;
    const origCreate = global.document.createElement;
    const origCreateFragment = global.document.createDocumentFragment;
    const origFetch = global.fetch;
    const snapshot = { ...LANG_CONFIG };

    const controls = {
      langCode: createControl("select", "langCode"),
      langKind: createControl("select", "langKind"),
      langCefr: createControl("select", "langCefr"),
      langExam: createControl("select", "langExam"),
      langExamScore: createControl("input", "langExamScore"),
      langExamScoreLabel: createControl("label", "langExamScoreLabel"),
      langExamScoreHint: createControl("div", "langExamScoreHint"),
      langExamTakenOn: createControl("input", "langExamTakenOn"),
      langExamTakenOnContainer: createControl("div", "langExamTakenOnContainer"),
      cefrContainer: createControl("div", "cefrContainer"),
      examContainer: createControl("div", "examContainer"),
      scoreContainer: createControl("div", "scoreContainer"),
      langExamSpecialContainer: createControl("div", "langExamSpecialContainer"),
      langAddBtn: createControl("button", "langAddBtn"),
      clearLanguageDraftBtn: createControl("button", "clearLanguageDraftBtn"),
      langList: createControl("div", "langList"),
      languagesBlock: createControl("div", "languagesBlock"),
    };

    const root = createControl("div", "root");
    for (const ctrl of Object.values(controls)) root.appendChild(ctrl);

    Object.assign(LANG_CONFIG, SAMPLE_CFG);
    global.window.addEventListener = winTarget.addEventListener.bind(winTarget);
    global.window.removeEventListener = winTarget.removeEventListener.bind(winTarget);
    global.document.getElementById = (id) => controls[id] || null;
    global.document.createElement = (tag) => createControl(tag);
    global.document.createDocumentFragment = () => createControl("fragment");
    global.fetch = async () => ({
      ok: true,
      json: async () => ({ language: { code: "en", kind: "native" } }),
    });

    try {
      const dispose = initLanguagesPanel();
      assert.equal(controls.languagesBlock.dataset.bound, "1");
      assert.ok(winTarget.listeners.length >= 5);
      assert.ok(controls.langAddBtn._target.listeners.length > 0);
      assert.ok(controls.langList._target.listeners.length > 0);

      controls.langExamScore.value = "7,5";
      controls.langExamScore.dispatch("input");
      assert.equal(controls.langExamScore.value, "7.5");

      controls.langCode.value = "en";
      controls.langKind.value = "native";
      controls.langKind.dispatch("change");
      controls.clearLanguageDraftBtn.dispatch("click");
      assert.equal(controls.langKind.value, "");

      controls.langCode.value = "en";
      controls.langKind.value = "native";
      controls.langAddBtn.dispatch("click", { preventDefault() {} });
      await new Promise((resolve) => setTimeout(resolve, 10));

      const langChangedBeforeDispose = winTarget.listeners.filter((l) => l.type === "languageChanged").length;
      assert.equal(winTarget.listeners.filter((l) => l.type === "profileModalOpened").length, 1);
      assert.equal(winTarget.listeners.filter((l) => l.type === "profileUpdated").length, 1);
      assert.equal(winTarget.listeners.filter((l) => l.type === "profileReportDraftReset").length, 1);
      assert.equal(winTarget.listeners.filter((l) => l.type === "unisearch:open-language-exam").length, 1);

      dispose();
      assert.equal(controls.languagesBlock.dataset.bound, undefined);
      assert.equal(winTarget.listeners.filter((l) => l.type === "languageChanged").length, langChangedBeforeDispose - 1);
      assert.equal(winTarget.listeners.filter((l) => l.type === "profileModalOpened").length, 0);
      assert.equal(winTarget.listeners.filter((l) => l.type === "profileUpdated").length, 0);
      assert.equal(winTarget.listeners.filter((l) => l.type === "profileReportDraftReset").length, 0);
      assert.equal(winTarget.listeners.filter((l) => l.type === "unisearch:open-language-exam").length, 0);
      for (const ctrl of Object.values(controls)) {
        const panelListeners = ctrl._target.listeners.filter((l) => l.signal);
        assert.equal(panelListeners.length, 0, `${ctrl.id} should release all panel AbortSignal listeners on dispose`);
      }
    } finally {
      global.window.addEventListener = origAdd;
      global.window.removeEventListener = origRemove;
      global.document.getElementById = origGetById;
      global.document.createElement = origCreate;
      global.document.createDocumentFragment = origCreateFragment;
      global.fetch = origFetch;
      for (const k of Object.keys(LANG_CONFIG)) delete LANG_CONFIG[k];
      Object.assign(LANG_CONFIG, snapshot);
    }
  });
});
