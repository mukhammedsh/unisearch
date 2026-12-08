import "./setup.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";

const { initialAdmissionState, nextAdmissionState } = await import("../../frontend/javascript/pages/university/admission-context-machine.js");

const empty = { study_option_id: "", application_route_id: "", study_level: "", intended_entry_cycle: "", fee_status_context: "unknown" };
const types = effects => effects.map(effect => effect.type);

// Runs events in order, as the page does, and returns the last state with every effect asked for.
function run(state, ...events) {
  const effects = [];
  for (const event of events) {
    const next = nextAdmissionState(state, event);
    state = next.state;
    effects.push(...next.effects);
  }
  return { state, effects };
}

const program = { id: "nu-cs", levels: ["undergraduate"], route_ids: ["nu-regular", "nu-grant"] };
const loaded = (state, resolved, autoFilled = {}) => run(state, { type: "readingStarted" }, { type: "readingLoaded", resolved, autoFilled }).state;
const nuReading = { selected_option: program, selected_route: { id: "nu-regular" }, context_applicability: { option: "matched", route: "matched" },
  available_routes: [{ id: "nu-regular", classification: "regular" }, { id: "nu-grant", classification: "financial_support_application" }] };

test("choosing a program clears what belonged to the old context and reads the new one", () => {
  const start = { ...loaded(initialAdmissionState(empty), nuReading, { application_route_id: "mit-first-year" }),
    contextDirty: true, saveStatus: "apply_before_save", fundingReturnRouteId: "old" };
  const { state, effects } = nextAdmissionState(start, { type: "chooseOption", option: program, filterLevel: "" });
  assert.equal(state.context.study_option_id, "nu-cs");
  assert.deepEqual(state.autoFilled, {});
  assert.equal(state.fundingReturnRouteId, "");
  assert.equal(state.contextDirty, false);
  assert.equal(state.saveStatus, "");
  assert.equal(state.resolved.selected_option, program);
  assert.deepEqual(types(effects), ["pushUrl", "read"]);
  assert.equal(effects[1].revealSelection, false);
  assert.deepEqual(start.context, empty, "the old state is never changed");
});

test("the way back from a funding application is the route the page showed, even one the server filled in", () => {
  // NU's program has one regular route, filled in by the server; the reader opens the grant application from the key facts.
  const shown = loaded(initialAdmissionState({ ...empty, study_option_id: "nu-cs" }), nuReading, { application_route_id: "nu-regular" });
  const onGrant = nextAdmissionState(shown, { type: "pickRoute", routeId: "nu-grant" }).state;
  assert.equal(onGrant.context.application_route_id, "nu-grant");
  assert.equal(onGrant.fundingReturnRouteId, "nu-regular");
  const back = nextAdmissionState(loaded(onGrant, nuReading), { type: "pickRoute", routeId: "nu-regular" }).state;
  assert.equal(back.context.application_route_id, "nu-regular");
  assert.equal(back.fundingReturnRouteId, "");
});

test("a way back never outlives a route change, a shared route or a reload", () => {
  const onGrant = nextAdmissionState(loaded(initialAdmissionState({ ...empty, study_option_id: "nu-cs", application_route_id: "nu-regular" }), nuReading),
    { type: "pickRoute", routeId: "nu-grant" }).state;
  assert.equal(onGrant.fundingReturnRouteId, "nu-regular");
  // Changing only the entry cycle keeps it; choosing another route in the form drops it.
  const cycle = nextAdmissionState(onGrant, { type: "applyForm", draft: { application_route_id: "nu-grant", intended_entry_cycle: "Fall 2027", fee_status_context: "unknown" } }).state;
  assert.equal(cycle.fundingReturnRouteId, "nu-regular");
  assert.equal(cycle.context.intended_entry_cycle, "Fall 2027");
  const otherRoute = nextAdmissionState(onGrant, { type: "applyForm", draft: { application_route_id: "nu-regular", intended_entry_cycle: "", fee_status_context: "unknown" } }).state;
  assert.equal(otherRoute.fundingReturnRouteId, "");
  assert.equal(nextAdmissionState(onGrant, { type: "chooseSharedRoute", routeId: "nu-foundation" }).state.fundingReturnRouteId, "");
  const reloaded = nextAdmissionState(onGrant, { type: "reload", context: empty });
  assert.equal(reloaded.state.fundingReturnRouteId, "");
  assert.deepEqual(types(reloaded.effects), ["read"]);
});

test("a form field still showing a filled-in value is not the reader's change", () => {
  const shown = loaded(initialAdmissionState({ ...empty, study_option_id: "nu-cs" }), nuReading, { application_route_id: "nu-regular", intended_entry_cycle: "Fall 2027" });
  const untouched = { application_route_id: "nu-regular", intended_entry_cycle: "Fall 2027", fee_status_context: "unknown" };
  assert.equal(nextAdmissionState(shown, { type: "editDraft", draft: untouched }).state.contextDirty, false);
  const edited = nextAdmissionState(shown, { type: "editDraft", draft: { ...untouched, fee_status_context: "self_reported_home_domestic" } }).state;
  assert.equal(edited.contextDirty, true);
  // "Apply before saving" is asked only once the reader has a route of their own.
  assert.equal(edited.saveStatus, "");
  // Applying the form keeps only the reader's own fields and drops the filled-in values until the next reading.
  const applied = nextAdmissionState(shown, { type: "applyForm", draft: { ...untouched, fee_status_context: "self_reported_home_domestic" } }).state;
  assert.deepEqual(applied.context, { ...empty, study_option_id: "nu-cs", fee_status_context: "self_reported_home_domestic" });
  assert.deepEqual(applied.autoFilled, {});
});

test("saving keeps the shown shared route only when nothing is chosen, and redraws the controls once", () => {
  const shared = loaded(initialAdmissionState(empty), { selected_route: { id: "mit-first-year" } }, { application_route_id: "mit-first-year", study_level: "undergraduate" });
  const save = nextAdmissionState(shared, { type: "save" });
  assert.deepEqual(types(save.effects), ["save"]);
  assert.equal(save.effects[0].choice.applicationRouteId, "mit-first-year");
  assert.equal(save.state.context.application_route_id, "mit-first-year");
  const saved = nextAdmissionState(save.state, { type: "saved", persisted: true });
  assert.equal(saved.state.saveStatus, "choice_saved");
  assert.deepEqual(saved.effects, [{ type: "render", parts: "controls" }]);
  assert.equal(nextAdmissionState(save.state, { type: "saved", persisted: false }).state.saveStatus, "choice_session_only");
  // A program's filled-in route stays unsaved.
  const programChoice = nextAdmissionState(loaded(initialAdmissionState({ ...empty, study_option_id: "nu-cs" }), nuReading, { application_route_id: "nu-regular" }), { type: "save" });
  assert.equal(programChoice.effects[0].choice.applicationRouteId, "");
});

test("readings set the reading status, and only a readable answer scrolls the summary into view", () => {
  const started = nextAdmissionState(initialAdmissionState(empty), { type: "readingStarted" });
  assert.equal(started.state.reading, "loading");
  assert.deepEqual(started.effects, [{ type: "render", parts: "all" }]);
  const readable = nextAdmissionState(started.state, { type: "readingLoaded", resolved: nuReading, autoFilled: {}, revealSelection: true });
  assert.equal(readable.state.reading, "ready");
  assert.deepEqual(types(readable.effects), ["render", "broadcast", "reveal"]);
  const unreadable = nextAdmissionState(started.state, { type: "readingLoaded", resolved: { selected_option: null }, autoFilled: {}, revealSelection: true });
  assert.deepEqual(types(unreadable.effects), ["render", "broadcast"]);
  const failed = nextAdmissionState(readable.state, { type: "readingFailed" });
  assert.equal(failed.state.reading, "error");
  assert.equal(failed.state.resolved, null);
  assert.deepEqual(failed.effects[1], { type: "broadcast", failed: true });
});

test("shared paths that arrive after the reading are drawn; the same paths again are not", () => {
  const ready = loaded(initialAdmissionState(empty), nuReading);
  const routes = [{ id: "nu-foundation" }];
  const first = nextAdmissionState(ready, { type: "programsLoaded", sharedRoutes: routes, preparationEntries: [], promptsForMajor: false });
  assert.deepEqual(first.effects, [{ type: "render", parts: "all" }]);
  assert.deepEqual(nextAdmissionState(first.state, { type: "programsLoaded", sharedRoutes: routes, preparationEntries: [], promptsForMajor: false }).effects, []);
  // Before the first reading starts there is nothing to redraw yet.
  assert.deepEqual(nextAdmissionState(initialAdmissionState(empty), { type: "programsLoaded", sharedRoutes: routes, preparationEntries: [], promptsForMajor: false }).effects, []);
});

test("a preparation entry reads its own shared route, and an unknown event is an error", () => {
  const state = { ...initialAdmissionState(empty), sharedRoutes: [{ id: "nu-foundation" }], preparationEntries: [{ id: "nu-fy", route_ids: ["other", "nu-foundation"] }] };
  const next = nextAdmissionState(state, { type: "choosePreparation", entryId: "nu-fy" });
  assert.deepEqual(next.state.context, { ...empty, study_option_id: "nu-fy", application_route_id: "nu-foundation", study_level: "preparation" });
  assert.deepEqual(nextAdmissionState(state, { type: "choosePreparation", entryId: "missing" }).effects, []);
  assert.throws(() => nextAdmissionState(state, { type: "typo" }), TypeError);
});
