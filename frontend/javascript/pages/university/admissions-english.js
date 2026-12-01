// The English requirement a path publishes outside the measured checks: an English test that is not required (Stanford)
// and the course's Standard or Higher level with its IELTS band and section minimum (Imperial). Both read strict
// requirement records delivered with the context response, so the requirement is visible without parsing fact prose.
import { t, tFormat } from "../../i18n.js";
import { isReviewedPublished } from "./admissions-status.js";
import { minimumNumber } from "./admissions-minimums.js";

const label = key => t(`university.admissions.key_facts.${key}`);
const readable = row => isReviewedPublished(row) && row.applicability?.status !== "mismatched";

const bands = ({ overall, section }) => Number.isFinite(section)
  ? tFormat("university.admissions.key_facts.english_bands", { overall: minimumNumber("IELTS", overall), section: minimumNumber("IELTS", section) })
  : tFormat("university.admissions.key_facts.english_overall", { overall: minimumNumber("IELTS", overall) });

/**
 * English requirement lines the measured checks do not cover.
 * @param {object|null} resolved The admissions-context response.
 * @returns {Array<{kind: string, factId: string, mark: string, text: string, note?: string}>} Checklist items; empty when none applies.
 */
export function englishRequirementItems(resolved) {
  const readableIds = new Set((resolved?.facts || []).filter(readable).map(row => row.id));
  const records = (Array.isArray(resolved?.requirement_records) ? resolved.requirement_records : [])
    .filter(record => readableIds.has(record.fact_id));
  const notRequired = records.find(record => record.category === "english_not_required");
  if (notRequired) return [{ kind: "language", factId: notRequired.fact_id, mark: "note", text: label("english_not_required") }];
  const ielts = records.find(record => record.category === "ielts_levels");
  if (!ielts?.standard || !ielts?.higher) return [];
  const level = records.find(record => record.category === "course_english_level")?.level || "";
  const selectedBand = level ? ielts[level] : null;
  const note = label("english_other_tests");
  return [{ kind: "language", factId: ielts.fact_id, mark: "note", note,
    text: selectedBand ? tFormat("university.admissions.key_facts.english_level", { level: label(`english_level_${level}`), bands: bands(selectedBand) })
      : tFormat("university.admissions.key_facts.english_levels", { standard: bands(ielts.standard), higher: bands(ielts.higher) }) }];
}
