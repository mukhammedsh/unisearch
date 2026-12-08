// @ts-check
import { getCurrentLanguage, t, tFormat } from "../i18n.js";
import { intlLocaleFor } from "./locale.js";

/**
 * The Intl locale of the current interface language.
 * @returns {"en-US"|"ru-RU"|"kk-KZ"}
 */
export function intlLocale() {
  return intlLocaleFor(getCurrentLanguage());
}

/** @param {number} month 1-12 */
const kazakhMonth = (month) => t(`common.month.${month}`);

/**
 * A calendar date in words in the interface language, read as UTC: "5 January 2027", "5 января 2027 г.",
 * or the Kazakh "year, day, month" order. Intl has no reliable Kazakh month names in every browser, so Kazakh
 * uses the locale pack.
 * @param {string} isoDate YYYY-MM-DD
 * @param {{ year?: boolean }} [options] year: false leaves the year out
 * @returns {string}
 */
export function formatDate(isoDate, { year = true } = {}) {
  const date = new Date(`${String(isoDate).slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(date.getTime())) return String(isoDate || "");
  if (getCurrentLanguage() === "kaz") {
    const parts = { day: date.getUTCDate(), month: kazakhMonth(date.getUTCMonth() + 1), year: date.getUTCFullYear() };
    return tFormat(year ? "common.date.day_month_year" : "common.date.day_month", parts);
  }
  return new Intl.DateTimeFormat(intlLocale(), {
    day: "numeric", month: "long", ...(year ? { year: "numeric" } : {}), timeZone: "UTC",
  }).format(date);
}

/**
 * A month of a year in words in the interface language: "January 2027", "январь 2027 г.", or the Kazakh "year, month" order.
 * @param {number} year
 * @param {number} month 1-12
 * @returns {string}
 */
export function formatMonthYear(year, month) {
  if (getCurrentLanguage() === "kaz") return tFormat("common.date.month_year", { year, month: kazakhMonth(month) });
  return new Intl.DateTimeFormat(intlLocale(), { month: "long", year: "numeric", timeZone: "UTC" })
    .format(new Date(Date.UTC(year, month - 1, 1)));
}
