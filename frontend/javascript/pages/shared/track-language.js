/* frontend/javascript/pages/shared/track-language.js */

import { escapeHtml } from "../../utils.js";
import { renderGroupedExamPairRows } from "../../university-detail-helpers.js";
import { translateWord } from "../../university-translations.js";
import { unknownFieldText } from "./data-labels.js";

const CEFR_LEVELS = ["A1", "A2", "B1", "B2", "C1", "C2"];

export function trackCefrLabel(id) {
  return CEFR_LEVELS[Number(id) - 1] ?? String(id ?? "");
}

function languageEntryMeta(lr, isAverage) {
  const meta = [];
  if (isAverage) {
    if (lr?.recommended_cefr != null) {
      meta.push(`${translateWord("recommended", "Recommended")}: ${trackCefrLabel(lr.recommended_cefr)}`);
    }
    return meta;
  }
  if (lr?.accept_native) {
    meta.push(translateWord("native_accepted", "Native accepted"));
  }
  if (lr?.min_cefr != null) {
    meta.push(`${translateWord("min_cefr", "Min CEFR")}: ${trackCefrLabel(lr.min_cefr)}`);
  }
  return meta;
}

export function renderTrackLanguageExamGroup(track, variant = "requirements") {
  const list = Array.isArray(track?.language_requirements) ? track.language_requirements : [];
  if (!list.length) return "";

  const isAverage = variant === "average";
  const title = isAverage
    ? translateWord("language_average", "Language average")
    : translateWord("language_requirements_short", "Language requirements");
  const mode = String(track?.language_requirements_mode || "all").toLowerCase() === "any" ? "any" : "all";
  const modeText = mode === "any"
    ? translateWord("lang_mode_any", "Any one language proof is enough")
    : translateWord("lang_mode_all", "All listed language proofs are required");

  const rows = [];
  if (!isAverage) {
    rows.push(`<div><strong>${escapeHtml(modeText)}</strong></div>`);
  }

  list.forEach((lr) => {
    const code = String(lr?.code || "").trim().toUpperCase() || "LANG";
    const meta = languageEntryMeta(lr, isAverage);
    const examPairs = Object.entries(isAverage ? (lr?.stats_avg || {}) : (lr?.requirements || {}));
    const groupedExamRows = renderGroupedExamPairRows(examPairs, { langCode: lr?.code });
    if (!meta.length && !groupedExamRows && isAverage) return;

    rows.push(`
      <div class="track-exam-entry-group">
        <div class="track-exam-entry-group-title"><strong>${escapeHtml(code)}</strong></div>
        <div class="track-exam-entry-group-list">
          ${meta.length ? `<div>${escapeHtml(meta.join(" • "))}</div>` : ""}
          ${groupedExamRows}
        </div>
      </div>
    `);
  });

  if (isAverage && !rows.length) return "";

  const fallbackText = isAverage
    ? translateWord("average_admitted_unavailable", "No verified average admitted data published.")
    : unknownFieldText("placeholder.field.language_requirements", "Language requirements");
  const content = rows.length
    ? rows.join("")
    : `<div class="track-muted-italic">${escapeHtml(fallbackText)}</div>`;

  return `
      <div class="track-exam-group track-exam-group--success">
      <div class="track-exam-group-title">${escapeHtml(title)}</div>
      <div class="track-exam-group-list">${content}</div>
      </div>
  `;
}
