// Matches published admissions signals to catalogued programs and renders them.
import { escapeHtml } from "../../utils.js";
import { t } from "../../i18n.js";
import {
  admissionsDataTypeKey,
  admissionsDataTypeLabel,
  admissionsFactChips,
  admissionsSignalSummary,
  renderAdmissionsChipRow,
  renderAdmissionsSourceLink,
} from "../shared/admissions-stats.js";
import { trProgramName } from "../shared/data-labels.js";

export function tokenizeName(value) {
  return String(value || "")
    .toLowerCase()
    .replaceAll("&", " ")
    .split(/[^\p{L}\p{N}]+/u)
    .map((token) => token.trim())
    .filter(Boolean);
}

export function normalizeSignalKey(value) {
  return tokenizeName(value).join(" ");
}

function parentheticalRanges(text) {
  const ranges = [];
  let cursor = 0;
  while (cursor < text.length) {
    const start = text.indexOf("(", cursor);
    if (start < 0) break;
    const close = text.indexOf(")", start + 1);
    if (close < 0) break;
    ranges.push([start, close + 1]);
    cursor = close + 1;
  }
  return ranges;
}

function stripParenthetical(value) {
  const text = String(value || "");
  const parts = [];
  let cursor = 0;
  for (const [start, end] of parentheticalRanges(text)) {
    parts.push(text.slice(cursor, start), " ");
    cursor = end;
  }
  parts.push(text.slice(cursor));
  return parts.join("");
}

function parenTokenSet(value) {
  const text = String(value || "");
  return new Set(parentheticalRanges(text).flatMap(([start, end]) => tokenizeName(text.slice(start, end))));
}

/** One signal entry; `heading` names the program when the entry is not already inside its card. */
function signalRowHtml(row, admissionsData, institutionWideOnly, heading = "") {
  const typeKey = admissionsDataTypeKey(row);
  const checked = String(row?.provenance?.verified_at || admissionsData?.status_date || "").trim();
  return `
                <div class="program-signal__row">
                  <span class="program-signal__type">${escapeHtml(admissionsDataTypeLabel(typeKey))}${heading}</span>
                  ${renderAdmissionsChipRow(admissionsFactChips(row))}
                  <p class="program-signal__note">${escapeHtml(admissionsSignalSummary(row, { institutionWideOnly }))}</p>
                  ${checked ? `<div class="program-signal__meta">${escapeHtml(t("university.admissions.checked", "Checked"))}: ${escapeHtml(checked)}</div>` : ""}
                  ${renderAdmissionsSourceLink(row, { explainsAbsence: typeKey === "verified-null" })}
                </div>
              `;
}

function signalBlockHtml(className, rowsHtml) {
  return `
          <div class="${className}">
            <div class="program-signal__label">${escapeHtml(t("university.admissions.program_signals", "Admissions data by program"))}</div>
            ${rowsHtml}
          </div>
        `;
}

export function renderSignalRows(rows, admissionsData, institutionWideOnly) {
  if (!rows.length) return "";
  return signalBlockHtml("program-signal", rows.map((row) => signalRowHtml(row, admissionsData, institutionWideOnly)).join(""));
}

/** Signals that match no catalogued program, each labelled with the program name it was published under. */
export function renderResidualSignals(rows, admissionsData, institutionWideOnly) {
  if (!rows.length) return "";
  return signalBlockHtml("program-signal program-signal--residual", rows
    .map((row) => signalRowHtml(row, admissionsData, institutionWideOnly, ` · ${escapeHtml(trProgramName(row?.program_name || ""))}`))
    .join(""));
}

export function matchSignalsToPrograms(programs, signalRows) {
  const programIndexByExactKey = new Map();
  const programIndexesByCoreKey = new Map();
  programs.forEach((program, idx) => {
    const exactKey = normalizeSignalKey(program?.name);
    if (exactKey && !programIndexByExactKey.has(exactKey)) programIndexByExactKey.set(exactKey, idx);
    const coreKey = normalizeSignalKey(stripParenthetical(program?.name));
    if (!coreKey) return;
    if (!programIndexesByCoreKey.has(coreKey)) programIndexesByCoreKey.set(coreKey, []);
    programIndexesByCoreKey.get(coreKey).push(idx);
  });
  const programParenTokens = programs.map((program) => parenTokenSet(program?.name));
  const signalsByProgram = new Map();
  const residualSignalRows = [];
  signalRows.forEach((row) => {
    const key = normalizeSignalKey(row?.program_name);
    if (!key) return;
    let targetIdx = programIndexByExactKey.has(key) ? programIndexByExactKey.get(key) : -1;
    if (targetIdx < 0) {
      const coreKey = normalizeSignalKey(stripParenthetical(row?.program_name));
      const candidates = (coreKey && programIndexesByCoreKey.get(coreKey)) || [];
      if (candidates.length === 1) targetIdx = candidates[0];
    }
    if (targetIdx < 0) {
      const translatedCoreKey = normalizeSignalKey(stripParenthetical(trProgramName(row?.program_name || "")));
      const translatedCandidates = (translatedCoreKey && programIndexesByCoreKey.get(translatedCoreKey)) || [];
      if (translatedCandidates.length === 1) targetIdx = translatedCandidates[0];
    }
    if (targetIdx < 0) {
      const signalParen = parenTokenSet(row?.program_name);
      if (signalParen.size > 0) {
        let bestIdx = -1;
        let bestScore = 0;
        let tied = false;
        programParenTokens.forEach((programTokens, idx) => {
          let score = 0;
          signalParen.forEach((token) => {
            if (programTokens.has(token)) score += 1;
          });
          if (score > bestScore) {
            bestScore = score;
            bestIdx = idx;
            tied = false;
          } else if (score === bestScore && score > 0) {
            tied = true;
          }
        });
        if (bestIdx >= 0 && bestScore >= 2 && !tied) targetIdx = bestIdx;
      }
    }
    if (targetIdx < 0) {
      residualSignalRows.push(row);
      return;
    }
    if (!signalsByProgram.has(targetIdx)) signalsByProgram.set(targetIdx, []);
    signalsByProgram.get(targetIdx).push(row);
  });
  return { signalsByProgram, residualSignalRows };
}
