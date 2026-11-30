import { API_BASE, escapeHtml, escapeHtmlAttr, initCustomSelect, loadProfile, loadProfileForApi, saveSelectedAdmissionChoice, stabilizeNumericRanges } from "../../utils.js";
import { getCurrentLanguage, t, tFormat } from "../../i18n.js";
import { translateProgramName } from "../../university-translations.js";
import { admissionsCycleLabel, admissionsProgramLabel, admissionsRouteName, studyOverviewCoverage, renderAdmissionsContext, renderStudyOptionOverview, renderStudyOptionSources } from "./admissions-render.js";
import { safeUrl } from "../_shared.js";
import { heroIcon } from "../../icons.js";
import { renderApplicantSection } from "./admissions-presentation.js";
import { coveredRequirementFactIds, renderAdmissionsKeyFacts, renderTabAnswers, requirementsCheckDetails } from "./admissions-key-facts.js";
import { glossaryTerms, renderTermHelp, renderTermList, renderTermsFor, routeWording } from "./admissions-glossary.js";
import { getReviewedDeadlineEvents } from "./deadline-calendar.js";
import { mountDeadlineCalendar } from "./deadline-calendar-view.js";
import { loadStaticStudyOptions } from "../../utils/static-snapshot.js";
import { queryStaticStudyOptions } from "../universities/snapshot-filter.js";
import { bindSearchFieldControls, isImeComposingEnter, renderSearchFieldHtml } from "../../utils/search-field.js";
import {
  ADMISSION_LEVELS,
  buildMajorFilterOptions,
  normalizeProgramFilterLevel,
  normalizeProgramFilterMajor,
  programProfileSuggestions,
  resolveInitialProgramFilters,
  saveProgramFilters,
} from "./program-filters.js";

export { programProfileSuggestions };

export const REVIEWED_ADMISSIONS_IDS = new Set([
  "mit-usa-cambridge", "imperial-college-london-uk", "stanford-university-usa-ca", "nazarbayev-university-kaz-astana",
]);
const QUERY_KEYS = {
  study_option_id: "admission_option", application_route_id: "admission_application_route",
  study_level: "admission_level",
  intended_entry_cycle: "admission_cycle", fee_status_context: "admission_fee",
};
const label = (key) => t(`university.admissions.catalog.${key}`);
const routeName = (route) => admissionsRouteName(route, { presentation: "simple" });
const browsingByInstitution = new Map();

/**
 * The first undergraduate first-year application shared by every major, or null when the university has none
 * (a route without programs, such as a mid-year intake, cannot describe all majors).
 * @param {Array<{applicant_route?: string, classification?: string, levels?: string[], option_ids?: string[]}>} sharedRoutes
 * @returns {object|null}
 */
export function firstYearSharedRoute(sharedRoutes) {
  // A post-offer funding application shares the programs but is not how one applies.
  return (Array.isArray(sharedRoutes) ? sharedRoutes : []).find(route => route?.applicant_route === "first_year"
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
    study_option_id: choice.studyOptionId, application_route_id: choice.applicationRouteId,
    study_level: choice.studyLevel,
    intended_entry_cycle: choice.intendedEntryCycle, fee_status_context: choice.feeStatusContext || "unknown",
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

// The same published cycle forms the context field accepts without a warning.
function isRecognizedAdmissionCycle(value) {
  return /^(?:20\d{2}(?:[/-](?:\d{2}|20\d{2}))?(?: entry)?|(?:Fall|Autumn|Spring) 20\d{2}(?: entry)?|20\d{2} (?:Fall|Autumn|Spring))$/i.test(normalizeAdmissionCycle(value));
}

// The only entry cycle the path's requirements publish, so the minimums check can run without asking for a year; "" when
// there are several or none. Fee and date records name their own academic years and do not choose the intake.
export function singlePublishedCycle(resolved) {
  const cycles = publishedEntryCycles(resolved);
  return cycles.size === 1 ? [...cycles][0] : "";
}

// The entry cycles the path's requirements publish.
function publishedEntryCycles(resolved) {
  const requirementIds = new Set(resolved?.fact_groups?.requirements || []);
  return new Set((resolved?.facts || []).filter(row => requirementIds.has(row.id)).map(row => row.scope?.cycle)
    .filter(value => typeof value === "string" && isRecognizedAdmissionCycle(value)).map(normalizeAdmissionCycle));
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
  const stripTrailingParens = text => {
    const trimmed = String(text || "").trimEnd();
    if (!trimmed.endsWith(")")) return trimmed;
    const open = trimmed.lastIndexOf("(");
    return open >= 0 ? trimmed.slice(0, open).trimEnd() : trimmed;
  };
  const windowEntries = new Set((resolved?.facts || []).filter(row => deadlineIds.has(row.id))
    .flatMap(row => Array.isArray(row.value?.windows) ? row.value.windows.map(window => stripTrailingParens(window?.entry)) : [])
    .filter(value => typeof value === "string" && isRecognizedAdmissionCycle(value)).map(normalizeAdmissionCycle));
  const cycle = normalizeAdmissionCycle(context.intended_entry_cycle);
  const costs = resolved?.selected_costs || {};
  const feeClasses = ["annual_total", "tuition"].some(key => costs[key]?.fee_statuses?.length > 1
    || (costs[key]?.fee_status_match && costs[key].fee_status_match !== "not_required"))
    || (resolved?.facts || []).some(row => (Array.isArray(row.scope?.fee_status) ? row.scope.fee_status : [row.scope?.fee_status])
      .some(value => /\b(?:home|overseas)\b/i.test(String(value || ""))));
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

export function readAdmissionContext(url, profile, institutionId) {
  const choice = profile?.selectedAdmissionChoices?.[institutionId] || {};
  const context = {
    study_option_id: choice.studyOptionId || "", application_route_id: choice.applicationRouteId || "",
    study_level: choice.studyLevel || "",
    intended_entry_cycle: choice.intendedEntryCycle || "", fee_status_context: choice.feeStatusContext || "unknown",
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

function selectHtml(id, caption, values, selected, disabled = false, help = "") {
  return `<label class="admissions-context__field" for="${id}"><span>${escapeHtml(caption)}${help}</span>
    <select id="${id}" class="ui-select ui-select--lg" data-flags="off" aria-label="${escapeHtmlAttr(caption)}" ${disabled ? "disabled" : ""}>
      ${values.map(([value, text]) => `<option value="${escapeHtmlAttr(value)}" ${value === selected ? "selected" : ""}>${escapeHtml(text)}</option>`).join("")}
    </select></label>`;
}

export function mountAdmissionsCatalog(institutionId) {
  const card = document.getElementById("detailCard");
  let root = document.getElementById("admissionsContext");
  if (!root) {
    root = document.createElement("section");
    root.id = "admissionsContext";
    root.className = "admissions-context";
  }
  const requirements = document.getElementById("detailRequirements");
  const assessmentHost = document.createElement("div");
  const requirementsContent = document.createElement("div");
  requirements.replaceChildren(assessmentHost, root, requirementsContent);
  // Assessment checks point at their full source record instead of repeating it; open the record's disclosures and show it.
  requirements.onclick = event => {
    const link = event.target.closest("[data-admissions-record-link]");
    if (!link) return;
    const record = [...requirementsContent.querySelectorAll("[data-admissions-fact]")].find(node => node.dataset.admissionsFact === link.dataset.admissionsRecordLink);
    if (!record) return;
    for (let node = record; node && node !== requirementsContent; node = node.parentElement) if (node.tagName === "DETAILS") node.open = true;
    record.scrollIntoView({ block: "center" });
    (record.querySelector(":scope > summary") || record).focus?.({ preventScroll: true });
  };
  const targets = {
    detailRequirements: ["requirements", "application", "offer_enrollment"],
    detailDeadlines: ["deadlines"], detailFinance: ["costs", "funding"],
    admissionsStudyInfo: ["study", "degree_completion", "career"],
  };
  card.querySelector(".finance-summary-container").hidden = true;
  card.querySelector(".qualification-guidance").hidden = true;
  card.querySelector("#tab-admission .d-box-title").hidden = true;
  for (const [selector, key] of [
    ['#tab-programs .d-box-title', "study_options_title"],
    ['#tab-programs > .d-box > .d-box-note', "browse_note"],
    ['#tab-admission .d-box-title', "admission_title"],
    ['#tab-deadlines .d-box-title', "deadlines_title"],
    ['#tab-deadlines > .d-box > .d-box-note', "deadlines_intro"],
    ['#tab-finance .finance-section-header .d-box-note', "finance_intro"],
  ]) {
    const element = card.querySelector(selector);
    element.removeAttribute("data-i18n");
    if (key === "deadlines_intro" || key === "finance_intro") {
      element.hidden = true;
    } else {
      element.textContent = label(key);
    }
  }
  let context = readAdmissionContext(new URL(window.location.href), loadProfileForApi(), institutionId);
  const openProgramIds = new Set(context.study_option_id ? [context.study_option_id] : []);
  const selectionSummary = document.getElementById("admissionsReferenceSummary");
  let resolved = null;
  let calendarState = {};
  let contextAbort = null;
  let catalogAbort = null;
  const previews = new Map();
  let previewSerial = 0;
  let disposed = false;
  let contextSelectDisposers = [];
  let saveStatus = "";
  let contextDirty = false;
  // The admission path the applicant left to read the separate grant application, so the key facts can offer the way back.
  let fundingReturnRouteId = "";
  let advancedOpen = false;
  const browsing = browsingByInstitution.get(institutionId) || null;
  let studySourcesOpenOptionId = browsing?.studySourcesOpenOptionId || "";
  const initialFilters = resolveInitialProgramFilters({ institutionId, profile: loadProfileForApi(), browsing });
  let filterMajor = initialFilters.major;
  let majorFromProfile = initialFilters.majorFromProfile;
  let search = browsing?.search || "";
  let searchLanguage = browsing?.language || getCurrentLanguage();
  let filterLevel = initialFilters.level;
  let levelFromProfile = initialFilters.levelFromProfile;
  let page = browsing?.page || 1;
  let total = 0;
  let items = [];
  let sharedRoutes = [];
  // Preparatory years applied for through the shared undergraduate application (NU's Foundation Year).
  let preparationEntries = [];
  // The entry cycle this page filled in itself, and for which path; a reader's own cycle is never cleared.
  let autoCycle = null;
  const limit = 8;
  const currentPage = () => !disposed && root.isConnected && document.body.dataset.page === "university";
  const setUrl = () => window.history.pushState({}, "", admissionContextUrl(window.location.href, context));
  // Like the Overview, the tabs open on the shared first-year path when nothing is chosen yet, so every tab answers at
  // once and the "You are viewing" line changes it. A saved or linked choice is never replaced; the URL stays as it was.
  let defaultRouteId = "";
  const applyDefaultRoute = () => {
    const route = !context.study_option_id && !context.application_route_id ? firstYearSharedRoute(sharedRoutes) : null;
    if (!route) return false;
    context.application_route_id = defaultRouteId = route.id;
    context.study_level = "undergraduate";
    return true;
  };
  const openTab = (id, { replace = false } = {}) => {
    const nextUrl = new URL(window.location.href);
    if (nextUrl.hash !== `#${id}`) {
      nextUrl.hash = `#${id}`;
      window.history[replace ? "replaceState" : "pushState"]({}, "", nextUrl);
    }
    document.querySelector(`[data-tab="${id}"]`)?.click();
  };
  const empty = (message) => `<p class="admissions-state">${escapeHtml(message)}</p>`;
  // A choice the reader must make: the explanation on its own line, its actions in one row beneath it.
  const prompt = (message, actions) => `<div class="admissions-state admissions-state--prompt"><p>${escapeHtml(message)}</p><div class="admissions-state__actions">${actions}</div></div>`;
  // A post-offer funding application is not a way in, so tab prompts list only the ways to apply.
  const sharedRouteButtons = () => sharedRoutes.filter(item => item.classification !== "financial_support_application").map(item => `<button type="button" class="ui-btn ui-btn--lg" data-prompt-shared-route="${escapeHtmlAttr(item.id)}">${escapeHtml(routeName(item))}</button>`).join("");
  // Without a shared path a program must be chosen (Imperial). The programs that match the active subject filter are offered
  // as one-click choices; the profile never chooses one by itself.
  const profileProgramButtons = () => filterMajor && !search
    ? items.slice(0, 3).map(item => {
      const chipTitle = stabilizeNumericRanges(admissionsProgramLabel(item, { includeAward: true }).title);
      const levelText = item.levels?.length === 1 ? label(`level.${item.levels[0]}`) : "";
      const buttonText = levelText && !chipTitle.startsWith(levelText) ? `${levelText} · ${chipTitle}` : chipTitle;
      return `<button type="button" class="ui-btn ui-btn--lg" data-prompt-program="${escapeHtmlAttr(item.id)}">${escapeHtml(buttonText)}</button>`;
    }).join("") : "";
  const bindProfileProgramButtons = host => host.querySelectorAll("[data-prompt-program]").forEach(button => {
    button.onclick = () => {
      const option = items.find(item => item.id === button.dataset.promptProgram);
      if (option) selectStudyOption(option, { expand: false });
    };
  });
  // Reading a shared undergraduate route needs no program; the reader stays on the tab they opened.
  const bindSharedRoutePrompt = host => host.querySelectorAll("[data-prompt-shared-route]").forEach(button => {
    button.onclick = () => {
      context.study_option_id = "";
      context.application_route_id = button.dataset.promptSharedRoute;
      context.study_level = "undergraduate";
      contextDirty = false;
      saveStatus = "";
      setUrl();
      void refreshContext();
    };
  });
  const loading = () => `<div class="admissions-state" role="status"><div class="center-loading-spinner"></div><span>${escapeHtml(label("loading"))}</span></div>`;
  const failure = (retry) => `<div class="admissions-state" role="alert"><p>${escapeHtml(label("load_error"))}</p><button type="button" class="ui-btn ui-btn--lg" data-admissions-retry="${retry}">${escapeHtml(label("retry"))}</button></div>`;

  function renderSelectionSummary(option, route, status = "ready") {
    if (!selectionSummary) return;
    selectionSummary.hidden = !option && !hasReadableAdmissionContext(resolved);
    if (selectionSummary.hidden) return;
    // A route read for one of its levels names that level, so the applicant category would only repeat it.
    const levelName = route ? admissionsRouteName(route, { presentation: "simple", level: context.study_level }) : "";
    const namesLevel = Boolean(route && levelName !== routeName(route));
    const programTitle = option ? admissionsProgramLabel(option, { includeAward: true }).title : levelName;
    const scope = [
      ...(option?.catalog_classification === "ucas_course_choice" ? [] : (option?.awards || []).filter(award => award !== programTitle)),
      // While the program's paths load, no path state is stated yet: an empty list is not yet "needs clarification".
      option ? route ? levelName : status !== "ready" ? "" : resolved.available_routes?.length ? label("route_not_selected") : t("university.admissions.reading.no_route_short") : "",
      // A shared path is named for its applicants already ("First year after school", "Transfer").
      route?.applicant_route && option && !namesLevel ? label(`applicant.${route.applicant_route}`) : "",
      admissionsCycleLabel(context.intended_entry_cycle),
      context.fee_status_context && context.fee_status_context !== "unknown" ? label(`fee.${context.fee_status_context}`) : "",
    ].filter(Boolean);
    const editor = root.querySelector("#admissionsSelectionEditor");
    selectionSummary.innerHTML = `<div class="admissions-selection__text"><div class="admissions-selection__primary"><span>${escapeHtml(label("reference_scope"))}</span><strong>${escapeHtml(programTitle)}</strong></div>${scope.length ? `<span>${[...new Set(scope)].map(value => escapeHtml(value)).join(" · ")}</span>` : ""}</div>
      <div class="admissions-selection__actions"><button type="button" class="ui-btn ui-btn--sm ui-btn--subtle" data-admissions-open-tab="tab-admission" aria-controls="admissionsSelectionEditor" aria-expanded="${String(!editor?.hidden && !route)}">${escapeHtml(t(route ? "university.admissions.reading.update_selection" : "university.admissions.entry.how_to_apply"))}</button></div>`;
    selectionSummary.querySelectorAll("[data-admissions-open-tab]").forEach((button) => {
      button.onclick = () => {
        const currentEditor = root.querySelector("#admissionsSelectionEditor");
        const admissionPane = document.getElementById("tab-admission");
        const onAdmissionTab = admissionPane
          ? Boolean(admissionPane.classList.contains("active") || admissionPane.classList.contains("is-active") || (!admissionPane.hidden && !root.closest("[hidden]")))
          : Boolean(window.location.hash === "#tab-admission" || !root.closest("[hidden]"));
        if (onAdmissionTab && currentEditor && !currentEditor.hidden) {
          currentEditor.hidden = true;
          button.setAttribute("aria-expanded", "false");
          return;
        }
        openTab(button.dataset.admissionsOpenTab);
        if (!currentEditor) return;
        currentEditor.hidden = false;
        button.setAttribute("aria-expanded", "true");
        selectionSummary.scrollIntoView({ block: "start" });
        const firstControl = [...currentEditor.querySelectorAll("button:not([disabled]), [href], input:not([type='hidden']):not([disabled]), select:not([disabled]), summary")]
          .find(element => !element.closest("[hidden]"));
        firstControl?.focus?.();
      };
    });
  }

  function renderControls(status = "ready") {
    advancedOpen = root.querySelector("#admissionsAdvanced")?.open ?? advancedOpen;
    contextSelectDisposers.forEach((dispose) => dispose());
    contextSelectDisposers = [];
    const option = resolved?.selected_option;
    // A funding application follows an offer: the key facts name it as the next step, but it is not a way to apply.
    const routes = (option ? resolved?.available_routes || [] : sharedRoutes)
      .filter(item => item.classification !== "financial_support_application" || item.id === context.application_route_id);
    const sharedEntries = (option ? sharedRoutes.filter(item => option.levels?.includes("undergraduate") && !option.route_ids?.includes(item.id)) : sharedRoutes)
      .filter(item => item.classification !== "financial_support_application");
    const readable = hasReadableAdmissionContext(resolved);
    const route = status === "loading"
      ? routes.find((row) => row.id === context.application_route_id) || null
      : resolved?.selected_route;
    const incompatible = resolved && Object.values(resolved.context_applicability).includes("mismatched");
    const noRoute = option && status === "ready" && !routes.length && !incompatible;
    const programSource = noRoute && resolved.sources?.find(source => option.source_ids?.includes(source.id) && safeUrl(source.url));
    const resetPending = loadProfile()?.admissionChoiceResetNotices?.includes(institutionId);
    const legacyPending = !context.study_option_id && new URL(window.location.href).searchParams.has("admission_program");
    // A separate grant application is read, never remembered as the way in.
    const onSupportRoute = resolved?.selected_route?.classification === "financial_support_application";
    const canSave = status === "ready" && readable && !onSupportRoute && (option ? ["option", "route", "level"] : ["route", "level"]).every((key) => resolved.context_applicability[key] === "matched");
    const cycles = [...new Set((resolved?.facts || []).map(row => row.scope?.cycle).filter(value => typeof value === "string" && value.length <= 40))];
    const fields = admissionContextFields(resolved, context);
    const profile = loadProfileForApi();
    const savedChoice = profile.selectedAdmissionChoices?.[institutionId];
    const isSaved = admissionContextIsSaved(context, savedChoice);
    const savedOption = savedChoice?.studyOptionId === option?.id ? option : items.find(item => item.id === savedChoice?.studyOptionId);
    const savedRoute = routes.find(item => item.id === savedChoice?.applicationRouteId);
    const savedDetails = savedChoice && !isSaved ? [
      savedOption ? admissionsProgramLabel(savedOption, { includeAward: true }).title : "",
      savedRoute ? routeName(savedRoute) : "",
      admissionsCycleLabel(savedChoice.intendedEntryCycle),
      savedChoice.feeStatusContext && savedChoice.feeStatusContext !== "unknown" ? label(`fee.${savedChoice.feeStatusContext}`) : "",
    ].filter(Boolean).join(" · ") : "";
    const routeHelp = (item, selected = false) => t(`university.admissions.entry.route_help.${item.id.replaceAll(":", ".")}`)
      || t(`university.admissions.entry.route_class_help.${item.classification}`)
      || (item.entry && item.entry !== "external" ? t(`university.admissions.catalog.route_entry.${item.entry}`) : "")
      || (selected ? "" : t("university.admissions.entry.route_help_generic"));
    const specialRoutes = option?.id === "stanford-option-cs-ms" || option?.id === "stanford-option-cs-phd"
      ? routes.filter(item => item.id.startsWith("engineering-doerr-evidence:cs-")) : [];
    // A program's paths are named for the program's level (a bachelor's program reads NU's regular path as first-year).
    const routeOption = item => `<div class="admissions-route-option"><div class="admissions-context__actions"><button type="button" data-read-route="${escapeHtmlAttr(item.id)}" aria-pressed="${String(item.id === context.application_route_id)}" class="ui-btn ui-btn--lg${item.id === context.application_route_id ? " is-active" : ""}" ${status === "loading" ? "disabled" : ""}>${escapeHtml(admissionsRouteName(item, { presentation: "simple", level: context.study_level }))}</button></div><p class="admissions-context__note">${escapeHtml(routeHelp(item))}</p>${renderTermList(glossaryTerms(routeWording(item)).filter(term => !(context.study_level === "undergraduate" && term === "foundation")))}</div>`;
    root.dataset.state = status;
    root.hidden = status === "ready" && !option && !sharedEntries.length && !legacyPending && !resetPending;
    // Without a program, a shared undergraduate application comes first and program browsing follows it.
    const chooseProgramAction = `<div class="admissions-context__actions"><button type="button" id="admissionsChooseProgram" class="ui-btn ui-btn--lg">${escapeHtml(label(option ? "change_program" : "browse_programs"))}</button></div>`;
    // Without a program the university's shared paths lead, its preparatory year right after the main one; with a program
    // they follow that program's own paths as alternatives.
    // Shared paths are read for the first year; a preparatory year offered as its own entry is not repeated
    // under the regular path's name or terms, so it never reads as a second Foundation path.
    const separatePreparation = !option && preparationEntries.length > 0;
    const sharedName = item => separatePreparation ? admissionsRouteName(item, { presentation: "simple", level: "undergraduate" }) : routeName(item);
    const sharedTerms = item => renderTermList(glossaryTerms(routeWording(item)).filter(term => !(separatePreparation && term === "foundation")));
    const sharedOptions = sharedEntries.map(item => `<div class="admissions-route-option"><div class="admissions-context__actions"><button type="button" data-shared-route="${escapeHtmlAttr(item.id)}" aria-pressed="${String(item.id === context.application_route_id)}" class="ui-btn ui-btn--lg${item.id === context.application_route_id ? " is-active" : ""}" ${status === "loading" ? "disabled" : ""}>${escapeHtml(sharedName(item))}</button></div><p class="admissions-context__note">${escapeHtml(routeHelp(item))}</p>${sharedTerms(item)}</div>`);
    const preparationOptions = option ? [] : preparationEntries.map(item => `<div class="admissions-route-option"><div class="admissions-context__actions"><button type="button" class="ui-btn ui-btn--lg" data-preparation-entry="${escapeHtmlAttr(item.id)}" ${status === "loading" ? "disabled" : ""}>${escapeHtml(admissionsProgramLabel(item).title)}</button></div><p class="admissions-context__note">${escapeHtml(t("university.admissions.entry.preparation_help"))}</p></div>`);
    const sharedBlock = sharedEntries.length ? `<div class="admissions-entry" data-shared-admission><p>${escapeHtml(t(`university.admissions.entry.${option ? "shared_path_alternative" : "institution_wide"}`))}</p>${sharedOptions.toSpliced(1, 0, ...preparationOptions).join("")}</div>` : "";
    root.innerHTML = `<div class="admissions-context__heading"><div><h2>${escapeHtml(label("simple_title"))}</h2>${route || noRoute || (!option && sharedEntries.length) ? "" : `<p>${escapeHtml(label("route_intro"))}</p>`}</div></div>
      ${legacyPending ? `<p class="admissions-context__note">${escapeHtml(label("legacy_pending"))}</p>` : ""}
      ${resetPending ? `<p class="admissions-context__note" data-admission-reset-notice>${escapeHtml(label("reset_notice"))}</p>` : ""}
      ${route && routeHelp(route, true) ? `<p class="admissions-context__note" data-route-audience>${escapeHtml(routeHelp(route, true))}</p>` : ""}${route ? renderTermsFor(routeWording(route)) : ""}
      <div id="admissionsSelectionEditor" class="admissions-selection-editor" ${route ? "hidden" : ""}><div class="admissions-selection-editor__body">
      ${option || !sharedEntries.length ? chooseProgramAction : ""}
      ${option ? "" : sharedBlock}
      ${!option && sharedEntries.length ? chooseProgramAction : ""}
      ${option && !route && routes.length > 1 ? `<div class="admissions-entry" data-route-options><p>${escapeHtml(t("university.admissions.entry.route_situations"))}</p>${routes.filter(item => !specialRoutes.includes(item)).map(routeOption).join("")}${specialRoutes.length ? `<details class="admissions-special-routes"><summary>${escapeHtml(tFormat("university.admissions.reading.special_routes", { count: specialRoutes.length }))}${heroIcon("chevron-down", "admissions-disclosure-icon")}</summary><div class="admissions-entry">${specialRoutes.map(routeOption).join("")}</div></details>` : ""}</div>` : ""}
      ${option ? sharedBlock : ""}
      <form id="admissionsContextForm" class="admissions-context__form" ${((option && !noRoute) || readable) && (route || routes.length <= 1) ? "" : "hidden"}>
        <div class="admissions-context__primary" ${(!option && sharedEntries.length) || (option && !route && routes.length > 1) || (!route && routes.length > 1) || (route && routes.length <= 1) ? "hidden" : ""}>
        ${selectHtml("admissionsRoute", label("route_label"), [["", label("choose_route")], ...routes.map((row) => [row.id, routeName(row)])], context.application_route_id, (!option && !readable) || status === "loading")}
        </div>
        <details id="admissionsAdvanced" class="admissions-context__advanced" data-admissions-advanced ${advancedOpen && (fields.cycle || fields.fee) ? "open" : ""} ${fields.cycle || fields.fee ? "" : "hidden"}><summary>${escapeHtml(label(fields.cycle && fields.fee ? "reference_filters" : fields.fee ? "reference_filters_fee" : "reference_filters_cycle"))}${heroIcon("chevron-down", "admissions-disclosure-icon")}</summary>
        <div class="admissions-context__fields">
        ${fields.cycle ? `<label class="admissions-context__field" for="admissionsCycle"><span>${escapeHtml(label("cycle_label"))}</span><input id="admissionsCycle" class="ui-input ui-input--lg" type="text" maxlength="40" list="admissionsCycleOptions" aria-describedby="admissionsCycleHelp admissionsCycleNotice" value="${escapeHtmlAttr(context.intended_entry_cycle)}" placeholder="${escapeHtmlAttr(label("cycle_example"))}"></label>`
          : `<input id="admissionsCycle" type="hidden" value="${escapeHtmlAttr(context.intended_entry_cycle)}">`}
        <datalist id="admissionsCycleOptions">${cycles.map(value => `<option value="${escapeHtmlAttr(value)}"></option>`).join("")}</datalist>
        ${fields.fee ? selectHtml("admissionsFee", label("fee_label"), ["unknown", "self_reported_home_domestic", "self_reported_international_overseas", "other"].map((value) => [value, label(`fee.${value}`)]), context.fee_status_context, false, renderTermHelp("fee_status"))
          : `<input id="admissionsFee" type="hidden" value="${escapeHtmlAttr(context.fee_status_context || "unknown")}">`}
        </div><p class="admissions-context__note">${escapeHtml(label("advanced_note"))}</p><p class="admissions-context__note" id="admissionsCycleHelp" ${fields.cycle ? "" : "hidden"}>${escapeHtml(t("university.admissions.reading.cycle_help"))}</p><p class="admissions-context__note" id="admissionsCycleNotice" role="status" hidden>${escapeHtml(t("university.admissions.reading.cycle_invalid"))}</p></details>
        <div class="admissions-context__actions" ${fields.cycle || fields.fee ? "" : "hidden"}><button type="submit" id="admissionsContextApply" class="ui-btn ui-btn--lg ui-btn--primary${route ? " is-applied" : ""}" ${status === "loading" || (!option && !readable) ? "disabled" : ""}>${escapeHtml(label("apply_context"))}</button></div>
      </form></div></div>
      <div class="admissions-context__actions" ${((option && !noRoute) || readable) && !onSupportRoute ? "" : "hidden"}><button type="button" id="admissionsSaveChoice" class="ui-btn ui-btn--lg" ${canSave && !contextDirty && !isSaved ? "" : "disabled"}>${escapeHtml(label(isSaved ? "saved" : "save_choice"))}</button><span id="admissionsSaveStatus" class="admissions-context__note" role="status">${saveStatus ? escapeHtml(label(saveStatus)) : ""}</span></div>
      ${readable && savedDetails ? `<p class="admissions-context__note" data-saved-context>${escapeHtml(tFormat("university.admissions.entry.saved_other", { details: savedDetails }))}</p>` : ""}
      <div class="admissions-context__status" aria-live="polite">${status === "error" ? failure("context") : status !== "ready" ? "" : incompatible ? empty(label("incompatible_context")) : readable ? "" : !option ? (sharedEntries.length ? "" : empty(label("choose_program_hint"))) : noRoute ? `<p data-no-application-route>${escapeHtml(t("university.admissions.reading.no_application_route"))}</p>${programSource ? `<a href="${escapeHtmlAttr(safeUrl(programSource.url))}" target="_blank" rel="noopener noreferrer">${escapeHtml(label("official_course_page"))}</a>` : ""}` : ""}</div>`;
    const contextRetry = root.querySelector(".admissions-context__status [data-admissions-retry='context']");
    if (contextRetry) contextRetry.onclick = () => refreshContext();
    renderSelectionSummary(option, route, status);
    if (status === "loading") root.querySelectorAll("select, input").forEach((element) => { element.disabled = true; });
    contextSelectDisposers = ["admissionsRoute", "admissionsFee"].filter(id => root.querySelector(`#${id}`)?.tagName === "SELECT").map(initCustomSelect);
    root.querySelectorAll("[data-shared-route]").forEach(button => {
      button.onclick = () => {
        context.study_option_id = "";
        context.application_route_id = button.dataset.sharedRoute;
        context.study_level = "undergraduate";
        contextDirty = false;
        saveStatus = "";
        setUrl();
        void refreshContext({ revealSelection: true });
      };
    });
    root.querySelectorAll("[data-preparation-entry]").forEach(button => {
      button.onclick = () => {
        const entry = preparationEntries.find(item => item.id === button.dataset.preparationEntry);
        context.study_option_id = entry.id;
        context.application_route_id = (entry.route_ids || []).find(id => sharedRoutes.some(route => route.id === id)) || "";
        context.study_level = "preparation";
        contextDirty = false;
        saveStatus = "";
        setUrl();
        void refreshContext({ revealSelection: true });
      };
    });
    root.querySelectorAll("[data-read-route]").forEach(button => {
      button.onclick = () => {
        context.application_route_id = button.dataset.readRoute;
        contextDirty = false;
        saveStatus = "";
        setUrl();
        void refreshContext({ revealSelection: true });
      };
    });
    root.querySelector("#admissionsChooseProgram")?.addEventListener("click", () => {
      openTab("tab-programs");
      document.getElementById("admissionsSearch").focus();
    });
    const readFormContext = () => ({
      application_route_id: root.querySelector("#admissionsRoute").value,
      intended_entry_cycle: normalizeAdmissionCycle(root.querySelector("#admissionsCycle").value),
      fee_status_context: root.querySelector("#admissionsFee").value,
    });
    const contextMatchesForm = (draft) => Object.entries(draft).every(([key, value]) => value === (context[key] || ""));
    const updateDraftState = () => {
      const draft = readFormContext();
      contextDirty = !contextMatchesForm(draft);
      const canApply = contextDirty && Boolean(draft.application_route_id);
      saveStatus = canApply ? "apply_before_save" : "";
      const saveButton = root.querySelector("#admissionsSaveChoice");
      if (saveButton) saveButton.disabled = !canSave || contextDirty || admissionContextIsSaved(context, loadProfileForApi().selectedAdmissionChoices?.[institutionId]);
      const saveStatusNode = root.querySelector("#admissionsSaveStatus");
      if (saveStatusNode) saveStatusNode.textContent = saveStatus ? label(saveStatus) : "";
    };
    const applyFormContext = () => {
      Object.assign(context, readFormContext());
      contextDirty = false;
      saveStatus = "";
      setUrl();
      void refreshContext({ revealSelection: true });
    };
    root.querySelector("#admissionsContextForm").onsubmit = (event) => {
      event.preventDefault();
      applyFormContext();
    };
    root.querySelector("#admissionsRoute").addEventListener("change", applyFormContext);
    root.querySelectorAll("#admissionsContextForm input, #admissionsContextForm select").forEach((field) => {
      field.addEventListener("input", updateDraftState);
      field.addEventListener("change", updateDraftState);
    });
    const cycleInput = root.querySelector("#admissionsCycle");
    const updateCycleNotice = () => {
      const value = normalizeAdmissionCycle(cycleInput.value);
      root.querySelector("#admissionsCycleNotice").hidden = !value || isRecognizedAdmissionCycle(value);
    };
    cycleInput.addEventListener("input", updateCycleNotice);
    updateCycleNotice();
    const saveChoiceButton = root.querySelector("#admissionsSaveChoice");
    if (saveChoiceButton) saveChoiceButton.onclick = () => {
      const persisted = saveSelectedAdmissionChoice(institutionId, {
        studyOptionId: context.study_option_id, applicationRouteId: context.application_route_id,
        studyLevel: context.study_level,
        intendedEntryCycle: context.intended_entry_cycle, feeStatusContext: context.fee_status_context,
      });
      saveStatus = persisted ? "choice_saved" : "choice_session_only";
      root.querySelector("#admissionsSaveStatus").textContent = label(saveStatus);
      if (persisted) {
        root.querySelector("[data-saved-context]")?.remove();
        saveChoiceButton.disabled = true;
        saveChoiceButton.textContent = label("saved");
      }
    };
    root.querySelector('[data-admissions-retry="context"]')?.addEventListener("click", refreshContext);
  }

  function renderContextContent(status) {
    const option = resolved?.selected_option;
    const apiProfile = loadProfileForApi();
    const bindKeyFacts = host => {
      host.querySelectorAll("[data-open-tab]").forEach(button => { button.onclick = () => openTab(button.dataset.openTab); });
      host.querySelectorAll("[data-key-facts-route]").forEach(button => {
        button.onclick = () => {
          const target = button.dataset.keyFactsRoute;
          const isSupport = (resolved?.available_routes || []).some(route => route.id === target && route.classification === "financial_support_application");
          fundingReturnRouteId = isSupport ? context.application_route_id || "" : "";
          context.application_route_id = target;
          contextDirty = false;
          saveStatus = "";
          setUrl();
          void refreshContext({ revealSelection: true });
        };
      });
      host.querySelector("[data-key-facts-fee-status]")?.addEventListener("click", () => {
        // The fee status is set beside the selection, in the closed "Change" block: open it, expand the fee-status field and focus it.
        openTab("tab-admission");
        root.querySelector("#admissionsSelectionEditor").hidden = false;
        root.querySelector("#admissionsAdvanced").open = true;
        root.scrollIntoView({ block: "start" });
        const field = root.querySelector("#admissionsFee")?.closest(".admissions-context__field");
        (field?.querySelector(".custom-select-trigger, select") || root.querySelector("#admissionsFee"))?.focus?.();
      });
      host.querySelector("[data-key-facts-cycle]")?.addEventListener("click", () => {
        // The entry cycle is chosen for this university: open the selection editor at the entry-cycle field.
        root.querySelector("#admissionsSelectionEditor").hidden = false;
        root.querySelector("#admissionsAdvanced").open = true;
        root.scrollIntoView({ block: "start" });
        root.querySelector("#admissionsCycle").focus();
      });
    };
    const readable = hasReadableAdmissionContext(resolved);
    if (status === "loading") assessmentHost.innerHTML = loading();
    else if (status === "error") {
      assessmentHost.replaceChildren();
    } else if (readable) {
      // Key facts open the tab and carry its single requirements-match summary with the checks beneath it.
      const onSupportRoute = resolved.selected_route?.classification === "financial_support_application";
      const returnRoute = onSupportRoute ? (resolved.available_routes || []).find(route => route.id === fundingReturnRouteId) || null : null;
      assessmentHost.innerHTML = renderAdmissionsKeyFacts(resolved, { budgetUsd: apiProfile.budget, profileExamIds: (apiProfile.exams || []).map(exam => exam.id),
        applicationUrl: getApplicationLink(resolved), profile: apiProfile, returnRoute });
      bindKeyFacts(assessmentHost);
    }
    // Without a program the shared paths are listed right below, so this block checks the main one at once instead of
    // pointing at the list.
    else if (!option && sharedRoutes.some(route => route.classification !== "financial_support_application")) {
      const main = sharedRoutes.find(route => route.classification !== "financial_support_application");
      const name = admissionsRouteName(main, { presentation: "simple", level: preparationEntries.length ? "undergraduate" : "" });
      assessmentHost.innerHTML = `<section class="admissions-catalog__section admissions-catalog__assessment" data-requirements-match><h2>${escapeHtml(label("assessment"))}</h2>${prompt(label("assessment_no_route"), `<button type="button" class="ui-btn ui-btn--lg" data-check-shared-route="${escapeHtmlAttr(main.id)}">${escapeHtml(tFormat("university.admissions.catalog.check_route", { route: name }))}</button>`)}</section>`;
      assessmentHost.querySelector("button").onclick = () => {
        context.study_option_id = "";
        context.application_route_id = main.id;
        context.study_level = "undergraduate";
        contextDirty = false;
        saveStatus = "";
        setUrl();
        void refreshContext({ revealSelection: true });
      };
    }
    else {
      const canChooseRoute = option ? Boolean(resolved?.available_routes?.length) : Boolean(sharedRoutes.length);
      const suggested = !option && !canChooseRoute ? profileProgramButtons() : "";
      const message = option && !canChooseRoute ? t("university.admissions.reading.no_application_route")
        : label(canChooseRoute ? "assessment_no_route" : suggested ? "choose_program_profile" : "choose_program_hint");
      assessmentHost.innerHTML = `<section class="admissions-catalog__section admissions-catalog__assessment" data-requirements-match><h2>${escapeHtml(label("assessment"))}</h2>${prompt(message, `${suggested}<button type="button" class="ui-btn ui-btn--lg" data-prompt-browse>${escapeHtml(label(canChooseRoute ? "choose_route" : "browse_programs"))}</button>`)}</section>`;
      bindProfileProgramButtons(assessmentHost);
      assessmentHost.querySelector("[data-prompt-browse]").onclick = () => {
        if (!canChooseRoute) {
          openTab("tab-programs");
          document.getElementById("admissionsSearch")?.focus();
          return;
        }
        const editor = root.querySelector("#admissionsSelectionEditor");
        editor.hidden = false;
        const picker = editor.querySelector("[data-read-route], [data-shared-route], .custom-select-trigger, select");
        picker?.scrollIntoView({ block: "center" });
        picker?.focus();
      };
    }
    renderStudyDetails(studyDetails, resolved, status);
    renderProgramSelection(status);
    for (const [id, domains] of Object.entries(targets)) {
      if (id === "admissionsStudyInfo") continue;
      const target = id === "detailRequirements" ? requirementsContent : document.getElementById(id);
      if (id === "detailRequirements" && status !== "ready") target.replaceChildren();
      else if (status === "loading") target.innerHTML = loading();
      else if (status === "error") {
        target.innerHTML = failure("context");
        target.querySelector("button").onclick = refreshContext;
      } else if (id === "detailRequirements" && !readable) target.replaceChildren();
      else if ((!option && !readable) || !resolved?.selected_route) {
        const canChooseRoute = option && resolved.available_routes?.length;
        if (!option && sharedRoutes.length) {
          // The university's shared undergraduate application can be read here directly, without a program.
          target.innerHTML = prompt(t("university.ux2.prompt.shared_routes"), `${sharedRouteButtons()}<button type="button" class="ui-btn ui-btn--lg" data-prompt-programs>${escapeHtml(label("browse_programs"))}</button>`);
          bindSharedRoutePrompt(target);
          target.querySelector("[data-prompt-programs]").onclick = () => { openTab("tab-programs"); programs.scrollIntoView({ block: "start" }); };
          continue;
        }
        const suggested = !option ? profileProgramButtons() : "";
        target.innerHTML = prompt(option && !canChooseRoute ? t("university.admissions.reading.no_application_route") : label(option ? "route_required" : suggested ? "choose_program_profile" : "choose_program_hint"),
          `${suggested}<button type="button" class="ui-btn ui-btn--lg" data-prompt-browse>${escapeHtml(label(canChooseRoute ? "choose_route" : "browse_programs"))}</button>`);
        bindProfileProgramButtons(target);
        target.querySelector("[data-prompt-browse]").onclick = () => {
          openTab(`tab-${canChooseRoute ? "admission" : "programs"}`);
          (canChooseRoute ? root : programs).scrollIntoView({ block: "start" });
        };
      } else {
        // Dates and Costs answer their question first, in the same words as the Admission key facts.
        const answers = id === "detailRequirements" ? "" : renderTabAnswers(resolved, id === "detailDeadlines" ? "deadlines" : "finance", {
          budgetUsd: apiProfile.budget, profileExamIds: (apiProfile.exams || []).map(exam => exam.id) });
        // How the Admission key facts checked each condition sits in this tab's closed "Sources" disclosure.
        const checkDetails = id === "detailRequirements" ? requirementsCheckDetails(resolved) : "";
        const coveredFactIds = id === "detailRequirements" ? coveredRequirementFactIds(resolved, apiProfile) : null;
        target.innerHTML = `${answers}${id === "detailDeadlines" ? '<div data-reviewed-calendar></div>' : ""}${renderApplicantSection(resolved, domains, { checkDetails, coveredFactIds })}`;
        bindKeyFacts(target);
        if (id === "detailDeadlines") mountDeadlineCalendar(target.querySelector("[data-reviewed-calendar]"), getReviewedDeadlineEvents(resolved), calendarState, { emptyNote: false });
      }
    }
  }

  function renderStudyDetails(body, data, status, retry = refreshContext) {
    const option = data?.selected_option;
    const optionId = String(option?.id || "");
    const studyInfo = body.querySelector("[data-study-info]");
    const sourceHost = body.querySelector("[data-study-sources]");
    const prevReferences = sourceHost.querySelector(".admissions-programs__references");
    const prevOptionId = body.dataset.renderedStudyOptionId || "";
    if (body === studyDetails && prevReferences && prevOptionId) {
      studySourcesOpenOptionId = prevReferences.open ? prevOptionId : (studySourcesOpenOptionId === prevOptionId ? "" : studySourcesOpenOptionId);
    }
    const keepSourcesOpen = Boolean(
      optionId && (
        (body === studyDetails && studySourcesOpenOptionId === optionId)
        || (prevReferences?.open && prevOptionId === optionId)
      ),
    );
    if (optionId) body.dataset.renderedStudyOptionId = optionId;
    body.querySelector(".program-card__body-inner").insertBefore(studyInfo, sourceHost);
    const heading = body.querySelector("h3");
    if (heading) heading.textContent = stabilizeNumericRanges(option ? admissionsProgramLabel(option, { includeAward: true }).title : label("study_info"));
    const overview = body.querySelector("[data-study-overview]");
    overview.innerHTML = status === "ready" ? renderStudyOptionOverview(data, { includeSources: false })
      : status === "loading" ? loading() : failure("context");
    overview.querySelector("[data-admissions-retry]")?.addEventListener("click", retry);
    studyInfo.innerHTML = status === "ready" && option ? renderAdmissionsContext(data, {
      // Study details never repeat the requirements match; it lives in the Admission tab's key facts.
      domains: targets.admissionsStudyInfo, presentation: "simple", programOnly: !data.selected_route, includeAssessment: false,
      overviewCoverage: !data.selected_route ? studyOverviewCoverage(data) : null, includeSourceNote: false,
    }) : "";
    studyInfo.hidden = !studyInfo.innerHTML.trim();
    sourceHost.innerHTML = status === "ready" ? renderStudyOptionSources(data, { includeStudyInfo: !studyInfo.hidden }) : "";
    sourceHost.querySelector(".admissions-programs__references-body")?.append(studyInfo);
    const nextReferences = sourceHost.querySelector(".admissions-programs__references");
    if (nextReferences && optionId) {
      if (keepSourcesOpen) nextReferences.open = true;
      if (body === studyDetails) {
        nextReferences.addEventListener("toggle", () => {
          studySourcesOpenOptionId = nextReferences.open ? optionId : "";
        });
      }
    }
  }

  async function refreshContext({ revealSelection = false } = {}) {
    // A cycle filled in for one path is not the reader's choice for another path.
    if (autoCycle && context.intended_entry_cycle === autoCycle.cycle
      && (context.application_route_id !== autoCycle.route || context.study_option_id !== autoCycle.option)) context.intended_entry_cycle = "";
    if (autoCycle && context.intended_entry_cycle !== autoCycle.cycle) autoCycle = null;
    calendarState = {};
    contextAbort?.abort();
    const request = contextAbort = new AbortController();
    renderControls("loading");
    renderContextContent("loading");
    try {
      const response = await fetch(`${API_BASE}/universities/${encodeURIComponent(institutionId)}/admissions-context`, {
        method: "POST", headers: { "Content-Type": "application/json" }, signal: request.signal,
        body: JSON.stringify(admissionsRequest(loadProfileForApi(), context, institutionId)),
      });
      if (!response.ok) throw new Error(`Admissions context HTTP ${response.status}`);
      const data = await response.json();
      if (request !== contextAbort || !currentPage()) return;
      // A program with exactly one application route reads that route directly, the same as a manual choice, without saving it.
      // A post-offer funding application is not a way in, so it does not make a second choice here.
      const waysIn = (data.available_routes || []).filter(row => row.classification !== "financial_support_application");
      const onlyRoute = !context.application_route_id && data.selected_option && !data.selected_route && waysIn.length === 1
        && !Object.values(data.context_applicability || {}).includes("mismatched") ? waysIn[0] : null;
      if (onlyRoute) {
        context.application_route_id = onlyRoute.id;
        window.history.replaceState(window.history.state, "", admissionContextUrl(window.location.href, context));
        return refreshContext({ revealSelection });
      }
      // A path that publishes a single entry cycle is read for that cycle; the selection summary shows it and it can be changed.
      const onlyCycle = !context.intended_entry_cycle && data.assessment?.reason === "entry_cycle_required" ? singlePublishedCycle(data) : "";
      if (onlyCycle) {
        context.intended_entry_cycle = onlyCycle;
        autoCycle = { cycle: onlyCycle, route: context.application_route_id, option: context.study_option_id };
        window.history.replaceState(window.history.state, "", admissionContextUrl(window.location.href, context));
        return refreshContext({ revealSelection });
      }
      resolved = data;
      renderControls();
      renderContextContent("ready");
      // Keep the Overview summary synchronized with whichever readable route or program is active on the page.
      const readableResolved = hasReadableAdmissionContext(data) ? data : null;
      window.dispatchEvent(new CustomEvent("unisearch:admission-context", {
        detail: { institutionId, context: { ...context }, resolved: readableResolved },
      }));
      if (revealSelection && hasReadableAdmissionContext(data)) selectionSummary?.scrollIntoView({ block: "start" });
    } catch (error) {
      if (request.signal.aborted || request !== contextAbort || !currentPage()) return;
      // A failed request or a rendering defect both show the retry state; the cause is reported for diagnosis.
      console.error(error);
      resolved = null;
      renderControls("error");
      renderContextContent("error");
      window.dispatchEvent(new CustomEvent("unisearch:admission-context", {
        detail: { institutionId, context: { ...context }, resolved: null, failed: true },
      }));
    }
  }

  const programs = document.getElementById("detailPrograms");
  programs.classList.add("admissions-programs");
  const majorOptions = () => buildMajorFilterOptions(filterMajor, label("all_majors"), translateProgramName);
  programs.innerHTML = `<form class="admissions-programs__toolbar" id="admissionsSearchForm">
      <div class="admissions-context__field"><label for="admissionsSearch">${escapeHtml(label("search_label"))}</label>${renderSearchFieldHtml({
        tag: "span",
        size: "lg",
        wrapperClass: "program-search",
        id: "admissionsSearch",
        inputClass: "program-search__input",
        value: search,
        placeholder: t("university.programs.search_placeholder"),
        clearLabel: t("university.programs.search_clear", "Clear search"),
      })}</div>
      ${selectHtml("admissionsMajor", label("major_label"), majorOptions(), filterMajor)}
      ${selectHtml("admissionsStudyLevel", label("level_label"), [["", label("all_levels")], ...ADMISSION_LEVELS.map((value) => [value, label(`level.${value}`)])], filterLevel)}
    </form><div id="admissionsProfileSuggestions" class="admissions-programs__suggestions" hidden></div><article id="admissionsSelectedProgram" class="program-card" hidden><div data-selected-program-heading></div><div class="program-card__select-actions" data-pinned-select-action></div></article>
    <section id="admissionsStudyDetails" class="admissions-study program-card__body" role="region" aria-labelledby="admissionsStudyTitle" hidden>
      <div class="admissions-context__heading sr-only"><h3 id="admissionsStudyTitle"></h3></div>
      <div class="program-card__body-inner">
      <div id="admissionsStudyOverview" class="admissions-programs__overview" data-study-overview></div>
      <div id="admissionsStudyInfo" class="admissions-programs__study-info" data-study-info></div>
      <div id="admissionsStudySources" class="admissions-programs__source-host" data-study-sources></div>
      </div>
    </section><div id="admissionsProgramList" class="admissions-programs__list program-list" role="list"></div>
    <div class="admissions-programs__pagination"><button type="button" id="admissionsPrevious" class="ui-btn ui-btn--sm">${heroIcon("chevron-left", "ui-icon ui-icon--16")}${escapeHtml(label("previous"))}</button><span id="admissionsProgramCount" class="admissions-programs__count" aria-live="polite"></span><button type="button" id="admissionsNext" class="ui-btn ui-btn--sm">${escapeHtml(label("next"))}${heroIcon("chevron-right", "ui-icon ui-icon--16")}</button></div>`;
  const disposeMajorSelect = initCustomSelect("admissionsMajor");
  const disposeProgramSelect = initCustomSelect("admissionsStudyLevel");
  const majorSelect = programs.querySelector("#admissionsMajor");
  const levelSelect = programs.querySelector("#admissionsStudyLevel");
  let suppressFilterChange = false;
  const syncSelect = (select, value) => {
    if (!select) return;
    suppressFilterChange = true;
    select.value = value;
    select.dispatchEvent(new Event("change", { bubbles: false }));
    suppressFilterChange = false;
  };
  const studyDetails = programs.querySelector("#admissionsStudyDetails");
  const selectedProgramHost = programs.querySelector("#admissionsSelectedProgram");
  const pinnedSelectAction = selectedProgramHost.querySelector("[data-pinned-select-action]");
  const list = programs.querySelector("#admissionsProgramList");
  const previous = programs.querySelector("#admissionsPrevious");
  const next = programs.querySelector("#admissionsNext");

  function renderProfileSuggestions() {
    const host = programs.querySelector("#admissionsProfileSuggestions");
    host.innerHTML = search || filterLevel || filterMajor
      ? `<button type="button" class="ui-btn ui-btn--sm ui-btn--ghost" data-show-all-programs>${escapeHtml(t("university.programs.entry.show_all"))}</button>`
      : "";
    host.hidden = !host.innerHTML;
    host.querySelector("[data-show-all-programs]")?.addEventListener("click", () => {
      clearSearchDebounce();
      search = "";
      filterMajor = "";
      filterLevel = "";
      majorFromProfile = false;
      levelFromProfile = false;
      saveProgramFilters(institutionId, { major: "", level: "" });
      programs.querySelector("#admissionsSearch").value = "";
      searchControls.sync();
      syncSelect(majorSelect, "");
      syncSelect(levelSelect, "");
      page = 1;
      openProgramIds.clear();
      previews.forEach(entry => { entry.abort?.abort(); entry.body.remove(); });
      previews.clear();
      void refreshPrograms();
    });
  }

  function programToggle(option) {
    const { title, officialTitle, courseCode } = admissionsProgramLabel(option, { includeAward: true });
    const original = getCurrentLanguage() !== "eng" && title !== officialTitle ? officialTitle : "";
    const titleLower = title.toLowerCase();
    const officialLower = officialTitle.toLowerCase();
    const visibleAwards = (option.awards || []).filter(award => {
      const awardLower = award.toLowerCase();
      return awardLower !== officialLower && awardLower !== titleLower && !titleLower.includes(`(${awardLower})`);
    });
    const levelLabels = option.levels.map(value => label(`level.${value}`));
    const displayTitle = option.levels.length === 1 && title.startsWith(`${levelLabels[0]}: `)
      ? title.slice(levelLabels[0].length + 2)
      : title;
    const summary = courseCode ? tFormat("university.admissions.reading.mit_course_code", { code: courseCode }) : "";
    const restriction = programRestriction(option);
    return `<button type="button" class="admissions-programs__option program-card__toggle" data-study-option="${escapeHtmlAttr(option.id)}" aria-expanded="false" aria-controls="admissionsStudyDetails">
      <span class="program-card__text"><span class="program-card__kicker">${escapeHtml([...levelLabels, ...visibleAwards].join(" · "))}</span><span class="admissions-programs__option-title program-card__title">${escapeHtml(displayTitle)}</span>${original ? `<span class="admissions-programs__original" lang="en">${escapeHtml(original)}</span>` : ""}${summary ? `<span class="program-card__summary">${escapeHtml(summary)}</span>` : ""}${restriction ? `<span class="admissions-programs__restriction">${escapeHtml(t(`university.programs.entry.${restriction}`))}</span>` : ""}</span>
      <span class="program-card__chevron" aria-hidden="true">${heroIcon("chevron-down", "ui-icon ui-icon--16")}</span></button>`;
  }

  function programSelectAction(option) {
    const title = stabilizeNumericRanges(admissionsProgramLabel(option, { includeAward: true }).title);
    const selected = option.id === context.study_option_id;
    const buttonText = label(selected ? "open_admission" : "select_program");
    const ariaLabel = title ? `${buttonText}: ${title}` : buttonText;
    const button = `<button type="button" class="ui-btn ui-btn--sm program-card__admission-action${selected ? " is-selected-program" : ""}" data-select-study-option="${escapeHtmlAttr(option.id)}" aria-label="${escapeHtmlAttr(ariaLabel)}">${escapeHtml(buttonText)}${selected ? heroIcon("chevron-right", "ui-icon ui-icon--16") : ""}</button>`;
    if (!selected) return button;
    return `${button}<span class="ui-badge ui-badge--accent program-card__selection-state" data-selected-study-option="${escapeHtmlAttr(option.id)}" role="status">${heroIcon("check", "ui-icon ui-icon--14")}${escapeHtml(label("selected_for_admission"))}</span>`;
  }

  function animateStudyHeight(body, optionId, from, to, close = false) {
    body.getAnimations().forEach(animation => animation.cancel());
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches || from === to) {
      if (close) body.hidden = true;
      return;
    }
    const duration = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--motion-medium")) || 240;
    const animation = body.animate([{ height: `${from}px`, opacity: close ? 1 : 0 }, { height: `${to}px`, opacity: close ? 0 : 1 }], {
      duration, easing: "ease-in-out",
    });
    animation.onfinish = () => {
      if (close && !openProgramIds.has(optionId)) body.hidden = true;
    };
  }

  function findProgramCard(id) {
    return [...programs.querySelectorAll("[data-study-option]")]
      .find(button => button.dataset.studyOption === id)?.closest(".program-card") || null;
  }

  function ensurePreview(option) {
    let entry = previews.get(option.id);
    if (entry) return entry;
    const body = document.createElement("section");
    body.id = `admissionsPreview${++previewSerial}`;
    body.className = "admissions-study program-card__body";
    body.setAttribute("role", "region");
    body.setAttribute("aria-label", admissionsProgramLabel(option).title);
    body.hidden = true;
    body.innerHTML = `<div class="program-card__body-inner"><div class="admissions-programs__overview" data-study-overview></div>
      <div class="admissions-programs__study-info" data-study-info></div>
      <div class="admissions-programs__source-host" data-study-sources></div></div>`;
    entry = { body, abort: null, data: null };
    previews.set(option.id, entry);
    renderStudyDetails(body, null, "loading");
    return entry;
  }

  function renderProgramSelection(status = root.dataset.state) {
    const option = resolved?.selected_option || items.find(row => row.id === context.study_option_id);
    const selectedButton = [...list.querySelectorAll("[data-study-option]")].find(button => button.dataset.studyOption === context.study_option_id);
    selectedProgramHost.hidden = !context.study_option_id || Boolean(selectedButton);
    const heading = selectedProgramHost.querySelector("[data-selected-program-heading]");
    if (selectedProgramHost.hidden) {
      heading.replaceChildren();
      pinnedSelectAction.replaceChildren();
    } else {
      if (heading.querySelector("[data-study-option]")?.dataset.studyOption !== option?.id) heading.innerHTML = option ? programToggle(option) : "";
      pinnedSelectAction.innerHTML = option ? programSelectAction(option) : "";
    }
    const selectedCard = findProgramCard(context.study_option_id);
    if (selectedCard) {
      const selectedParentList = selectedCard.parentElement;
      if (selectedParentList?.classList.contains("program-list") && selectedParentList.firstElementChild !== selectedCard) {
        selectedParentList.prepend(selectedCard);
      }
      const selectedIndex = items.findIndex(row => row.id === context.study_option_id);
      if (selectedIndex > 0) items.unshift(items.splice(selectedIndex, 1)[0]);
      selectedCard.querySelector(".program-card__select-actions").before(studyDetails);
      const restrictionDisclosure = selectedButton?.closest(".admissions-programs__restricted");
      if (restrictionDisclosure) restrictionDisclosure.open = true;
    } else selectedProgramHost.insertBefore(studyDetails, pinnedSelectAction);
    const selectedOpen = Boolean(selectedCard && openProgramIds.has(context.study_option_id));
    if (selectedOpen) studyDetails.hidden = false;
    else if (!studyDetails.getAnimations().length) studyDetails.hidden = true;
    studyDetails.inert = !selectedOpen;
    studyDetails.setAttribute("aria-hidden", String(!selectedOpen));
    for (const [id, entry] of previews) {
      if (id === context.study_option_id) {
        entry.abort?.abort();
        entry.body.remove();
        previews.delete(id);
        continue;
      }
      const card = findProgramCard(id);
      if (!card) continue;
      card.querySelector(".program-card__select-actions").before(entry.body);
      const open = openProgramIds.has(id);
      if (open) entry.body.hidden = false;
      else if (!entry.body.getAnimations().length) entry.body.hidden = true;
      entry.body.inert = !open;
      entry.body.setAttribute("aria-hidden", String(!open));
    }
    programs.querySelectorAll("[data-study-option]").forEach(button => {
      const id = button.dataset.studyOption;
      const open = openProgramIds.has(id);
      button.setAttribute("aria-expanded", String(open));
      if (!open) button.removeAttribute("aria-controls");
      else button.setAttribute("aria-controls", id === context.study_option_id ? studyDetails.id : previews.get(id)?.body.id || "");
      const card = button.closest(".program-card");
      card.classList.toggle("is-open", open);
      const action = card.querySelector(".program-card__select-actions");
      if (action && Boolean(action.querySelector("[data-selected-study-option]")) !== (id === context.study_option_id)) {
        const cardOption = items.find(row => row.id === id) || option;
        if (cardOption) action.innerHTML = programSelectAction(cardOption);
      }
    });
    selectedProgramHost.classList.toggle("is-open", selectedOpen && selectedCard === selectedProgramHost);
    if (status === "loading") studyDetails.setAttribute("aria-busy", "true");
    else studyDetails.removeAttribute("aria-busy");
  }

  function selectStudyOption(option, { expand = true } = {}) {
    const previousId = context.study_option_id;
    const previousOption = resolved?.selected_option || items.find(row => row.id === previousId);
    const keepPreviousOpen = previousId && previousId !== option.id && openProgramIds.has(previousId)
      && items.some(row => row.id === previousId) && previousOption;
    const previousPreview = keepPreviousOpen ? ensurePreview(previousOption) : null;
    if (previousId && previousId !== option.id && !keepPreviousOpen) openProgramIds.delete(previousId);
    const selectedPreview = previews.get(option.id);
    selectedPreview?.abort?.abort();
    selectedPreview?.body.remove();
    previews.delete(option.id);
    studyDetails.getAnimations().forEach(animation => animation.cancel());
    context.study_option_id = option.id;
    if (expand) openProgramIds.add(option.id);
    else openProgramIds.delete(option.id);
    // A shared path the program is also applied through stays chosen (NU's one undergraduate application); any other path is
    // chosen again for the program.
    // The default first-year path was never the reader's choice, so a program's own path is chosen again.
    if (defaultRouteId && context.application_route_id === defaultRouteId) context.application_route_id = "";
    defaultRouteId = "";
    // A grant application is read only on request and is not a way in: choosing a program returns to the regular path.
    if (sharedRoutes.some(route => route.id === context.application_route_id && route.classification === "financial_support_application")) context.application_route_id = "";
    fundingReturnRouteId = "";
    if (!option.route_ids?.includes(context.application_route_id)) context.application_route_id = "";
    contextDirty = false;
    advancedOpen = false;
    root.querySelector("#admissionsAdvanced").open = false;
    saveStatus = "";
    if (option.levels.length === 1) {
      context.study_level = option.levels[0];
    } else context.study_level = filterLevel;
    resolved = { selected_option: option, available_routes: [], context_applicability: {} };
    setUrl();
    void refreshContext();
    if (previousPreview) void previewStudyOption(previousOption, previousPreview);
  }

  const onProgramClick = event => {
    const selectButton = event.target.closest("[data-select-study-option]");
    if (selectButton) {
      const targetId = selectButton.dataset.selectStudyOption;
      const option = items.find(row => row.id === targetId)
        || (resolved?.selected_option?.id === targetId ? resolved.selected_option : null);
      if (!option) return;
      const changedOption = option.id !== context.study_option_id;
      if (changedOption) selectStudyOption(option, { expand: openProgramIds.has(option.id) });
      openTab("tab-admission", { replace: changedOption });
      (selectionSummary && !selectionSummary.hidden ? selectionSummary : root).scrollIntoView({ block: "start" });
      return;
    }
    const button = event.target.closest("[data-study-option]");
    if (!button) return;
    const option = items.find(row => row.id === button.dataset.studyOption) || resolved?.selected_option;
    if (!option) return;
    const id = option.id;
    const existing = id === context.study_option_id ? studyDetails : previews.get(id)?.body;
    if (openProgramIds.has(id)) {
      openProgramIds.delete(id);
      const preview = previews.get(id);
      preview?.abort?.abort();
      if (preview) preview.abort = null;
      button.setAttribute("aria-expanded", "false");
      button.removeAttribute("aria-controls");
      button.closest(".program-card").classList.remove("is-open");
      existing.inert = true;
      existing.setAttribute("aria-hidden", "true");
      animateStudyHeight(existing, id, existing.getBoundingClientRect().height, 0, true);
      return;
    }
    openProgramIds.add(id);
    const preview = id === context.study_option_id ? null : ensurePreview(option);
    const body = preview?.body || studyDetails;
    const wasHidden = body.hidden;
    if (!preview) renderStudyDetails(body, resolved, root.dataset.state);
    else if (!preview.data && !preview.abort) {
      renderStudyDetails(body, null, "loading");
      void previewStudyOption(option, preview);
    }
    renderProgramSelection(id === context.study_option_id ? root.dataset.state : "ready");
    animateStudyHeight(body, id, wasHidden ? 0 : body.getBoundingClientRect().height, body.scrollHeight);
  };

  async function previewStudyOption(option, entry) {
    entry.abort?.abort();
    const request = entry.abort = new AbortController();
    entry.body.setAttribute("aria-busy", "true");
    try {
      const previewContext = { ...context, study_option_id: option.id, application_route_id: "", study_level: option.levels.length === 1 ? option.levels[0] : "", intended_entry_cycle: "", fee_status_context: "unknown" };
      const response = await fetch(`${API_BASE}/universities/${encodeURIComponent(institutionId)}/admissions-context`, {
        method: "POST", headers: { "Content-Type": "application/json" }, signal: request.signal,
        body: JSON.stringify(admissionsRequest({}, previewContext, institutionId)),
      });
      if (!response.ok) throw new Error(`Study preview HTTP ${response.status}`);
      const data = await response.json();
      if (request !== entry.abort || previews.get(option.id) !== entry || !openProgramIds.has(option.id) || !currentPage()) return;
      const height = entry.body.getBoundingClientRect().height;
      entry.data = data;
      entry.abort = null;
      renderStudyDetails(entry.body, data, "ready");
      entry.body.removeAttribute("aria-busy");
      animateStudyHeight(entry.body, option.id, height, entry.body.scrollHeight);
    } catch (error) {
      if (request.signal.aborted || request !== entry.abort || previews.get(option.id) !== entry || !openProgramIds.has(option.id) || !currentPage()) return;
      console.warn(`Failed to preview study option "${option.id}":`, error);
      entry.abort = null;
      renderStudyDetails(entry.body, null, "error", () => void previewStudyOption(option, entry));
      entry.body.removeAttribute("aria-busy");
    }
  }
  programs.addEventListener("click", onProgramClick);

  async function refreshPrograms() {
    catalogAbort?.abort();
    const request = catalogAbort = new AbortController();
    studyDetails.getAnimations().forEach(animation => animation.cancel());
    previews.forEach(entry => entry.body.getAnimations().forEach(animation => animation.cancel()));
    selectedProgramHost.insertBefore(studyDetails, pinnedSelectAction);
    selectedProgramHost.hidden = !context.study_option_id;
    list.innerHTML = loading();
    list.setAttribute("aria-busy", "true");
    previous.disabled = next.disabled = true;
    try {
      let data = null;
      const staticPayload = await loadStaticStudyOptions(institutionId, { signal: request.signal }).catch((err) => {
        if (err?.name === "AbortError") throw err;
        return null;
      });
      if (staticPayload) {
        data = queryStaticStudyOptions(staticPayload, {
          search,
          major: filterMajor,
          study_level: filterLevel,
          page,
          limit,
          translateTitle: translateProgramName,
        });
      } else {
        const query = new URLSearchParams({ search, page, limit, lang: searchLanguage });
        if (filterMajor) query.set("major", filterMajor);
        if (filterLevel) query.set("study_level", filterLevel);
        const response = await fetch(`${API_BASE}/universities/${encodeURIComponent(institutionId)}/study-options?${query}`, { signal: request.signal });
        if (!response.ok) throw new Error(`Study options HTTP ${response.status}`);
        data = await response.json();
      }
      if (request !== catalogAbort || !currentPage()) return;
      items = data.items;
      total = data.total;
      const entryIds = () => [...sharedRoutes, ...preparationEntries].map(row => row.id).join(",");
      const previousSharedIds = entryIds();
      sharedRoutes = data.shared_routes || [];
      preparationEntries = data.preparation_entries || [];
      if (applyDefaultRoute()) void refreshContext();
      // The tab prompts offer the subject-matched programs, so they are drawn again once that list arrives.
      else if (!resolved?.selected_option && (previousSharedIds !== entryIds() || (filterMajor && !search && !sharedRoutes.length))) {
        renderControls(root.dataset.state);
        if (root.dataset.state === "ready") renderContextContent("ready");
      }
      const selectedIndex = items.findIndex(option => option.id === context.study_option_id);
      if (selectedIndex > 0) items.unshift(items.splice(selectedIndex, 1)[0]);
      for (const [id, entry] of previews) {
        if (items.some(option => option.id === id)) continue;
        entry.abort?.abort();
        previews.delete(id);
        openProgramIds.delete(id);
      }
      const optionHtml = option => `<article class="program-card" role="listitem">${programToggle(option)}<div class="program-card__select-actions">${programSelectAction(option)}</div></article>`;
      const restricted = items.filter(option => programRestriction(option));
      const standard = items.filter(option => !programRestriction(option));
      list.innerHTML = items.length ? `${standard.map(optionHtml).join("")}${restricted.length ? `<div role="listitem"><details class="admissions-programs__restricted motion-disclosure"><summary>${escapeHtml(t("university.programs.entry.restricted_options"))} (${restricted.length})${heroIcon("chevron-down", "admissions-disclosure-icon")}</summary><div class="program-list" role="list">${restricted.map(optionHtml).join("")}</div></details></div>` : ""}` : empty(label("no_options"));
      renderProfileSuggestions();
      renderProgramSelection();
      programs.querySelector("#admissionsProgramCount").textContent = tFormat("university.admissions.catalog.results", { from: total ? (page - 1) * limit + 1 : 0, to: Math.min(page * limit, total), total });
      previous.disabled = page === 1;
      next.disabled = page * limit >= total;
    } catch (error) {
      if (request.signal.aborted || request !== catalogAbort || !currentPage()) return;
      console.warn(`Failed to load study options for "${institutionId}":`, error);
      list.innerHTML = failure("programs");
      list.querySelector("button").onclick = refreshPrograms;
      programs.querySelector("#admissionsProgramCount").textContent = "";
    } finally {
      if (request === catalogAbort && currentPage()) list.removeAttribute("aria-busy");
    }
  }
  let searchDebounceTimer = null;
  const clearSearchDebounce = () => {
    if (searchDebounceTimer !== null) {
      clearTimeout(searchDebounceTimer);
      searchDebounceTimer = null;
    }
  };
  programs.querySelector("#admissionsSearchForm").onsubmit = (event) => {
    event.preventDefault();
    clearSearchDebounce();
    const nextSearch = programs.querySelector("#admissionsSearch").value.trim();
    if (nextSearch !== search) searchLanguage = getCurrentLanguage();
    search = nextSearch;
    const nextMajor = normalizeProgramFilterMajor(majorSelect.value);
    const nextLevel = normalizeProgramFilterLevel(levelSelect.value);
    const savedPatch = {};
    if (nextMajor !== filterMajor) {
      filterMajor = nextMajor;
      majorFromProfile = false;
      savedPatch.major = filterMajor;
    }
    if (nextLevel !== filterLevel) {
      filterLevel = nextLevel;
      levelFromProfile = false;
      savedPatch.level = filterLevel;
    }
    if (Object.keys(savedPatch).length) saveProgramFilters(institutionId, savedPatch);
    page = 1;
    openProgramIds.clear();
    previews.forEach(entry => { entry.abort?.abort(); entry.body.remove(); });
    previews.clear();
    void refreshPrograms();
  };
  const submitOnFilterChange = () => {
    if (!suppressFilterChange) programs.querySelector("#admissionsSearchForm").requestSubmit();
  };
  majorSelect.addEventListener("change", submitOnFilterChange);
  levelSelect.addEventListener("change", submitOnFilterChange);
  const searchInput = programs.querySelector("#admissionsSearch");
  const searchControls = bindSearchFieldControls({
    input: searchInput,
    clearBtn: programs.querySelector("#admissionsSearchForm .ui-search__clear"),
    onClear: () => {
      clearSearchDebounce();
      programs.querySelector("#admissionsSearchForm").requestSubmit();
    },
  });
  searchInput.addEventListener("input", () => {
    clearSearchDebounce();
    searchDebounceTimer = setTimeout(() => {
      searchDebounceTimer = null;
      if (currentPage() && searchInput.value.trim() !== search) {
        programs.querySelector("#admissionsSearchForm").requestSubmit();
      }
    }, 250);
  });
  // Results follow typing; Enter only skips the debounce and never relies on implicit form submission.
  searchInput.addEventListener("keydown", event => {
    if (event.key !== "Enter" || isImeComposingEnter(event)) return;
    event.preventDefault();
    programs.querySelector("#admissionsSearchForm").requestSubmit();
  });
  searchInput.addEventListener("search", event => {
    searchControls.sync();
    if (!event.target.value) programs.querySelector("#admissionsSearchForm").requestSubmit();
  });
  previous.onclick = () => { page -= 1; void refreshPrograms(); };
  next.onclick = () => { page += 1; void refreshPrograms(); };
  const onProfile = () => {
    previews.forEach(entry => { entry.abort?.abort(); entry.body.remove(); });
    previews.clear();
    studyDetails.getAnimations().forEach(animation => animation.cancel());
    context = readAdmissionContext(new URL(window.location.href), loadProfileForApi(), institutionId);
    applyDefaultRoute();
    contextDirty = false;
    saveStatus = "";
    openProgramIds.clear();
    if (context.study_option_id) openProgramIds.add(context.study_option_id);
    void refreshContext();
  };
  const onProfileUpdated = () => {
    const hints = programProfileSuggestions(loadProfileForApi());
    let filtersChanged = false;
    if (majorFromProfile && hints.major !== filterMajor) {
      filterMajor = hints.major;
      majorSelect.innerHTML = majorOptions()
        .map(([value, text]) => `<option value="${escapeHtmlAttr(value)}" ${value === filterMajor ? "selected" : ""}>${escapeHtml(text)}</option>`)
        .join("");
      syncSelect(majorSelect, filterMajor);
      filtersChanged = true;
    }
    if (levelFromProfile && hints.level !== filterLevel) {
      filterLevel = hints.level;
      syncSelect(levelSelect, filterLevel);
      filtersChanged = true;
    }
    if (filtersChanged) {
      page = 1;
      void refreshPrograms();
    }
    onProfile();
  };
  const onPopState = () => {
    const tab = window.location.hash.match(/^#(tab-(?:general|programs|admission|deadlines|finance))$/)?.[1];
    if (tab) document.querySelector(`[data-tab="${tab}"]`)?.click();
    onProfile();
  };
  window.addEventListener("profileUpdated", onProfileUpdated);
  window.addEventListener("popstate", onPopState);
  const initialLoad = async () => {
    if (context.study_option_id || context.application_route_id) {
      await Promise.all([refreshPrograms(), refreshContext()]);
      return;
    }
    // Load study options first so a default shared first-year route is applied before the single initial context POST.
    await refreshPrograms();
    if (!currentPage() || contextAbort) return;
    await refreshContext();
  };
  void initialLoad().catch((error) => console.error(error));
  const dispose = () => {
    clearSearchDebounce();
    browsingByInstitution.set(institutionId, {
      search,
      language: searchLanguage,
      major: filterMajor,
      level: filterLevel,
      majorFromProfile,
      levelFromProfile,
      page,
      studySourcesOpenOptionId,
    });
    disposed = true;
    contextAbort?.abort();
    catalogAbort?.abort();
    previews.forEach(entry => entry.abort?.abort());
    contextSelectDisposers.forEach((dispose) => dispose());
    disposeMajorSelect();
    disposeProgramSelect();
    programs.removeEventListener("click", onProgramClick);
    window.removeEventListener("profileUpdated", onProfileUpdated);
    window.removeEventListener("popstate", onPopState);
  };
  return { dispose };
}
