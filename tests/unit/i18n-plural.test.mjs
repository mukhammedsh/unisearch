import "./setup.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
import { initTestI18n } from "./helpers/i18n-test-loader.mjs";

const i18n = await import("../../frontend/javascript/i18n.js");
const { setLanguage, tPlural, t } = i18n;
await initTestI18n(i18n, { namespaces: ["common", "catalog", "university", "profile"] });

test("tPlural selects Russian one/few/many/other forms via Intl.PluralRules", () => {
  setLanguage("rus", { persist: false, emit: false });

  const suffix = (n) => tPlural("universities.found_suffix", n);
  assert.equal(suffix(1), "университет");
  assert.equal(suffix(2), "университета");
  assert.equal(suffix(4), "университета");
  assert.equal(suffix(5), "университетов");
  assert.equal(suffix(11), "университетов");
  assert.equal(suffix(12), "университетов");
  assert.equal(suffix(14), "университетов");
  assert.equal(suffix(21), "университет");
  assert.equal(suffix(22), "университета");
  assert.equal(suffix(25), "университетов");
  assert.equal(suffix(0), "университетов");

  const prefix = (n) => tPlural("universities.found_prefix", n);
  assert.equal(prefix(1), "Найден");
  assert.equal(prefix(2), "Найдено");
  assert.equal(prefix(5), "Найдено");
  assert.equal(prefix(21), "Найден");

  assert.equal(tPlural("profile.overview.more_exams", 1), "ещё 1 результат");
  assert.equal(tPlural("profile.overview.more_exams", 2), "ещё 2 результата");
  assert.equal(tPlural("profile.overview.more_exams", 5), "ещё 5 результатов");
  assert.equal(tPlural("profile.overview.more_exams", 11), "ещё 11 результатов");
  assert.equal(tPlural("profile.overview.more_exams", 21), "ещё 21 результат");
  assert.equal(tPlural("profile.overview.more_exams", 22), "ещё 22 результата");
  assert.equal(tPlural("profile.overview.more_exams", 25), "ещё 25 результатов");

  // Fractional count exercises Russian CLDR "other" category
  assert.equal(tPlural("universities.found_suffix", 1.5), "университета");
});

test("tPlural selects English one/other forms for 0, 1, 2", () => {
  setLanguage("eng", { persist: false, emit: false });

  assert.equal(tPlural("universities.found_suffix", 0), "universities");
  assert.equal(tPlural("universities.found_suffix", 1), "university");
  assert.equal(tPlural("universities.found_suffix", 2), "universities");

  assert.equal(tPlural("admission.track.options_count", 0), "0 funding options");
  assert.equal(tPlural("admission.track.options_count", 1), "1 funding option");
  assert.equal(tPlural("admission.track.options_count", 2), "2 funding options");
  assert.equal(tPlural("admission.track.options_count", 1200, { count: "1,200" }), "1,200 funding options");
});

test("tPlural formats Kazakh counts naturally", () => {
  setLanguage("kaz", { persist: false, emit: false });

  assert.equal(tPlural("universities.found_suffix", 0), "университет");
  assert.equal(tPlural("universities.found_suffix", 1), "университет");
  assert.equal(tPlural("universities.found_suffix", 2), "университет");
  assert.equal(tPlural("universities.found_suffix", 5), "университет");
  assert.equal(tPlural("profile.overview.more_exams", 3), "тағы 3 нәтиже");
  assert.equal(tPlural("admission.track.options_count", 4), "4 қаржыландыру нұсқасы");
});

test("tPlural handles fallback, non-plural string keys, non-finite counts, and explicit language", () => {
  setLanguage("eng", { persist: false, emit: false });

  assert.equal(tPlural("missing.plural.key", 3, {}, "Fallback {count}"), "Fallback 3");
  assert.equal(tPlural("missing.plural.key", Number.NaN, {}, "Fallback {count}"), "Fallback 0");
  assert.equal(tPlural("universities.found_suffix", 2, {}, "", "rus"), "университета");
  // Calling t() on a plural key returns a readable string, never "[object Object]"
  assert.equal(t("universities.found_suffix"), "universities");
  setLanguage("rus", { persist: false, emit: false });
  assert.equal(t("universities.found_suffix"), "университетов");
  setLanguage("eng", { persist: false, emit: false });
});
