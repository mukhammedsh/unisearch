import "./setup.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
import { applyProfileFilterDefaults, profileFilterDefaults } from "../../frontend/javascript/pages/universities/profile-filter-defaults.js";

test("the profile suggests catalog level and funding values", () => {
  assert.deepEqual(profileFilterDefaults({ studyLevel: "Bachelor", fundingType: "grant" }), { study_level: "bachelor", funding_type: "grant" });
  assert.deepEqual(profileFilterDefaults({ studyLevel: "Any", fundingType: "any" }), { study_level: "", funding_type: "" });
  assert.deepEqual(profileFilterDefaults(null), { study_level: "", funding_type: "" });
});

test("the first time, only empty catalog filters take the profile values", () => {
  const defaults = { study_level: "bachelor", funding_type: "grant" };
  const filled = applyProfileFilterDefaults({ study_level: "", funding_type: "" }, undefined, defaults);
  assert.equal(filled.study_level, "bachelor");
  assert.equal(filled.funding_type, "grant");
  assert.equal(applyProfileFilterDefaults({ study_level: "master" }, undefined, defaults).study_level, "master");
});

test("a catalog choice stays until the profile value itself changes", () => {
  const seed = { study_level: "bachelor", funding_type: "" };
  const kept = applyProfileFilterDefaults({ study_level: "", funding_type: "paid" }, seed, seed);
  assert.equal(kept.study_level, "");
  assert.equal(kept.funding_type, "paid");

  const changed = applyProfileFilterDefaults({ study_level: "", funding_type: "paid" }, seed, { study_level: "master", funding_type: "" });
  assert.equal(changed.study_level, "master");
  assert.equal(changed.funding_type, "paid");
  assert.deepEqual(changed.profile_seed, { study_level: "master", funding_type: "" });
});
