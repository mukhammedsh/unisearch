import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { findDuplicateJsonKeys, validateLocalizationNamespaces } from "../../scripts/i18n-check.mjs";

function writeJsonTree(rootDir, tree) {
  for (const [relPath, content] of Object.entries(tree)) {
    const absPath = path.join(rootDir, relPath);
    fs.mkdirSync(path.dirname(absPath), { recursive: true });
    fs.writeFileSync(absPath, typeof content === "string" ? content : JSON.stringify(content, null, 2), "utf8");
  }
}

test("findDuplicateJsonKeys detects duplicate keys in root and nested plural objects", () => {
  const clean = JSON.stringify({ a: "1", b: { one: "x", other: "y" } }, null, 2);
  assert.deepEqual(findDuplicateJsonKeys(clean), []);

  const dupRoot = '{\n  "a": "1",\n  "a": "2"\n}';
  assert.equal(findDuplicateJsonKeys(dupRoot).length, 1);
  assert.equal(findDuplicateJsonKeys(dupRoot)[0].key, "a");

  const dupNested = '{\n  "cnt": {\n    "one": "1",\n    "one": "2",\n    "other": "3"\n  }\n}';
  assert.equal(findDuplicateJsonKeys(dupNested).length, 1);
  assert.equal(findDuplicateJsonKeys(dupNested)[0].key, "one");
});

test("validateLocalizationNamespaces passes on valid parity + plural objects and catches errors", (t) => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "unisearch-i18n-check-"));
  t.after(() => fs.rmSync(tempRoot, { recursive: true, force: true }));

  const validDir = path.join(tempRoot, "valid");
  writeJsonTree(validDir, {
    "eng/common.json": { "app.ok": "OK", "app.count": { one: "{count} item", other: "{count} items" } },
    "rus/common.json": {
      "app.ok": "Ок",
      "app.count": { one: "{count} элемент", few: "{count} элемента", many: "{count} элементов", other: "{count} элемента" },
    },
    "kaz/common.json": { "app.ok": "Жарайды", "app.count": { one: "{count} элемент", other: "{count} элемент" } },
  });

  const okReport = validateLocalizationNamespaces(validDir, { relBase: validDir });
  assert.deepEqual(okReport.jsonErrors, []);
  assert.deepEqual(okReport.duplicates, []);
  assert.deepEqual(okReport.collisions, []);
  assert.deepEqual(okReport.namespaceParityIssues, []);
  assert.deepEqual(okReport.missingInRu, []);
  assert.deepEqual(okReport.missingInKaz, []);
  assert.deepEqual(okReport.pluralIssues, []);
  assert.deepEqual(okReport.placeholderIssues, []);

  const brokenDir = path.join(tempRoot, "broken");
  writeJsonTree(brokenDir, {
    "eng/common.json": '{\n  "dup": "1",\n  "dup": "2",\n  "shared": "A",\n  "cnt": { "one": "{count} item", "other": "{count} items" }\n}',
    "eng/catalog.json": { shared: "Collision", only_eng: "Hi" },
    "rus/common.json": {
      dup: "1",
      shared: "A",
      cnt: { one: "{count} шт", other: "{wrong} шт" }, // missing few/many + wrong placeholder
    },
    "rus/catalog.json": { shared: "Collision" }, // missing only_eng
    "kaz/common.json": "{ bad json",
    "kaz/catalog.json": { shared: "Collision", only_eng: "Сәлем" },
  });

  const bad = validateLocalizationNamespaces(brokenDir, { relBase: brokenDir });
  assert.ok(bad.jsonErrors.some((msg) => msg.includes("kaz/common.json")));
  assert.ok(bad.duplicates.some((msg) => msg.includes("dup")));
  assert.ok(bad.collisions.some((msg) => msg.includes('"shared"')));
  assert.ok(bad.missingInRu.some((msg) => msg.includes("only_eng")));
  assert.ok(bad.pluralIssues.some((msg) => msg.includes('missing required plural category "few"')));
  assert.ok(bad.pluralIssues.some((msg) => msg.includes('missing required plural category "many"')));
  assert.ok(bad.placeholderIssues.some((msg) => msg.includes("rus/common.json: cnt.other")));
});
