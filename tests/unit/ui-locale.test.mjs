import "./setup.mjs";
import { initTestI18n } from "./helpers/i18n-test-loader.mjs";
import assert from "node:assert/strict";
import { after, test } from "node:test";

const i18n = await import("../../frontend/javascript/i18n.js");
const { formatDate, formatMonthYear, intlLocale } = await import("../../frontend/javascript/utils/ui-locale.js");
const { intlLocaleFor } = await import("../../frontend/javascript/utils/locale.js");
const { numberLocale } = await import("../../frontend/javascript/utils/format.js");
await initTestI18n(i18n);

after(() => i18n.setLanguage("eng", { emit: false }));

test("every language code maps to one Intl locale", () => {
  for (const [code, locale] of [["eng", "en-US"], ["en", "en-US"], ["rus", "ru-RU"], ["ru-RU", "ru-RU"], ["kaz", "kk-KZ"], ["kk", "kk-KZ"], ["", "en-US"], ["fr", "en-US"]]) {
    assert.equal(intlLocaleFor(code), locale, code);
  }
  const previous = globalThis.document.documentElement.lang;
  globalThis.document.documentElement.lang = "kk";
  assert.equal(numberLocale(), "kk-KZ");
  globalThis.document.documentElement.lang = previous;
});

test("dates read the same in every view of the interface language", () => {
  i18n.setLanguage("eng", { emit: false });
  assert.equal(intlLocale(), "en-US");
  assert.equal(formatDate("2027-01-05"), "January 5, 2027");
  assert.equal(formatDate("2027-01-05", { year: false }), "January 5");
  assert.equal(formatMonthYear(2027, 1), "January 2027");

  i18n.setLanguage("rus", { emit: false });
  assert.equal(intlLocale(), "ru-RU");
  assert.match(formatDate("2027-01-05"), /^5 января 2027/);
  assert.equal(formatDate("2027-01-05", { year: false }), "5 января");

  i18n.setLanguage("kaz", { emit: false });
  assert.equal(intlLocale(), "kk-KZ");
  assert.equal(formatDate("2027-01-05"), "2027 жылғы 5 қаңтар");
  assert.equal(formatDate("2027-12-31", { year: false }), "31 желтоқсан");
  assert.equal(formatMonthYear(2027, 9), "2027 жылғы қыркүйек");
});

test("an unreadable date is returned as given", () => {
  i18n.setLanguage("eng", { emit: false });
  assert.equal(formatDate("soon"), "soon");
});
