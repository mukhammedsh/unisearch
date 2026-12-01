import "./setup.mjs";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { initTestI18n, tryFetchLocalizationJson } from "./helpers/i18n-test-loader.mjs";
import { readMergedTranslationBundle } from "./admissions-catalog-fixture.mjs";

const kazBundle = await readMergedTranslationBundle("kaz");

const calls = [];
const admissionsCalls = [];
let kazApiUnavailable = false;
global.fetch = async (url) => {
  const locResponse = await tryFetchLocalizationJson(url);
  if (locResponse) return locResponse;
  const target = String(url || "");
  const resourcePath = target.split("?")[0];
  if (resourcePath.endsWith("snapshot/manifest.json")) {
    return {
      ok: true,
      headers: { get: () => "application/json" },
      json: async () => ({ schema_version: "static-snapshot-1.0", reviewed_ids: ["mit-usa-cambridge"] }),
    };
  }
  if (resourcePath.endsWith("snapshot/translations/kaz.json")) {
    return {
      ok: true,
      headers: { get: () => "application/json" },
      json: async () => ({ lang: "kaz", data: kazBundle }),
    };
  }
  if (resourcePath.endsWith("snapshot/admissions/mit-usa-cambridge/translations/rus.json")) {
    admissionsCalls.push(target);
    return {
      ok: true,
      headers: { get: () => "application/json" },
      json: async () => ({
        lang: "rus",
        institution_id: "mit-usa-cambridge",
        data: {
          admissions_entries: { "mit-snap-1#/value": "Перевод из статического снимка" },
          admissions_fields: { snap_field: "Поле снимка" },
          admissions_summaries: { "mit-snap-1": { requirements: "Сводка из снимка" } },
        },
      }),
    };
  }
  if (target.includes("/universities/mit-usa-cambridge/admissions-translations?lang=rus")) {
    admissionsCalls.push(target);
    return {
      ok: true,
      json: async () => ({
        lang: "rus",
        institution_id: "mit-usa-cambridge",
        data: {
          admissions_entries: {
            "mit-fact-1#/value": "Ленивый перевод MIT",
            "mit-opt-1#/program_name": "Информатика MIT",
          },
          admissions_fields: { lazy_field: "Ленивое поле" },
          admissions_summaries: { "mit-fact-1": { costs: "Сводка стоимости MIT" } },
        },
      }),
    };
  }
  if (target.includes("/universities/translations?lang=rus")) {
    calls.push(target);
    return {
      ok: true,
      json: async () => ({
        lang: "rus",
        data: {
          groups: { country: { united_states: "США" } },
          words: { custom_word: "Слово", "common.placeholder_unknown": "Нет данных: {field}" },
          university_names: { "test-university": "Тестовый университет" },
          admission_exact: { "Official route": "Официальный путь" },
          admissions_entries: {
            "fact-1#/value": "Перевод по стабильному ID",
            "src-1": "Официальный источник по ID",
            "opt-1#/program_name": "Программная инженерия",
          },
          admissions_fields: {
            interpretation_boundary: "Граница толкования",
          },
          admissions_summaries: {
            "fact-1": { requirements: "Сводка требований по ID" },
          },
          admission_replace: [["Academic", "Академический"], ["Interview", "Собеседование"], ["transcript", "транскрипт"], ["Application fee", "Регистрационный сбор"], ["document", "документ"], ["final", "финальный"]],
          track_labels: { merit_grant: "Грант за заслуги" },
          track_label_fallback_replace: [["Paid", "Платное"]],
          program_names: { computer_science: "Информатика" },
          fact_sources: { "Official report": "Официальный отчёт" },
        },
      }),
    };
  }
  if (target.includes("/universities/translations?lang=kaz")) {
    if (kazApiUnavailable) return { ok: false, status: 503, json: async () => ({}) };
    return {
      ok: true,
      json: async () => ({ lang: "kaz", data: kazBundle }),
    };
  }
  return { ok: false, status: 503, json: async () => ({}) };
};

const i18n = await import("../../frontend/javascript/i18n.js");
const { setLanguage } = i18n;
const { resetStaticSnapshotCache } = await import("../../frontend/javascript/utils/static-snapshot.js");
const translations = await import("../../frontend/javascript/university-translations.js");
await initTestI18n(i18n, { installFetch: false });

test("university translation packs load once per language and drive typed translation helpers", async () => {
  setLanguage("rus", { persist: false, emit: false });
  const pack = await translations.loadUniversityTranslationsForLanguage("ru-RU", true);
  assert.equal(pack.words.custom_word, "Слово");
  assert.equal(translations.translateDataValue("country", "United States"), "США");
  assert.equal(translations.translateWord("custom_word", "Fallback"), "Слово");
  assert.equal(translations.translateTemplate("custom_word", "Fallback", { unused: 1 }), "Слово");
  assert.equal(translations.translateUnknownField("tuition_fee"), "Нет данных: Tuition Fee");
  assert.equal(translations.translateUnknownWord("custom_word"), "Нет данных: Слово");
  assert.equal(translations.translateUniversityName("test-university", "Fallback"), "Тестовый университет");
  assert.equal(translations.translateUniversityName("", "Fallback"), "Fallback");
  assert.equal(translations.translateAdmissionText("Official route"), "Официальный путь");
  assert.equal(translations.translateAdmissionText("Interview required"), "Interview required");
  assert.equal(translations.translateAdmissionEntry("fact-1#/value", "English fallback"), "Перевод по стабильному ID");
  assert.equal(translations.translateAdmissionEntry("stale-id#/value", "Updated English source"), "Updated English source");
  assert.equal(translations.translateAdmissionField("interpretation_boundary", "Interpretation boundary"), "Граница толкования");
  assert.equal(translations.translateAdmissionSummary("fact-1", { section: "requirements" }), "Сводка требований по ID");
  assert.equal(translations.translateAdmissionSummary("Official route"), "");
  assert.equal(translations.translateAdmissionSummary("Interview required"), "");
  assert.equal(translations.translateProgramName("Software Engineering", "Software Engineering", { optionId: "opt-1", preferBase: true }), "Программная инженерия");
  assert.equal(translations.translateFactSource("Source fallback", "Source fallback", { sourceId: "src-1" }), "Официальный источник по ID");
  assert.equal(translations.translateFactSource("Updated source", "Updated source", { sourceId: "missing-src" }), "Updated source");
  assert.equal(translations.translateTrackLabel("Merit Grant"), "Грант за заслуги");
  assert.equal(translations.translateTrackLabel("Paid"), "Платное");
  assert.equal(translations.translateTrackLabel("Paid route"), "Paid route");
  assert.equal(translations.translateProgramName("Computer Science"), "Информатика");
  assert.equal(translations.translateFactSource("Official report"), "Официальный отчёт");
  assert.equal(translations.translateFactSource("Computer Science"), "Информатика");
  assert.equal(translations.translateFactSource("Academic foundations | MIT Admissions"), "Academic foundations | MIT Admissions");
  setLanguage("kaz", { persist: false, emit: false });
  await translations.loadUniversityTranslationsForLanguage("kaz", true);
  assert.equal(translations.translateFactSource("Academic foundations | MIT Admissions"), "Academic foundations | MIT Admissions");
  setLanguage("rus", { persist: false, emit: false });
  assert.ok(translations.translateFactStatus("official-aggregated"));

  const cached = await translations.loadUniversityTranslationsForLanguage("rus");
  assert.equal(cached, pack);
  assert.equal(calls.length, 1);
  assert.equal(await translations.initUniversityTranslations(), pack);
});

test("translation helpers preserve English source copy and failed packs return null", async () => {
  setLanguage("eng", { persist: false, emit: false });
  assert.equal(translations.humanizeMachineLabel("official_source"), "Official Source");
  assert.equal(translations.humanizeMachineLabel("", "fallback_label"), "Fallback Label");
  assert.equal(translations.translateDataValue("country", "United States"), "United States");
  assert.equal(translations.translateAdmissionText("Official route"), "Official route");
  assert.equal(translations.translateTrackLabel("Paid route"), "Paid route");
  assert.equal(translations.translateProgramName("Computer Science"), "Computer Science");
  assert.equal(translations.translateFactSource("Official report"), "Official report");
  assert.equal(translations.translateFactSource("Computer Science"), "Computer Science");
  assert.equal(await translations.loadUniversityTranslationsForLanguage("eng", true), null);
});

test("replacement rules translate only complete standalone labels and never produce mixed-language text", async () => {
  setLanguage("rus", { persist: false, emit: false });
  await translations.loadUniversityTranslationsForLanguage("rus", true);
  const mixedSources = [
    "Secondary school report with transcript",
    "Application fee is USD 100",
    "Notifications about a missing-document",
    "Final transcript",
    "Academic interview results",
  ];
  for (const source of mixedSources) assert.equal(translations.translateAdmissionText(source, source), source, source);
  for (const [source, expected] of [["transcript", "транскрипт"], ["Transcript", "Транскрипт"], ["  application FEE ", "Регистрационный сбор"], ["Interview.", "Собеседование."], ["Official route", "Официальный путь"]]) {
    assert.equal(translations.translateAdmissionText(source, source), expected, source);
  }
  assert.equal(translations.translateAdmissionSummary("Final transcript"), "");
  assert.equal(translations.translateTrackLabel("Final transcript"), "Final transcript");
  setLanguage("eng", { persist: false, emit: false });
  assert.equal(translations.translateAdmissionText("transcript"), "transcript");
});

test("Kazakh translations load from static snapshot when enabled and return null when both snapshot and API fail", async () => {
  const previousFlag = global.window.APP_STATIC_SNAPSHOT;
  try {
    resetStaticSnapshotCache();
    global.window.APP_STATIC_SNAPSHOT = true;
    kazApiUnavailable = true;
    const snapshotPack = await translations.loadUniversityTranslationsForLanguage("kaz", true);
    assert.ok(snapshotPack && Object.keys(snapshotPack.university_names || {}).length > 0);

    resetStaticSnapshotCache();
    global.window.APP_STATIC_SNAPSHOT = false;
    const failedPack = await translations.loadUniversityTranslationsForLanguage("kaz", true);
    assert.equal(failedPack, null);
  } finally {
    kazApiUnavailable = false;
    global.window.APP_STATIC_SNAPSHOT = previousFlag;
    resetStaticSnapshotCache();
  }
});

test("per-university admissions translations load lazily, cache by (institution_id, lang), support snapshot, and degrade safely on error", async () => {
  const previousFlag = global.window.APP_STATIC_SNAPSHOT;
  try {
    translations.resetAdmissionsTranslationsCache();
    resetStaticSnapshotCache();
    admissionsCalls.length = 0;
    global.window.APP_STATIC_SNAPSHOT = false;
    setLanguage("rus", { persist: false, emit: false });

    const mitPack = await translations.loadAdmissionsTranslationsForUniversity("mit-usa-cambridge", "rus");
    assert.ok(mitPack);
    assert.equal(admissionsCalls.length, 1);
    assert.equal(translations.translateAdmissionEntry("mit-fact-1#/value", "Fallback"), "Ленивый перевод MIT");
    assert.equal(translations.translateAdmissionField("lazy_field", "Lazy field"), "Ленивое поле");
    assert.equal(translations.translateAdmissionSummary("mit-fact-1", { section: "costs" }), "Сводка стоимости MIT");
    assert.equal(translations.translateProgramName("MIT CS", "MIT CS", { optionId: "mit-opt-1", preferBase: true }), "Информатика MIT");

    // Second call hits the (institution_id, lang) cache without another fetch.
    const cachedMit = await translations.loadAdmissionsTranslationsForUniversity("mit-usa-cambridge", "rus");
    assert.equal(cachedMit, mitPack);
    assert.equal(admissionsCalls.length, 1);

    // Failed institution request returns null cleanly without throwing.
    const missing = await translations.loadAdmissionsTranslationsForUniversity("missing-uni", "rus");
    assert.equal(missing, null);
    assert.equal(translations.translateAdmissionEntry("missing-fact#/value", "English fallback"), "English fallback");

    // Static snapshot serves per-institution admissions translations when enabled.
    translations.resetAdmissionsTranslationsCache();
    resetStaticSnapshotCache();
    admissionsCalls.length = 0;
    global.window.APP_STATIC_SNAPSHOT = true;
    const snapPack = await translations.loadAdmissionsTranslationsForUniversity("mit-usa-cambridge", "rus");
    assert.ok(snapPack);
    assert.equal(admissionsCalls.length, 1);
    assert.equal(translations.translateAdmissionEntry("mit-snap-1#/value", "Fallback"), "Перевод из статического снимка");
    assert.equal(translations.translateAdmissionField("snap_field", "Snap"), "Поле снимка");
    assert.equal(translations.translateAdmissionSummary("mit-snap-1", { section: "requirements" }), "Сводка из снимка");
  } finally {
    translations.resetAdmissionsTranslationsCache();
    resetStaticSnapshotCache();
    global.window.APP_STATIC_SNAPSHOT = previousFlag;
  }
});
