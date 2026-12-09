const NativeCustomEvent = globalThis.CustomEvent;
await import("./setup.mjs");
if (NativeCustomEvent) globalThis.CustomEvent = NativeCustomEvent;
import assert from "node:assert/strict";
import { test } from "node:test";

const { APP_EVENTS, safeDispatchEvent } = await import("../../frontend/javascript/utils/app-events.js");
const {
  createSurfaceRouteReader,
  defaultSharedRouteFromResolved,
  hasSelection,
} = await import("../../frontend/javascript/pages/university/surface-route-reader.js");

const emptyContext = (extra = {}) => ({
  study_option_id: "",
  application_route_id: "",
  study_level: "",
  intended_entry_cycle: "",
  fee_status_context: "unknown",
  ...extra,
});

const defaultSharedPayload = (routeId = "first-year") => ({
  reading_scope: "institution_route",
  selected_option: null,
  selected_route: { id: routeId, title: "First-year admission" },
  auto_filled: { application_route_id: routeId, study_level: "undergraduate" },
});

test("hasSelection and defaultSharedRouteFromResolved evaluate pure route-reading state", () => {
  assert.equal(hasSelection(null), false);
  assert.equal(hasSelection(emptyContext()), false);
  assert.equal(hasSelection(emptyContext({ study_option_id: "cs" })), true);
  assert.equal(hasSelection(emptyContext({ application_route_id: "first-year" })), true);

  const shared = defaultSharedPayload("mit-first-year");
  assert.deepEqual(defaultSharedRouteFromResolved(shared), shared.selected_route);
  assert.equal(
    defaultSharedRouteFromResolved({ reading_scope: "institution_route", selected_route: { id: "r" } }),
    null,
  );
  assert.deepEqual(
    defaultSharedRouteFromResolved(
      { reading_scope: "institution_route", selected_route: { id: "r" } },
      { application_route_id: "r" },
    ),
    { id: "r" },
  );
  assert.equal(
    defaultSharedRouteFromResolved({
      reading_scope: "study_option_route",
      selected_route: { id: "r" },
      auto_filled: { application_route_id: "r" },
    }),
    null,
  );
});

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

test("loads a route reading and prevents stale out-of-order responses from overwriting newer reads", async () => {
  const first = deferred();
  const second = deferred();
  const calls = [];
  const states = [];

  const reader = createSurfaceRouteReader({
    institutionId: "mit",
    readContext: () => emptyContext({ study_option_id: "course-6" }),
    readAdmission: (institutionId, context, { signal }) => {
      calls.push({ institutionId, context, signal });
      return calls.length === 1 ? first.promise : second.promise;
    },
    onChange: (state) => states.push(state),
  });

  const p1 = reader.load();
  const p2 = reader.setContext(emptyContext({ study_option_id: "course-18" }));

  assert.equal(calls.length, 2);
  assert.equal(calls[0].signal.aborted, true, "superseded request signal is aborted");
  assert.equal(calls[1].signal.aborted, false);

  const newerResolved = {
    reading_scope: "study_option_route",
    selected_option: { id: "course-18" },
    selected_route: { id: "mit-first-year" },
    auto_filled: { application_route_id: "mit-first-year" },
  };
  second.resolve({ resolved: newerResolved, autoFilled: { application_route_id: "mit-first-year" } });
  await p2;

  // Even if the superseded promise resolves later without honoring AbortSignal, it must be ignored.
  first.resolve({
    resolved: { selected_option: { id: "course-6" }, selected_route: { id: "stale-route" } },
    autoFilled: {},
  });
  await p1;

  assert.equal(reader.getState().status, "ready");
  assert.equal(reader.getState().context.study_option_id, "course-18");
  assert.equal(reader.getState().resolved, newerResolved);
  assert.equal(states.at(-1).resolved, newerResolved);
  reader.dispose();
});

test("fallbackToDefaultSharedRoute retries with an unchosen context when a chosen option still needs a route", async () => {
  const unroutedOption = {
    reading_scope: "study_option",
    selected_option: { id: "mit-cs" },
    selected_route: null,
    available_routes: [{ id: "mit-first-year" }, { id: "mit-transfer" }],
  };
  const shared = defaultSharedPayload("mit-first-year");
  const calls = [];
  const chosen = emptyContext({
    study_option_id: "mit-cs",
    study_level: "undergraduate",
    intended_entry_cycle: "Fall 2027",
    fee_status_context: "self_reported_international_overseas",
  });

  const overviewReader = createSurfaceRouteReader({
    institutionId: "mit",
    readContext: () => chosen,
    fallbackToDefaultSharedRoute: true,
    readAdmission: async (_id, context) => {
      calls.push(context);
      if (context.study_option_id) return { resolved: unroutedOption, autoFilled: {} };
      return { resolved: shared, autoFilled: shared.auto_filled };
    },
    onChange: () => {},
  });

  const overviewState = await overviewReader.load();
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[1], emptyContext({ fee_status_context: "self_reported_international_overseas" }));
  assert.equal(overviewState.status, "ready");
  assert.equal(overviewState.resolved, shared);
  assert.deepEqual(overviewState.defaultRoute, shared.selected_route);
  assert.equal(overviewState.context.study_option_id, "mit-cs", "preserves caller's context for tab-open guards");
  overviewReader.dispose();

  // Without a default shared route (e.g. admissions per program), Overview resolves to null rather than an unrouted payload.
  const noSharedReader = createSurfaceRouteReader({
    institutionId: "imperial",
    readContext: () => chosen,
    fallbackToDefaultSharedRoute: true,
    readAdmission: async (_id, context) => ({
      resolved: context.study_option_id ? unroutedOption : { selected_option: null, selected_route: null, available_routes: [] },
      autoFilled: {},
    }),
    onChange: () => {},
  });
  const noSharedState = await noSharedReader.load();
  assert.equal(noSharedState.status, "ready");
  assert.equal(noSharedState.resolved, null);
  assert.equal(noSharedState.defaultRoute, null);
  noSharedReader.dispose();

  // With fallbackToDefaultSharedRoute: false (Compare), keep the unrouted resolved payload without retrying.
  const compareCalls = [];
  const compareReader = createSurfaceRouteReader({
    institutionId: "mit",
    readContext: () => chosen,
    fallbackToDefaultSharedRoute: false,
    readAdmission: async (_id, context) => {
      compareCalls.push(context);
      return { resolved: unroutedOption, autoFilled: {} };
    },
    onChange: () => {},
  });
  const compareState = await compareReader.load();
  assert.equal(compareCalls.length, 1);
  assert.equal(compareState.status, "ready");
  assert.equal(compareState.resolved, unroutedOption);
  assert.equal(compareState.defaultRoute, null);
  compareReader.dispose();
});

test("fallbackToDefaultSharedRoute reports an error when an auto-filled route is unreadable", async () => {
  const errors = [];
  const reader = createSurfaceRouteReader({
    institutionId: "mit",
    readContext: () => emptyContext(),
    fallbackToDefaultSharedRoute: true,
    readAdmission: async () => ({
      resolved: { selected_route: null, auto_filled: { application_route_id: "missing-route" } },
      autoFilled: { application_route_id: "missing-route" },
    }),
    onError: (error) => errors.push(error),
    onChange: () => {},
  });

  const state = await reader.load();
  assert.equal(state.status, "error");
  assert.equal(state.resolved, null);
  assert.equal(errors.length, 1);
  reader.dispose();
});

test("followAdmissionContextBroadcast adopts matching broadcasts, ignores other institutions, and handles failure", async () => {
  const target = new EventTarget();
  const inFlight = deferred();
  let reads = 0;
  let abortedInFlight = false;
  const states = [];

  const reader = createSurfaceRouteReader({
    institutionId: "mit",
    readContext: () => emptyContext(),
    fallbackToDefaultSharedRoute: true,
    followAdmissionContextBroadcast: true,
    eventTarget: target,
    readAdmission: (_id, _context, { signal }) => {
      reads += 1;
      signal?.addEventListener("abort", () => { abortedInFlight = true; });
      return inFlight.promise;
    },
    onChange: (state) => states.push(state),
  });

  const mastersResolved = {
    reading_scope: "study_option_route",
    selected_option: { id: "mit-ms", title: "Computer Science" },
    selected_route: { id: "mit-grad", title: "Graduate admission" },
  };

  // Unrelated institution is ignored.
  safeDispatchEvent(APP_EVENTS.admissionContextChanged, {
    institutionId: "imperial",
    context: emptyContext({ study_option_id: "computing" }),
    resolved: mastersResolved,
  }, target);
  assert.equal(states.length, 0);
  assert.equal(reads, 0);

  // Matching institution adopts broadcast synchronously without fetching.
  safeDispatchEvent(APP_EVENTS.admissionContextChanged, {
    institutionId: "mit",
    context: emptyContext({ study_option_id: "mit-ms", application_route_id: "mit-grad" }),
    resolved: mastersResolved,
  }, target);
  assert.equal(reads, 0);
  assert.equal(reader.getState().status, "ready");
  assert.equal(reader.getState().resolved, mastersResolved);
  assert.equal(reader.getState().context.study_option_id, "mit-ms");

  // Broadcast with null resolved triggers a fresh read; a subsequent failed broadcast aborts it and enters error state.
  safeDispatchEvent(APP_EVENTS.admissionContextChanged, {
    institutionId: "mit",
    context: emptyContext(),
    resolved: null,
  }, target);
  assert.equal(reads, 1);
  assert.equal(reader.getState().status, "loading");

  safeDispatchEvent(APP_EVENTS.admissionContextChanged, {
    institutionId: "mit",
    context: emptyContext(),
    resolved: null,
    failed: true,
  }, target);
  assert.equal(abortedInFlight, true);
  assert.equal(reader.getState().status, "error");
  assert.equal(reader.getState().resolved, null);

  // Clean up pending promise and verify dispose stops listening.
  reader.dispose();
  const countAfterDispose = states.length;
  safeDispatchEvent(APP_EVENTS.admissionContextChanged, {
    institutionId: "mit",
    context: emptyContext({ study_option_id: "mit-ms" }),
    resolved: mastersResolved,
  }, target);
  assert.equal(states.length, countAfterDispose);
});

test("refreshOnProfileUpdated reloads from readContext and stops after dispose", async () => {
  const target = new EventTarget();
  let currentFee = "unknown";
  const calls = [];
  const states = [];

  const reader = createSurfaceRouteReader({
    institutionId: "imperial",
    readContext: () => emptyContext({ study_option_id: "computing", fee_status_context: currentFee }),
    refreshOnProfileUpdated: true,
    eventTarget: target,
    readAdmission: async (id, context) => {
      calls.push({ id, context });
      return {
        resolved: { selected_option: { id: "computing" }, selected_route: { id: "ucas" } },
        autoFilled: {},
      };
    },
    onChange: (state) => states.push(state),
  });

  await reader.load();
  assert.equal(calls.length, 1);
  assert.equal(calls[0].context.fee_status_context, "unknown");

  currentFee = "self_reported_international_overseas";
  safeDispatchEvent(APP_EVENTS.profileUpdated, null, target);
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(calls.length, 2);
  assert.equal(calls[1].context.fee_status_context, "self_reported_international_overseas");

  reader.dispose();
  currentFee = "self_reported_home_domestic";
  safeDispatchEvent(APP_EVENTS.profileUpdated, null, target);
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(calls.length, 2, "disposed reader ignores subsequent profileUpdated events");
});

test("setContext with resolvedOverride and setInstitution switch contexts and institutions cleanly", async () => {
  const calls = [];
  const reader = createSurfaceRouteReader({
    institutionId: "mit",
    readContext: () => emptyContext(),
    fallbackToDefaultSharedRoute: false,
    readAdmission: async (institutionId, context) => {
      calls.push({ institutionId, context });
      return { resolved: defaultSharedPayload(`${institutionId}-first-year`), autoFilled: { application_route_id: `${institutionId}-first-year` } };
    },
    onChange: () => {},
  });

  const unrouted = { selected_option: { id: "opt" }, selected_route: null, available_routes: [] };
  const adopted = await reader.setContext(emptyContext({ study_option_id: "opt" }), unrouted);
  assert.equal(calls.length, 0);
  assert.equal(adopted.status, "ready");
  assert.equal(adopted.resolved, unrouted);

  const swapped = await reader.setInstitution("stanford", emptyContext({ fee_status_context: "unknown" }));
  assert.equal(calls.length, 1);
  assert.equal(calls[0].institutionId, "stanford");
  assert.equal(swapped.status, "ready");
  assert.equal(swapped.resolved.selected_route.id, "stanford-first-year");
  reader.dispose();
});
