import "./setup.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { badgeClass, badgeTone } from "../../frontend/javascript/components/badge.js";

const foundationCss = fs.readFileSync(
  path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../frontend/css/shared/01-foundation.css"),
  "utf8",
);

test("badge tones map renderer meanings to the shared modifiers", () => {
  assert.equal(badgeTone("warn"), "warning");
  assert.equal(badgeTone("good"), "success");
  assert.equal(badgeTone("positive"), "success");
  assert.equal(badgeTone("muted"), "neutral");
  assert.equal(badgeTone(" Accent "), "accent");
  assert.equal(badgeTone("unknown"), "neutral");
  assert.equal(badgeTone(undefined), "neutral");
  assert.equal(badgeClass("neutral"), "ui-badge");
  assert.equal(badgeClass("warn", "hook"), "ui-badge ui-badge--warning hook");
});

test("every modifier a badge tone produces is styled in the foundation", () => {
  for (const tone of ["accent", "success", "warning", "danger", "info", "warn", "good", "muted"]) {
    const modifier = badgeClass(tone).split(" ").find((name) => name.startsWith("ui-badge--"));
    if (!modifier) continue;
    assert.match(foundationCss, new RegExp(`\\.${modifier} \\{[^}]*--ui-badge-bg:`), `${modifier} has no background`);
  }
});
