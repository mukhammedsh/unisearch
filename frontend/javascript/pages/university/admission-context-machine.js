// Admission context machine: every change a reader makes to the university page's admission context, as one pure
// transition. It returns the next state and the effects the page must run (update the URL, read the context, save the
// choice, render, tell other blocks); it touches no DOM, URL, storage or network itself.
import { applyStudyOptionToContext, hasReadableAdmissionContext } from "./admissions-context.js";
import { withAutoFilled, withoutAutoFilled } from "./admissions-context-reader.js";

/**
 * @typedef {{study_option_id: string, application_route_id: string, study_level: string, intended_entry_cycle: string, fee_status_context: string}} AdmissionContext
 * @typedef {"idle"|"loading"|"ready"|"error"} ReadingStatus
 * @typedef {{
 *   context: AdmissionContext,
 *   autoFilled: Partial<AdmissionContext>,
 *   resolved: object|null,
 *   reading: ReadingStatus,
 *   saveStatus: ""|"apply_before_save"|"choice_saved"|"choice_session_only",
 *   contextDirty: boolean,
 *   fundingReturnRouteId: string,
 *   sharedRoutes: Array<{id: string, classification?: string}>,
 *   preparationEntries: Array<{id: string, route_ids?: string[]}>,
 * }} AdmissionContextState
 * @typedef {{type: "pushUrl"}
 *   | {type: "read", revealSelection: boolean}
 *   | {type: "render", parts: "all"|"controls"}
 *   | {type: "broadcast", failed: boolean}
 *   | {type: "reveal"}
 *   | {type: "save", choice: object}} AdmissionContextEffect
 */

/**
 * The state of a page that has not read its context yet.
 * @param {AdmissionContext} context The reader's own context from the URL and the saved choice.
 * @returns {AdmissionContextState}
 */
export function initialAdmissionState(context) {
  return { context, autoFilled: {}, resolved: null, reading: "idle", saveStatus: "", contextDirty: false,
    fundingReturnRouteId: "", sharedRoutes: [], preparationEntries: [] };
}

const isSupportRoute = (state, routeId) => (state.resolved?.available_routes || [])
  .some((route) => route.id === routeId && route.classification === "financial_support_application");

// A change the reader makes: values the server filled in for the old context no longer apply, and the context is read again.
function commit(state, context, { revealSelection = true, fundingReturnRouteId = "" } = {}) {
  return {
    state: { ...state, context, autoFilled: {}, contextDirty: false, saveStatus: "", fundingReturnRouteId },
    effects: [{ type: "pushUrl" }, { type: "read", revealSelection }],
  };
}

// Changes made from the page scroll the summary into view unless the event says otherwise.
const reveal = (event) => event.revealSelection ?? true;

const formFields = (draft, state) => withoutAutoFilled({
  application_route_id: draft.application_route_id || "",
  intended_entry_cycle: draft.intended_entry_cycle || "",
  fee_status_context: draft.fee_status_context || "",
}, state.autoFilled);

/**
 * The next state of the admission context and the effects to run, for one event.
 * Events:
 * - `chooseOption {option, filterLevel}`: the reader picks a study option;
 * - `chooseSharedRoute {routeId}`: a shared route without a study option;
 *   (these and the next three take an optional `revealSelection`, true by default);
 * - `choosePreparation {entryId}`: a preparation entry with its shared route;
 * - `pickRoute {routeId}`: an application route; opening a funding application remembers the route to return to;
 * - `editDraft {draft}` / `applyForm {draft}`: route, entry cycle and fee status fields;
 * - `save`, then `saved {persisted}` once the choice is stored;
 * - `reload {context}`: the URL or the saved choice changed outside this page;
 * - `retry`;
 * - `readingStarted`, `readingLoaded {resolved, autoFilled, revealSelection}`, `readingFailed`;
 * - `programsLoaded {sharedRoutes, preparationEntries, promptsForMajor}`.
 * @param {AdmissionContextState} state
 * @param {{type: string} & Record<string, any>} event
 * @returns {{state: AdmissionContextState, effects: AdmissionContextEffect[]}}
 */
export function nextAdmissionState(state, event) {
  switch (event.type) {
    case "chooseOption": {
      const next = commit(state, applyStudyOptionToContext(state.context, event.option,
        { sharedRoutes: state.sharedRoutes, filterLevel: event.filterLevel }), { revealSelection: false });
      // The chosen program shows at once while its reading loads.
      return { ...next, state: { ...next.state, resolved: { selected_option: event.option, available_routes: [], context_applicability: {} } } };
    }
    case "chooseSharedRoute":
      return commit(state, { ...state.context, study_option_id: "", application_route_id: event.routeId, study_level: "undergraduate" }, { revealSelection: reveal(event) });
    case "choosePreparation": {
      const entry = state.preparationEntries.find((item) => item.id === event.entryId);
      if (!entry) return { state, effects: [] };
      const routeId = (entry.route_ids || []).find((id) => state.sharedRoutes.some((route) => route.id === id)) || "";
      return commit(state, { ...state.context, study_option_id: entry.id, application_route_id: routeId, study_level: "preparation" }, { revealSelection: reveal(event) });
    }
    case "pickRoute": {
      // The way back from a funding application is the route the page showed, chosen or filled in.
      const shownRoute = withAutoFilled(state.context, state.autoFilled).application_route_id || "";
      return commit(state, { ...state.context, application_route_id: event.routeId },
        { revealSelection: reveal(event), fundingReturnRouteId: isSupportRoute(state, event.routeId) ? shownRoute : "" });
    }
    case "editDraft": {
      const draft = formFields(event.draft, state);
      const contextDirty = !Object.entries(draft).every(([key, value]) => value === (state.context[key] || ""));
      return { state: { ...state, contextDirty, saveStatus: contextDirty && Boolean(draft.application_route_id) ? "apply_before_save" : "" }, effects: [] };
    }
    case "applyForm": {
      const context = { ...state.context, ...formFields(event.draft, state) };
      const sameRoute = context.application_route_id === state.context.application_route_id;
      return commit(state, context, { revealSelection: reveal(event), fundingReturnRouteId: sameRoute ? state.fundingReturnRouteId : "" });
    }
    case "save": {
      // With nothing chosen, saving keeps the shared first-year route the page shows; a route filled in for a chosen
      // program stays unsaved and is filled in again on every read.
      const keepsShown = !state.context.study_option_id && !state.context.application_route_id;
      const context = keepsShown ? withAutoFilled(state.context, state.autoFilled) : state.context;
      return {
        state: { ...state, context, autoFilled: keepsShown ? {} : state.autoFilled },
        effects: [{ type: "save", choice: {
          studyOptionId: context.study_option_id, applicationRouteId: context.application_route_id, studyLevel: context.study_level,
          intendedEntryCycle: context.intended_entry_cycle, feeStatusContext: context.fee_status_context } }],
      };
    }
    case "saved":
      return { state: { ...state, saveStatus: event.persisted ? "choice_saved" : "choice_session_only" }, effects: [{ type: "render", parts: "controls" }] };
    case "reload":
      return { state: { ...state, context: event.context, autoFilled: {}, contextDirty: false, saveStatus: "", fundingReturnRouteId: "" },
        effects: [{ type: "read", revealSelection: false }] };
    case "retry":
      return { state, effects: [{ type: "read", revealSelection: false }] };
    case "readingStarted":
      return { state: { ...state, reading: "loading" }, effects: [{ type: "render", parts: "all" }] };
    case "readingLoaded": {
      const readable = hasReadableAdmissionContext(event.resolved);
      return {
        state: { ...state, reading: "ready", resolved: event.resolved, autoFilled: event.autoFilled || {} },
        effects: [{ type: "render", parts: "all" }, { type: "broadcast", failed: false },
          ...(event.revealSelection && readable ? [{ type: "reveal" }] : [])],
      };
    }
    case "readingFailed":
      return { state: { ...state, reading: "error", resolved: null, autoFilled: {} },
        effects: [{ type: "render", parts: "all" }, { type: "broadcast", failed: true }] };
    case "programsLoaded": {
      const ids = (routes, entries) => [...routes, ...entries].map((row) => row.id).join(",");
      const changed = ids(state.sharedRoutes, state.preparationEntries) !== ids(event.sharedRoutes, event.preparationEntries);
      const next = { ...state, sharedRoutes: event.sharedRoutes, preparationEntries: event.preparationEntries };
      // The shared paths are offered beside a chosen program too, so they are drawn whenever they arrive after the reading.
      const redraw = changed || (!state.resolved?.selected_option && event.promptsForMajor && !event.sharedRoutes.length);
      if (!redraw || state.reading === "idle") return { state: next, effects: [] };
      return { state: next, effects: [{ type: "render", parts: state.reading === "ready" ? "all" : "controls" }] };
    }
    default:
      throw new TypeError(`Unknown admission context event: ${event.type}`);
  }
}
