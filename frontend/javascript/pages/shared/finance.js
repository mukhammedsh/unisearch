/* frontend/javascript/pages/shared/finance.js */

import { convert, formatHiddenOriginalPrice, formatPrice } from "../../currency.js";
import { t, tFormat } from "../../i18n.js";
import { normalizeTranslationKey } from "../../utils/text.js";
import { translateWord } from "../../university-translations.js";
import { unknownFieldText } from "./data-labels.js";

export function moneyOrUnknown(value, fieldKey, fallbackField, currency = "USD", options = {}) {
  return Number.isFinite(Number(value))
    ? formatPrice(value, currency, options)
    : unknownFieldText(fieldKey, fallbackField);
}

/**
 * Localized secondary note with the exact original-currency price when "preferred" mode hides it.
 * @param {number|string|null|undefined} min
 * @param {number|string|null|undefined} [max]
 * @param {string} [currency="USD"]
 * @returns {string}
 */
export function originalPriceDisclosure(min, max = min, currency = "USD") {
  const amount = formatHiddenOriginalPrice(min, max, currency);
  return amount ? tFormat("currency.original_price", { amount }, `In original currency: ${amount}`) : "";
}

export function splitPriceDisplay(value) {
  const text = String(value ?? "").trim();
  const parenIdx = text.lastIndexOf("(");
  if (parenIdx > 0 && text.endsWith(")")) {
    const primaryRaw = text.slice(0, parenIdx);
    const primary = primaryRaw.trim();
    const secondary = text.slice(parenIdx).trim();
    const secondaryContent = text.slice(parenIdx + 1, -1);
    const hasSeparator = primaryRaw.endsWith(" ") || primaryRaw.endsWith("\t");
    const hasSimpleSecondary = secondaryContent
      && !secondaryContent.includes("(")
      && !secondaryContent.includes(")");
    if (primary && hasSeparator && hasSimpleSecondary) {
      return { primary, secondary };
    }
  }
  return { primary: text, secondary: "" };
}

export function translateCostBreakdownLabel(rawKey) {
  const key = normalizeTranslationKey(rawKey);
  const fallback = String(rawKey || "")
    .replace(/_/g, " ")
    .trim();
  if (!key) return fallback;
  return translateWord(`cost_item_${key}`, fallback);
}

export function costBreakdownCoverageNote(financeData, breakdownEntries, total) {
  const finance = financeData && typeof financeData === "object" ? financeData : {};
  const status = String(finance.costs_breakdown_status || "").trim().toLowerCase();
  const breakdownSum = breakdownEntries.reduce((sum, entry) => sum + (Number(entry?.value) || 0), 0);
  const totalValue = Number(total);
  const hasHiddenPortion = Number.isFinite(totalValue) && totalValue > 0 && (totalValue - breakdownSum) > 1;

  if (status === "official_tuition_and_fees_only") {
    return t(
      "university.finance.breakdown_note.tuition_fees_only",
      "Showing only directly official tuition and institutional fee items. Other living-cost subcategories are hidden because the source does not publish them as authoritative line items."
    );
  }
  if (status === "official_mandatory_breakdown") {
    return t(
      "university.finance.breakdown_note.mandatory_only",
      "Showing only verified mandatory items."
    );
  }
  if (hasHiddenPortion) {
    return t(
      "university.finance.breakdown_note.partial",
      "This breakdown is intentionally partial. The total may also include other source-side allowances or non-itemized costs."
    );
  }
  return "";
}

export function normalizeStudyModeForCost(value) {
  const raw = String(value || "").trim().toLowerCase();
  if (!raw || raw === "any") return "any";
  if (raw === "on-campus" || raw === "on campus" || raw === "campus" || raw === "in-person" || raw === "offline" || raw === "hybrid" || raw === "blended" || raw === "mixed") return "on-campus";
  if (raw === "online" || raw === "distance" || raw === "remote" || raw === "online / distance") return "online";
  return "any";
}

export function modeValueFromMap(modeMap, modeRaw) {
  if (!modeMap || typeof modeMap !== "object") return null;
  const target = normalizeStudyModeForCost(modeRaw);
  for (const [k, v] of Object.entries(modeMap)) {
    if (normalizeStudyModeForCost(k) === target) return v;
  }
  return null;
}

export function modeBreakdownFromFinance(financeData, modeRaw) {
  const f = financeData && typeof financeData === "object" ? financeData : {};
  const v = modeValueFromMap(f.costs_breakdown_year_usd_by_mode, modeRaw);
  if (v && typeof v === "object") return v;
  return null;
}

export function modeTotalFromFinance(financeData, modeRaw) {
  const f = financeData && typeof financeData === "object" ? financeData : {};
  const v = modeValueFromMap(f.total_cost_year_usd_by_mode, modeRaw);
  if (v == null || v === "") return null;
  const n = Number(v);
  if (Number.isFinite(n) && n >= 0) return n;
  return null;
}

export function extractTuitionCostFromBreakdown(breakdown) {
  if (!breakdown || typeof breakdown !== "object") return null;
  for (const [key, val] of Object.entries(breakdown)) {
    const k = String(key || "").toLowerCase().replace(/[^a-z]/g, "");
    if (!k.includes("tuition")) continue;
    if (val == null || String(val).trim() === "") continue;
    const n = Number(val);
    if (Number.isFinite(n) && n >= 0) return n;
  }
  return null;
}

function annualBreakdown(finance) {
  return finance.costs_breakdown_year_usd && typeof finance.costs_breakdown_year_usd === "object"
    ? finance.costs_breakdown_year_usd
    : {};
}

/**
 * Online study costs only tuition: the online-mode tuition line, else the general tuition line, else the online-mode total.
 * @param {object} finance
 * @returns {number|null}
 */
function onlineTuitionCost(finance) {
  return extractTuitionCostFromBreakdown(modeBreakdownFromFinance(finance, "online"))
    ?? extractTuitionCostFromBreakdown(annualBreakdown(finance))
    ?? modeTotalFromFinance(finance, "online");
}

export function modeAwareAnnualCost(financeData, preferredModeRaw = "any") {
  const f = financeData && typeof financeData === "object" ? financeData : {};
  if (normalizeStudyModeForCost(preferredModeRaw) === "online") return onlineTuitionCost(f);
  const totalRaw = f.total_cost_year_usd;
  return totalRaw != null && String(totalRaw).trim() !== ""
    && Number.isFinite(Number(totalRaw)) && Number(totalRaw) >= 0 ? Number(totalRaw) : null;
}

export function modeAwareBreakdown(financeData, preferredModeRaw = "any") {
  const f = financeData && typeof financeData === "object" ? financeData : {};
  if (normalizeStudyModeForCost(preferredModeRaw) !== "online") return annualBreakdown(f);
  const tuition = onlineTuitionCost(f);
  return tuition === null ? {} : { Tuition: tuition };
}

function hasValue(value) {
  return value !== null && value !== undefined && value !== "";
}

function priceResult(amount, currency, amountUSD) {
  return {
    amount: Number.isFinite(amount) ? amount : null,
    currency,
    amountUSD: Number.isFinite(amountUSD) ? amountUSD : null,
  };
}

function resolveMatchPrice(match) {
  const matchCurrency = String(match.currency || "").trim().toUpperCase();
  const hasFinalPrice = hasValue(match.finalPrice);
  const hasFinalPriceUSD = hasValue(match.finalPriceUSD);

  // Canonical contract: both native amount and currency are provided.
  if (hasFinalPrice && matchCurrency) {
    const amount = Number(match.finalPrice);
    const amountUSD = hasFinalPriceUSD
      ? Number(match.finalPriceUSD)
      : (matchCurrency === "USD" ? amount : convert(amount, matchCurrency, "USD"));
    return priceResult(amount, matchCurrency, amountUSD);
  }

  if (hasFinalPriceUSD) {
    const amountUSD = Number(match.finalPriceUSD);
    return {
      amount: hasFinalPrice ? Number(match.finalPrice) : amountUSD,
      currency: matchCurrency || "USD",
      amountUSD: Number.isFinite(amountUSD) ? amountUSD : null,
    };
  }

  if (match.costYearNative !== null && match.costYearNative !== undefined && matchCurrency) {
    const amount = Number(match.costYearNative);
    const amountUSD = match.costYearUSD !== null && match.costYearUSD !== undefined
      ? Number(match.costYearUSD)
      : convert(amount, matchCurrency, "USD");
    return priceResult(amount, matchCurrency, amountUSD);
  }

  if (match.costYearUSD !== null && match.costYearUSD !== undefined) {
    const amountUSD = Number(match.costYearUSD);
    return { amount: amountUSD, currency: "USD", amountUSD: Number.isFinite(amountUSD) ? amountUSD : null };
  }
  return null;
}

export function resolveUniversityCardPrice(u) {
  if (!u || typeof u !== "object") {
    return { amount: null, currency: "USD", amountUSD: null };
  }

  const match = u.matchData && typeof u.matchData === "object" ? u.matchData : null;
  const finance = u.finance && typeof u.finance === "object" ? u.finance : {};
  const uniNativeCurrency = String(finance.currency || "").trim().toUpperCase() || "USD";

  const matchPrice = match ? resolveMatchPrice(match) : null;
  if (matchPrice) return matchPrice;

  // Non-UniFit card or no matchData pricing: use finance.total_cost_year_usd in the university's currency.
  if (hasValue(finance.total_cost_year_usd)) {
    const amount = Number(finance.total_cost_year_usd);
    if (Number.isFinite(amount)) {
      const amountUSD = uniNativeCurrency === "USD" ? amount : convert(amount, uniNativeCurrency, "USD");
      return priceResult(amount, uniNativeCurrency, amountUSD);
    }
  }

  return { amount: null, currency: uniNativeCurrency, amountUSD: null };
}
