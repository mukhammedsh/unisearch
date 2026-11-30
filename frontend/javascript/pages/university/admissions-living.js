import { isReviewedPublished } from "./admissions-status.js";

/**
 * Monthly living estimates of the facts that apply to one selection, one entry per distinct amount. Every fact
 * that publishes the amount stays listed so its own conditions and source remain visible.
 * @param {{facts?: Array<object>, price_records?: Array<{fact_id: string, basis: string, billing_period: string, amount: number, currency: string}>}} resolved
 *   The admissions-context response.
 * @returns {Array<{amount: number, currency: string, rows: Array<object>}>}
 */
export function monthlyLivingEstimates(resolved) {
  // A fact scoped to other study levels (a graduate estimate for a bachelor's choice) does not apply here.
  const levels = resolved?.selected_option?.levels?.length ? resolved.selected_option.levels
    : resolved?.context?.study_level ? [resolved.context.study_level] : [];
  const levelMatches = row => !row.scope?.levels?.length || !levels.length || row.scope.levels.some(level => levels.includes(level));
  const facts = new Map((resolved?.facts || [])
    .filter(row => row.applicability?.status !== "mismatched" && isReviewedPublished(row) && levelMatches(row)).map(row => [row.id, row]));
  const groups = new Map();
  for (const record of Array.isArray(resolved?.price_records) ? resolved.price_records : []) {
    const row = facts.get(record.fact_id);
    if (!row || record.basis !== "living" || record.billing_period !== "month" || !Number.isFinite(record.amount)) continue;
    const key = `${record.amount} ${record.currency}`;
    if (!groups.has(key)) groups.set(key, { amount: record.amount, currency: record.currency, rows: [] });
    const group = groups.get(key);
    if (!group.rows.includes(row)) group.rows.push(row);
  }
  return [...groups.values()];
}
