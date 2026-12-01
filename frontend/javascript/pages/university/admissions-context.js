import { safeUrl } from "../_shared.js";
import { normalizeProgramFilterLevel } from "./program-filters.js";

export const REVIEWED_ADMISSIONS_IDS = new Set([
  "mit-usa-cambridge",
  "imperial-college-london-uk",
  "stanford-university-usa-ca",
  "nazarbayev-university-kaz-astana",
]);

export const ADMISSIONS_TARGETS = {
  detailRequirements: ["requirements", "application", "offer_enrollment"],
  detailDeadlines: ["deadlines"],
  detailFinance: ["costs", "funding"],
  admissionsStudyInfo: ["study", "degree_completion", "career"],
};

const QUERY_KEYS = {
  study_option_id: "admission_option",
  application_route_id: "admission_application_route",
  study_level: "admission_level",
  intended_entry_cycle: "admission_cycle",
  fee_status_context: "admission_fee",
};

/**
 * The first undergraduate first-year application shared by every major, or null when the university has none
 * (a route without programs, such as a mid-year intake, cannot describe all majors).
 * @param {Array<{applicant_route?: string, classification?: string, levels?: string[], option_ids?: string[]}>} sharedRoutes
 * @returns {object|null}
 */
export function firstYearSharedRoute(sharedRoutes) {
  // A post-offer funding application shares the programs but is not how one applies.
  return (Array.isArray(sharedRoutes) ? sharedRoutes : []).find((route) => route?.applicant_route === "first_year"
    && route.classification !== "financial_support_application"
    && Array.isArray(route.levels) && route.levels.includes("undergraduate")
    && Array.isArray(route.option_ids) && route.option_ids.length > 0) || null;
}

export function hasReadableAdmissionContext(resolved) {
  return Boolean(resolved?.selected_route && (resolved.selected_option || resolved.reading_scope === "institution_route"));
}

export function admissionContextIsSaved(context, choice) {
  if (!choice) return false;
  return Object.entries({
    study_option_id: choice.studyOptionId,
    application_route_id: choice.applicationRouteId,
    study_level: choice.studyLevel,
    intended_entry_cycle: choice.intendedEntryCycle,
    fee_status_context: choice.feeStatusContext || "unknown",
  }).every(([key, value]) => (context[key] || "") === (value || ""));
}

export function programRestriction(option) {
  // `entry` is the closed value prepared from each institution's own application classification.
  if (["internal", "no_admission"].includes(option.entry)) return "internal";
  if (["external_restricted", "closed"].includes(option.entry)) return "restricted";
  return "";
}

export function normalizeAdmissionCycle(value) {
  const text = String(value || "").trim().replace(/\s+/g, " ");
  const russian = text.match(/^(осенний|весенний) набор (20\d{2})(?: года)?$/i);
  if (russian) return `${russian[1].toLowerCase() === "осенний" ? "Fall" : "Spring"} ${russian[2]}`;
  const kazakh = text.match(/^(20\d{2}) жылғы (күзгі|көктемгі) қабылдау$/i);
  if (kazakh) return `${kazakh[2].toLowerCase() === "күзгі" ? "Fall" : "Spring"} ${kazakh[1]}`;
  // Plain applicant wording such as "осень 2027" or "2027 күз" names the same intake.
  const season = "(осень|осенью|осенний набор|весна|весной|весенний набор|күз|күзгі|күзі|көктем|көктемгі|көктемі)";
  const plain = text.match(new RegExp(String.raw`^${season} (20\d{2})(?: года| г\.?| жыл| жылы)?$`, "i"))
    || text.match(new RegExp(String.raw`^(20\d{2})(?: года| г\.?| жылғы| жыл| жылы)? ${season}(?: қабылдау| набор)?$`, "i"));
  if (plain) {
    const [term, year] = /^\d/.test(plain[1]) ? [plain[2], plain[1]] : [plain[1], plain[2]];
    return `${/^(?:осен|күз)/i.test(term) ? "Fall" : "Spring"} ${year}`;
  }
  return text;
}

/**
 * The same published cycle forms the context field accepts without a warning.
 * @param {string} value
 * @returns {boolean}
 */
export function isRecognizedAdmissionCycle(value) {
  return /^(?:20\d{2}(?:[/-](?:\d{2}|20\d{2}))?(?: entry)?|(?:Fall|Autumn|Spring) 20\d{2}(?: entry)?|20\d{2} (?:Fall|Autumn|Spring))$/i.test(normalizeAdmissionCycle(value));
}

// The entry cycles the path's requirements publish.
function publishedEntryCycles(resolved) {
  const requirementIds = new Set(resolved?.fact_groups?.requirements || []);
  return new Set((resolved?.facts || [])
    .filter((row) => requirementIds.has(row.id))
    .map((row) => row.scope?.cycle)
    .filter((value) => typeof value === "string" && isRecognizedAdmissionCycle(value))
    .map(normalizeAdmissionCycle));
}

// The only entry cycle the path's requirements publish, so the minimums check can run without asking for a year; "" when
// there are several or none. Fee and date records name their own academic years and do not choose the intake.
export function singlePublishedCycle(resolved) {
  const cycles = publishedEntryCycles(resolved);
  return cycles.size === 1 ? [...cycles][0] : "";
}

function stripTrailingParens(text) {
  const trimmed = String(text || "").trimEnd();
  if (!trimmed.endsWith(")")) return trimmed;
  const open = trimmed.lastIndexOf("(");
  return open >= 0 ? trimmed.slice(0, open).trimEnd() : trimmed;
}

// Which of the entry-year and fee-status fields this path needs. A path with one published intake reads it on its own and
// a university without fee classes (MIT, Stanford, NU) never asks for one; a value the reader set stays editable.
/**
 * @param {object|null} resolved The admissions-context response for the selected path.
 * @param {{intended_entry_cycle?: string, fee_status_context?: string}} [context] The reader's current selection.
 * @returns {{cycle: boolean, fee: boolean}} Whether the entry-year and fee-status fields are offered.
 */
export function admissionContextFields(resolved, context = {}) {
  const cycles = publishedEntryCycles(resolved);
  // Application windows published for several intakes (MIT's Fall and Spring transfer) also make the year a choice.
  const deadlineIds = new Set(resolved?.fact_groups?.deadlines || []);
  const windowEntries = new Set((resolved?.facts || [])
    .filter((row) => deadlineIds.has(row.id))
    .flatMap((row) => (Array.isArray(row.value?.windows) ? row.value.windows.map((window) => stripTrailingParens(window?.entry)) : []))
    .filter((value) => typeof value === "string" && isRecognizedAdmissionCycle(value))
    .map(normalizeAdmissionCycle));
  const cycle = normalizeAdmissionCycle(context.intended_entry_cycle);
  const costs = resolved?.selected_costs || {};
  const feeClasses = ["annual_total", "tuition"].some((key) => costs[key]?.fee_codes?.length > 1
    || (costs[key]?.fee_status_match && costs[key].fee_status_match !== "not_required"))
    || (resolved?.facts || []).some((row) => (Array.isArray(row.scope?.fee_status) ? row.scope.fee_status : [row.scope?.fee_status])
      .some((value) => /\b(?:home|overseas)\b/i.test(String(value || ""))));
  return {
    cycle: cycles.size > 1 || windowEntries.size > 1 || resolved?.assessment?.reason === "entry_cycle_required" || Boolean(cycle && !(cycles.size === 1 && cycles.has(cycle))),
    fee: feeClasses || Boolean(context.fee_status_context && context.fee_status_context !== "unknown"),
  };
}

export function getApplicationLink(resolved) {
  const route = resolved?.selected_route;
  if (!route) return "";
  if (route.application_url) return safeUrl(route.application_url);
  const destination = String(route.destination || "");
  const declaredUrl = destination.match(/^https?:\/\/\S+/i);
  if (declaredUrl) return safeUrl(declaredUrl[0]);
  const declaredHost = destination.match(/\((([a-z0-9-]+\.)+[a-z]{2,})\)/i);
  if (declaredHost) return safeUrl(`https://${declaredHost[1]}`);
  return "";
}

/**
 * The admissions context of a page: the saved choice for this university, with the link's own parameters on top. A link
 * that opens another program than the saved one does not inherit the saved route, level or entry cycle, which belong to
 * that other program; the saved fee status describes the applicant and is kept.
 * @param {URL} url
 * @param {object|null} profile
 * @param {string} institutionId
 * @returns {{study_option_id: string, application_route_id: string, study_level: string, intended_entry_cycle: string, fee_status_context: string}}
 */
export function readAdmissionContext(url, profile, institutionId) {
  const choice = profile?.selectedAdmissionChoices?.[institutionId] || {};
  const linkedOption = url.searchParams.has(QUERY_KEYS.study_option_id) ? url.searchParams.get(QUERY_KEYS.study_option_id).trim() : null;
  const otherProgram = linkedOption !== null && linkedOption !== (choice.studyOptionId || "");
  const context = {
    study_option_id: choice.studyOptionId || "",
    application_route_id: otherProgram ? "" : choice.applicationRouteId || "",
    study_level: otherProgram ? "" : choice.studyLevel || "",
    intended_entry_cycle: otherProgram ? "" : choice.intendedEntryCycle || "",
    fee_status_context: choice.feeStatusContext || "unknown",
  };
  for (const [key, query] of Object.entries(QUERY_KEYS)) {
    if (url.searchParams.has(query)) context[key] = url.searchParams.get(query).trim();
  }
  context.study_level = normalizeProgramFilterLevel(context.study_level);
  return context;
}

export function admissionsRequest(profile, context, institutionId) {
  // Empty manual fields must clear saved defaults, rather than being dropped by Pydantic.
  const requestProfile = { ...profile, selectedAdmissionChoices: { ...profile?.selectedAdmissionChoices } };
  delete requestProfile.selectedAdmissionChoices[institutionId];
  for (const key of ["study_level", "applicant_route", "intended_entry_cycle", "fee_status_context"]) delete requestProfile[key];
  // The applicant category is implied by the selected route and derived by the server, so the page never sends one.
  return { profile: requestProfile, context: { ...context } };
}

export function admissionContextUrl(url, context) {
  const next = new URL(url);
  for (const [key, query] of Object.entries(QUERY_KEYS)) next.searchParams.set(query, context[key] || "");
  // Older links carried an applicant category; the selected route implies it now.
  next.searchParams.delete("admission_route");
  return next;
}

/**
 * Clears an auto-filled cycle when the reader switches to another option or route,
 * never touching a cycle the reader typed themselves.
 * @param {object} context
 * @param {{ cycle: string, route: string, option: string } | null} autoCycle
 * @returns {{ cycle: string, route: string, option: string } | null}
 */
export function clearStaleAutoCycle(context, autoCycle) {
  if (!autoCycle) return null;
  if (
    context.intended_entry_cycle === autoCycle.cycle
    && (context.application_route_id !== autoCycle.route || context.study_option_id !== autoCycle.option)
  ) {
    context.intended_entry_cycle = "";
  }
  return context.intended_entry_cycle === autoCycle.cycle ? autoCycle : null;
}

/**
 * Returns the single non-funding application route when a selected program has exactly one way in.
 * @param {object} context
 * @param {object} data
 * @returns {object | null}
 */
export function resolveAutoSingleRoute(context, data) {
  const waysIn = (data?.available_routes || []).filter((row) => row.classification !== "financial_support_application");
  if (
    !context.application_route_id
    && data?.selected_option
    && !data.selected_route
    && waysIn.length === 1
    && !Object.values(data.context_applicability || {}).includes("mismatched")
  ) {
    return waysIn[0];
  }
  return null;
}

/**
 * Returns the single published entry cycle when assessment requires one and the reader did not specify one.
 * @param {object} context
 * @param {object} data
 * @returns {string}
 */
export function resolveAutoSingleCycle(context, data) {
  return !context.intended_entry_cycle && data?.assessment?.reason === "entry_cycle_required"
    ? singlePublishedCycle(data)
    : "";
}

/**
 * Builds the next context state when choosing a study option from the catalog.
 * @param {object} context
 * @param {{ id: string, levels: string[], route_ids?: string[] }} option
 * @param {{ defaultRouteId?: string, sharedRoutes?: Array<{ id: string, classification?: string }>, filterLevel?: string }} [options]
 * @returns {object}
 */
export function applyStudyOptionToContext(context, option, { defaultRouteId = "", sharedRoutes = [], filterLevel = "" } = {}) {
  let routeId = context.application_route_id || "";
  // The default first-year path was never the reader's choice, so a program's own path is chosen again.
  if (defaultRouteId && routeId === defaultRouteId) routeId = "";
  // A grant application is read only on request and is not a way in: choosing a program returns to the regular path.
  if (sharedRoutes.some((route) => route.id === routeId && route.classification === "financial_support_application")) {
    routeId = "";
  }
  if (!option.route_ids?.includes(routeId)) routeId = "";
  return {
    ...context,
    study_option_id: option.id,
    application_route_id: routeId,
    study_level: option.levels.length === 1 ? option.levels[0] : filterLevel,
  };
}

/**
 * Builds an isolated admissions-context payload for previewing an unselected program card.
 * @param {object} context
 * @param {{ id: string, levels: string[] }} option
 * @returns {object}
 */
export function buildPreviewContext(context, option) {
  return {
    ...context,
    study_option_id: option.id,
    application_route_id: "",
    study_level: option.levels.length === 1 ? option.levels[0] : "",
    intended_entry_cycle: "",
    fee_status_context: "unknown",
  };
}
