import "./setup.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";

const {
  clearAdmissionContextReadings,
  readAdmissionContext,
  withAutoFilled,
  withoutAutoFilled,
} = await import("../../frontend/javascript/pages/university/admissions-context-reader.js");

const response = (body, ok = true, status = ok ? 200 : 500) => ({ ok, status, json: async () => body });
const context = { study_option_id: "cs", application_route_id: "", study_level: "undergraduate", intended_entry_cycle: "", fee_status_context: "unknown" };

// A fetch that answers when released, so concurrent reads can be observed.
function deferredFetch(answer) {
  const calls = [];
  const fetchImpl = (url, options) => new Promise((resolve, reject) => {
    const call = { url, options, release: () => resolve(response(answer)) };
    calls.push(call);
    options.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
  });
  return { calls, fetchImpl };
}

test("the reader sends the reader's own values, drops profile defaults and reports what the server filled in", async () => {
  clearAdmissionContextReadings();
  const profile = { study_level: "masters", intended_entry_cycle: "2027", selectedAdmissionChoices: { reviewed: { studyOptionId: "old" }, other: { studyOptionId: "kept" } }, exams: [{ exam: "SAT", score: 1400 }] };
  const before = structuredClone(profile);
  const reading = await readAdmissionContext("reviewed", context, { apiBase: "/api", profile, fetchImpl: async (url, options) => {
    assert.equal(url, "/api/universities/reviewed/admissions-context");
    assert.equal(options.method, "POST");
    const body = JSON.parse(options.body);
    assert.equal(body.profile.study_level, undefined);
    assert.equal(body.profile.intended_entry_cycle, undefined);
    assert.equal(body.profile.selectedAdmissionChoices.reviewed, undefined);
    assert.equal(body.profile.selectedAdmissionChoices.other.studyOptionId, "kept");
    assert.equal(body.context.application_route_id, "", "an empty field clears the saved value");
    assert.ok(!("applicant_route" in body.context), "the applicant category is never sent");
    return response({ selected_route: { id: "only" }, auto_filled: { application_route_id: "only", intended_entry_cycle: "Fall 2027" } });
  } });
  assert.deepEqual(profile, before);
  assert.deepEqual(reading.autoFilled, { application_route_id: "only", intended_entry_cycle: "Fall 2027" });
  assert.equal(reading.context.application_route_id, "only");
  assert.equal(reading.context.intended_entry_cycle, "Fall 2027");
  assert.equal(context.application_route_id, "", "the caller's context is not changed");
});

test("an answer without auto_filled fills in nothing", async () => {
  clearAdmissionContextReadings();
  const reading = await readAdmissionContext("older-api", context, { profile: {}, fetchImpl: async () => response({ selected_route: null }) });
  assert.deepEqual(reading.autoFilled, {});
  assert.deepEqual(reading.context, context);
});

test("identical reads share one request and later reads come from the session cache", async () => {
  clearAdmissionContextReadings();
  const { calls, fetchImpl } = deferredFetch({ selected_route: { id: "r" } });
  const first = readAdmissionContext("shared", context, { profile: {}, fetchImpl });
  const second = readAdmissionContext("shared", { ...context }, { profile: {}, fetchImpl });
  assert.equal(calls.length, 1);
  calls[0].release();
  const [a, b] = await Promise.all([first, second]);
  assert.equal(a.resolved, b.resolved);
  await readAdmissionContext("shared", context, { profile: {}, fetchImpl });
  assert.equal(calls.length, 1, "a repeated read is answered from the cache");
  clearAdmissionContextReadings();
  const third = readAdmissionContext("shared", context, { profile: {}, fetchImpl });
  assert.equal(calls.length, 2, "clearing the readings asks again");
  calls[1].release();
  await third;
});

test("a reader that stops waiting leaves the shared request to the others; the last one aborts it", async () => {
  clearAdmissionContextReadings();
  const { calls, fetchImpl } = deferredFetch({ selected_route: { id: "r" } });
  const leaving = new AbortController();
  const left = readAdmissionContext("abort", context, { profile: {}, fetchImpl, signal: leaving.signal });
  const stays = readAdmissionContext("abort", context, { profile: {}, fetchImpl });
  leaving.abort();
  await assert.rejects(left, { name: "AbortError" });
  assert.equal(calls[0].options.signal.aborted, false);
  calls[0].release();
  assert.equal((await stays).resolved.selected_route.id, "r");

  clearAdmissionContextReadings();
  const alone = new AbortController();
  const only = readAdmissionContext("abort", context, { profile: {}, fetchImpl, signal: alone.signal });
  alone.abort();
  await assert.rejects(only, { name: "AbortError" });
  assert.equal(calls[1].options.signal.aborted, true);
  await assert.rejects(readAdmissionContext("abort", context, { profile: {}, fetchImpl, signal: alone.signal }), { name: "AbortError" });
});

test("a failed read is reported, never cached and never turned into an empty answer", async () => {
  clearAdmissionContextReadings();
  let calls = 0;
  const failing = async () => { calls += 1; return response({}, false, 503); };
  await assert.rejects(readAdmissionContext("failing", context, { profile: {}, fetchImpl: failing }), /HTTP 503/);
  await assert.rejects(readAdmissionContext("failing", context, { profile: {}, fetchImpl: failing }), /HTTP 503/);
  assert.equal(calls, 2);
});

test("auto-filled values are shown but never taken as the reader's choice", () => {
  const autoFilled = { application_route_id: "only", intended_entry_cycle: "Fall 2027" };
  assert.deepEqual(withAutoFilled({ application_route_id: "", intended_entry_cycle: "Fall 2028" }, autoFilled),
    { application_route_id: "only", intended_entry_cycle: "Fall 2028" });
  assert.deepEqual(withoutAutoFilled({ application_route_id: "only", intended_entry_cycle: "Fall 2027", fee_status_context: "home" }, autoFilled),
    { application_route_id: "", intended_entry_cycle: "", fee_status_context: "home" });
  assert.deepEqual(withoutAutoFilled({ intended_entry_cycle: "Spring 2028" }, autoFilled), { intended_entry_cycle: "Spring 2028" });
});
