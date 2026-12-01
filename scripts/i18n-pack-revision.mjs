// Keeps I18N_PACK_REVISION in frontend/javascript/i18n.js equal to a hash of all JSON localization namespaces.
// Browsers cache locale namespace packs by this revision, so a stale value leaves new keys blank for returning readers.
// Usage: node scripts/i18n-pack-revision.mjs [--fix]
import { createHash } from "node:crypto";
import { readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const I18N_LANG_DIRS = Object.freeze(["eng", "rus", "kaz"]);

/**
 * Computes a deterministic 8-hex-character SHA-256 revision across all JSON localization namespace files.
 * @param {string | URL} localizationDir
 * @returns {Promise<string>}
 */
export async function computeI18nPackRevision(localizationDir) {
  const baseDir = localizationDir instanceof URL ? fileURLToPath(localizationDir) : path.resolve(String(localizationDir));
  const hash = createHash("sha256");

  for (const lang of I18N_LANG_DIRS) {
    const langDir = path.join(baseDir, lang);
    const entries = (await readdir(langDir))
      .filter((name) => name.endsWith(".json"))
      .sort((a, b) => a.localeCompare(b));
    for (const fileName of entries) {
      const text = await readFile(path.join(langDir, fileName), "utf8");
      hash.update(`${lang}/${fileName}\n`);
      hash.update(text.replace(/\r\n/g, "\n"));
      hash.update("\n");
    }
  }

  return hash.digest("hex").slice(0, 8);
}

const isMainModule =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isMainModule) {
  const frontendDir = fileURLToPath(new URL("../frontend/", import.meta.url));
  const expected = await computeI18nPackRevision(path.join(frontendDir, "Localization"));
  const sourcePath = path.join(frontendDir, "javascript", "i18n.js");
  const source = await readFile(sourcePath, "utf8");
  const pattern = /const I18N_PACK_REVISION = "([^"]*)"/;
  const current = source.match(pattern)?.[1];
  if (current === undefined) {
    console.error("I18N_PACK_REVISION is missing from frontend/javascript/i18n.js.");
    process.exit(1);
  }
  if (current === expected) {
    console.log(`Locale pack revision is current (${expected}).`);
  } else if (process.argv.includes("--fix")) {
    await writeFile(sourcePath, source.replace(pattern, `const I18N_PACK_REVISION = "${expected}"`), "utf8");
    console.log(`Locale pack revision updated: ${current} -> ${expected}.`);
  } else {
    console.error(`Localization files changed: run "npm run fix:i18n" to set I18N_PACK_REVISION to "${expected}".`);
    process.exit(1);
  }
}
