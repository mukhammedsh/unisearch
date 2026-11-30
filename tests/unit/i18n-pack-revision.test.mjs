import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { computeI18nPackRevision } from "../../scripts/i18n-pack-revision.mjs";

// Cached locale namespace packs are keyed by I18N_PACK_REVISION. A localization change that keeps the old revision
// leaves readers with a stale cache, so new keys render as empty text until the browser tab is closed.
test("the locale pack revision matches all JSON localization namespaces", async () => {
  const expected = await computeI18nPackRevision(new URL("../../frontend/Localization", import.meta.url));
  const source = await readFile(new URL("../../frontend/javascript/i18n.js", import.meta.url), "utf8");
  const revision = source.match(/const I18N_PACK_REVISION = "([^"]+)"/)?.[1];
  assert.equal(revision, expected, `Localization files changed: run "npm run fix:i18n" (sets I18N_PACK_REVISION to "${expected}").`);
});
