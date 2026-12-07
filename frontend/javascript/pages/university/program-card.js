// One catalogued program: its collapsed summary data and its expandable card.
import { escapeHtml, escapeHtmlAttr } from "../../utils.js";
import { t } from "../../i18n.js";
import { translateWord } from "../../university-translations.js";
import {
  localizeDuration,
  trProgramLanguage,
  trProgramName,
  trStudyLevel,
  trStudyMode,
  trTrackDescription,
  unknownLabelText,
} from "../shared/data-labels.js";
import { renderInlineIcon, toFiniteNumber } from "../shared/ui-format.js";
import { safeUrl } from "../shared/urls.js";
import { getProgramLevelsList } from "./program-coverage.js";
import { renderSignalRows } from "./program-signals.js";

// Fields shown by name in the essentials list; everything else public goes into the details list.
const ESSENTIAL_FIELDS = new Set(["name", "study_levels", "acceptance_rate_percent", "duration", "language", "study_mode", "description"]);

const hiddenProgramMetadata = new Set([
  "id", "source_name", "url", "source_url", "source_urls", "catalog_url", "deadline_source_url", "tuition_source_url",
  "verified_at", "tuition_verified_at", "cycle", "tuition_cycle", "requirements_cycle",
  "currency", "deadlines", "scholarship_eligibility",
  "admission_route_id", "price_facts", "tuition_total_usd", "selection_timing",
]);

function prettyField(key) {
  return String(key || "")
    .replace(/_/g, " ")
    .replace(/\b\w/g, (char) => char.toUpperCase());
}

function isMajorTagField(key) {
  const normalized = String(key || "").trim().toLowerCase();
  return normalized === "major_tags" || normalized === "majors" || normalized === "applicable_majors";
}

function formatProgramValue(key, value, universityId = "") {
  if (value === null || value === undefined || value === "") return "";
  if (Array.isArray(value)) {
    return value.map((item) => {
      const raw = String(item);
      if (String(key) === "study_levels") return trStudyLevel(raw);
      if (String(key) === "language") return trProgramLanguage(raw);
      if (String(key) === "study_mode") return trStudyMode(raw);
      return raw;
    }).join(", ");
  }
  if (typeof value === "boolean") return value ? t("common.yes", "Yes") : t("common.no", "No");
  if (String(key) === "acceptance_rate_percent") return `${value}%`;
  if (typeof value === "number" && /(?:_usd|_gbp|_eur)$/.test(String(key))) {
    const currency = String(key).split("_").at(-1).toUpperCase();
    return `${currency} ${new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 }).format(value)}`;
  }
  if (String(key) === "study_mode") return trStudyMode(String(value));
  if (String(key) === "duration") return localizeDuration(value);
  if (["description", "entry_requirements", "tuition_status", "department"].includes(String(key))) {
    return trTrackDescription(universityId, "", value);
  }
  return String(value);
}

function formatListValue(key, value, universityId = "") {
  const list = Array.isArray(value) ? value : [value];
  return list
    .map((item) => {
      const raw = String(item ?? "").trim();
      if (!raw) return "";
      if (String(key) === "study_levels") return trStudyLevel(raw);
      if (String(key) === "language") return trProgramLanguage(raw);
      if (String(key) === "study_mode") return trStudyMode(raw);
      if (isMajorTagField(key)) return trProgramName(raw) || raw;
      if (String(key) === "required_documents") return trTrackDescription(universityId, "", raw);
      return raw;
    })
    .filter(Boolean);
}

function renderValueCell(label, key, rawValue, formattedValue, universityId = "") {
  if (Array.isArray(rawValue) && rawValue.length) {
    const translatedItems = formatListValue(key, rawValue, universityId);
    if (!translatedItems.length) {
      return `<span class="program-card-value program-card-value--empty">${escapeHtml(unknownLabelText(label, label))}</span>`;
    }
    return `
      <div class="program-card-tags">
        ${translatedItems.map((item) => `<span class="ui-badge">${escapeHtml(String(item))}</span>`).join("")}
      </div>
    `;
  }

  if (String(key) === "acceptance_rate_percent") {
    const num = toFiniteNumber(rawValue);
    if (num !== null) {
      const pct = Math.max(0, Math.min(100, num));
      return `
        <div class="program-acceptance">
          <div class="program-acceptance-head">
            <span class="ui-badge ui-badge--accent">${escapeHtml(`${Math.round(pct * 100) / 100}%`)}</span>
          </div>
          <div class="program-acceptance-track" aria-hidden="true">
            <div class="program-acceptance-fill" data-width-pct="${pct}"></div>
          </div>
        </div>
      `;
    }
    return `<span class="program-card-value program-card-value--empty">${escapeHtml(unknownLabelText(label, label))}</span>`;
  }

  if (!String(formattedValue || "").trim()) {
    return `<span class="program-card-value program-card-value--empty">${escapeHtml(unknownLabelText(label, label))}</span>`;
  }

  return `<span class="program-card-value">${escapeHtml(formattedValue)}</span>`;
}

/** Distinct subject labels from the three tag fields datasets use. */
function programSubjects(program, universityId) {
  return [...new Set(["major_tags", "majors", "applicable_majors"]
    .flatMap((key) => formatListValue(key, program[key], universityId))
    .filter(Boolean))];
}

/** One line of duration, language, mode and subjects, used for searching. */
export function programSummaryText(program, universityId) {
  const facts = [
    formatProgramValue("duration", program.duration, universityId),
    formatListValue("language", program.language, universityId).join(", "),
    formatProgramValue("study_mode", program.study_mode, universityId),
  ].filter((part) => String(part || "").trim());
  return [...facts, ...programSubjects(program, universityId)].join(" · ");
}

function essentialRows(program, universityId) {
  const fields = [
    ...(toFiniteNumber(program.acceptance_rate_percent) !== null ? [["acceptance_rate_percent", "acceptance_rate", "Acceptance Rate"]] : []),
    ["study_levels", "study_levels", "Study Levels"],
    ["duration", "duration", "Duration"],
    ["language", "language", "Language"],
    ["study_mode", "study_mode", "Study Mode"],
  ];
  return fields
    .map(([key, word, fallback]) => ({ key, rawValue: program[key], label: translateWord(word, fallback) }))
    .filter(({ rawValue }) => rawValue != null && rawValue !== "" && (!Array.isArray(rawValue) || rawValue.length))
    .map((row) => ({ ...row, value: formatProgramValue(row.key, row.rawValue, universityId) }));
}

function detailRows(program, universityId) {
  return Object.entries(program)
    .filter(([key, value]) => !hiddenProgramMetadata.has(key) && !ESSENTIAL_FIELDS.has(key) && !isMajorTagField(key)
      && !(value === null || value === undefined || value === "" || (typeof value === "object" && (!Array.isArray(value) || !value.length))))
    .map(([key, value]) => ({
      key,
      label: t(`university.programs.field.${key}`, prettyField(key)),
      rawValue: value,
      value: formatProgramValue(key, value, universityId),
    }));
}

function rowListHtml(rows, universityId, { className = "", plainValues = false } = {}) {
  if (!rows.length) return "";
  return `<dl class="program-card-rows${className ? ` ${className}` : ""}">
            ${rows.map((row) => `<div class="program-card-row"><dt class="program-card-label">${escapeHtml(row.label)}</dt><dd${plainValues ? ' class="program-card-value"' : ""}>${plainValues ? escapeHtml(row.value) : renderValueCell(row.label, row.key, row.rawValue, row.value, universityId)}</dd></div>`).join("")}</dl>`;
}

function sourceLinksHtml(program) {
  const links = [
    [program.url, t("university.programs.official_page", "Official program page")],
    [program.catalog_url, t("university.programs.official_catalog", "Official degree catalog")],
    [program.source_url, t("university.admissions.reading.official_source", "Official source")],
    [program.tuition_source_url, t("university.finance.official_tuition_source", "Official tuition source")],
    [program.deadline_source_url, t("university.deadlines.official_source", "Official source")],
  ].map(([url, label]) => [safeUrl(url), label]);
  return links
    .filter(([url], index) => url && links.findIndex(([candidate]) => candidate === url) === index)
    .map(([url, label]) => `<a class="program-card__source" href="${escapeHtmlAttr(url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(label)}${renderInlineIcon("arrow-top-right-on-square", 16)}</a>`)
    .join("");
}

function referencesHtml(program, signalsHtml) {
  const links = sourceLinksHtml(program);
  if (!signalsHtml && !links) return "";
  const checked = String(program.verified_at || "").trim();
  const linksHtml = links ? `<div class="program-card__actions">${links}</div>` : "";
  const checkedHtml = links && checked ? `<p class="program-signal__meta">${escapeHtml(t("university.admissions.checked"))}: ${escapeHtml(checked)}</p>` : "";
  return `<div class="admissions-programs__sources"><details class="admissions-programs__references"><summary>${escapeHtml(t("university.admissions.reading.source_and_date"))}${renderInlineIcon("chevron-down", 16, "admissions-disclosure-icon")}</summary><div class="admissions-programs__references-body">${signalsHtml}${linksHtml}${checkedHtml}</div></details></div>`;
}

function selectionActionsHtml(program, title, isSelected) {
  const label = isSelected
    ? t("university.admissions.catalog.open_admission", "Open admission")
    : t("university.admissions.catalog.select_program", "See admission for this program");
  const token = String(program.id || String(program.source_name || program.name || "").trim()).trim();
  const badge = isSelected
    ? `<span class="ui-badge ui-badge--accent program-card__selection-state" data-selected-program role="status">${renderInlineIcon("check", 14)}${escapeHtml(t("university.admissions.catalog.selected_for_admission", "Selected for admission"))}</span>`
    : "";
  return `<div class="program-card__select-actions"><button type="button" class="ui-btn ui-btn--sm program-card__admission-action${isSelected ? " is-selected-program" : ""}" data-program-admission="${escapeHtmlAttr(token)}" aria-label="${escapeHtmlAttr(title ? `${label}: ${title}` : label)}"><span>${escapeHtml(label)}</span>${isSelected ? renderInlineIcon("chevron-right", 16) : ""}</button>${badge}</div>`;
}

export function programCardHtml(item, { admissionsData, bodyId, institutionWideOnly, isOpen, signals, toggleVerb, universityId }) {
  const { program, key, title, haystack, isSelected } = item;
  const description = trTrackDescription(universityId, "", program.description || "");
  const originalTitle = String(program.source_name || program.name || "").trim();
  const kicker = [...getProgramLevelsList(program).map(trStudyLevel), String(program.degree_type || "").trim()].filter(Boolean).join(" · ");
  const subjects = programSubjects(program, universityId);
  const subjectsHtml = subjects.length
    ? `<p class="program-card__description"><span class="program-card-label">${escapeHtml(t("university.programs.field.subjects"))}:</span> ${subjects.map(escapeHtml).join(" · ")}</p>`
    : "";

  return `
            <article class="program-card${isOpen ? " is-open" : ""}" role="listitem" data-program-key="${escapeHtmlAttr(key)}" data-search="${escapeHtmlAttr(haystack)}">
              <button
                type="button"
                class="program-card__toggle"
                data-program-toggle
                aria-expanded="${isOpen ? "true" : "false"}"
                aria-controls="${bodyId}"
                aria-label="${escapeHtmlAttr(`${toggleVerb}${title ? `: ${title}` : ""}`)}"
              >
                <span class="program-card__text">
                  ${kicker ? `<span class="program-card__kicker">${escapeHtml(kicker)}</span>` : ""}
                  <span class="program-card__title">${escapeHtml(title)}</span>
                  ${title !== originalTitle && originalTitle ? `<span class="admissions-programs__original" lang="en">${escapeHtml(originalTitle)}</span>` : ""}
                </span>
                <span class="program-card__chevron" aria-hidden="true">${renderInlineIcon("chevron-down", 16)}</span>
              </button>
              <div class="program-card__body" id="${bodyId}" role="region" aria-label="${escapeHtmlAttr(title)}" aria-hidden="${!isOpen}"${isOpen ? "" : " hidden inert"}>
                <div class="program-card__body-inner">
                  <div class="admissions-programs__overview">
                    ${description ? `<p class="program-card__description">${escapeHtml(description)}</p>` : ""}
                    ${subjectsHtml}
                    ${rowListHtml(essentialRows(program, universityId), universityId, { className: "admissions-programs__essentials", plainValues: true })}
                  </div>
                  ${rowListHtml(detailRows(program, universityId), universityId)}
                  ${referencesHtml(program, renderSignalRows(signals, admissionsData, institutionWideOnly))}
                </div>
              </div>
              ${selectionActionsHtml(program, title, isSelected)}
            </article>
          `;
}
