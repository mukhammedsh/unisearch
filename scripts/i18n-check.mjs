#!/usr/bin/env node

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual } from "node:util";

const ROOT = process.cwd();
const FRONTEND_DIR = path.join(ROOT, "frontend");
const LOCALIZATION_DIR = path.join(FRONTEND_DIR, "Localization");
const LANG_BCP47 = {
  eng: "en",
  rus: "ru",
  kaz: "kk",
};
const VALID_PLURAL_CATEGORIES = new Set(["zero", "one", "two", "few", "many", "other"]);
const REQUIRED_PLURAL_CATEGORIES = Object.fromEntries(
  Object.entries(LANG_BCP47).map(([lang, bcp47]) => [
    lang,
    new Intl.PluralRules(bcp47).resolvedOptions().pluralCategories,
  ])
);
const ALLOWED_EXTRA_KEY_PREFIXES = ["university.description."];
// Narrow list of dynamic key prefixes that cannot be auto-detected from dot-containing
// template literals in source code (e.g. `cost_item_${key}` in frontend/javascript/pages/shared/finance.js).
const DYNAMIC_KEY_PREFIXES = [
  "cost_item_",
];

function walkFiles(dir, predicate, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const absPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkFiles(absPath, predicate, out);
      continue;
    }
    if (predicate(absPath, entry)) out.push(absPath);
  }
  return out;
}

function isPlainObject(value) {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

/**
 * Scans raw JSON text and reports any duplicate keys within the same JSON object
 * (JSON.parse silently keeps the last duplicate key).
 * @param {string} raw
 * @returns {Array<{ key: string, line: number }>}
 */
export function findDuplicateJsonKeys(raw) {
  const duplicates = [];
  let i = 0;
  let line = 1;
  const len = raw.length;

  function skipWs() {
    while (i < len) {
      const ch = raw[i];
      if (ch === "\n") {
        line += 1;
        i += 1;
      } else if (ch === " " || ch === "\t" || ch === "\r") {
        i += 1;
      } else {
        break;
      }
    }
  }

  function readString() {
    const startLine = line;
    const start = i;
    i += 1; // skip opening quote
    while (i < len) {
      const ch = raw[i];
      if (ch === "\\") {
        i += 2;
        continue;
      }
      if (ch === '"') {
        i += 1;
        return { value: JSON.parse(raw.slice(start, i)), line: startLine };
      }
      if (ch === "\n") line += 1;
      i += 1;
    }
    throw new SyntaxError(`Unterminated JSON string at line ${startLine}`);
  }

  function parseValue() {
    skipWs();
    if (i >= len) return;
    const ch = raw[i];
    if (ch === "{") {
      i += 1;
      const seen = new Set();
      skipWs();
      if (raw[i] === "}") {
        i += 1;
        return;
      }
      while (i < len) {
        skipWs();
        if (raw[i] !== '"') break;
        const { value: key, line: keyLine } = readString();
        if (seen.has(key)) duplicates.push({ key, line: keyLine });
        seen.add(key);
        skipWs();
        if (raw[i] === ":") i += 1;
        parseValue();
        skipWs();
        if (raw[i] === ",") {
          i += 1;
          continue;
        }
        if (raw[i] === "}") {
          i += 1;
          break;
        }
        break;
      }
      return;
    }
    if (ch === "[") {
      i += 1;
      skipWs();
      if (raw[i] === "]") {
        i += 1;
        return;
      }
      while (i < len) {
        parseValue();
        skipWs();
        if (raw[i] === ",") {
          i += 1;
          continue;
        }
        if (raw[i] === "]") {
          i += 1;
          break;
        }
        break;
      }
      return;
    }
    if (ch === '"') {
      readString();
      return;
    }
    while (i < len && !/[\s,}\]]/.test(raw[i])) {
      i += 1;
    }
  }

  parseValue();
  return duplicates;
}

function extractPlaceholders(value) {
  return [...String(value || "").matchAll(/\{[a-zA-Z0-9_]+\}/g)]
    .map((match) => match[0])
    .sort((left, right) => (left < right ? -1 : left > right ? 1 : 0));
}

function parseLocalizationJsonFile(filePath, relBase) {
  const relPath = path.relative(relBase, filePath).replace(/\\/g, "/");
  const raw = fs.readFileSync(filePath, "utf8");
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    return {
      ok: false,
      error: `${relPath}: invalid JSON (${error.message})`,
      keys: new Set(),
      values: new Map(),
      duplicates: [],
    };
  }
  if (!isPlainObject(parsed)) {
    return {
      ok: false,
      error: `${relPath}: root JSON value must be an object`,
      keys: new Set(),
      values: new Map(),
      duplicates: [],
    };
  }

  const duplicates = findDuplicateJsonKeys(raw).map((dup) => `${relPath}:${dup.line} (${dup.key})`);
  const keys = new Set();
  const values = new Map();
  for (const [key, value] of Object.entries(parsed)) {
    keys.add(key);
    values.set(key, value);
  }

  return { ok: true, error: null, keys, values, duplicates };
}

function validatePluralEntries(lang, nsName, values) {
  const issues = [];
  const requiredCategories = REQUIRED_PLURAL_CATEGORIES[lang] || ["other"];

  for (const [key, value] of values.entries()) {
    if (typeof value === "string") continue;
    if (!isPlainObject(value)) {
      issues.push(`${lang}/${nsName}.json: "${key}" must be a string or plural object`);
      continue;
    }

    const categories = Object.keys(value);
    if (categories.length === 0) {
      issues.push(`${lang}/${nsName}.json: "${key}" plural object is empty`);
      continue;
    }

    for (const cat of categories) {
      if (!VALID_PLURAL_CATEGORIES.has(cat)) {
        issues.push(`${lang}/${nsName}.json: "${key}" has invalid plural category "${cat}"`);
      } else if (typeof value[cat] !== "string") {
        issues.push(`${lang}/${nsName}.json: "${key}.${cat}" must be a string`);
      }
    }

    for (const req of requiredCategories) {
      if (!Object.hasOwn(value, req)) {
        issues.push(`${lang}/${nsName}.json: "${key}" missing required plural category "${req}" for ${lang}`);
      }
    }
  }

  return issues;
}

function findPlaceholderAndTypeMismatches(engValues, translatedValues, lang, nsName) {
  const issues = [];

  for (const [key, sourceValue] of engValues.entries()) {
    const translatedValue = translatedValues.get(key);
    if (translatedValue === undefined) continue;

    const sourceIsPlural = isPlainObject(sourceValue);
    const targetIsPlural = isPlainObject(translatedValue);
    if (sourceIsPlural !== targetIsPlural) {
      issues.push(`${lang}/${nsName}.json: ${key} (plural/string type mismatch vs eng)`);
      continue;
    }

    if (sourceIsPlural && targetIsPlural) {
      const expectedPlaceholders = extractPlaceholders(sourceValue.other ?? Object.values(sourceValue)[0]);
      for (const [cat, formValue] of Object.entries(sourceValue)) {
        if (!isDeepStrictEqual(expectedPlaceholders, extractPlaceholders(formValue))) {
          issues.push(`eng/${nsName}.json: ${key}.${cat}`);
        }
      }
      for (const [cat, formValue] of Object.entries(translatedValue)) {
        if (!isDeepStrictEqual(expectedPlaceholders, extractPlaceholders(formValue))) {
          issues.push(`${lang}/${nsName}.json: ${key}.${cat}`);
        }
      }
      continue;
    }

    if (!isDeepStrictEqual(extractPlaceholders(sourceValue), extractPlaceholders(translatedValue))) {
      issues.push(`${lang}/${nsName}.json: ${key}`);
    }
  }

  return [...new Set(issues)];
}

function sortedDiff(baseSet, compareSet) {
  return [...baseSet].filter((key) => !compareSet.has(key)).sort((a, b) => a.localeCompare(b));
}

function isAllowedExtraKey(key) {
  return ALLOWED_EXTRA_KEY_PREFIXES.some((prefix) => key.startsWith(prefix));
}

/**
 * Validates all JSON namespace localization files under `localizationDir`.
 * @param {string} localizationDir
 * @param {{ relBase?: string }} [options]
 */
export function validateLocalizationNamespaces(localizationDir = LOCALIZATION_DIR, options = {}) {
  const relBase = options.relBase || ROOT;
  const langs = Object.keys(LANG_BCP47);
  const jsonErrors = [];
  const duplicates = [];
  const collisions = [];
  const namespaceParityIssues = [];
  const missingByLang = { rus: [], kaz: [] };
  const extraByLang = { rus: [], kaz: [] };
  const pluralIssues = [];
  const placeholderIssues = [];

  const namespacesByLang = {};
  const langCombinedKeys = {};
  const langNamespaceParsed = {};

  for (const lang of langs) {
    const langDir = path.join(localizationDir, lang);
    if (!fs.existsSync(langDir) || !fs.statSync(langDir).isDirectory()) {
      jsonErrors.push(`Missing localization directory: ${path.relative(relBase, langDir).replace(/\\/g, "/")}`);
      namespacesByLang[lang] = [];
      langCombinedKeys[lang] = new Set();
      langNamespaceParsed[lang] = new Map();
      continue;
    }

    const files = fs
      .readdirSync(langDir)
      .filter((name) => name.endsWith(".json"))
      .sort((a, b) => a.localeCompare(b));
    namespacesByLang[lang] = files.map((f) => path.basename(f, ".json"));
    langCombinedKeys[lang] = new Set();
    langNamespaceParsed[lang] = new Map();

    const keyToNamespace = new Map();
    for (const fileName of files) {
      const ns = path.basename(fileName, ".json");
      const parsed = parseLocalizationJsonFile(path.join(langDir, fileName), relBase);
      if (!parsed.ok) {
        jsonErrors.push(parsed.error);
        continue;
      }
      langNamespaceParsed[lang].set(ns, parsed);
      duplicates.push(...parsed.duplicates);
      pluralIssues.push(...validatePluralEntries(lang, ns, parsed.values));

      for (const key of parsed.keys) {
        if (keyToNamespace.has(key)) {
          collisions.push(`${lang}: "${key}" appears in both ${keyToNamespace.get(key)}.json and ${ns}.json`);
        } else {
          keyToNamespace.set(key, ns);
        }
        langCombinedKeys[lang].add(key);
      }
    }
  }

  const engNamespaces = new Set(namespacesByLang.eng || []);
  for (const lang of ["rus", "kaz"]) {
    const langSet = new Set(namespacesByLang[lang] || []);
    for (const ns of sortedDiff(engNamespaces, langSet)) {
      namespaceParityIssues.push(`${lang}: missing namespace ${ns}.json`);
    }
    for (const ns of sortedDiff(langSet, engNamespaces)) {
      namespaceParityIssues.push(`${lang}: extra namespace ${ns}.json`);
    }

    for (const ns of [...engNamespaces].sort((a, b) => a.localeCompare(b))) {
      const engNs = langNamespaceParsed.eng.get(ns);
      const targetNs = langNamespaceParsed[lang].get(ns);
      if (!engNs || !targetNs) continue;

      for (const key of sortedDiff(engNs.keys, targetNs.keys)) {
        missingByLang[lang].push(`${ns}.json: ${key}`);
      }
      for (const key of sortedDiff(targetNs.keys, engNs.keys).filter((k) => !isAllowedExtraKey(k))) {
        extraByLang[lang].push(`${ns}.json: ${key}`);
      }
      placeholderIssues.push(...findPlaceholderAndTypeMismatches(engNs.values, targetNs.values, lang, ns));
    }
  }

  return {
    namespaces: [...engNamespaces].sort((a, b) => a.localeCompare(b)),
    keysByLang: langCombinedKeys,
    jsonErrors,
    duplicates,
    collisions,
    namespaceParityIssues,
    missingInRu: missingByLang.rus,
    extraInRu: extraByLang.rus,
    missingInKaz: missingByLang.kaz,
    extraInKaz: extraByLang.kaz,
    pluralIssues,
    placeholderIssues: [...new Set(placeholderIssues)],
  };
}

function extractUsedI18nKeys() {
  const used = new Set();
  const files = walkFiles(
    FRONTEND_DIR,
    (absPath) => absPath.endsWith(".html") || absPath.endsWith(".js")
  );

  const patterns = [
    /data-i18n(?:-(?:html|placeholder|title|aria-label|label))?\s*=\s*"([^"]+)"/g,
    /data-i18n(?:-(?:html|placeholder|title|aria-label|label))?\s*=\s*'([^']+)'/g,
    /\b(?:t|tFormat|tPlural)\(\s*"([^"]+)"/g,
    /\b(?:t|tFormat|tPlural)\(\s*'([^']+)'/g,
  ];

  for (const filePath of files) {
    const content = fs.readFileSync(filePath, "utf8");
    for (const regex of patterns) {
      regex.lastIndex = 0;
      let match;
      while ((match = regex.exec(content)) !== null) {
        const key = String(match[1] || "").trim();
        if (key) used.add(key);
      }
    }
  }

  return used;
}

function findHardcodedToastIssues() {
  const issues = [];
  const jsDir = path.join(FRONTEND_DIR, "javascript");
  const files = walkFiles(jsDir, (absPath) => absPath.endsWith(".js"));

  for (const filePath of files) {
    const relPath = path.relative(ROOT, filePath).replace(/\\/g, "/");
    const lines = fs.readFileSync(filePath, "utf8").split(/\r?\n/);
    lines.forEach((line, idx) => {
      const lineNo = idx + 1;
      if (/showToast\(\s*["'`]/.test(line)) {
        issues.push(
          `${relPath}:${lineNo} hardcoded toast literal; use t()/tFormat()/tPlural()`
        );
      }
      if (/showToast\(\s*(?:e|err|error)\.message\b/.test(line)) {
        issues.push(
          `${relPath}:${lineNo} raw backend error toast; map to localized message`
        );
      }
    });
  }

  return issues;
}

function findUnusedI18nKeys(engKeys) {
  const scanRoots = [
    [FRONTEND_DIR, /\.(js|html|css|json)$/],
    [path.join(ROOT, "backend", "app"), /\.py$/],
    [path.join(ROOT, "tests"), /\.(js|mjs|py)$/],
    [path.join(ROOT, "scripts"), /\.(js|mjs|py)$/],
  ];
  const referencedTokens = new Set();
  const dynamicPrefixes = new Set(DYNAMIC_KEY_PREFIXES);

  const selfPath = path.join(ROOT, "scripts", "i18n-check.mjs");
  for (const [dirPath, extPattern] of scanRoots) {
    const files = walkFiles(
      dirPath,
      (absPath) => !absPath.startsWith(LOCALIZATION_DIR + path.sep) && absPath !== selfPath && extPattern.test(absPath)
    );
    for (const filePath of files) {
      const content = fs.readFileSync(filePath, "utf8");
      for (const match of content.matchAll(/["'`]([a-z0-9_.-]+)["'`]/gi)) {
        referencedTokens.add(match[1]);
      }
      for (const match of content.matchAll(/`([a-z0-9_.-]+)\$\{/gi)) {
        if (match[1].includes(".")) dynamicPrefixes.add(match[1]);
      }
      for (const match of content.matchAll(/["']([a-z0-9_.-]+\.)["']\s*\+/gi)) {
        dynamicPrefixes.add(match[1]);
      }
    }
  }

  return [...engKeys]
    .filter((key) => {
      if (referencedTokens.has(key)) return false;
      for (const prefix of dynamicPrefixes) {
        if (key.startsWith(prefix)) return false;
      }
      return true;
    })
    .sort((a, b) => a.localeCompare(b));
}

function printList(title, list) {
  if (!list.length) return;
  console.error(title);
  for (const item of list) {
    console.error(`  - ${item}`);
  }
}

function main() {
  const report = validateLocalizationNamespaces(LOCALIZATION_DIR);
  const engKeys = report.keysByLang.eng;
  const usedKeys = extractUsedI18nKeys();
  const missingUsedInEng = sortedDiff(usedKeys, engKeys);
  const toastIssues = findHardcodedToastIssues();
  const unusedKeys = findUnusedI18nKeys(engKeys);

  const hasIssues =
    report.jsonErrors.length > 0 ||
    report.duplicates.length > 0 ||
    report.collisions.length > 0 ||
    report.namespaceParityIssues.length > 0 ||
    report.missingInRu.length > 0 ||
    report.extraInRu.length > 0 ||
    report.missingInKaz.length > 0 ||
    report.extraInKaz.length > 0 ||
    report.pluralIssues.length > 0 ||
    report.placeholderIssues.length > 0 ||
    missingUsedInEng.length > 0 ||
    toastIssues.length > 0 ||
    unusedKeys.length > 0;

  if (hasIssues) {
    printList("Invalid localization JSON files:", report.jsonErrors);
    printList("Duplicate localization keys:", report.duplicates);
    printList("Cross-namespace key collisions:", report.collisions);
    printList("Namespace parity issues:", report.namespaceParityIssues);
    printList("Missing keys in rus (vs eng):", report.missingInRu);
    printList("Extra keys in rus (not in eng):", report.extraInRu);
    printList("Missing keys in kaz (vs eng):", report.missingInKaz);
    printList("Extra keys in kaz (not in eng):", report.extraInKaz);
    printList("Plural object validation issues:", report.pluralIssues);
    printList("Translation placeholder or type mismatches:", report.placeholderIssues);
    printList("Used i18n keys missing in eng localization:", missingUsedInEng);
    printList("Hardcoded/non-localized toast usages:", toastIssues);
    printList("Unused localization keys (not referenced in code or dynamic prefixes):", unusedKeys);
    process.exit(1);
  }

  console.log(
    `i18n-check passed: namespaces=${report.namespaces.length} (${report.namespaces.join(",")}), eng=${engKeys.size}, rus=${report.keysByLang.rus.size}, kaz=${report.keysByLang.kaz.size}, used=${usedKeys.size}`
  );
}

const isMainModule =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isMainModule) {
  main();
}
