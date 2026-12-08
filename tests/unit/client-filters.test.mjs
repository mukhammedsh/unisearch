import "./setup.mjs";
import assert from "node:assert/strict";
import test from "node:test";

import { passesClientFilters } from "../../frontend/javascript/pages/universities/client-filters.js";
import { hasReviewedAdmissions } from "../../frontend/javascript/utils/admissions-membership.js";

const reviewed = { id: "mit", admissions_catalog: { availability: "reviewed" } };
const legacy = { id: "oxford", admissions_catalog: { availability: "legacy_unreviewed" } };
const unknown = { id: "plain" };

test("only the reviewed contract counts as reviewed", () => {
  assert.equal(hasReviewedAdmissions(reviewed), true);
  assert.equal(hasReviewedAdmissions(legacy), false);
  assert.equal(hasReviewedAdmissions(unknown), false);
  assert.equal(hasReviewedAdmissions(null), false);
});

test("the list and the map keep the same universities for the saved and reviewed toggles", () => {
  const savedIds = new Set(["oxford", "mit"]);
  const keep = (filters) => [reviewed, legacy, unknown].filter(item => passesClientFilters(item, { savedIds, ...filters })).map(item => item.id);
  assert.deepEqual(keep({}), ["mit", "oxford", "plain"]);
  assert.deepEqual(keep({ onlyReviewed: true }), ["mit"]);
  assert.deepEqual(keep({ onlySaved: true }), ["mit", "oxford"]);
  assert.deepEqual(keep({ onlySaved: true, onlyReviewed: true }), ["mit"]);
  assert.equal(passesClientFilters({ id: " oxford " }, { onlySaved: true, savedIds }), true);
});
