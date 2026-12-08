import { stabilizeNumericRanges } from "../../utils.js";
import { html, joinHtml, raw } from "../../utils/html.js";
import { t, tFormat } from "../../i18n.js";
import { heroIcon } from "../../icons.js";
import { safeUrl } from "../shared/urls.js";
import { admissionsCycleLabel, admissionsProgramLabel, admissionsRouteName } from "./admissions-labels.js";
import { glossaryTerms, renderTermHelp, renderTermList, renderTermsFor, routeWording } from "./admissions-glossary.js";
import { admissionContextFields, admissionContextIsSaved, hasReadableAdmissionContext } from "./admissions-context.js";

const FEE_STATUS_OPTIONS = [
  "unknown",
  "self_reported_home_domestic",
  "self_reported_international_overseas",
  "other",
];

/**
 * @param {string} key
 * @returns {string}
 */
export function admissionsLabel(key) {
  return t(`university.admissions.catalog.${key}`);
}

/**
 * @param {object} route
 * @returns {string}
 */
function simpleRouteName(route) {
  return admissionsRouteName(route, { presentation: "simple" });
}

/**
 * @param {Array<[string, string]>} values
 * @param {string} selected
 * @returns {object}
 */
export function renderSelectOptionsHtml(values, selected) {
  return joinHtml(
    values.map(([value, text]) => html`<option value="${value}" ${value === selected ? raw("selected") : ""}>${text}</option>`),
  );
}

/**
 * @param {{ id: string, caption: string, values: Array<[string, string]>, selected: string, disabled?: boolean, help?: unknown }} options
 * @returns {object}
 */
export function renderSelectFieldHtml({ id, caption, values, selected, disabled = false, help = "" }) {
  return html`<label class="admissions-context__field" for="${id}"><span>${caption}${help ? raw(help) : ""}</span>
    <select id="${id}" class="ui-select ui-select--lg" data-flags="off" aria-label="${caption}" ${disabled ? raw("disabled") : ""}>
      ${renderSelectOptionsHtml(values, selected)}
    </select></label>`;
}

/**
 * @param {string} message
 * @returns {object}
 */
export function renderAdmissionsEmptyHtml(message) {
  return html`<p class="admissions-state">${message}</p>`;
}

/**
 * A choice the reader must make: the explanation on its own line, its actions in one row beneath it.
 * @param {string} message
 * @param {unknown} actions
 * @returns {object}
 */
export function renderAdmissionsPromptHtml(message, actions) {
  return html`<div class="admissions-state admissions-state--prompt"><p>${message}</p><div class="admissions-state__actions">${actions}</div></div>`;
}

/**
 * @returns {object}
 */
export function renderAdmissionsLoadingHtml() {
  return html`<div class="admissions-state" role="status"><span class="ui-spinner ui-spinner--lg" aria-hidden="true"></span><span>${admissionsLabel("loading")}</span></div>`;
}

/**
 * @param {string} retryKey
 * @returns {object}
 */
export function renderAdmissionsFailureHtml(retryKey) {
  return html`<div class="admissions-state" role="alert"><p>${admissionsLabel("load_error")}</p><button type="button" class="ui-btn ui-btn--lg" data-admissions-retry="${retryKey}">${admissionsLabel("retry")}</button></div>`;
}

/**
 * A post-offer funding application is not a way in, so tab prompts list only the ways to apply.
 * @param {Array<object>} sharedRoutes
 * @returns {object}
 */
export function renderSharedRouteButtonsHtml(sharedRoutes) {
  return joinHtml(
    sharedRoutes
      .filter((item) => item.classification !== "financial_support_application")
      .map((item) => html`<button type="button" class="ui-btn ui-btn--lg" data-prompt-shared-route="${item.id}">${simpleRouteName(item)}</button>`),
  );
}

/**
 * Without a shared path a program must be chosen (Imperial). Programs matching the active subject filter
 * are offered as one-click choices; the profile never chooses one by itself.
 * @param {Array<object>} items
 * @param {{ filterMajor?: string, search?: string }} options
 * @returns {object}
 */
export function renderProfileProgramButtonsHtml(items, { filterMajor = "", search = "" } = {}) {
  if (!filterMajor || search) return raw("");
  return joinHtml(items.slice(0, 3).map((item) => {
    const chipTitle = stabilizeNumericRanges(admissionsProgramLabel(item, { includeAward: true }).title);
    const levelText = item.levels?.length === 1 ? admissionsLabel(`level.${item.levels[0]}`) : "";
    const buttonText = levelText && !chipTitle.startsWith(levelText) ? `${levelText} · ${chipTitle}` : chipTitle;
    return html`<button type="button" class="ui-btn ui-btn--lg" data-prompt-program="${item.id}">${buttonText}</button>`;
  }));
}

/**
 * Renders the top selection summary bar ("You are viewing ...") for the active option/route.
 * @param {{ option: object|null|undefined, route: object|null|undefined, resolved: object|null, context: object, status?: string, editorHidden?: boolean }} params
 * @returns {object}
 */
export function renderSelectionSummaryHtml({ option, route, resolved, context, status = "ready", editorHidden = false }) {
  // A route read for one of its levels names that level, so the applicant category would only repeat it.
  const levelName = route ? admissionsRouteName(route, { presentation: "simple", level: context.study_level }) : "";
  const namesLevel = Boolean(route && levelName !== simpleRouteName(route));
  const programTitle = option ? admissionsProgramLabel(option, { includeAward: true }).title : levelName;
  const scope = [...new Set([
    ...(option?.catalog_classification === "ucas_course_choice" ? [] : (option?.awards || []).filter((award) => award !== programTitle)),
    // While the program's paths load, no path state is stated yet: an empty list is not yet "needs clarification".
    option
      ? route ? levelName : status !== "ready" ? "" : resolved?.available_routes?.length ? admissionsLabel("route_not_selected") : t("university.admissions.reading.no_route_short")
      : "",
    // A shared path is named for its applicants already ("First year after school", "Transfer").
    route?.applicant_route && option && !namesLevel ? admissionsLabel(`applicant.${route.applicant_route}`) : "",
    admissionsCycleLabel(context.intended_entry_cycle),
    context.fee_status_context && context.fee_status_context !== "unknown" ? admissionsLabel(`fee.${context.fee_status_context}`) : "",
  ].filter(Boolean))];
  const buttonText = t(route ? "university.admissions.reading.update_selection" : "university.admissions.entry.how_to_apply");
  return html`<div class="admissions-selection__text"><div class="admissions-selection__primary"><span>${admissionsLabel("reference_scope")}</span><strong>${programTitle}</strong></div>${scope.length ? html`<span>${joinHtml(scope, " · ")}</span>` : ""}</div>
      <div class="admissions-selection__actions"><button type="button" class="ui-btn ui-btn--sm ui-btn--subtle" data-admissions-open-tab="tab-admission" aria-controls="admissionsSelectionEditor" aria-expanded="${String(!editorHidden && !route)}">${buttonText}</button></div>`;
}

function routeHelpText(item, selected = false) {
  return t(`university.admissions.entry.route_help.${item.id.replaceAll(":", ".")}`)
    || t(`university.admissions.entry.route_class_help.${item.classification}`)
    || (item.entry && item.entry !== "external" ? t(`university.admissions.catalog.route_entry.${item.entry}`) : "")
    || (selected ? "" : t("university.admissions.entry.route_help_generic"));
}

function buildSavedContextDetails({ savedChoice, isSaved, option, items, routes }) {
  if (!savedChoice || isSaved) return "";
  const savedOption = savedChoice.studyOptionId === option?.id
    ? option
    : items.find((item) => item.id === savedChoice.studyOptionId);
  const savedRoute = routes.find((item) => item.id === savedChoice.applicationRouteId);
  return [
    savedOption ? admissionsProgramLabel(savedOption, { includeAward: true }).title : "",
    savedRoute ? simpleRouteName(savedRoute) : "",
    admissionsCycleLabel(savedChoice.intendedEntryCycle),
    savedChoice.feeStatusContext && savedChoice.feeStatusContext !== "unknown" ? admissionsLabel(`fee.${savedChoice.feeStatusContext}`) : "",
  ].filter(Boolean).join(" · ");
}

function renderRouteOptionButtonHtml(item, { attrName, labelText, active, disabled, termsHtml }) {
  return html`<div class="admissions-route-option"><div class="admissions-context__actions"><button type="button" ${raw(attrName)}="${item.id}" aria-pressed="${String(active)}" class="ui-btn ui-btn--lg${active ? " is-active" : ""}" ${disabled ? raw("disabled") : ""}>${labelText}</button></div><p class="admissions-context__note">${routeHelpText(item)}</p>${raw(termsHtml)}</div>`;
}

function renderSharedEntriesBlockHtml({ option, sharedEntries, preparationEntries, context, loading }) {
  if (!sharedEntries.length) return raw("");
  // Shared paths are read for the first year; a preparatory year offered as its own entry is not repeated
  // under the regular path's name or terms, so it never reads as a second Foundation path.
  const separatePreparation = !option && preparationEntries.length > 0;
  const sharedName = (item) => (separatePreparation
    ? admissionsRouteName(item, { presentation: "simple", level: "undergraduate" })
    : simpleRouteName(item));
  const sharedTerms = (item) => renderTermList(
    glossaryTerms(routeWording(item)).filter((term) => !(separatePreparation && term === "foundation")),
  );
  const sharedOptions = sharedEntries.map((item) => renderRouteOptionButtonHtml(item, {
    attrName: "data-shared-route",
    labelText: sharedName(item),
    active: item.id === context.application_route_id,
    disabled: loading,
    termsHtml: sharedTerms(item),
  }));
  const preparationOptions = option ? [] : preparationEntries.map((item) => html`<div class="admissions-route-option"><div class="admissions-context__actions"><button type="button" class="ui-btn ui-btn--lg" data-preparation-entry="${item.id}" ${loading ? raw("disabled") : ""}>${admissionsProgramLabel(item).title}</button></div><p class="admissions-context__note">${t("university.admissions.entry.preparation_help")}</p></div>`);
  return html`<div class="admissions-entry" data-shared-admission><p>${t(`university.admissions.entry.${option ? "shared_path_alternative" : "institution_wide"}`)}</p>${sharedOptions.toSpliced(1, 0, ...preparationOptions)}</div>`;
}

function renderProgramRoutesBlockHtml({ option, route, routes, context, loading }) {
  if (!option || route || routes.length <= 1) return raw("");
  // Published routes lack a shared marker for these four CS-specific situations.
  const specialRoutes = option.id === "stanford-option-cs-ms" || option.id === "stanford-option-cs-phd"
    ? routes.filter((item) => item.id.startsWith("engineering-doerr-evidence:cs-"))
    : [];
  const renderOption = (item) => renderRouteOptionButtonHtml(item, {
    attrName: "data-read-route",
    labelText: admissionsRouteName(item, { presentation: "simple", level: context.study_level }),
    active: item.id === context.application_route_id,
    disabled: loading,
    termsHtml: renderTermList(
      glossaryTerms(routeWording(item)).filter((term) => !(context.study_level === "undergraduate" && term === "foundation")),
    ),
  });
  const regularRoutes = routes.filter((item) => !specialRoutes.includes(item));
  const specialDisclosure = specialRoutes.length
    ? html`<details class="admissions-special-routes"><summary>${tFormat("university.admissions.reading.special_routes", { count: specialRoutes.length })}${raw(heroIcon("chevron-down", "admissions-disclosure-icon"))}</summary><div class="admissions-entry">${specialRoutes.map(renderOption)}</div></details>`
    : "";
  return html`<div class="admissions-entry" data-route-options><p>${t("university.admissions.entry.route_situations")}</p>${regularRoutes.map(renderOption)}${specialDisclosure}</div>`;
}

function renderAdvancedFiltersHtml({ fields, advancedOpen, context, cycles }) {
  const showAdvanced = fields.cycle || fields.fee;
  const summaryKey = fields.cycle && fields.fee
    ? "reference_filters"
    : fields.fee ? "reference_filters_fee" : "reference_filters_cycle";
  const cycleControl = fields.cycle
    ? html`<label class="admissions-context__field" for="admissionsCycle"><span>${admissionsLabel("cycle_label")}</span><input id="admissionsCycle" class="ui-input ui-input--lg" type="text" maxlength="40" list="admissionsCycleOptions" aria-describedby="admissionsCycleHelp admissionsCycleNotice" value="${context.intended_entry_cycle}" placeholder="${admissionsLabel("cycle_example")}"></label>`
    : html`<input id="admissionsCycle" type="hidden" value="${context.intended_entry_cycle}">`;
  const feeControl = fields.fee
    ? renderSelectFieldHtml({
      id: "admissionsFee",
      caption: admissionsLabel("fee_label"),
      values: FEE_STATUS_OPTIONS.map((value) => [value, admissionsLabel(`fee.${value}`)]),
      selected: context.fee_status_context,
      help: renderTermHelp("fee_status"),
    })
    : html`<input id="admissionsFee" type="hidden" value="${context.fee_status_context || "unknown"}">`;

  return html`<details id="admissionsAdvanced" class="admissions-context__advanced" data-admissions-advanced ${advancedOpen && showAdvanced ? raw("open") : ""} ${showAdvanced ? "" : raw("hidden")}><summary>${admissionsLabel(summaryKey)}${raw(heroIcon("chevron-down", "admissions-disclosure-icon"))}</summary>
        <div class="admissions-context__fields">
        ${cycleControl}
        <datalist id="admissionsCycleOptions">${cycles.map((value) => html`<option value="${value}"></option>`)}</datalist>
        ${feeControl}
        </div><p class="admissions-context__note">${admissionsLabel("advanced_note")}</p><p class="admissions-context__note" id="admissionsCycleHelp" ${fields.cycle ? "" : raw("hidden")}>${t("university.admissions.reading.cycle_help")}</p><p class="admissions-context__note" id="admissionsCycleNotice" role="status" hidden>${t("university.admissions.reading.cycle_invalid")}</p></details>`;
}

function renderControlsStatusHtml({ status, incompatible, readable, option, sharedEntries, noRoute, programSource }) {
  if (status === "error") return renderAdmissionsFailureHtml("context");
  if (status !== "ready") return "";
  if (incompatible) return renderAdmissionsEmptyHtml(admissionsLabel("incompatible_context"));
  if (readable) return "";
  if (!option) return sharedEntries.length ? "" : renderAdmissionsEmptyHtml(admissionsLabel("choose_program_hint"));
  if (noRoute) {
    const sourceLink = programSource
      ? html`<a href="${safeUrl(programSource.url)}" target="_blank" rel="noopener noreferrer">${admissionsLabel("official_course_page")}</a>`
      : "";
    return html`<p data-no-application-route>${t("university.admissions.reading.no_application_route")}</p>${sourceLink}`;
  }
  return "";
}

/**
 * Computes derived control state and renders the admissions context picker block.
 * @param {{
 *   context: object,
 *   resolved: object|null,
 *   sharedRoutes: Array<object>,
 *   preparationEntries: Array<object>,
 *   items: Array<object>,
 *   status?: string,
 *   advancedOpen?: boolean,
 *   saveStatus?: string,
 *   contextDirty?: boolean,
 *   savedChoice?: object|null,
 *   resetPending?: boolean,
 *   legacyPending?: boolean,
 * }} params
 * @returns {{ option: object|undefined, route: object|null|undefined, canSave: boolean, rootHidden: boolean, markup: object }}
 */
export function renderAdmissionsControlsHtml({
  context,
  // The reader's own values, without the ones the server filled in; only these are saved. Defaults to `context`.
  ownContext = context,
  resolved,
  sharedRoutes,
  preparationEntries,
  items,
  status = "ready",
  advancedOpen = false,
  saveStatus = "",
  contextDirty = false,
  savedChoice = null,
  resetPending = false,
  legacyPending = false,
}) {
  const option = resolved?.selected_option;
  // A funding application follows an offer: key facts name it as the next step, but it is not a way to apply.
  const routes = (option ? resolved?.available_routes || [] : sharedRoutes)
    .filter((item) => item.classification !== "financial_support_application" || item.id === context.application_route_id);
  const sharedEntries = (option ? sharedRoutes.filter((item) => option.levels?.includes("undergraduate") && !option.route_ids?.includes(item.id)) : sharedRoutes)
    .filter((item) => item.classification !== "financial_support_application");
  const readable = hasReadableAdmissionContext(resolved);
  const route = status === "loading"
    ? routes.find((row) => row.id === context.application_route_id) || null
    : resolved?.selected_route;
  const incompatible = Boolean(resolved && Object.values(resolved.context_applicability || {}).includes("mismatched"));
  const noRoute = Boolean(option && status === "ready" && !routes.length && !incompatible);
  const programSource = noRoute && resolved.sources?.find((source) => option.source_ids?.includes(source.id) && safeUrl(source.url));
  const onSupportRoute = resolved?.selected_route?.classification === "financial_support_application";
  // A route the server filled in can be saved only while the page offers it; otherwise the reader sees no route to save.
  const routeShown = Boolean(ownContext.study_option_id || ownContext.application_route_id)
    || routes.some((row) => row.id === context.application_route_id);
  const canSave = status === "ready" && readable && !onSupportRoute && routeShown
    && (option ? ["option", "route", "level"] : ["route", "level"]).every((key) => resolved.context_applicability[key] === "matched");
  const cycles = [...new Set((resolved?.facts || []).map((row) => row.scope?.cycle).filter((value) => typeof value === "string" && value.length <= 40))];
  const fields = admissionContextFields(resolved, context);
  const isSaved = admissionContextIsSaved(ownContext, savedChoice);
  const savedDetails = buildSavedContextDetails({ savedChoice, isSaved, option, items, routes });
  const loading = status === "loading";
  const rootHidden = status === "ready" && !option && !sharedEntries.length && !legacyPending && !resetPending;
  const chooseProgramAction = html`<div class="admissions-context__actions"><button type="button" id="admissionsChooseProgram" class="ui-btn ui-btn--lg">${admissionsLabel(option ? "change_program" : "browse_programs")}</button></div>`;
  const sharedBlock = renderSharedEntriesBlockHtml({ option, sharedEntries, preparationEntries, context, loading });
  const formVisible = ((option && !noRoute) || readable) && (route || routes.length <= 1);
  const primaryHidden = (!option && sharedEntries.length) || (option && !route && routes.length > 1) || (!route && routes.length > 1) || (route && routes.length <= 1);
  const showAdvanced = fields.cycle || fields.fee;
  const showSaveRow = ((option && !noRoute) || readable) && !onSupportRoute;
  const selectedRouteHelp = route ? routeHelpText(route, true) : "";

  const markup = html`<div class="admissions-context__heading"><div><h2>${admissionsLabel("simple_title")}</h2>${route || noRoute || (!option && sharedEntries.length) ? "" : html`<p>${admissionsLabel("route_intro")}</p>`}</div></div>
      ${legacyPending ? html`<p class="admissions-context__note">${admissionsLabel("legacy_pending")}</p>` : ""}
      ${resetPending ? html`<p class="admissions-context__note" data-admission-reset-notice>${admissionsLabel("reset_notice")}</p>` : ""}
      ${selectedRouteHelp ? html`<p class="admissions-context__note" data-route-audience>${selectedRouteHelp}</p>` : ""}${route ? raw(renderTermsFor(routeWording(route))) : ""}
      <div id="admissionsSelectionEditor" class="admissions-selection-editor" ${route ? raw("hidden") : ""}><div class="admissions-selection-editor__body">
      ${option || !sharedEntries.length ? chooseProgramAction : ""}
      ${option ? "" : sharedBlock}
      ${!option && sharedEntries.length ? chooseProgramAction : ""}
      ${renderProgramRoutesBlockHtml({ option, route, routes, context, loading })}
      ${option ? sharedBlock : ""}
      <form id="admissionsContextForm" class="admissions-context__form" ${formVisible ? "" : raw("hidden")}>
        <div class="admissions-context__primary" ${primaryHidden ? raw("hidden") : ""}>
        ${renderSelectFieldHtml({
          id: "admissionsRoute",
          caption: admissionsLabel("route_label"),
          values: [["", admissionsLabel("choose_route")], ...routes.map((row) => [row.id, simpleRouteName(row)])],
          selected: context.application_route_id,
          disabled: (!option && !readable) || loading,
        })}
        </div>
        ${renderAdvancedFiltersHtml({ fields, advancedOpen, context, cycles })}
        <div class="admissions-context__actions" ${showAdvanced ? "" : raw("hidden")}><button type="submit" id="admissionsContextApply" class="ui-btn ui-btn--lg ui-btn--primary${route ? " is-applied" : ""}" ${loading || (!option && !readable) ? raw("disabled") : ""}>${admissionsLabel("apply_context")}</button></div>
      </form></div></div>
      <div class="admissions-context__actions" ${showSaveRow ? "" : raw("hidden")}><button type="button" id="admissionsSaveChoice" class="ui-btn ui-btn--lg" ${canSave && !contextDirty && !isSaved ? "" : raw("disabled")}>${admissionsLabel(isSaved ? "saved" : "save_choice")}</button><span id="admissionsSaveStatus" class="admissions-context__note" role="status">${saveStatus ? admissionsLabel(saveStatus) : ""}</span></div>
      ${readable && savedDetails ? html`<p class="admissions-context__note" data-saved-context>${tFormat("university.admissions.entry.saved_other", { details: savedDetails })}</p>` : ""}
      <div class="admissions-context__status" aria-live="polite">${renderControlsStatusHtml({ status, incompatible, readable, option, sharedEntries, noRoute, programSource })}</div>`;

  return { option, route, canSave, rootHidden, markup };
}

/**
 * Renders the non-readable assessment section prompt (either checking the main shared route or browsing/picking a route).
 * @param {{ option: object|null|undefined, resolved: object|null, sharedRoutes: Array<object>, preparationEntries: Array<object>, items: Array<object>, filterMajor?: string, search?: string }} params
 * @returns {{ kind: "shared", mainRoute: object, markup: object } | { kind: "browse", canChooseRoute: boolean, markup: object }}
 */
export function renderAssessmentPromptHtml({ option, resolved, sharedRoutes, preparationEntries, items, filterMajor = "", search = "" }) {
  const mainRoute = !option ? sharedRoutes.find((route) => route.classification !== "financial_support_application") : null;
  if (mainRoute) {
    const name = admissionsRouteName(mainRoute, { presentation: "simple", level: preparationEntries.length ? "undergraduate" : "" });
    const action = html`<button type="button" class="ui-btn ui-btn--lg" data-check-shared-route="${mainRoute.id}">${tFormat("university.admissions.catalog.check_route", { route: name })}</button>`;
    return {
      kind: "shared",
      mainRoute,
      markup: html`<section class="admissions-catalog__section admissions-catalog__assessment" data-requirements-match><h2>${admissionsLabel("assessment")}</h2>${renderAdmissionsPromptHtml(admissionsLabel("assessment_no_route"), action)}</section>`,
    };
  }
  const canChooseRoute = option ? Boolean(resolved?.available_routes?.length) : Boolean(sharedRoutes.length);
  const suggested = !option && !canChooseRoute ? renderProfileProgramButtonsHtml(items, { filterMajor, search }) : raw("");
  const hasSuggested = Boolean(String(suggested));
  const message = option && !canChooseRoute
    ? t("university.admissions.reading.no_application_route")
    : admissionsLabel(canChooseRoute ? "assessment_no_route" : hasSuggested ? "choose_program_profile" : "choose_program_hint");
  const actions = html`${suggested}<button type="button" class="ui-btn ui-btn--lg" data-prompt-browse>${admissionsLabel(canChooseRoute ? "choose_route" : "browse_programs")}</button>`;
  return {
    kind: "browse",
    canChooseRoute,
    markup: html`<section class="admissions-catalog__section admissions-catalog__assessment" data-requirements-match><h2>${admissionsLabel("assessment")}</h2>${renderAdmissionsPromptHtml(message, actions)}</section>`,
  };
}

/**
 * Renders the prompt displayed on Dates/Costs tabs when no readable route is active yet.
 * @param {{ option: object|null|undefined, resolved: object|null, sharedRoutes: Array<object>, items: Array<object>, filterMajor?: string, search?: string }} params
 * @returns {{ kind: "shared", markup: object } | { kind: "browse", canChooseRoute: boolean, markup: object }}
 */
export function renderTabPromptHtml({ option, resolved, sharedRoutes, items, filterMajor = "", search = "" }) {
  if (!option && sharedRoutes.length) {
    const actions = html`${renderSharedRouteButtonsHtml(sharedRoutes)}<button type="button" class="ui-btn ui-btn--lg" data-prompt-programs>${admissionsLabel("browse_programs")}</button>`;
    return {
      kind: "shared",
      markup: renderAdmissionsPromptHtml(t("university.ux2.prompt.shared_routes"), actions),
    };
  }
  const canChooseRoute = Boolean(option && resolved?.available_routes?.length);
  const suggested = !option ? renderProfileProgramButtonsHtml(items, { filterMajor, search }) : raw("");
  const hasSuggested = Boolean(String(suggested));
  const message = option && !canChooseRoute
    ? t("university.admissions.reading.no_application_route")
    : admissionsLabel(option ? "route_required" : hasSuggested ? "choose_program_profile" : "choose_program_hint");
  const actions = html`${suggested}<button type="button" class="ui-btn ui-btn--lg" data-prompt-browse>${admissionsLabel(canChooseRoute ? "choose_route" : "browse_programs")}</button>`;
  return {
    kind: "browse",
    canChooseRoute,
    markup: renderAdmissionsPromptHtml(message, actions),
  };
}
