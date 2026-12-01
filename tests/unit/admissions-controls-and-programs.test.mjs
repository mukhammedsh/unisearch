import "./setup.mjs";
import { initTestI18n } from "./helpers/i18n-test-loader.mjs";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

global.fetch = async (url) => ({
  ok: true,
  text: () => readFile(new URL(`../../frontend/${String(url).split("?")[0]}`, import.meta.url), "utf8"),
});
const i18n = await import("../../frontend/javascript/i18n.js");
const { setLanguage } = i18n;
await initTestI18n(i18n);
setLanguage("eng", { emit: false });

import { raw } from "../../frontend/javascript/utils/html.js";
import {
  ADMISSIONS_TARGETS,
  applyStudyOptionToContext,
  buildPreviewContext,
  clearStaleAutoCycle,
  firstYearSharedRoute,
  isRecognizedAdmissionCycle,
  resolveAutoSingleCycle,
  resolveAutoSingleRoute,
} from "../../frontend/javascript/pages/university/admissions-context.js";
import {
  renderAdmissionsControlsHtml,
  renderAdmissionsEmptyHtml,
  renderAdmissionsFailureHtml,
  renderAdmissionsLoadingHtml,
  renderAdmissionsPromptHtml,
  renderAssessmentPromptHtml,
  renderProfileProgramButtonsHtml,
  renderSelectFieldHtml,
  renderSelectOptionsHtml,
  renderSelectionSummaryHtml,
  renderSharedRouteButtonsHtml,
  renderTabPromptHtml,
} from "../../frontend/javascript/pages/university/admissions-controls-render.js";
import {
  renderProfileSuggestionsHtml,
  renderProgramListHtml,
  renderProgramPreviewBodyHtml,
  renderProgramSelectActionHtml,
  renderProgramsShellHtml,
  renderProgramToggleHtml,
  renderStudyInfoHtml,
  renderStudyOverviewHtml,
  renderStudySourcesHtml,
} from "../../frontend/javascript/pages/university/admissions-programs-render.js";

test("firstYearSharedRoute selects only the first undergraduate first-year non-funding route with options", () => {
  assert.equal(firstYearSharedRoute(null), null);
  assert.equal(firstYearSharedRoute([]), null);
  assert.equal(
    firstYearSharedRoute([
      { id: "grant", applicant_route: "first_year", classification: "financial_support_application", levels: ["undergraduate"], option_ids: ["a"] },
      { id: "midyear", applicant_route: "first_year", classification: "institution_wide", levels: ["undergraduate"], option_ids: [] },
      { id: "grad", applicant_route: "first_year", classification: "institution_wide", levels: ["masters"], option_ids: ["a"] },
      { id: "fy", applicant_route: "first_year", classification: "institution_wide", levels: ["undergraduate"], option_ids: ["a"] },
    ])?.id,
    "fy",
  );
});

test("cycle recognition and auto-resolution helpers handle single routes, single cycles, and stale auto cycles", () => {
  assert.equal(isRecognizedAdmissionCycle("Fall 2027"), true);
  assert.equal(isRecognizedAdmissionCycle("2027/28 entry"), true);
  assert.equal(isRecognizedAdmissionCycle("осенний набор 2027"), true);
  assert.equal(isRecognizedAdmissionCycle("someday soon"), false);

  const ctx = { study_option_id: "opt-1", application_route_id: "r-1", intended_entry_cycle: "Fall 2027" };
  const auto = { cycle: "Fall 2027", route: "r-1", option: "opt-1" };
  assert.deepEqual(clearStaleAutoCycle(ctx, auto), auto);
  assert.equal(ctx.intended_entry_cycle, "Fall 2027");

  ctx.application_route_id = "r-2";
  assert.equal(clearStaleAutoCycle(ctx, auto), null);
  assert.equal(ctx.intended_entry_cycle, "");

  const manualCtx = { study_option_id: "opt-1", application_route_id: "r-1", intended_entry_cycle: "Spring 2028" };
  assert.equal(clearStaleAutoCycle(manualCtx, auto), null);
  assert.equal(manualCtx.intended_entry_cycle, "Spring 2028");
  assert.equal(clearStaleAutoCycle(manualCtx, null), null);

  const onlyWayIn = resolveAutoSingleRoute(
    { application_route_id: "" },
    {
      selected_option: { id: "cs" },
      selected_route: null,
      available_routes: [
        { id: "apply-cs", classification: "program_specific" },
        { id: "grant", classification: "financial_support_application" },
      ],
      context_applicability: { option: "matched" },
    },
  );
  assert.equal(onlyWayIn?.id, "apply-cs");
  assert.equal(resolveAutoSingleRoute({ application_route_id: "apply-cs" }, { selected_option: { id: "cs" }, available_routes: [{ id: "apply-cs" }] }), null);
  assert.equal(resolveAutoSingleRoute({ application_route_id: "" }, { selected_option: { id: "cs" }, available_routes: [{ id: "a" }], context_applicability: { level: "mismatched" } }), null);

  assert.equal(
    resolveAutoSingleCycle(
      { intended_entry_cycle: "" },
      { assessment: { reason: "entry_cycle_required" }, facts: [{ id: "f1", scope: { cycle: "Fall 2027" } }], fact_groups: { requirements: ["f1"] } },
    ),
    "Fall 2027",
  );
  assert.equal(resolveAutoSingleCycle({ intended_entry_cycle: "Fall 2028" }, { assessment: { reason: "entry_cycle_required" } }), "");
});

test("applyStudyOptionToContext and buildPreviewContext transition route and study level cleanly", () => {
  const sharedRoutes = [{ id: "grant-aid", classification: "financial_support_application" }];
  const base = { study_option_id: "", application_route_id: "default-fy", study_level: "undergraduate", intended_entry_cycle: "Fall 2027" };

  // Default first-year route is cleared when moving to a specific program.
  const nextDefault = applyStudyOptionToContext(base, { id: "cs", levels: ["undergraduate"], route_ids: ["default-fy", "cs-route"] }, { defaultRouteId: "default-fy", sharedRoutes });
  assert.equal(nextDefault.study_option_id, "cs");
  assert.equal(nextDefault.application_route_id, "");
  assert.equal(nextDefault.study_level, "undergraduate");

  // Financial support route is cleared; supported explicit route is kept; multi-level option inherits filterLevel.
  const fromSupport = applyStudyOptionToContext({ ...base, application_route_id: "grant-aid" }, { id: "math", levels: ["undergraduate", "masters"], route_ids: ["grant-aid"] }, { sharedRoutes, filterLevel: "masters" });
  assert.equal(fromSupport.application_route_id, "");
  assert.equal(fromSupport.study_level, "masters");

  const keptShared = applyStudyOptionToContext({ ...base, application_route_id: "nu-ug" }, { id: "cs", levels: ["undergraduate"], route_ids: ["nu-ug"] }, { sharedRoutes });
  assert.equal(keptShared.application_route_id, "nu-ug");

  const previewSingle = buildPreviewContext(base, { id: "mba", levels: ["masters"] });
  assert.deepEqual(previewSingle, {
    study_option_id: "mba",
    application_route_id: "",
    study_level: "masters",
    intended_entry_cycle: "",
    fee_status_context: "unknown",
  });
  assert.equal(buildPreviewContext(base, { id: "multi", levels: ["undergraduate", "masters"] }).study_level, "");
});

test("control primitives render escaped select, state, shared route, and profile program button markup", () => {
  const selectMarkup = String(renderSelectFieldHtml({
    id: "testSelect",
    caption: "Choose <option> & '1'",
    values: [["2026-27", "2026-27 <Fall>"]],
    selected: "2026-27",
    disabled: true,
    help: raw('<span class="help">?</span>'),
  }));
  assert.match(selectMarkup, /for="testSelect"/);
  assert.match(selectMarkup, /aria-label="Choose &lt;option&gt; &amp; &#039;1&#039;"/);
  assert.match(selectMarkup, /<option value="2026-27" selected>2026\u201327 &lt;Fall&gt;<\/option>/);
  assert.match(selectMarkup, /disabled/);
  assert.match(selectMarkup, /<span class="help">\?<\/span>/);
  assert.equal(String(renderSelectOptionsHtml([["a", "A"]], "b")), `<option value="a" >A</option>`);

  assert.match(String(renderAdmissionsEmptyHtml("<none>")), /&lt;none&gt;/);
  assert.match(String(renderAdmissionsLoadingHtml()), /role="status"/);
  assert.match(String(renderAdmissionsFailureHtml("programs")), /data-admissions-retry="programs"/);
  assert.match(String(renderAdmissionsPromptHtml("Pick one", raw('<button class="ui-btn">Go</button>'))), /admissions-state--prompt/);

  const routeBtns = String(renderSharedRouteButtonsHtml([
    { id: "r1", title: "First-Year", applicant_route: "first_year", classification: "institution_wide" },
    { id: "aid", title: "Aid", classification: "financial_support_application" },
  ]));
  assert.match(routeBtns, /data-prompt-shared-route="r1"/);
  assert.doesNotMatch(routeBtns, /data-prompt-shared-route="aid"/);

  const items = [
    { id: "p1", title: "Computer Science", levels: ["undergraduate"], awards: ["BSc"] },
    { id: "p2", title: "Physics", levels: ["undergraduate", "masters"], awards: [] },
    { id: "p3", title: "Biology", levels: ["masters"], awards: [] },
    { id: "p4", title: "Chemistry", levels: ["masters"], awards: [] },
  ];
  const profileBtns = String(renderProfileProgramButtonsHtml(items, { filterMajor: "Computer Science", search: "" }));
  assert.match(profileBtns, /data-prompt-program="p1"/);
  assert.match(profileBtns, /data-prompt-program="p3"/);
  assert.doesNotMatch(profileBtns, /data-prompt-program="p4"/);
  assert.equal(String(renderProfileProgramButtonsHtml(items, { filterMajor: "CS", search: "bio" })), "");
  assert.equal(String(renderProfileProgramButtonsHtml(items, { filterMajor: "", search: "" })), "");
});

test("renderSelectionSummaryHtml formats selected program, shared route, pending route, and aria-expanded states", () => {
  const option = { id: "cs", title: "Computer Science", awards: ["BS"], levels: ["undergraduate"] };
  const route = { id: "fy", title: "First-Year", applicant_route: "first_year", classification: "institution_wide" };
  const resolved = { available_routes: [route] };
  const context = { study_level: "undergraduate", intended_entry_cycle: "Fall 2027", fee_status_context: "self_reported_international_overseas" };

  const ready = String(renderSelectionSummaryHtml({ option, route, resolved, context, status: "ready", editorHidden: true }));
  assert.match(ready, /Computer Science/);
  assert.match(ready, /aria-expanded="false"/);
  assert.match(ready, /data-admissions-open-tab="tab-admission"/);

  const noRouteYet = String(renderSelectionSummaryHtml({ option, route: null, resolved, context: { fee_status_context: "unknown" }, status: "ready", editorHidden: false }));
  assert.match(noRouteYet, /aria-expanded="true"/);

  const sharedOnly = String(renderSelectionSummaryHtml({ option: null, route, resolved, context: { study_level: "undergraduate", fee_status_context: "unknown" }, status: "ready" }));
  assert.match(sharedOnly, /admissions-selection__primary/);

  const noAvailable = String(renderSelectionSummaryHtml({ option, route: null, resolved: { available_routes: [] }, context: { fee_status_context: "unknown" }, status: "ready" }));
  assert.match(noAvailable, /admissions-selection__text/);
});

test("renderAdmissionsControlsHtml renders shared routes with preparation entries, special routes, filters, save status, and error states", () => {
  const sharedRoutes = [
    { id: "nu:first-year", title: "Undergraduate", applicant_route: "first_year", classification: "institution_wide", levels: ["undergraduate"], option_ids: ["cs"] },
    { id: "nu:transfer", title: "Transfer", applicant_route: "transfer", classification: "institution_wide", levels: ["undergraduate"], option_ids: ["cs"] },
  ];
  const prepEntries = [{ id: "nu-foundation", title: "Foundation Year", levels: ["preparation"], route_ids: ["nu:first-year"] }];

  const sharedView = renderAdmissionsControlsHtml({
    context: { study_option_id: "", application_route_id: "", study_level: "", intended_entry_cycle: "", fee_status_context: "unknown" },
    resolved: null,
    sharedRoutes,
    preparationEntries: prepEntries,
    items: [],
    status: "ready",
    legacyPending: true,
    resetPending: true,
  });
  const sharedHtml = String(sharedView.markup);
  assert.equal(sharedView.rootHidden, false);
  assert.match(sharedHtml, /data-admission-reset-notice/);
  assert.match(sharedHtml, /data-shared-route="nu:first-year"/);
  assert.match(sharedHtml, /data-preparation-entry="nu-foundation"/);
  // Preparation option is spliced right after the first shared route.
  assert.ok(sharedHtml.indexOf("nu:first-year") < sharedHtml.indexOf("nu-foundation"));
  assert.ok(sharedHtml.indexOf("nu-foundation") < sharedHtml.indexOf("nu:transfer"));

  // Program with multiple routes including Stanford CS special routes and advanced cycle/fee fields.
  const csOption = { id: "stanford-option-cs-ms", title: "Computer Science MS", levels: ["masters"], route_ids: ["grad-regular", "engineering-doerr-evidence:cs-coterm"] };
  const routes = [
    { id: "grad-regular", title: "Graduate Admission", classification: "program_specific" },
    { id: "engineering-doerr-evidence:cs-coterm", title: "Coterm", classification: "internal" },
  ];
  const resolvedMulti = {
    selected_option: csOption,
    selected_route: null,
    available_routes: routes,
    context_applicability: { option: "matched", route: "matched", level: "matched" },
    facts: [
      { id: "f1", scope: { cycle: "Fall 2027", fee_status: ["Home", "Overseas"] } },
      { id: "f2", scope: { cycle: "Spring 2028", fee_status: [] } },
    ],
    fact_groups: { requirements: ["f1", "f2"] },
  };
  const multiView = renderAdmissionsControlsHtml({
    context: { study_option_id: csOption.id, application_route_id: "", study_level: "masters", intended_entry_cycle: "Fall 2027", fee_status_context: "self_reported_home_domestic" },
    resolved: resolvedMulti,
    sharedRoutes: [],
    preparationEntries: [],
    items: [csOption],
    status: "ready",
    advancedOpen: true,
    saveStatus: "apply_before_save",
    contextDirty: true,
    savedChoice: { studyOptionId: csOption.id, applicationRouteId: "grad-regular", studyLevel: "masters", intendedEntryCycle: "Spring 2028", feeStatusContext: "unknown" },
  });
  const multiHtml = String(multiView.markup);
  assert.match(multiHtml, /data-route-options/);
  assert.match(multiHtml, /admissions-special-routes/);
  assert.match(multiHtml, /id="admissionsCycle"[^>]*type="text"/);
  assert.match(multiHtml, /<select id="admissionsFee"/);

  // Readable selected route with saved other choice & noRoute / error / incompatible branches.
  const readableView = renderAdmissionsControlsHtml({
    context: { study_option_id: csOption.id, application_route_id: "grad-regular", study_level: "masters", intended_entry_cycle: "Fall 2027", fee_status_context: "unknown" },
    resolved: { ...resolvedMulti, selected_route: routes[0] },
    sharedRoutes: [],
    preparationEntries: [],
    items: [csOption],
    savedChoice: { studyOptionId: csOption.id, applicationRouteId: "grad-regular", studyLevel: "masters", intendedEntryCycle: "Spring 2028", feeStatusContext: "unknown" },
  });
  assert.equal(readableView.canSave, true);
  assert.match(String(readableView.markup), /data-saved-context/);

  const noRouteView = renderAdmissionsControlsHtml({
    context: { study_option_id: "opt-closed", application_route_id: "", study_level: "masters", intended_entry_cycle: "", fee_status_context: "unknown" },
    resolved: {
      selected_option: { id: "opt-closed", title: "Closed Program", source_ids: ["src1"] },
      selected_route: null,
      available_routes: [],
      context_applicability: { option: "matched" },
      sources: [{ id: "src1", url: "https://example.edu/course" }],
    },
    sharedRoutes: [],
    preparationEntries: [],
    items: [],
  });
  assert.match(String(noRouteView.markup), /data-no-application-route/);
  const noRouteHref = String(noRouteView.markup).match(/href="([^"]+)"/)?.[1];
  assert.equal(noRouteHref, "https://example.edu/course");

  const errorView = renderAdmissionsControlsHtml({
    context: { study_option_id: "", application_route_id: "", study_level: "", intended_entry_cycle: "", fee_status_context: "unknown" },
    resolved: null,
    sharedRoutes: [],
    preparationEntries: [],
    items: [],
    status: "error",
  });
  assert.match(String(errorView.markup), /data-admissions-retry="context"/);
});

test("renderAssessmentPromptHtml and renderTabPromptHtml select shared-route or program-browse prompts", () => {
  const sharedRoutes = [{ id: "fy", title: "First-Year", applicant_route: "first_year", classification: "institution_wide" }];
  const items = [{ id: "cs", title: "Computer Science", levels: ["undergraduate"], awards: [] }];

  const assessShared = renderAssessmentPromptHtml({ option: null, resolved: null, sharedRoutes, preparationEntries: [], items });
  assert.equal(assessShared.kind, "shared");
  assert.equal(assessShared.mainRoute.id, "fy");
  assert.match(String(assessShared.markup), /data-check-shared-route="fy"/);

  const assessBrowse = renderAssessmentPromptHtml({ option: null, resolved: null, sharedRoutes: [], preparationEntries: [], items, filterMajor: "Computer Science", search: "" });
  assert.equal(assessBrowse.kind, "browse");
  assert.equal(assessBrowse.canChooseRoute, false);
  assert.match(String(assessBrowse.markup), /data-prompt-program="cs"/);
  assert.match(String(assessBrowse.markup), /data-prompt-browse/);

  const tabShared = renderTabPromptHtml({ option: null, resolved: null, sharedRoutes, items });
  assert.equal(tabShared.kind, "shared");
  assert.match(String(tabShared.markup), /data-prompt-shared-route="fy"/);
  assert.match(String(tabShared.markup), /data-prompt-programs/);

  const tabRoute = renderTabPromptHtml({ option: items[0], resolved: { available_routes: sharedRoutes }, sharedRoutes: [], items });
  assert.equal(tabRoute.kind, "browse");
  assert.equal(tabRoute.canChooseRoute, true);
  assert.match(String(tabRoute.markup), /data-prompt-browse/);
});

test("programs renderers produce escaped shell, toggle, select action, restricted list, and study details markup", () => {
  const shell = String(renderProgramsShellHtml({
    search: 'cs"<>',
    filterMajor: "",
    filterLevel: "",
    majorOptions: [["", "All subjects"], ["Computer Science", "Computer Science"]],
    levels: ["undergraduate", "masters"],
  }));
  assert.match(shell, /id="admissionsSearchForm"/);
  assert.match(shell, /id="admissionsMajor"/);
  assert.match(shell, /id="admissionsStudyLevel"/);
  assert.match(shell, /id="admissionsProgramList"/);
  assert.match(shell, /value="cs&quot;&lt;&gt;"/);

  assert.equal(String(renderProfileSuggestionsHtml({})), "");
  assert.match(String(renderProfileSuggestionsHtml({ search: "ai" })), /data-show-all-programs/);

  const option = {
    id: "mit-6-3",
    title: "Computer Science & Engineering <X> (Course 6-3)",
    levels: ["undergraduate"],
    awards: ["SB"],
    entry: "external",
  };
  const toggleHtml = String(renderProgramToggleHtml(option));
  assert.match(toggleHtml, /data-study-option="mit-6-3"/);
  assert.match(toggleHtml, /&lt;X&gt;/);
  assert.match(toggleHtml, /program-card__summary/);
  assert.match(toggleHtml, /6\u20113/);

  const prefixedOption = {
    id: "prefixed-ug",
    title: "Undergraduate: Liberal Arts",
    levels: ["undergraduate"],
    awards: [],
    entry: "external",
  };
  const prefixedHtml = String(renderProgramToggleHtml(prefixedOption));
  assert.match(prefixedHtml, /program-card__title">Liberal Arts</);

  const unselectedBtn = String(renderProgramSelectActionHtml(option, "other"));
  assert.match(unselectedBtn, /data-select-study-option="mit-6-3"/);
  assert.doesNotMatch(unselectedBtn, /is-selected-program/);

  const selectedBtn = String(renderProgramSelectActionHtml(option, "mit-6-3"));
  assert.match(selectedBtn, /is-selected-program/);
  assert.match(selectedBtn, /data-selected-study-option="mit-6-3"/);

  assert.match(String(renderProgramPreviewBodyHtml()), /data-study-overview/);
  assert.match(String(renderProgramListHtml([], "")), /admissions-state/);

  const restrictedOption = { id: "internal-meng", title: "MEng", levels: ["masters"], awards: ["MEng"], entry: "internal" };
  const listHtml = String(renderProgramListHtml([option, restrictedOption], "mit-6-3"));
  assert.match(listHtml, /admissions-programs__restricted/);
  assert.match(listHtml, /\(1\)/);

  assert.match(String(renderStudyOverviewHtml(null, "loading")), /role="status"/);
  assert.match(String(renderStudyOverviewHtml(null, "error")), /data-admissions-retry="context"/);
  assert.equal(String(renderStudyInfoHtml(null, "loading", ADMISSIONS_TARGETS.admissionsStudyInfo)), "");
  assert.equal(String(renderStudySourcesHtml(null, "loading", false)), "");

  const readyData = {
    selected_option: { ...option, format: { language: ["English"] }, source_ids: ["s1"] },
    selected_route: null,
    facts: [],
    fact_groups: {},
    sources: [{ id: "s1", title: "Official", url: "https://example.edu/6-3" }],
  };
  assert.match(String(renderStudyOverviewHtml(readyData, "ready")), /English/);
  assert.equal(typeof String(renderStudyInfoHtml(readyData, "ready", ADMISSIONS_TARGETS.admissionsStudyInfo)), "string");
  assert.match(String(renderStudySourcesHtml(readyData, "ready", false)), /admissions-programs__references/);
});
