import "./setup.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
import { initTestI18n } from "./helpers/i18n-test-loader.mjs";

const i18n = await import("../../frontend/javascript/i18n.js");
const { aiName } = await import("../../frontend/javascript/utils/runtime.js");

test("the requirements match display name follows the active UI language", async () => {
  await initTestI18n(i18n, { namespaces: ["common"] });
  assert.equal(aiName("chance"), "Minimum requirements match");

  i18n.setLanguage("rus", { persist: false, emit: false });
  assert.equal(aiName("chance"), "Соответствие минимальным требованиям");

  i18n.setLanguage("kaz", { persist: false, emit: false });
  assert.equal(aiName("chance"), "Ең төменгі талаптарға сәйкестік");
  assert.equal(aiName("fit"), "UniFit");
});
