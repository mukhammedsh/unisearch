import { readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";

const ADMISSIONS_DIR = new URL("../../backend/data/admissions/", import.meta.url);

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
export function contextDateRecords(records, resolved) {
  const factIds = new Set((resolved.facts || []).map((row) => row.id));
  const optionId = resolved.selected_option?.id;
  return records.filter((record) => factIds.has(record.fact_id)
    && (!("option_ids" in record) || record.option_ids.includes(optionId))
    && !(record.exclude_option_ids || []).includes(optionId));
}
