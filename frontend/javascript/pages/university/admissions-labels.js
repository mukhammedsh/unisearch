/* frontend/javascript/pages/university/admissions-labels.js */

import { t, tFormat } from "../../i18n.js";
import { getExamDisplayName } from "../../utils/config.js";
import { translateAdmissionEntry, translateProgramName } from "../../university-translations.js";
import { datedReferenceLabel, deadlineEntryName } from "./deadline-names.js";

export const PREFIX = "university.admissions.catalog.";

export function admissionsCycleLabel(value, { id = "" } = {}) {
  const raw = String(value || "");
  const month = raw.match(/^(January|February|March|April|May|June|July|August|September|October|November|December) (20\d{2})$/);
  if (month) {
    const index = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"].indexOf(month[1]) + 1;
    return `${t(`university.admissions.reading.month_standalone.${index}`, month[1])} ${month[2]}`;
  }
  // Source cycles are published as "2027 entry", "2027-28 entry" and occasionally "2027/28entry".
  const entry = raw.match(/^(Fall|Spring|Summer|Winter)? ?(20\d{2}(?:-(?:\d{2}|20\d{2})|\/\d{2}(?= ?entry))?)(?: ?entry)?(?: \((January|February|March|April|May|June|July|August|September|October|November|December)\))?$/);
  if (!entry) return (id ? translateAdmissionEntry(id, raw) : "") || raw;
  const cycle = tFormat(`university.admissions.reading.${entry[1] ? `entry_${entry[1].toLowerCase()}` : "entry_year"}`, { year: entry[2] });
  const monthIndex = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"].indexOf(entry[3]) + 1;
  return monthIndex ? `${cycle} (${t(`university.admissions.reading.month_standalone.${monthIndex}`)})` : cycle;
}

export function admissionsProgramLabel(option, { includeAward = false } = {}) {
  const officialTitle = String(option?.title || "");
  const suffix = officialTitle.match(/ \(([^()]+)\)$/);
  const courseCode = option?.id?.startsWith("mit-") && suffix?.[1].startsWith("Course ") ? suffix[1].slice(7) : "";
  const award = suffix && option.awards?.some(award => award.toLowerCase() === suffix[1].toLowerCase());
  const name = courseCode || award ? officialTitle.slice(0, suffix.index) : officialTitle;
  const qualification = includeAward && !award && option?.catalog_classification === "ucas_course_choice" ? option.awards?.join(" / ") : "";
  return { title: translateProgramName(name, name, { optionId: option?.id, preferBase: true }) + (award ? ` (${suffix[1]})` : qualification ? ` (${qualification})` : ""), officialTitle, courseCode };
}

export function label(key) {
  return t(`${PREFIX}${key}`) || t(`${PREFIX}detail`);
}

// True when the language packs define this admissions label; codes without one are handled by the caller.
export function hasLabel(key) {
  return Boolean(t(`${PREFIX}${key}`));
}

// A route serving two levels (NU's Foundation-or-first-year application) can name the level being read.
export function admissionsRouteName(route, { presentation, level = "" } = {}) {
  const key = route?.id ? `${PREFIX}route_name.${route.id.replaceAll(":", ".")}` : "";
  const localized = presentation === "simple" && key ? (level && t(`${key}.${level}`)) || t(key) : "";
  if (localized) return localized;
  if (presentation === "simple" && route?.id && route?.title) {
    const entryTitle = translateAdmissionEntry(`${route.id}#/title`, "");
    if (entryTitle) return entryTitle;
  }
  if (presentation === "simple" && !route?.title && !route?.target && route?.classification) {
    const key = `route_class.${route.classification}`;
    return t(`${PREFIX}${key}`) || label(route.entry ? `route_entry.${route.entry}` : "route_label");
  }
  const name = route?.title || route?.target || route?.classification || route?.destination || label("route_label");
  return name;
}

// Published round names that have a localized label; any other published name is shown as published.
const WINDOW_NAME_KEYS = {
  "Early Action": "early_action", "Regular Action": "regular_action", "Restrictive Early Action": "restrictive_early_action",
  "Regular Decision": "regular_decision", "Transfer application": "transfer_application",
  "Priority deadline": "priority_deadline", "Application deadline": "application_deadline",
};

export const admissionWindowName = name => WINDOW_NAME_KEYS[name] ? t(`university.admissions.reading.${WINDOW_NAME_KEYS[name]}`) : name;

export function admissionDeadlineTitle(event) {
  if (!event.kind) return translateAdmissionEntry(event.nameId || "", event.title);
  const kind = t(`university.deadlines.kind.${event.kind}`);
  const round = event.name?.match(/^Round (\d+)$/);
  const name = round ? tFormat("university.deadlines.round", { number: round[1] })
    : event.name === "Early Action" ? t("university.admissions.reading.early_action")
      : event.name === "Regular Action" ? t("university.admissions.reading.regular_action")
        : event.name === "MBA Early" ? t("university.deadlines.mba_early") : deadlineEntryName(event.name) || admissionsCycleLabel(event.name, { id: event.nameId });
  const title = event.kind === "test" && event.applicationCategory === "financial_support" && event.examId
    ? tFormat("university.deadlines.test_for_funding", { exam: getExamDisplayName(event.examId) }) : name ? `${kind} · ${name}` : kind;
  return event.publicationStatus === "published_dated_reference" ? `${title} · ${datedReferenceLabel(event.cycle, { id: event.cycleId })}` : title;
}
