import { readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";

const ADMISSIONS_DIR = new URL("../../backend/data/admissions/", import.meta.url);
const EDITORIAL_NOTES = JSON.parse(readFileSync(new URL("editorial_notes.json", ADMISSIONS_DIR), "utf8"));
const ENG_CLAUSES = new Set((EDITORIAL_NOTES?.clauses?.eng || []).map((s) => String(s).trim().replace(/[.;,\s]+$/u, "").toLowerCase()));
const OFFICIAL_TEXT_KEYS = new Set(["published_text", "raw_text", "source_quote", "source_excerpt"]);

export function stripEditorialText(text) {
  if (typeof text !== "string" || !text.trim()) return text;
  const parts = text.split(/(?<=[.;\n])\s+|;\s+/);
  const kept = parts.filter((piece) => {
    const core = piece.trim().replace(/[.;,\s]+$/u, "").toLowerCase();
    return core && !ENG_CLAUSES.has(core);
  });
  return kept.join(" ").trim();
}

export function stripEditorialPayload(value) {
  if (Array.isArray(value)) {
    return value.map((item) => stripEditorialPayload(item)).filter((item, idx) => !(typeof value[idx] === "string" && value[idx] && item === ""));
  }
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, OFFICIAL_TEXT_KEYS.has(k) ? v : stripEditorialPayload(v)]));
  }
  if (typeof value === "string") return stripEditorialText(value);
  return value;
}

/**
 * Synchronously loads the split admissions index and all per-institution records
 * in the same combined `{ ...index, institutions }` shape used by unit tests.
 */
export function readAdmissionsCatalogSync() {
  const index = JSON.parse(readFileSync(new URL("index.json", ADMISSIONS_DIR), "utf8"));
  const institutions = (index.institutions || []).map((entry) =>
    JSON.parse(readFileSync(new URL(entry.file, ADMISSIONS_DIR), "utf8")),
  );
  return { ...index, institutions };
}

/**
 * Asynchronously loads the split admissions index and all per-institution records
 * in the same combined `{ ...index, institutions }` shape used by unit tests.
 */
export async function readAdmissionsCatalog() {
  const index = JSON.parse(await readFile(new URL("index.json", ADMISSIONS_DIR), "utf8"));
  const institutions = await Promise.all(
    (index.institutions || []).map(async (entry) =>
      JSON.parse(await readFile(new URL(entry.file, ADMISSIONS_DIR), "utf8")),
    ),
  );
  return { ...index, institutions };
}

// Record fields the pages never receive (mirrors `_PAGE_EXCLUDED_FIELDS` in backend/app/services/admissions_catalog.py).
const PAGE_EXCLUDED_FIELDS = {
  price: new Set(["kind", "fact_sha256", "terms_evidence"]),
  date: new Set(["kind", "fact_sha256"]),
  requirement: new Set(["kind", "fact_sha256"]),
};

/**
 * The structured records of one kind of one institution, projected as the admissions-context response carries them.
 * @param {string} institutionId
 * @param {"price"|"date"|"requirement"} kind
 * @returns {Promise<Array<object>>}
 */
async function readStructuredRecords(institutionId, kind) {
  const index = JSON.parse(await readFile(new URL("index.json", ADMISSIONS_DIR), "utf8"));
  const entry = index.institutions.find((item) => item.id === institutionId);
  if (!entry?.structured_file) return [];
  const structured = JSON.parse(await readFile(new URL(entry.structured_file, ADMISSIONS_DIR), "utf8"));
  const excluded = PAGE_EXCLUDED_FIELDS[kind];
  return structured.records.filter((record) => record.kind === kind).map((record) => {
    const row = Object.fromEntries(Object.entries(record).filter(([key]) => !excluded.has(key)));
    if (row.time_source && typeof row.time_source === "object") row.time_source = { fact_id: row.time_source.fact_id };
    return row;
  });
}

/**
 * The reviewed price records of one institution, without the review fields the page never receives.
 * @param {string} institutionId
 * @returns {Promise<Array<object>>}
 */
export const readPriceRecords = (institutionId) => readStructuredRecords(institutionId, "price");

/**
 * The reviewed date records of one institution, without review hashes; `time_source` keeps only its `fact_id`.
 * @param {string} institutionId
 * @returns {Promise<Array<object>>}
 */
export const readDateRecords = (institutionId) => readStructuredRecords(institutionId, "date");

/**
 * The reviewed requirement guidance records of one institution, without review hashes.
 * @param {string} institutionId
 * @returns {Promise<Array<object>>}
 */
export const readRequirementRecords = (institutionId) => readStructuredRecords(institutionId, "requirement");

/**
 * The records the admissions-context response carries for one resolved context (mirrors `_context_records`): records of
 * the facts in the context whose option list includes the selected option and whose exclusions do not name it.
 * @param {Array<object>} records Records from `readPriceRecords` or `readDateRecords`.
 * @param {{facts?: Array<{id: string}>, selected_option?: {id?: string}|null}} resolved
 * @returns {Array<object>}
 */
/**
 * Loads the merged translation bundle shape used by unit tests
 * (combining legacy `universities_translations.json` with resolved per-institution `admissions/translations/<id>/<lang>.json`).
 * @param {"eng"|"rus"|"kaz"} language
 * @returns {Promise<Record<string, any>>}
 */
export async function readMergedTranslationBundle(language) {
  const legacyAll = JSON.parse(await readFile(new URL("../universities_translations.json", ADMISSIONS_DIR), "utf8"));
  const legacyPack = { ...(legacyAll?.languages?.[language] || {}) };
  const index = JSON.parse(await readFile(new URL("index.json", ADMISSIONS_DIR), "utf8"));
  const admissions_entries = {};
  const admissions_fields = {};
  const admissions_summaries = {};
  for (const entry of index.institutions || []) {
    const uid = entry.id;
    let admPack = {};
    try {
      admPack = JSON.parse(await readFile(new URL(`translations/${uid}/${language}.json`, ADMISSIONS_DIR), "utf8"));
    } catch {
      continue;
    }
    const shared = admPack.shared && typeof admPack.shared === "object" ? admPack.shared : {};
    const resolveText = (item, expectedHash) => {
      if (!item || typeof item !== "object") return null;
      if (typeof item.text === "string") return item.text;
      if (typeof item.ref === "string") {
        const sitem = shared[item.ref];
        if (typeof sitem?.text === "string" && (!expectedHash || sitem.source_sha256 === expectedHash)) {
          return sitem.text;
        }
      }
      return null;
    };
    for (const [addr, item] of Object.entries(admPack.entries || {})) {
      const text = resolveText(item, item?.source_sha256);
      if (typeof text === "string") admissions_entries[addr] = text;
    }
    for (const [skey, item] of Object.entries(shared)) {
      if (skey.startsWith("field:") && typeof item?.text === "string") {
        admissions_fields[skey.slice(6)] = item.text;
      }
    }
    for (const [addr, item] of Object.entries(admPack.summaries || {})) {
      const secs = item?.sections;
      if (!secs || typeof secs !== "object") continue;
      const out = {};
      for (const [sec, val] of Object.entries(secs)) {
        const text = typeof val === "string" ? val : resolveText(val, item?.source_sha256);
        if (typeof text === "string") out[sec] = text;
      }
      if (Object.keys(out).length) admissions_summaries[addr] = out;
    }
  }
  return { ...legacyPack, admissions_entries, admissions_fields, admissions_summaries };
}

export function contextDateRecords(records, resolved) {
  const factIds = new Set((resolved.facts || []).map((row) => row.id));
  const optionId = resolved.selected_option?.id;
  return records.filter((record) => factIds.has(record.fact_id)
    && (!("option_ids" in record) || record.option_ids.includes(optionId))
    && !(record.exclude_option_ids || []).includes(optionId));
}
