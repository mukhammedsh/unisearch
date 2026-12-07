/* frontend/javascript/pages/shared/ui-format.js */

import { escapeHtml } from "../../utils.js";
import { heroIcon, stripLeadingDecorations } from "../../icons.js";
import { getCurrentLanguage, tFormat, tPlural } from "../../i18n.js";
import { unknownFieldText } from "./data-labels.js";
import { safeUrl } from "./urls.js";

export function toFiniteNumber(value) {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

export function formatUiNumber(value, options = {}) {
  const n = Number(value);
  if (!Number.isFinite(n)) return String(value ?? "").trim();
  const currentLanguage = getCurrentLanguage();
  const lang = currentLanguage === "rus" ? "ru-RU" : currentLanguage === "kaz" ? "kk-KZ" : "en-US";
  try {
    return new Intl.NumberFormat(lang, options).format(n);
  } catch {
    return String(n);
  }
}

export function formatStudentCount(value, university) {
  const count = formatUiNumber(value, { maximumFractionDigits: 0 });
  const qualifier = university?.fact_provenance?.facts?.student_count?.basis?.qualifier;
  if (qualifier === "approximate" || qualifier === "more_than") {
    return tFormat(`university.student_count.${qualifier}`, { count });
  }
  return count;
}

export function formatFundingOptionsCount(count) {
  const numericCount = Number(count);
  const safeCount = Number.isFinite(numericCount) ? numericCount : 0;
  const formattedCount = formatUiNumber(safeCount, { maximumFractionDigits: 0 });
  const fallback = `${formattedCount} ${safeCount === 1 ? "funding option" : "funding options"}`;
  return tPlural("admission.track.options_count", safeCount, { count: formattedCount }, fallback);
}

// A FIFA pitch (105 x 68 m) gives an everyday sense of a campus area; very large estates are not compared.
const FOOTBALL_PITCH_M2 = 7140;
const MAX_PITCH_COMPARISON = 1000;

// The campus area from its official source as hectares (and km² from 1 km²) with an everyday comparison.
// The earlier small/medium/large bucket mixed land area and student numbers, so the page no longer shows it.
export function campusAreaFact(studentLife) {
  const area = toFiniteNumber(studentLife?.campus_area_m2);
  if (area === null || area <= 0) return null;
  const hectares = area / 10000;
  const ha = formatUiNumber(hectares >= 10 ? Math.round(hectares) : Math.round(hectares * 10) / 10, { maximumFractionDigits: 1 });
  const km = area >= 1000000 ? formatUiNumber(Math.round(area / 100000) / 10, { maximumFractionDigits: 1 }) : "";
  const pitches = Math.round(area / FOOTBALL_PITCH_M2);
  return {
    text: `${studentLife?.size_is_approximate ? "≈ " : ""}${tFormat(`university.ux2.campus.${km ? "area_km" : "area_ha"}`, { ha, km })}`,
    comparison: pitches >= 1 && pitches <= MAX_PITCH_COMPARISON
      ? tPlural("university.ux2.campus.pitches", pitches, { count: formatUiNumber(pitches) })
      : "",
    sourceUrl: safeUrl(studentLife?.size_source_url),
    sourceTitle: String(studentLife?.size_source_title || "").trim(),
    checkedAt: String(studentLife?.size_checked_at || "").trim(),
    scope: String(studentLife?.size_scope || "").trim(),
  };
}

export function cleanDecoratedText(text) {
  const raw = String(text || "").trim();
  const stripped = stripLeadingDecorations(raw);
  return stripped || raw;
}

export function renderInlineIcon(name, size = 14, extraClass = "") {
  const classes = ["ui-icon", `ui-icon--${size}`];
  if (extraClass) classes.push(extraClass);
  return heroIcon(name, classes.join(" "));
}

export function renderScholarshipLine(iconName, toneClass, text) {
  return `<div class="scholarship-line ${toneClass}">${renderInlineIcon(iconName, 16, "scholarship-line-icon")}<span>${escapeHtml(cleanDecoratedText(text))}</span></div>`;
}

export function renderLocationMarkup({
  city = "",
  country = "",
  flagHtml = "",
  wrapperClass = "",
  iconClass = "",
  showIcon = true,
  cityClass = "",
  countryClass = "",
  fallbackClass = "",
} = {}) {
  const cityText = String(city || "").trim();
  const countryText = String(country || "").trim();
  const parts = [];
  if (cityText) {
    parts.push(`<span class="${cityClass}">${escapeHtml(cityText)}${countryText ? "," : ""}</span>`);
  }
  if (countryText) {
    const countryLabel = `<span>${escapeHtml(countryText)}</span>`;
    parts.push(`<span class="${countryClass}">${flagHtml ? `${flagHtml}${countryLabel}` : countryLabel}</span>`);
  }
  if (!parts.length) {
    parts.push(`<span class="${fallbackClass || cityClass}">${escapeHtml(unknownFieldText("placeholder.field.location", "Location"))}</span>`);
  }
  const iconHtml = showIcon ? renderInlineIcon("map-pin", 14, iconClass) : "";
  return `<div class="${wrapperClass}">${iconHtml}${parts.join("")}</div>`;
}
