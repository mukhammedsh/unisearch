import { hasReviewedAdmissions } from "../../utils/admissions-membership.js";

/**
 * Whether a loaded university passes the filters the API does not apply: saved-only and reviewed-only.
 * @param {{id?: unknown, admissions_catalog?: {availability?: string}} | null | undefined} item
 * @param {{onlySaved?: boolean, onlyReviewed?: boolean, savedIds: Set<string>}} filters
 */
export function passesClientFilters(item, { onlySaved = false, onlyReviewed = false, savedIds }) {
  return (!onlySaved || savedIds.has(String(item?.id || "").trim()))
    && (!onlyReviewed || hasReviewedAdmissions(item));
}
