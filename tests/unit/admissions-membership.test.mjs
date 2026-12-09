import "./setup.mjs";
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { ensureAdmissionsMembership, isReviewedAdmissionsId } from "../../frontend/javascript/utils/admissions-membership.js";
import { loadProfile } from "../../frontend/javascript/utils/persistence.js";
import { resetStaticSnapshotCache } from "../../frontend/javascript/utils/static-snapshot.js";
import { readCompareAdmissionChoices } from "../../frontend/javascript/pages/universities/compare-helpers.js";
import { COMPARE_ADMISSION_CHOICES_KEY } from "../../frontend/javascript/pages/shared/cache.js";

const choices = {
  "newly-reviewed": { choiceKey: "old-reviewed-choice" },
  "legacy-university": { choiceKey: "legacy-choice" },
};

beforeEach(() => {
  const values = new Map();
  const session = new Map();
  window.localStorage = {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
  };
  window.sessionStorage = {
    getItem: (key) => session.get(key) ?? null,
    setItem: (key, value) => session.set(key, value),
  };
  window.localStorage.setItem("unisearch_profile", JSON.stringify({ _v: 2, selectedAdmissionChoices: choices }));
  window.localStorage.setItem(COMPARE_ADMISSION_CHOICES_KEY, JSON.stringify(choices));
  window.APP_STATIC_SNAPSHOT = false;
  resetStaticSnapshotCache();
});

test("an active snapshot supplies membership without using the live API", async (t) => {
  window.APP_STATIC_SNAPSHOT = true;
  const request = t.mock.method(global, "fetch", async () => ({
    ok: true,
    json: async () => ({ schema_version: "static-snapshot-1.1", reviewed_ids: ["snapshot-university"] }),
  }));

  await ensureAdmissionsMembership();

  assert.equal(isReviewedAdmissionsId("snapshot-university"), true);
  assert.equal(request.mock.callCount(), 1);
  assert.match(String(request.mock.calls[0].arguments[0]), /\/snapshot\/manifest\.json$/);
});

test("an unavailable live list leaves legacy profile and comparison choices intact", async (t) => {
  t.mock.method(global, "fetch", async () => { throw new TypeError("Network unavailable"); });

  await ensureAdmissionsMembership();

  assert.deepEqual(Object.keys(loadProfile().selectedAdmissionChoices), Object.keys(choices));
  assert.deepEqual([...readCompareAdmissionChoices().keys()], Object.keys(choices));
});

test("live membership is shared before direct-entry profile and comparison migrations", async (t) => {
  const request = t.mock.method(global, "fetch", async () => ({
    ok: true,
    json: async () => ({ reviewed_ids: ["newly-reviewed"] }),
  }));

  const [profile, comparison] = await Promise.all([
    ensureAdmissionsMembership().then(loadProfile),
    ensureAdmissionsMembership().then(readCompareAdmissionChoices),
  ]);
  await ensureAdmissionsMembership();
  const reloaded = await import("../../frontend/javascript/utils/admissions-membership.js?reload");
  await reloaded.ensureAdmissionsMembership();

  assert.equal(request.mock.callCount(), 1);
  assert.match(String(request.mock.calls[0].arguments[0]), /\/universities\/admissions\/reviewed-ids$/);
  assert.deepEqual(profile.admissionChoiceResetNotices, ["newly-reviewed"]);
  assert.deepEqual(Object.keys(profile.selectedAdmissionChoices), ["legacy-university"]);
  assert.equal(reloaded.isReviewedAdmissionsId("newly-reviewed"), true);
  assert.deepEqual([...comparison.keys()], ["legacy-university"]);
  assert.deepEqual(Object.keys(JSON.parse(window.localStorage.getItem(COMPARE_ADMISSION_CHOICES_KEY))), ["legacy-university"]);
});
