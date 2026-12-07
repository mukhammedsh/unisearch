// Route reading: which facts of one admissions-context response the page and the comparison show.
// The server decides whether a fact applies to the selection and leaves out the ones that do not; this module decides
// how confirmed a fact must be for a block to show it, so Overview, the Admission tab and the comparison read the same rows.
import { isEvidenceReviewed, isPublishedReference, isReviewedPublished } from "./admissions-status.js";

/**
 * How confirmed a fact must be:
 * - `confirmed`: published and reviewed;
 * - `reference`: reviewed and published, also with stated limits (a cycle or scope still to confirm);
 * - `any`: every fact that applies, for full records that label their own status.
 * @typedef {"confirmed"|"reference"|"any"} FactTier
 */
const TIERS = {
  confirmed: isReviewedPublished,
  reference: row => isPublishedReference(row) && isEvidenceReviewed(row),
  any: () => true,
};

// The server already leaves out facts that do not apply; this one guard keeps older cached responses honest too.
const applies = row => row?.applicability?.status !== "mismatched";

/**
 * Facts of the read route that a block may show.
 * @param {object|null} resolved The admissions-context response.
 * @param {{groups?: string[]|null, tier?: FactTier}} [options] Fact groups to read (all facts when omitted) and the tier.
 * @returns {Array<object>}
 */
export function readableFacts(resolved, { groups = null, tier = "confirmed" } = {}) {
  const ids = groups ? new Set(groups.flatMap(group => resolved?.fact_groups?.[group] || [])) : null;
  const accepts = TIERS[tier];
  if (!accepts) throw new TypeError(`Unknown fact tier: ${tier}`);
  return (resolved?.facts || []).filter(row => (!ids || ids.has(row.id)) && applies(row) && accepts(row));
}

/**
 * Whether a fact is about the chosen program or route rather than the institution as a whole: it names the program and
 * the server matched it, or it names routes and the server kept it for the chosen route. A route fact the server keeps
 * applies to that route directly or through a shared route, at any depth.
 * @param {object|null} resolved The admissions-context response.
 * @param {{scope?: {option_ids?: string[], route_ids?: string[]}, applicability?: {option?: string, route?: string, status?: string}}} row A fact.
 * @returns {boolean}
 */
export function focusesSelection(resolved, row) {
  if (!applies(row)) return false;
  const declares = key => (row?.scope?.[key]?.length || 0) > 0;
  return (declares("option_ids") && row.applicability?.option === "matched")
    || (declares("route_ids") && Boolean(resolved?.selected_route) && row.applicability?.route !== "mismatched");
}

/**
 * Confirmed requirement records indexed by `fact_id`.
 * @param {object|null} resolved The admissions-context response.
 * @returns {Map<string, object>}
 */
export function requirementRecordsByFact(resolved) {
  const readableIds = new Set(readableFacts(resolved).map(row => row.id));
  const records = Array.isArray(resolved?.requirement_records) ? resolved.requirement_records : [];
  return new Map(records.filter(record => readableIds.has(record.fact_id)).map(record => [record.fact_id, record]));
}
