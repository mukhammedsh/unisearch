import test from "node:test";
import assert from "node:assert/strict";
import { inspectMarkupFile } from "../../scripts/check-ui-primitives.mjs";

test("accepts compliant .ui-input, .ui-switch, .ui-select, and .ui-btn controls", () => {
  const html = `
    <div class="ui-input-composite ui-input-composite--lg">
      <input id="q" class="ui-input" type="search" />
      <button type="button" class="ui-btn ui-btn--icon ui-btn--ghost" aria-label="Clear">x</button>
    </div>
    <textarea class="ui-input ui-input--textarea"></textarea>
    <select class="ui-select ui-select--lg"><option>A</option></select>
    <input type="checkbox" role="switch" class="ui-switch" />
    <button type="button" class="ui-btn ui-btn--primary">Save</button>
  `;
  const result = inspectMarkupFile(html, "sample.html");
  assert.equal(result.violations.length, 0);
  assert.deepEqual(result.counts.inputs, { total: 2, adopted: 2 });
  assert.deepEqual(result.counts.switches, { total: 1, adopted: 1 });
  assert.deepEqual(result.counts.selects, { total: 1, adopted: 1 });
  assert.deepEqual(result.counts.buttons, { total: 2, adopted: 2, structuralExcluded: 0 });
});

test("excludes structural tab, segmented, and tooltip buttons without requiring .ui-btn", () => {
  const html = `
    <div role="tablist">
      <button type="button" class="ui-tabs__tab d-tab-btn" role="tab">Overview</button>
      <button type="button" class="ui-segmented__item active">List</button>
      <button type="button" class="ui-tooltip-trigger" aria-label="Info">i</button>
      <button type="button" class="program-card__toggle">Program</button>
    </div>
  `;
  const result = inspectMarkupFile(html, "tabs.html");
  assert.equal(result.violations.length, 0);
  assert.equal(result.counts.buttons.total, 0);
  assert.equal(result.counts.buttons.structuralExcluded, 4);
});

test("requires .ui-tabs__tab on every role=tab button except the tour step dots", () => {
  const html = `
    <div role="tablist">
      <button type="button" class="ui-tabs__tab" role="tab">Overview</button>
      <button type="button" class="u-tour-steps__item" role="tab">1</button>
      <button type="button" class="page-tab" role="tab">Programs</button>
    </div>
    <div class="ui-tabs" role="group"><button type="button" class="ui-tabs__tab" aria-pressed="true">All</button></div>
  `;
  const result = inspectMarkupFile(html, "tabs.html");
  assert.deepEqual(result.counts.tabs, { total: 2, adopted: 1 });
  assert.equal(result.violations.length, 1);
  assert.match(result.violations[0].reason, /\.ui-tabs__tab/);
  assert.equal(result.counts.buttons.total, 0, "tab and filter-tab buttons are structural");
});

test("flags unstyled inputs, missing input types, unstyled selects, and unstyled action buttons", () => {
  const html = `
    <input id="missingType" class="ui-input" />
    <input id="rawInput" type="text" class="page-input" />
    <textarea id="rawTextarea"></textarea>
    <select id="rawSelect"></select>
    <input id="rawSwitch" type="checkbox" role="switch" />
    <button id="rawButton" type="button" class="page-submit">Submit</button>
  `;
  const result = inspectMarkupFile(html, "bad.html");
  assert.equal(result.violations.length, 6);
  assert.match(result.violations[0].reason, /Missing explicit type/);
  assert.match(result.violations[1].reason, /\.ui-input/);
  assert.match(result.violations[2].reason, /\.ui-input/);
  assert.match(result.violations[3].reason, /\.ui-select/);
  assert.match(result.violations[4].reason, /\.ui-switch/);
  assert.match(result.violations[5].reason, /\.ui-btn/);
});

test("reports retired component classes in markup, scripts, and CSS selectors", async () => {
  const { findRetiredClassUsage } = await import("../../scripts/check-ui-primitives.mjs");
  const retired = new Map([["old-tip", ".ui-tooltip-wrap"]]);
  const html = `<span class="old-tip"></span><span class="old-tip-extra"></span><!-- old-tip -->`;
  const js = `// old-tip\nroot.querySelector(".old-tip");`;
  const css = `/* .old-tip */\n.old-tip, .old-tipper { color: red; }\n.x { content: "old-tip"; }`;
  assert.equal(findRetiredClassUsage(html, "a.html", retired).length, 1);
  assert.deepEqual(findRetiredClassUsage(js, "a.js", retired).map((v) => v.line), [2]);
  const cssHits = findRetiredClassUsage(css, "a.css", retired);
  assert.deepEqual(cssHits.map((v) => v.line), [2]);
  assert.match(cssHits[0].reason, /\.ui-tooltip-wrap/);
});

test("requires .ui-dialog on dialog markup except the full-viewport photo viewer", () => {
  const html = `
    <dialog class="ui-dialog motion-top-layer" id="ok"></dialog>
    <dialog class="d-photo-viewer motion-top-layer"></dialog>
    <dialog class="page-modal" id="bad"></dialog>
  `;
  const result = inspectMarkupFile(html, "dialogs.html");
  assert.deepEqual(result.counts.dialogs, { total: 2, adopted: 1 });
  assert.equal(result.violations.length, 1);
  assert.match(result.violations[0].reason, /\.ui-dialog/);
});
