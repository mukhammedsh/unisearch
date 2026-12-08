/* frontend/javascript/pages/university/admissions-study-overview.js */

import { escapeHtml, escapeHtmlAttr } from "../../utils/format.js";
import { getCurrentLanguage, t } from "../../i18n.js";
import { heroIcon } from "../../icons.js";
import { translateAdmissionEntry, translateAdmissionSummary } from "../../university-translations.js";
import { localizeDuration, trProgramLanguage, trStudyMode } from "../shared/data-labels.js";
import { hasReviewWarning, publicationState } from "./admissions-status.js";
import { admissionsCycleLabel, label } from "./admissions-labels.js";
import { readableFacts } from "./admissions-route-reading.js";
import { entryPointer, escapePointer, safeUrl, sourceLink } from "./admissions-values.js";

function reviewedStudyRows(resolved) {
  const option = resolved?.selected_option;
  if (!option) return [];
  const studyIds = new Set(resolved.fact_groups?.study || []);
  return readableFacts(resolved, { tier: "any" }).filter(row => studyIds.has(row.id)
    && ["published", "published_with_limits", "partially_published"].includes(publicationState(row))
    && !hasReviewWarning(row)
    && row.scope?.option_ids?.includes(option.id)
    && (!row.scope.route_ids?.length || ["study_content", "study_structure"].includes(row.topic)) && row.value && typeof row.value === "object");
}

function studyDescriptionEntry(row) {
  if (!row) return null;
  const keys = ["description", "course_overview", "course_page_programme_summary", "A3i6E", "content", ...(row.topic === "study_content" ? ["source_content"] : [])];
  return keys.map(key => [key, row.value[key]]).find(([, value]) => typeof value === "string" && value.trim()) || null;
}

function studyDescriptionRow(resolved) {
  return reviewedStudyRows(resolved).find(studyDescriptionEntry);
}

const STUDY_FIELD_FORMATTERS = { duration: localizeDuration, mode: trStudyMode, language: trProgramLanguage, start_date: (value, id) => admissionsCycleLabel(value, { id }) };
const STUDY_FIELD_KEYS = { duration: "duration", mode: "mode", language: "language", location: "location", department: "department", start_date: "start_date",
  Duration: "duration", "Study mode": "mode", Language: "language", Location: "location", "Delivered by": "department", "Start date": "start_date" };

function displayedStudyValue(key, value, idPrefix = "") {
  if (typeof value !== "string" && !(Array.isArray(value) && value.every(item => typeof item === "string"))) return "";
  const isArray = Array.isArray(value);
  const rawList = isArray ? value : [value];
  const entries = rawList.map((item, idx) => ({ item, entryId: isArray ? entryPointer(idPrefix, idx) : idPrefix }))
    .filter(({ item }) => !["not_stated", "not_specified", "unknown", "unconfirmed"].includes(item.trim().toLowerCase().replace(/[\s-]+/g, "_")));
  return entries.map(({ item, entryId }) => {
    const formatted = STUDY_FIELD_FORMATTERS[key] ? STUDY_FIELD_FORMATTERS[key](item, entryId) : item;
    if (getCurrentLanguage() === "eng") return formatted;
    const simpleDuration = key === "duration" && /^\d+(?:\.\d+)?\s*(?:years?|yrs?|months?|weeks?|days?|semesters?)$/i.test(item);
    if (formatted !== item && (key !== "duration" || simpleDuration)) return formatted;
    return (entryId ? translateAdmissionEntry(entryId, "") : "") || formatted;
  }).join(", ");
}

export function studyOverviewCoverage(resolved) {
  const row = studyDescriptionRow(resolved);
  if (!row) return null;
  const essentials = new Map(studyOptionEssentials(resolved));
  const valueKeys = [studyDescriptionEntry(row)[0], ...Object.entries(row.value)
    .filter(([key, value]) => STUDY_FIELD_KEYS[key] && displayedStudyValue(STUDY_FIELD_KEYS[key], value, `${row.id}#/value/${escapePointer(key)}`) === essentials.get(STUDY_FIELD_KEYS[key]))
    .map(([key]) => key)];
  return { factId: row.id, valueKeys };
}

export function studyOptionEssentials(resolved) {
  const rows = reviewedStudyRows(resolved);
  const option = resolved?.selected_option;
  const publishedKeys = { duration: "Duration", mode: "Study mode", location: "Location", start_date: "Start date", department: "Delivered by", language: "Language" };
  return ["duration", "mode", "language", "location", "department", "start_date"].flatMap(key => {
    let entryId = "";
    let value;
    const catalogLanguage = key === "language" ? option?.format?.language : null;
    if (catalogLanguage && catalogLanguage !== "not_stated") {
      value = catalogLanguage;
      entryId = option?.id ? `${option.id}#/format/language` : "";
    } else {
      for (const row of rows) {
        const direct = row.value[key];
        const pub = row.value[publishedKeys[key]];
        if (direct != null && direct !== "") {
          value = direct;
          entryId = `${row.id}#/value/${escapePointer(key)}`;
          break;
        }
        if (pub != null && pub !== "") {
          value = pub;
          entryId = `${row.id}#/value/${escapePointer(publishedKeys[key])}`;
          break;
        }
      }
      if (value === undefined) {
        if (option?.format?.[key] != null && option.format[key] !== "") {
          value = option.format[key];
          entryId = option.id ? `${option.id}#/format/${escapePointer(key)}` : "";
        } else if (key === "location" && option?.format?.campus != null && option.format.campus !== "") {
          value = option.format.campus;
          entryId = option.id ? `${option.id}#/format/campus` : "";
        }
      }
    }
    const formatted = displayedStudyValue(key, value, entryId);
    return formatted ? [[key, formatted]] : [];
  });
}

export function renderStudyOptionOverview(resolved, { includeSources = true } = {}) {
  const option = resolved?.selected_option;
  if (!option) return "";
  const overviews = Array.isArray(option.overviews) ? option.overviews : [];
  const overviewIndex = overviews.findIndex(row => typeof row.text === "string" && row.text.trim());
  const overview = overviewIndex >= 0 ? overviews[overviewIndex] : null;
  const descriptionRow = studyDescriptionRow(resolved);
  const descriptionEntry = studyDescriptionEntry(descriptionRow);
  const description = descriptionEntry?.[1] || overview?.text || option.description;
  const descriptionId = descriptionEntry
    ? `${descriptionRow.id}#/value/${escapePointer(descriptionEntry[0])}`
    : overview
      ? `${option.id}#/overviews/${overviewIndex}/text`
      : option.description ? `${option.id}#/description` : "";
  const summary = descriptionId ? translateAdmissionSummary(descriptionId, { section: "study" }) : "";
  const translatedDescription = summary || (descriptionId ? translateAdmissionEntry(descriptionId, getCurrentLanguage() === "eng" ? description : "") : "");
  const studyIds = new Set(resolved.fact_groups?.study || []);
  const hasStudyRecords = readableFacts(resolved, { tier: "any" }).some(row => studyIds.has(row.id) && row.scope?.option_ids?.includes(option.id));
  const descriptionHtml = description ? `<p class="program-card__description"><span${translatedDescription ? "" : ' lang="en"'}>${escapeHtml(translatedDescription || description)}</span></p><p class="admissions-programs__admission-note">${escapeHtml(t("university.admissions.catalog.requirements_tab_hint"))}</p>`
    : `<p class="admissions-context__note" data-program-overview-missing>${escapeHtml(t(`university.admissions.reading.${hasStudyRecords ? "structured_study" : "overview_missing"}`))}</p>`;
  const fields = studyOptionEssentials(resolved).map(([key, value]) => `<div class="program-card-row"><dt class="program-card-label">${escapeHtml(label(`field.${key}`))}</dt><dd class="program-card-value">${escapeHtml(value)}</dd></div>`);
  const awards = [...new Set(option.awards || [])];
  const degrees = awards.map(award => award === "MEng"
    ? t("university.admissions.reading.degree.MEng", "Master of Engineering")
    : t(`university.admissions.reading.degree.${award}`)).filter(Boolean);
  if (option.catalog_classification === "ucas_course_choice" && awards.includes("MEng")) {
    degrees.push(t("university.admissions.reading.degree.MEng_ucas_note", "This is an undergraduate entry route that leads to the Master of Engineering award."));
  }
  return `${degrees.length ? `<p class="admissions-context__note" data-award-explanation>${degrees.map(escapeHtml).join(" · ")}</p>` : ""}${descriptionHtml}${fields.length ? `<dl class="program-card-rows admissions-programs__essentials">${fields.join("")}</dl>` : ""}${includeSources ? renderStudyOptionSources(resolved) : ""}`;
}

export function renderStudyOptionSources(resolved, { includeStudyInfo = false } = {}) {
  const option = resolved?.selected_option;
  if (!option) return "";
  const overview = option.overviews?.find(row => typeof row.text === "string" && row.text.trim());
  const descriptionRow = studyDescriptionRow(resolved);
  const overviewSourceIds = descriptionRow?.source_ids || overview?.source_ids || reviewedStudyRows(resolved)[0]?.source_ids || option.source_ids || [];
  const sourceRows = (resolved.sources || []).filter(source => overviewSourceIds.includes(source.id));
  const sourcesByUrl = new Map(sourceRows.map(source => {
    const hasPrefix = Boolean(source.title?.startsWith(`${option.title} | `));
    const title = hasPrefix ? source.title.slice(option.title.length + 3) : source.title;
    return [safeUrl(source.url), { link: sourceLink(source.url, title || label("source"), { sourceId: hasPrefix ? "" : source.id }), checkedAt: source.checked_at || descriptionRow?.checked_at }];
  }).filter(([url, entry]) => url && entry.link));
  const courseUrl = safeUrl(option.course_url);
  if (courseUrl && !sourcesByUrl.has(courseUrl)) sourcesByUrl.set(courseUrl, { link: sourceLink(courseUrl, label("official_course_page"), { pretranslated: true }), checkedAt: descriptionRow?.checked_at });
  const entries = [...sourcesByUrl.values()];
  if (!entries.length && !includeStudyInfo) return "";
  const factAttrs = descriptionRow?.id ? `data-admissions-fact="${escapeHtmlAttr(descriptionRow.id)}" data-admissions-domain="study"` : "";
  const items = entries.map(({ link, checkedAt }) => `<li>${link}<span class="admissions-catalog__meta">${checkedAt
    ? `${escapeHtml(t("university.admissions.checked", "Last checked"))}: ${escapeHtml(checkedAt)}`
    : escapeHtml(t("university.admissions.check_date_unrecorded", "Check date not recorded"))}</span></li>`).join("");
  return `<div class="admissions-programs__sources"><details class="admissions-programs__references" ${factAttrs}><summary>${escapeHtml(t("university.admissions.reading.source_and_date"))}${heroIcon("chevron-down", "admissions-disclosure-icon")}</summary><div class="admissions-programs__references-body">${items ? `<ul class="admissions-programs__source-list" data-program-overview-sources>${items}</ul>` : ""}</div></details></div>`;
}
