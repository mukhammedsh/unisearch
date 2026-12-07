import { DOCUMENT_LABEL_KEYS, TEST_ONLY_DOCUMENT } from "./admissions-documents.js";
import { escapeHtml, escapeHtmlAttr } from "../../utils/format.js";
import { formatPrice, formatPriceRange } from "../../currency.js";
import { getCurrentLanguage, t, tFormat } from "../../i18n.js";
import { heroIcon } from "../../icons.js";
import { admissionDeadlineTitle, admissionsCycleLabel, admissionWindowName } from "./admissions-labels.js";
import { renderAdmissionsContext, renderAdmissionsUnknowns } from "./admissions-render.js";
import { renderAdmissionsValue } from "./admissions-values.js";
import { datedReferenceLabel } from "./deadline-names.js";
import { factDateRecords, getReviewedDeadlineEvents, groupedDateRecords, hasDateRecords, publishedDateText, publishesDateRecords } from "./reviewed-dates.js";
import { monthlyLivingEstimates } from "./admissions-living.js";
import { trStudyMode } from "../shared/data-labels.js";
import { translateAdmissionEntry, translateAdmissionSummary, translateFactSource } from "../../university-translations.js";
import { glossaryTerms, renderTermList } from "./admissions-glossary.js";
import { isEvidenceReviewed as evidenceReviewed, isPublishedReference, isReviewedPublished as reviewed, needsResolution, publicationState, reviewNeedsResolution, reviewState } from "./admissions-status.js";
import { buildCostBreakdown, renderCostProgressBar } from "./cost-breakdown.js";

const label = key => t(`university.admissions.reading.${key}`);
const period = row => typeof row.period === "object" ? row.period?.label || "" : row.period || "";

export function formatPublishedDate(value) {
  const text = String(value || "");
  const iso = text.match(/^(20\d{2})-(\d{2})-(\d{2})$/);
  if (iso) {
    const date = new Date(`${text}T00:00:00Z`);
    if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== text) return text;
    const month = label(`month.${Number(iso[2])}`);
    return getCurrentLanguage() === "eng" ? `${month} ${Number(iso[3])}, ${iso[1]}` : `${Number(iso[3])} ${month} ${iso[1]}`;
  }
  // "mid-April", "early April" and "late May" are published as approximate dates; they read in the interface language.
  const middle = text.match(/^(mid-|early |late )(January|February|March|April|May|June|July|August|September|October|November|December)$/i);
  if (middle) {
    const month = formatPublishedDate(`${middle[2][0].toUpperCase()}${middle[2].slice(1).toLowerCase()} 1`).replace(/\b1\b/, "").trim();
    return label(/^mid/i.test(middle[1]) ? "mid_month" : /^early/i.test(middle[1]) ? "early_month" : "late_month").replace("{month}", month);
  }
  const match = text.match(/^(January|February|March|April|May|June|July|August|September|October|November|December) (\d{1,2})$/);
  if (!match) return text === "January test dates accepted" ? label("january_tests") : text;
  const month = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"].indexOf(match[1]);
  const day = Number(match[2]);
  const date = new Date(Date.UTC(2000, month, day));
  if (date.getUTCMonth() !== month) return text;
  const monthName = label(`month.${month + 1}`);
  return getCurrentLanguage() === "eng" ? `${monthName} ${day}` : `${day} ${monthName}`;
}

function linked(row, resolved) {
  const routes = new Set([resolved.selected_route?.id, ...(resolved.selected_route?.shared_policy_context_ids || [])]);
  return (resolved.reading_scope === "institution_route" && !row.scope?.option_ids?.length)
    || row.scope?.option_ids?.includes(resolved.selected_option?.id)
    || row.scope?.route_ids?.some(id => routes.has(id));
}

function safeSourceUrl(value) {
  try {
    const url = new URL(String(value || ""));
    return ["https:", "http:"].includes(url.protocol) && !url.username && !url.password ? url.href : "";
  } catch { return ""; }
}

// Numbers the official sources of one reading area in citation order. Sources sharing a URL share a number,
// so every excerpt marker and the area's source list agree.
function createSourceRegistry(resolved) {
  const entries = new Map();
  const cite = (ids, checkedAt = "") => {
    const cited = [];
    for (const id of ids || []) {
      const source = (resolved.sources || []).find(item => item.id === id);
      const url = safeSourceUrl(source?.url);
      if (!url) continue;
      let entry = entries.get(url);
      if (!entry) entries.set(url, entry = { number: entries.size + 1, url, titles: new Set(), dates: new Set() });
      if (source.title) entry.titles.add(translateFactSource(source.title, source.title, { sourceId: source.id }));
      if (source.checked_at) entry.dates.add(source.checked_at);
      if (!cited.includes(entry)) cited.push(entry);
    }
    const factDate = String(checkedAt || "").trim();
    if (factDate) for (const entry of cited) if (!entry.dates.size) entry.dates.add(factDate);
    return cited.sort((left, right) => left.number - right.number);
  };
  return { cite, entries: () => [...entries.values()] };
}

const sourceTitle = entry => [...entry.titles].join(" · ") || new URL(entry.url).hostname;

function markers(row, resolved) {
  // Citing still numbers the official pages for the tab's closed "Sources" list; the excerpts themselves carry no
  // per-paragraph markers, so the answers read without provenance noise.
  resolved.readingSources?.cite(row.source_ids, row.checked_at);
  return "";
}

// Official pages can share one title (for example a first-year and a transfer "Application" page). Those entries get the
// URL path segments that differ within their group, so the reader can tell the pages apart; unique titles stay as they are.
export function sourceDistinguishingHints(entries) {
  const groups = new Map();
  for (const entry of entries) {
    const title = sourceTitle(entry);
    groups.set(title, [...(groups.get(title) || []), entry]);
  }
  const hints = new Map();
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    const parsed = group.map(entry => {
      const url = new URL(entry.url);
      const segments = url.pathname.split("/").filter(Boolean).map(part => {
        try { return decodeURIComponent(part).replace(/\.html?$/i, ""); } catch { return part.replace(/\.html?$/i, ""); }
      });
      return { entry, host: url.hostname.replace(/^www\./, ""), segments, query: url.search };
    });
    const common = new Set(parsed[0].segments.filter(segment => parsed.every(item => item.segments.includes(segment))));
    for (const item of parsed) {
      const distinct = item.segments.filter(segment => !common.has(segment));
      const path = (distinct.length ? distinct : item.segments.slice(-1)).join(" / ");
      const sameHost = parsed.every(other => other.host === item.host);
      const hint = [sameHost ? "" : item.host, path, item.query].filter(Boolean).join(" ");
      hints.set(item.entry, hint);
    }
  }
  return hints;
}

function renderSourceList(registry) {
  const entries = registry.entries();
  if (!entries.length) return "";
  const hints = sourceDistinguishingHints(entries);
  const checked = escapeHtml(t("university.admissions.checked"));
  const missingDate = escapeHtml(t("university.admissions.check_date_unrecorded"));
  const dateNote = dates => dates.size
    ? `<span class="admissions-reading__note" data-source-checked>${checked}: ${[...dates].map(escapeHtml).join(", ")}</span>`
    : `<span class="admissions-reading__note" data-source-check-date-missing>${missingDate}</span>`;
  // One shared check date is stated once for the list instead of on every line.
  const allDates = new Set(entries.flatMap(entry => [...entry.dates]));
  const shared = entries.length > 1 && allDates.size === 1 && entries.every(entry => entry.dates.size === 1);
  return `<section class="admissions-reading__sources" data-reading-sources><h3>${escapeHtml(tFormat("university.admissions.reading.official_sources_count", { count: entries.length }))}</h3>${shared ? dateNote(allDates) : ""}<ol class="admissions-reading__source-list">${entries.map(entry => `<li value="${entry.number}" data-source-number="${entry.number}"><a href="${escapeHtmlAttr(entry.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(sourceTitle(entry))}</a>${hints.get(entry) ? `<span class="admissions-reading__note" data-source-hint>${escapeHtml(hints.get(entry))}</span>` : ""}${!shared ? dateNote(entry.dates) : ""}</li>`).join("")}</ol></section>`;
}

const PERIOD_LABELS = {
  "Current published policy; cycle not specified": "current_policy",
  "Recurring first-year dates; page does not specify entry year": "yearless_period",
};

// Research wording that says the source gives no entry year; the applicant only needs to know the year is not stated.
const YEARLESS_WORDING = /\b(?:year not stated|cycle not (?:specified|separately established)|no (?:application )?year|yearless|does not (?:state|specify) (?:entry |cycle )?year|undated)\b/i;
const RECURRING_WORDING = /\brecurring\b/i;

// The applicant-facing reading of a period label: an entry cycle, an academic year or a "year not stated" note.
// Other research wording (process notes, date lists already shown in the value) stays in the full source records.
export function plainPeriodLabel(value, kind = "") {
  const text = String(value || "").trim();
  if (!text) return "";
  if (PERIOD_LABELS[text]) return label(PERIOD_LABELS[text]);
  if (/^(Fall|Spring|Summer|Winter)? ?(20\d{2}(?:-(?:\d{2}|20\d{2})|\/\d{2})?) ?entry$/.test(text)) return admissionsCycleLabel(text);
  if (/^[\d–—‑\s-]+$/.test(text)) return text;
  const cycle = text.match(/^(?:Effective |First entry )?((?:Fall|Spring|Summer|Winter) 20\d{2})(?: entry)?\b/);
  if (cycle) return admissionsCycleLabel(`${cycle[1]} entry`);
  const year = text.match(/^(?:Catalog )?(20\d{2}-(?:\d{2}|20\d{2}))\b/);
  if (year) return year[1];
  if (YEARLESS_WORDING.test(text) || RECURRING_WORDING.test(text) || kind === "yearless_policy") {
    return label(RECURRING_WORDING.test(text) ? "yearless_period" : "current_policy");
  }
  return "";
}

// The published period as plain muted text in the applicant's language: an entry year or academic year only. A note that
// the page names no year is research scope, not an answer, so it stays in the full source records.
function periodNote(row) {
  const value = period(row || {}) || row?.scope?.cycle || "";
  const plain = plainPeriodLabel(value, row?.period?.kind);
  if (!plain || [label("yearless_period"), label("current_policy")].includes(plain)) return "";
  return `<span data-source-period>${escapeHtml(plain)}</span>`;
}

function sourceNote(row, resolved, { omitPeriod = false } = {}) {
  const content = `${omitPeriod ? "" : periodNote(row)}${markers(row, resolved)}`;
  return content ? `<div class="admissions-reading__source">${content}</div>` : "";
}

function sourceSummaries(rows, resolved, section) {
  const seen = resolved.readingSeen || new Set();
  // Stanford CS MS restates the shared English policy. There is no replacement link for these prose summaries.
  const csEnglish = section === "requirements" && rows.some(row => row.id === "engineering-doerr-evidence:cs-ms-tests-and-english-policy"
    && reviewed(row) && row.scope?.option_ids?.includes(resolved.selected_option?.id));
  const sourceUrls = row => (row.source_ids || []).map(id => safeSourceUrl((resolved.sources || []).find(item => item.id === id)?.url) || `id:${id}`).sort();
  const excerpts = rows.filter(row => !(csEnglish && row.id === "engineering-doerr-evidence:english-proficiency" && reviewed(row)))
    .filter(row => evidenceReviewed(row) || needsResolution(row)).filter(row => !row.scope?.levels?.length || !resolved.selected_option?.levels?.length
    || row.scope.levels.some(level => resolved.selected_option.levels.includes(level))).sort((left, right) => Number(linked(right, resolved)) - Number(linked(left, resolved))).map(row => {
    const value = row.value || {};
    const escapePtr = segment => String(segment).replace(/~/g, "~0").replace(/\//g, "~1");
    const subCandidates = [];
    if (value && typeof value === "object" && !Array.isArray(value)) {
      const priorityKeys = ["full_course_specific_academic_requirement_and_exceptions", "A_level_rules_by_option_panel", "IB_rules_by_option_panel"];
      const seenKeys = new Set();
      for (const k of [...priorityKeys, ...Object.keys(value)]) {
        if (seenKeys.has(k) || !Object.hasOwn(value, k)) continue;
        seenKeys.add(k);
        const entry = value[k];
        if (typeof entry === "string") subCandidates.push(`${row.id}#/value/${escapePtr(k)}`);
        else if (Array.isArray(entry)) {
          entry.forEach((item, idx) => {
            if (typeof item === "string") subCandidates.push(`${row.id}#/value/${escapePtr(k)}/${idx}`);
          });
        }
      }
    }
    const candidateIds = typeof value === "string" ? [row.id] : [row.id, ...subCandidates];
    const status = reviewState(row) === "carried_forward" ? "carried_forward" : evidenceReviewed(row) ? "reviewed" : reviewNeedsResolution(row) ? "conflict" : "unverified";
    // An excerpt that would read exactly like one already shown on this tab (same text, sources, period and status) is printed once.
    const texts = [...new Set([...new Set(candidateIds)].map(id => translateAdmissionSummary(id, { section })).filter(Boolean))].filter(text => {
      const key = JSON.stringify([text, sourceUrls(row), period(row) || row.scope?.cycle || "", status]);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
    return texts.length ? { row, texts, status, period: periodNote(row) } : null;
  }).filter(Boolean);
  if (!excerpts.length) return "";
  // A period shared by every excerpt of the section is stated once under its heading; differing periods stay beside their excerpts.
  const sharedPeriod = excerpts.length > 1 && excerpts[0].period && excerpts.every(item => item.period === excerpts[0].period) ? excerpts[0].period : "";
  // A text that is unconfirmed or conflicting says so beside it; a carried-forward review is provenance and stays in the full records.
  const statusNote = status => status === "conflict" ? label("source_conflict") : label("source_unverified");
  const statusAttribute = status => status === "conflict" ? "data-summary-conflict" : "data-summary-unverified";
  const blocks = excerpts.map(({ row, texts, status }) => `<div class="admissions-reading__excerpt" data-summary-fact="${escapeHtmlAttr(row.id)}">${!["reviewed", "carried_forward"].includes(status) ? `<p class="admissions-context__note" ${statusAttribute(status)}>${escapeHtml(statusNote(status))}</p>` : ""}${texts.map(text => `<p>${escapeHtml(text)}</p>`).join("")}${sourceNote(row, resolved, { omitPeriod: Boolean(sharedPeriod) })}</div>`);
  return `<section class="admissions-reading__section" data-source-summary="${section}"><h3>${escapeHtml(label(`summary_${section}`))}</h3>${sharedPeriod ? `<div class="admissions-reading__source" data-section-period>${sharedPeriod}</div>` : ""}${blocks.join("")}</section>`;
}

function aidSummary(rows, resolved) {
  const route = resolved.selected_route?.id;
  if (!["mit-first-year", "mit-transfer"].includes(route)) return "";
  const process = rows.find(row => reviewed(row) && row.value?.priority_due && Array.isArray(row.value.required) && row.value.required.includes("CSS Profile"));
  if (!process) return "";
  const international = rows.find(row => reviewed(row) && row.value?.international_need && row.value.css_code);
  const stages = route === "mit-transfer" ? [["Transfer", t("university.admissions.catalog.applicant.transfer")]]
    : [["EA", label("early_action")], ["RA", label("regular_action")]];
  const priority = groupedDateRecords(resolved, process.id, "aid_priority");
  const dates = stages.map(([stage, name]) => [name, priority.find(record => record.name === stage)]).filter(([, record]) => record)
    .map(([name, record]) => [escapeHtml(name), escapeHtml(formatPublishedDate(publishedDateText(record)))]);
  const isEng = getCurrentLanguage() === "eng";
  const text = (id, fallback) => escapeHtml(isEng ? fallback : translateAdmissionEntry(id, "") || label("summary_translation_missing"));
  const documents = process.value.required
    .map((item, index) => ({ item, index }))
    .filter(({ item }) => item !== "FAFSA for federal-aid eligible domestic applicants")
    .map(({ item, index }) => (
      item === "CSS Profile"
        ? `${escapeHtml(label("aid_css"))}${international ? ` ${escapeHtml(tFormat("university.admissions.reading.aid_css_code", { code: international.value.css_code }))}` : ""}${renderTermList(["css_profile"], resolved.readingTerms)}`
        : text(`${process.id}#/value/required/${index}`, item)
    ));
  const timeline = dates.length ? table(label("aid_priority_dates"), [label("window"), label("aid_by")], dates) : "";
  // The need policy is the Costs tab's funding answer above, so this section keeps only what to prepare and when.
  return `<section class="admissions-reading__section" data-aid-summary><h3>${escapeHtml(label("aid_title"))}</h3><p>${escapeHtml(label("aid_explained"))}</p>
    <h4>${escapeHtml(label("aid_documents"))}</h4><ol class="admissions-catalog__items">${documents.map(document => `<li>${document}</li>`).join("")}</ol>
    ${timeline}
    ${international ? `<h4>${escapeHtml(label("aid_finances_title"))}</h4>${renderAdmissionsValue((international.value.parent_finances || []).map((val, index) => (isEng ? val : translateAdmissionEntry(`${international.id}#/value/parent_finances/${index}`, "") || label("summary_translation_missing"))))}${["separated_divorced_parents", "non_english", "submission"].filter(key => international.value[key]).map(key => `<p>${text(`${international.id}#/value/${key}`, international.value[key])}</p>`).join("")}${sourceNote(international, resolved)}` : ""}
    ${process.value.late ? `<p>${text(`${process.id}#/value/late`, process.value.late)}</p>` : ""}${sourceNote(process, resolved)}</section>`;
}

function table(caption, headings, rows) {
  return `<div class="admissions-reading__table-wrap" tabindex="0" role="region" aria-label="${escapeHtmlAttr(caption)}"><table class="admissions-reading__table"><caption>${escapeHtml(caption)}</caption><thead><tr>${headings.map(heading => `<th scope="col">${escapeHtml(heading)}</th>`).join("")}</tr></thead><tbody>${rows.map(cells => `<tr>${cells.map((cell, index) => `<${index ? "td" : 'th scope="row"'} data-label="${escapeHtmlAttr(headings[index])}">${cell}</${index ? "td" : "th"}>`).join("")}</tr>`).join("")}</tbody></table></div>`;
}

function requirements(rows, resolved, coveredFactIds = null) {
  const recordsByFact = new Map((Array.isArray(resolved.requirement_records) ? resolved.requirement_records : []).map(record => [record.fact_id, record]));
  const hasAcademicTests = rows.some(row => reviewed(row) && recordsByFact.get(row.id)?.category === "exam_presence");
  return rows.filter(reviewed).map(row => {
    const record = recordsByFact.get(row.id);
    if (record?.category === "exam_presence") {
      if (coveredFactIds?.has(row.id)) {
        resolved.readingSources?.cite(row.source_ids, row.checked_at);
        return "";
      }
      return `<section class="admissions-reading__section"><h3>${escapeHtml(label("tests"))}</h3><p><strong>${escapeHtml(record.alternatives.join(` ${label("or")} `))}</strong> · ${renderAdmissionsValue(record.presence)}</p>${record.no_numeric_cutoff ? `<p class="admissions-reading__note">${escapeHtml(label("no_numeric_cutoff"))}</p>` : ""}${sourceNote(row, resolved)}</section>`;
    }
    if (record?.category === "language_recommendation") {
      const exams = (record.exams || []).filter(exam => typeof exam.label === "string");
      const entries = exams.map(exam => [
        `${escapeHtml(exam.label)}${exam.test_date_before || exam.test_date_from ? `<small>${escapeHtml(label(exam.test_date_before ? "test_before" : "test_from"))} ${escapeHtml(exam.test_date_before || exam.test_date_from)}</small>` : ""}${exam.scale ? `<small>${escapeHtml(label("scale"))}: ${escapeHtml(exam.scale)}</small>` : ""}`,
        renderAdmissionsValue(exam.minimum), renderAdmissionsValue(exam.recommended ?? null),
      ]);
      // A score floor for an optional test applies only to applicants who take it; a bare "Minimum" would read as a requirement.
      const minimumHeading = label(record.presence === "required" ? "minimum" : "minimum_if_taken");
      const summaryLines = coveredFactIds?.has(row.id)
        ? ""
        : `<p>${renderAdmissionsValue(record.presence)}</p>${record.non_native_english_only ? `<p>${escapeHtml(label("english_condition"))}</p>` : ""}`;
      return `<section class="admissions-reading__section"><h3>${escapeHtml(label("language"))}</h3>${summaryLines}${table(label("language_scores"), [label("exam"), minimumHeading, label("recommended")], entries)}${sourceNote(row, resolved)}</section>`;
    }
    const value = row.value;
    if (!value || typeof value !== "object") return "";
    if (Array.isArray(value.required) && value.required.every(item => typeof item === "string") && ["documents", "application_process"].includes(row.topic)) {
      const items = value.required
        .map((item, index) => ({ item, index }))
        .filter(({ item }) => !(hasAcademicTests || coveredFactIds?.size) || !TEST_ONLY_DOCUMENT.test(item));
      if (!items.length) return "";
      return `<section class="admissions-reading__section"><h3>${escapeHtml(label("documents"))}</h3>${renderAdmissionsValue(items.map(({ item, index }) => DOCUMENT_LABEL_KEYS[item] ? label(DOCUMENT_LABEL_KEYS[item]) : translateAdmissionEntry(`${row.id}#/value/required/${index}`, item)))}${sourceNote(row, resolved)}</section>`;
    }
    return "";
  }).join("");
}

// The published dates of each fact in the layout its source uses, read from the fact's date records: a dated reference,
// a list of dated events, entry windows, program deadlines, the UCAS window, or rounds with their aid and decision dates.
function deadlines(rows, resolved) {
  const group = (row, name) => groupedDateRecords(resolved, row.id, name);
  const shown = record => escapeHtml(formatPublishedDate(publishedDateText(record)));
  const localTime = record => escapeHtml([record?.time || record?.time_text, record?.timezone_label].filter(Boolean).join(" · "));
  // A published fact shows all its dates; a reference with limits or a partly published fact shows the dated entries
  // its records list.
  return rows.filter(row => reviewed(row) || publishesDateRecords(resolved, row))
    .sort((left, right) => Number(group(right, "rounds").some(record => record.event === "application")) - Number(group(left, "rounds").some(record => record.event === "application"))).map(row => {
    // A dated reference its source no longer confirms (`calendar: false`) stays out of the table as well as the calendar.
    const reference = group(row, "dated_reference").filter(record => record.calendar !== false || !record.past_cycle);
    if (reference.length) {
      const application = reference.find(record => record.event === "application");
      const start = reference.find(record => record.event === "start");
      const timed = reference.some(record => record.time || record.time_text);
      const entries = [[escapeHtml(t("university.deadlines.kind.application")), shown(application), ...(timed ? [localTime(application)] : [])]];
      if (start) entries.push([escapeHtml(t("university.admissions.catalog.field.start_date")), shown(start), ...(timed ? [localTime(start)] : [])]);
      const past = reference.find(record => record.past_cycle);
      const pastDateRef = publicationState(row) === "partially_published" && application?.date
        && application.date < (row.checked_at || new Date().toISOString().slice(0, 10));
      const note = past ? datedReferenceLabel(past.cycle) : pastDateRef ? t("university.deadlines.dated_reference") : "";
      return `<section class="admissions-reading__section" data-dated-source-reference>${note ? `<p class="admissions-reading__note">${escapeHtml(note)}</p>` : ""}${table(label("application_dates"), [label("window"), label("date"), ...(timed ? [label("local_time")] : [])], entries)}${sourceNote(row, resolved)}</section>`;
    }
    if (group(row, "events").length) {
      const events = getReviewedDeadlineEvents(resolved).filter(event => event.sourceFactId === row.id);
      const entries = events.map(event => [
        escapeHtml(admissionDeadlineTitle(event)), escapeHtml(formatPublishedDate(event.deadline)),
        escapeHtml([event.time, event.timezone].filter(Boolean).join(" · ") || label("unknown")),
      ]);
      return entries.length ? `<section class="admissions-reading__section" data-published-deadline-array>${table(t("university.admissions.catalog.domain.deadlines"), [label("window"), label("date"), label("local_time")], entries)}${renderTermList(glossaryTerms(events.map(event => event.name)), resolved.readingTerms)}${sourceNote(row, resolved)}</section>` : "";
    }
    const windows = group(row, "entries").filter(record => record.event === "application");
    if (windows.length) {
      // The reply wording an entry publishes ("mid-December") stays as published, in its own column.
      const replies = group(row, "entries").filter(record => record.event === "reply");
      const reply = record => replies.find(item => item.name === record.name);
      const entries = windows.map(record => {
        const catId = Array.isArray(record.applicant_categories) && record.applicant_categories.length
          ? `${record.id}#/applicant_categories`
          : (row.id ? `${row.id}#/scope/applicant_categories` : "");
        return [
          escapeHtml(admissionsCycleLabel(record.name, { id: record.id ? `${record.id}#/name` : "" })), shown(record),
          escapeHtml((catId ? (translateAdmissionSummary(catId, { section: "applicant_scope" }) || translateAdmissionEntry(catId, "")) : "") || label("check_source_conditions")),
          ...(replies.length ? [reply(record) ? shown(reply(record)) : escapeHtml(label("unknown"))] : []),
        ];
      });
      return `<section class="admissions-reading__section" data-transfer-windows>${table(label("application_dates"), [label("window"), label("apply_by"), label("applicant_scope"), ...(replies.length ? [label("reply_by")] : [])], entries)}${sourceNote(row, resolved)}</section>`;
    }
    const programs = group(row, "programs");
    if (programs.length && resolved.selected_option) {
      const entries = programs.map(record => [escapeHtml(resolved.selected_option.title), shown(record)]);
      const consideration = programs[0].event === "funding_consideration";
      return `<section class="admissions-reading__section" data-program-deadlines>${table(consideration ? t("university.deadlines.kind.funding_consideration") : label("application_dates"), [label("program"), consideration ? label("date") : label("apply_by")], entries)}${sourceNote(row, resolved)}</section>`;
    }
    const ucas = group(row, "ucas");
    if (ucas.length) {
      // The UCAS date that names its courses is the medicine deadline; the other is the equal-consideration date.
      const deadline = ucas.find(record => record.event === "application");
      if (!deadline) return "";
      const entries = [[escapeHtml(label(deadline.option_ids ? "ucas_medicine" : "ucas_equal_consideration")), shown(deadline), escapeHtml([deadline.time || deadline.time_text, deadline.timezone_label].filter(Boolean).join(" · "))]];
      const opens = ucas.find(record => record.event === "opens");
      if (opens) entries.unshift([escapeHtml(label("submission_opens")), shown(opens), ""]);
      return `<section class="admissions-reading__section" data-ucas-dates>${table(label("application_dates"), [label("window"), label("date"), label("local_time")], entries)}${renderTermList(["ucas"], resolved.readingTerms)}${sourceNote(row, resolved)}</section>`;
    }
    const rounds = group(row, "rounds");
    const tests = group(row, "tests");
    const roundDates = rounds.filter(record => record.event === "application");
    const testDates = tests.filter(record => record.event === "test");
    if (!roundDates.length && !testDates.length) return "";
    const windowName = admissionWindowName;
    const cell = (name, event) => rounds.find(record => record.name === name && record.event === event);
    const cells = roundDates.length ? roundDates.map(record => [escapeHtml(windowName(record.name)), shown(record), cell(record.name, "funding") ? shown(cell(record.name, "funding")) : escapeHtml(label("unknown")), cell(record.name, "decision") ? shown(cell(record.name, "decision")) : escapeHtml(label("unknown"))])
      : testDates.map(record => [escapeHtml(windowName(record.name)), escapeHtml(record.tests.map(test => test === "English proficiency" ? label("language") : test).join(", ")), shown(record)]);
    const reply = [...rounds, ...tests].find(record => record.event === "reply");
    return `<section class="admissions-reading__section">${table(label(roundDates.length ? "application_dates" : "test_dates"), roundDates.length ? [label("window"), label("apply_by"), label("aid_by"), label("decision")] : [label("window"), label("exam"), label("last_test")], cells)}${renderTermList(glossaryTerms(roundDates.map(record => record.name), testDates.map(record => record.name)), resolved.readingTerms)}${reply ? `<p>${escapeHtml(label("reply_by"))}: <strong>${shown(reply)}</strong></p>` : ""}${sourceNote(row, resolved)}</section>`;
  }).join("");
}

/**
 * Reviewed price records of one fact, as the admissions-context response lists them.
 * @param {{id: string}} row A fact.
 * @param {Array<{fact_id: string, basis: string}>|undefined} priceRecords `price_records` of the response.
 * @returns {Array<object>}
 */
function factPriceRecords(row, priceRecords) {
  return (Array.isArray(priceRecords) ? priceRecords : []).filter(record => record.fact_id === row.id);
}

/**
 * A prose fact's published budget (tuition plus a published total) read from its price records; a structured
 * fact keeps its own value so every published component stays visible.
 */
function recordBudget(row, priceRecords) {
  if (row.value && typeof row.value === "object") return row;
  const records = factPriceRecords(row, priceRecords).filter(record => !record.reference_only);
  const total = records.find(record => record.basis === "annual_total");
  const tuition = records.find(record => record.basis === "tuition" && record.currency === total?.currency);
  if (!total) return row;
  return { ...row, value: { currency: total.currency, ...(tuition ? { tuition: tuition.amount } : {}), total_before_aid: total.amount,
    exclusions: total.exclusions || [] }, period: { label: total.period_label } };
}

function finance(rows, resolved) {
  const budgets = rows.map(row => recordBudget(row, resolved.price_records))
    .filter(row => reviewed(row) && typeof row.value?.currency === "string" && Number.isFinite(row.value?.total_before_aid));
  const budgetHtml = budgets.map(row => {
    const value = row.value;
    const money = amount => escapeHtml(formatPrice(amount, value.currency));
    const items = ["tuition", "student_life_fee", "housing_estimate", "food_estimate", "materials_estimate", "personal_estimate"]
      .filter(key => Number.isFinite(value[key]));
    const breakdown = buildCostBreakdown(
      items.map(key => ({ label: label(key), value: value[key], formattedValue: formatPrice(value[key], value.currency) })),
      { total: value.total_before_aid },
    );
    const barHtml = renderCostProgressBar(breakdown.segments);
    const showDots = breakdown.segments.length > 1;
    const colorByLabel = new Map(breakdown.items.map(item => [item.label, item.colorClass]));
    const rowsHtml = showDots
      ? items.map(key => {
        const text = label(key);
        const colorClass = colorByLabel.get(text);
        const dt = colorClass
          ? `<dt class="cost-legend-label-wrap"><span class="cost-legend-dot ${colorClass}" aria-hidden="true"></span><span>${escapeHtml(text)}</span></dt>`
          : `<dt>${escapeHtml(text)}</dt>`;
        return `<div>${dt}<dd>${money(value[key])}</dd></div>`;
      }).join("")
      : items.map(key => `<div><dt>${escapeHtml(label(key))}</dt><dd>${money(value[key])}</dd></div>`).join("");
    const insurance = value.health_insurance === "Additional required coverage, not in this total" ? label("insurance_not_included") : value.health_insurance;
    const exclusions = (value.exclusions || []).map(key => label(`exclusion.${key}`)).join(" ");
    // The total and its original currency are the tab's cost answer above; this section only says what the total is made of.
    return `<section class="admissions-reading__section"><h3>${escapeHtml(label("reference_budget"))} · ${escapeHtml(period(row))}</h3>${barHtml}<dl class="admissions-reading__costs">${rowsHtml}<div data-budget-total><dt>${escapeHtml(label("budget_total"))}</dt><dd>${money(value.total_before_aid)}</dd></div></dl>${insurance ? `<p>${escapeHtml(label("insurance_extra"))} ${escapeHtml(insurance)}</p>` : ""}${exclusions ? `<p>${escapeHtml(exclusions)}</p>` : ""}${sourceNote(row, resolved, { omitPeriod: true })}</section>`;
  }).join("");
  const funding = new Map();
  for (const row of rows.filter(reviewed)) {
    const value = row.value;
    if (!value?.funding_program || value.funding_type === "paid") continue;
    const key = JSON.stringify([value.funding_program, row.scope, row.period, row.conditions, row.conditions_and_exceptions]);
    if (!funding.has(key)) funding.set(key, row);
  }
  const aid = aidSummary(rows, resolved);
  const fundingHtml = aid || [...funding.values()].map(row => {
    const availability = row.value.availability;
    const status = availability === "excluded_by_published_course_rules" ? "funding_excluded"
      : availability === "not_established" ? "funding_unconfirmed" : "potential_aid";
    return `<section class="admissions-reading__section" data-funding-availability="${escapeHtmlAttr(availability || "conditional")}"><h3>${escapeHtml(row.value.funding_program === "Need-based Aid" ? label("aid_title") : row.value.funding_program)}</h3><p>${escapeHtml(label(status))}</p>${row.value.eligibility_note ? `<p>${escapeHtml(translateAdmissionEntry(`${row.id}#/value/eligibility_note`, row.value.eligibility_note))}</p>` : ""}${sourceNote(row, resolved)}</section>`;
  }).join("");
  // Without a published budget the tab's cost answer above already says what is known; no extra note repeats it.
  return `${budgetHtml}${fundingHtml}`;
}

export function billingPeriodLabel(value) {
  const key = { academic_year: "universities.card.per_year", whole_program: "universities.cost.whole_program", per_credit: "universities.cost.per_credit" }[value];
  return key ? t(key) : "";
}

/** Billing periods the tuition table can name; other prices (such as per-term tuition) stay in the cost answer. */
const TABLE_BILLING_PERIODS = new Set(["academic_year", "whole_program", "per_credit"]);

/**
 * Tuition rows of one fact. Imperial's course panels keep their official text; another fact shows its reviewed
 * tuition records unless it publishes a full budget, which the budget section shows instead.
 * @param {object} row A fact.
 * @param {string|undefined} optionId The selected study option.
 * @param {Array<object>} [priceRecords] `price_records` of the admissions-context response.
 */
export function publishedTuitionQuotes(row, optionId, priceRecords = []) {
  const records = row.value?.course_page_tuition_fees ? [] : factPriceRecords(row, priceRecords);
  const tuition = records.some(record => record.basis === "annual_total") ? [] : records.filter(record => record.basis === "tuition");
  const publishedReference = isPublishedReference(row) && tuition.length > 0;
  if (!reviewed(row) && !(publishedReference && evidenceReviewed(row))) return [];
  if (tuition.length) return tuition.filter(quote => TABLE_BILLING_PERIODS.has(quote.billing_period) && Number.isFinite(quote.amount) && quote.amount >= 0 && quote.currency
    && (!quote.option_ids?.length || quote.option_ids.includes(optionId))).map(quote => ({
    feeStatus: quote.fee_category?.label ? translateAdmissionEntry(quote.id ? `${quote.id}#/fee_category/label` : "", quote.fee_category.label) : "",
    campus: quote.campus ? translateAdmissionEntry(quote.id ? `${quote.id}#/campus` : "", quote.campus) : "", currency: "",
    studyYears: quote.study_years?.length ? tFormat("universities.cost.study_years", { years: quote.study_years.join(", ") }) : "",
    reference: quote.reference_only ? t("universities.cost.reference_short") : "",
    // The amount already names its currency in the reader's display setting.
    amounts: [`${formatPrice(quote.amount, quote.currency)} ${billingPeriodLabel(quote.billing_period)}`.trim()],
    period: String(quote.source_year || (/20\d{2}/.test(quote.period_label || "") ? quote.period_label : "")) || label("unknown"),
  }));
  if (!row.value?.course_page_tuition_fees) return [];
  return Object.entries(row.value.course_page_tuition_fees).flatMap(([status, panels]) => Array.isArray(panels) ? panels.map(panel => ({
    feeStatus: status === "Home fee" ? label("home_fee") : status === "Overseas fee" ? label("overseas_fee") : status,
    currency: panel.currency || "",
    amounts: ["published", "published_current_page_cycle"].includes(panel.panel_status) && panel.amounts_and_periods?.length
      ? panel.amounts_and_periods.map(amount => amount.replace(/\bper year\b/g, label("per_year")).replace(/\btotal fee\b/g, label("total_fee"))
        .replace(/\bwhole programme\b/g, label("total_fee")).replace(/\bfirst year\b/g, label("first_year")).replace(/\bSecond year\b/g, label("second_year"))
        .replace(/\b(?:Full-time|Part-time)\b/g, value => trStudyMode(value))) : [label("unknown")],
    period: admissionsCycleLabel(panel.cycle || panel.panel_cycle_label || ""),
  })) : []);
}

function courseCosts(rows, resolved) {
  return rows.map(row => {
    const quotes = publishedTuitionQuotes(row, resolved.selected_option?.id, resolved.price_records);
    const hasCampus = quotes.some(quote => quote.campus);
    const hasFeeStatus = quotes.some(quote => quote.feeStatus);
    const headings = [...(hasCampus ? [t("university.admissions.catalog.field.location")] : []), ...(hasFeeStatus ? [label("fee_status")] : []), label("tuition"), label("source_period")];
    const entries = quotes.map(quote => [
      ...(hasCampus ? [[escapeHtml(quote.campus || label("unknown")), quote.studyYears ? `<small>${escapeHtml(quote.studyYears)}</small>` : ""].join("")] : []),
      ...(hasFeeStatus ? [escapeHtml(quote.feeStatus || label("unknown"))] : []),
      [quote.amounts.map(escapeHtml).join("<br>"), escapeHtml(quote.currency), quote.reference ? `<small>${escapeHtml(quote.reference)}</small>` : ""].filter(Boolean).join(" "),
      escapeHtml(quote.period),
    ]);
    return entries.length ? `<section class="admissions-reading__section" data-course-tuition>${table(label("published_tuition"), headings, entries)}${row.value?.course_page_tuition_fees ? `<p class="admissions-reading__note">${escapeHtml(label("fee_status_explained"))}</p>` : ""}${sourceNote(row, resolved)}</section>` : "";
  }).join("");
}

function livingReferences(rows, resolved) {
  return rows.filter(reviewed).filter(row => row.value?.average_9months && Number.isFinite(row.value.private_sector_total_12months)).map(row => {
    const value = row.value;
    const money = amount => escapeHtml(formatPrice(amount, value.currency));
    const range = value.average_9months;
    if (!Number.isFinite(range.min) || !Number.isFinite(range.max)) return "";
    return `<section class="admissions-reading__section" data-living-reference><h3>${escapeHtml(label("living_reference"))} · ${escapeHtml(translateAdmissionEntry(`${row.id}#/value/cycle`, value.cycle))}</h3><dl class="admissions-reading__costs"><div><dt>${escapeHtml(label("living_nine_months"))}</dt><dd>${escapeHtml(formatPriceRange(range.min, range.max, value.currency))}</dd></div><div><dt>${escapeHtml(label("living_twelve_months"))}</dt><dd>${money(value.private_sector_total_12months)}</dd></div></dl><p>${escapeHtml(translateAdmissionEntry(`${row.id}#/value/exclusions`, value.exclusions))}</p><p class="admissions-reading__note">${escapeHtml(label("different_cost_periods"))}</p>${sourceNote(row, resolved)}</section>`;
  }).join("");
}

/**
 * Published monthly living estimates: one amount shown once, with every applicable fact's own conditions and source.
 * @param {object} resolved The admissions-context response with its price records.
 */
function monthlyLiving(resolved) {
  return monthlyLivingEstimates(resolved).map(entry => {
    const conditions = [...new Set(entry.rows.flatMap(row => Array.isArray(row.conditions)
      ? row.conditions.map((text, idx) => translateAdmissionEntry(row.id ? `${row.id}#/conditions/${idx}` : "", text))
      : []))]
      .map(text => `<p>${escapeHtml(text)}</p>`).join("");
    return `<section class="admissions-reading__section" data-living-monthly><h3>${escapeHtml(label("living_monthly"))}</h3><dl class="admissions-reading__costs"><div><dt>${escapeHtml(label("living_monthly_amount"))}</dt><dd>${escapeHtml(formatPriceRange(entry.amount, entry.amount, entry.currency))}</dd></div></dl>${conditions}${entry.rows.map(row => sourceNote(row, resolved)).join("")}</section>`;
  }).join("");
}

function scholarshipRounds(rows, resolved) {
  return rows.filter(reviewed).filter(row => !row.scope?.levels?.length || !resolved.selected_option?.levels?.length || row.scope.levels.some(level => resolved.selected_option.levels.includes(level)))
    .map(row => {
    const records = groupedDateRecords(resolved, row.id, "scholarship");
    const deadlinesByRound = records.filter(record => record.event !== "decision");
    const dates = deadlinesByRound.map(record => [record, records.find(other => other.event === "decision" && other.name === record.name)]).filter(([, decision]) => decision)
      .map(([deadline, decision]) => [escapeHtml(formatPublishedDate(publishedDateText(deadline))), escapeHtml(formatPublishedDate(publishedDateText(decision)))]);
    if (!dates.length) return "";
    const timed = deadlinesByRound.find(record => record.time || record.time_text);
    return `<section class="admissions-reading__section" data-scholarship-rounds>${table(label("scholarship_rounds"), [label("apply_by"), label("decision")], dates)}${timed ? `<p>${escapeHtml(label("local_time"))}: ${escapeHtml([timed.time || timed.time_text, timed.timezone_label].filter(Boolean).join(" · "))}</p>` : ""}<p class="admissions-reading__note">${escapeHtml(label("scholarship_dates_separate"))}</p>${sourceNote(row, resolved)}</section>`;
  }).join("");
}

/**
 * @param {object} source The admissions-context response.
 * @param {string[]} domains The fact domains the tab reads.
 * @param {{checkDetails?: string, coveredFactIds?: Set<string>|null}} [options] `checkDetails`: how the key facts checked each condition (HTML), kept in the "Sources" disclosure; `coveredFactIds`: requirement fact IDs already summarized above.
 * @returns {string} The tab's reading area as HTML.
 */
export function renderApplicantSection(source, domains, { checkDetails = "", coveredFactIds = null } = {}) {
  // Each tab's reading area numbers its own sources, explains each term once and prints each identical excerpt once.
  const resolved = { ...source, readingSources: createSourceRegistry(source), readingTerms: new Set(), readingSeen: new Set() };
  const ids = new Set(domains.flatMap(domain => resolved.fact_groups?.[domain] || []));
  const referenceIds = new Set(domains.includes("requirements") ? resolved.fact_groups?.reference || [] : []);
  for (const id of referenceIds) ids.add(id);
  // Listed dated events, application rounds and dated application references belong on the dates tab even when their fact
  // is filed elsewhere (MFC CDT's rounds sit in a scheme fact). Without date records (an older API) the tab's answer row
  // says the dates could not be loaded; a path without that row (no route chosen yet) says it here instead.
  if (domains.includes("deadlines")) for (const row of resolved.facts || []) {
    const groups = factDateRecords(resolved, row.id).map(record => record.group);
    if (groups.some(group => ["events", "dated_reference"].includes(group)) || groups.includes("rounds") && linked(row, resolved)) ids.add(row.id);
  }
  const rows = (resolved.facts || []).filter(row => ids.has(row.id) && row.applicability?.status !== "mismatched");
  const relevant = row => !referenceIds.has(row.id) && linked(row, resolved) && !(domains.includes("requirements") && /^(?:study_content|study_structure|degree_)/.test(row.topic));
  const focused = rows.filter(relevant);
  const general = rows.filter(row => !relevant(row));
  const mode = domains.includes("costs") ? "finance" : domains.includes("deadlines") ? "dates" : "requirements";
  const summaryRows = (resolved.facts || []).filter(row => row.applicability?.status !== "mismatched");
  // This gap carries two source links without level-specific metadata; other unpublished dates use their own guidance.
  const tba = mode === "dates" && resolved.selected_route && !Object.values(resolved.context_applicability || {}).includes("mismatched") && (resolved.unknowns || []).find(row => row.id === "nu-b-gap-future-central-dates" && row.applicability?.status !== "mismatched" && row.scope?.option_ids?.includes(resolved.selected_option?.id));
  const tbaSource = tba && { ...tba, source_ids: tba.source_ids?.filter(id => resolved.selected_option?.levels?.includes("masters") ? id.includes("master-regular") : id.includes("doctoral-regular")) };
  const highlights = mode === "finance" ? `${courseCosts(focused, resolved)}${finance(focused, resolved)}${livingReferences(rows, resolved)}${monthlyLiving(resolved)}${sourceSummaries(rows, resolved, "costs")}${sourceSummaries(rows, resolved, "funding")}${scholarshipRounds(rows, resolved)}`
    : mode === "dates" ? `${hasDateRecords(source) || source.selected_route ? "" : `<section class="admissions-reading__section" data-dates-unavailable><p>${escapeHtml(label("dates_unavailable"))}</p></section>`}${tba ? `<section class="admissions-reading__section" data-dates-tba><p>${escapeHtml(label("dates_tba"))}</p><p>${escapeHtml(label("dates_tba_next"))}</p>${sourceNote(tbaSource, resolved)}</section>` : ""}${deadlines(focused, resolved)}${sourceSummaries(summaryRows.filter(relevant), resolved, "deadlines")}`
      : `${requirements(focused, resolved, coveredFactIds)}${sourceSummaries(rows, resolved, "requirements")}${sourceSummaries(focused, resolved, "application")}`;
  const references = facts => renderAdmissionsContext({ ...source, facts }, {
    domains: [...domains, ...(referenceIds.size ? ["reference"] : [])], includeAssessment: false, includeUnknowns: false, includeHistory: false,
    includeSourceNote: false, includeReferenceScopeNote: false, presentation: "simple",
  });
  const unknowns = mode === "requirements" ? source.unknowns || [] : [];
  const count = focused.length + general.length + unknowns.length;
  // The tab's plain answers come first (the key facts above it); the official pages, every full record, the additional
  // references and the unresolved information sit behind one closed "Sources" disclosure with one language note.
  const disclosureIcon = heroIcon("chevron-down", "admissions-disclosure-icon");
  const fullRecords = count ? `<details class="admissions-reading__references motion-disclosure" data-full-records><summary><span>${escapeHtml(label("full_records"))}</span>${disclosureIcon}</summary>
    <p class="admissions-reading__note">${escapeHtml(label("reference_scope_note"))}</p>${focused.length ? references(focused) : ""}
    ${general.length ? `<details class="admissions-reading__references motion-disclosure" data-general-references><summary><span>${escapeHtml(label("general_references"))} (${general.length})</span>${disclosureIcon}</summary><p class="admissions-reading__note">${escapeHtml(label("general_reference_note"))}</p>${references(general)}</details>` : ""}
    ${unknowns.length ? renderAdmissionsUnknowns(source) : ""}</details>` : "";
  const sourceList = renderSourceList(resolved.readingSources);
  const citedCount = resolved.readingSources.entries().length;
  const fallbackUrls = citedCount ? [] : [...new Set([...focused, ...general, ...unknowns].flatMap(item => item.source_ids || item.sourceIds || [])
    .map(id => safeSourceUrl((source.sources || []).find(entry => entry.id === id)?.url)).filter(Boolean))];
  const sourceCount = citedCount || fallbackUrls.length;
  const records = sourceList || fullRecords || checkDetails ? `<details class="admissions-reading__references admissions-reading__provenance motion-disclosure" data-all-records><summary><span>${escapeHtml(sourceCount ? tFormat("university.admissions.reading.sources_disclosure_count", { count: sourceCount }) : label("sources_disclosure"))}</span>${disclosureIcon}</summary>${checkDetails}${sourceList}${fullRecords}</details>`
    : tba ? "" : references([]);
  return `<div class="admissions-reading">${highlights}${records}</div>`;
}
