import "./setup.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
import { applyProfileLevelDefault } from "../../frontend/javascript/pages/universities/profile-filter-defaults.js";

test("the first time, only an empty level filter takes the profile level", () => {
  assert.deepEqual(applyProfileLevelDefault("", undefined, "bachelor"), { study_level: "bachelor", profile_level_seed: "bachelor" });
  assert.equal(applyProfileLevelDefault("master", undefined, "bachelor").study_level, "master");
  assert.equal(applyProfileLevelDefault("", undefined, "").study_level, "");
});

test("a catalog level stays until the profile level itself changes", () => {
  assert.equal(applyProfileLevelDefault("", "bachelor", "bachelor").study_level, "");
  assert.equal(applyProfileLevelDefault("doctorate", "bachelor", "bachelor").study_level, "doctorate");
  assert.deepEqual(applyProfileLevelDefault("", "bachelor", "master"), { study_level: "master", profile_level_seed: "master" });
  assert.equal(applyProfileLevelDefault("master", "bachelor", "").study_level, "");
});
