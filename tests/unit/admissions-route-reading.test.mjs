import "./setup.mjs";
import { initTestI18n } from "./helpers/i18n-test-loader.mjs";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

global.fetch = async url => ({ ok: true, text: () => readFile(new URL(`../../frontend/${String(url).split("?")[0]}`, import.meta.url), "utf8") });
const i18n = await import("../../frontend/javascript/i18n.js");
const { focusesSelection, readableFacts, requirementRecordsByFact } = await import("../../frontend/javascript/pages/university/admissions-route-reading.js");
const { checklistItems, coveredRequirementFactIds, keyFactsChecklist } = await import("../../frontend/javascript/pages/university/admissions-checklist.js");
const { getReviewedDeadlineEvents } = await import("../../frontend/javascript/pages/university/reviewed-dates.js");
await initTestI18n(i18n);
i18n.setLanguage("eng", { emit: false });

const status = (publication, review = "verified") => ({ normalized_status: { publication, review } });
const fact = (id, extra = {}) => ({ id, topic: "requirements", value: {}, source_ids: [], scope: { option_ids: [], route_ids: [] },
  applicability: { option: "unknown", route: "unknown", status: "conditional" }, ...status("published"), ...extra });

test("each tier keeps the facts confirmed enough for it, and facts that do not apply never reach a block", () => {
  const resolved = { facts: [
    fact("published"),
    fact("limited", status("published_with_limits")),
    fact("unreviewed", status("published", "needs_resolution")),
    fact("mismatched", { applicability: { status: "mismatched" } }),
  ], fact_groups: { requirements: ["published", "limited", "unreviewed", "mismatched"], costs: ["limited"] } };
  const ids = options => readableFacts(resolved, options).map(row => row.id);
  assert.deepEqual(ids(), ["published"]);
  assert.deepEqual(ids({ tier: "reference" }), ["published", "limited"]);
  assert.deepEqual(ids({ tier: "any" }), ["published", "limited", "unreviewed"]);
  assert.deepEqual(ids({ groups: ["costs"], tier: "reference" }), ["limited"]);
  assert.throws(() => readableFacts(resolved, { tier: "draft" }), TypeError);
  const records = requirementRecordsByFact({ ...resolved, requirement_records: [{ fact_id: "published" }, { fact_id: "limited" }] });
  assert.deepEqual([...records.keys()], ["published"]);
});

test("a fact the server keeps through a shared route of the chosen route is about the choice, at any depth", () => {
  const resolved = { selected_option: { id: "cs" }, selected_route: { id: "coterm", shared_policy_context_ids: ["engineering"] } };
  // The server follows shared routes transitively; a second-level shared route is kept with an unknown route axis.
  const secondLevel = fact("central", { scope: { option_ids: [], route_ids: ["central-coterm"] } });
  const program = fact("program", { scope: { option_ids: ["cs"], route_ids: [] }, applicability: { option: "matched", route: "unknown", status: "conditional" } });
  const general = fact("general");
  assert.equal(focusesSelection(resolved, secondLevel), true);
  assert.equal(focusesSelection(resolved, program), true);
  assert.equal(focusesSelection(resolved, general), false);
  assert.equal(focusesSelection({ ...resolved, selected_route: null }, secondLevel), false);
  // The calendar no longer drops such a fact by checking only the direct shared routes.
  const dated = { ...secondLevel, topic: "deadlines" };
  const calendar = getReviewedDeadlineEvents({ ...resolved, context: { intended_entry_cycle: "2027 entry" }, facts: [dated], fact_groups: { deadlines: ["central"] },
    sources: [], date_records: [{ id: "central--d", fact_id: "central", event: "application", date: "2027-01-08" }] });
  assert.deepEqual(calendar.map(event => event.deadline), ["2027-01-08"]);
});

test("the English line follows one precedence on Overview and in the key facts", () => {
  const recommendation = fact("rec", { applicability: { option: "unknown", route: "matched", status: "conditional" } });
  const notRequired = fact("english");
  const resolved = { facts: [recommendation, notRequired], fact_groups: { requirements: ["rec", "english"] }, assessment: {},
    requirement_records: [
      { fact_id: "rec", category: "language_recommendation", presence: "strongly_recommended", non_native_english_only: true, exams: [{ exam_id: "IELTS", minimum: 7 }] },
      { fact_id: "english", category: "english_not_required" },
    ] };
  const profile = { languages: [] };
  // A published English requirement line leads; the recommendation is not shown beside it on either surface.
  assert.deepEqual(keyFactsChecklist(resolved, profile).map(item => item.factId), ["english"]);
  assert.deepEqual(checklistItems(resolved, profile).filter(item => item.kind === "language").map(item => item.factId), ["english"]);
  assert.deepEqual([...coveredRequirementFactIds(resolved, profile)], []);
  // Without that line, the recommendation is the English line in both places and counts as covered.
  const recommendationOnly = { ...resolved, facts: [recommendation], fact_groups: { requirements: ["rec"] } };
  assert.deepEqual(keyFactsChecklist(recommendationOnly, profile).map(item => item.kind), ["language_recommendation"]);
  assert.deepEqual(checklistItems(recommendationOnly, profile).map(item => item.factId), ["rec"]);
  assert.deepEqual([...coveredRequirementFactIds(recommendationOnly, profile)], ["rec"]);
});
