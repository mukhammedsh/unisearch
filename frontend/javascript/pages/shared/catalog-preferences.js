/* frontend/javascript/pages/shared/catalog-preferences.js */

const SORT_MODES = new Set(["uni_ai", "name_asc", "tuition_asc", "tuition_desc", "rank_asc", "relevance"]);

export function normalizeFundingPreference(value) {
  const raw = String(value || "").trim().toLowerCase();
  if (raw === "grant" || raw === "paid") return raw;
  return "any";
}

export function normalizeSortMode(value) {
  const raw = String(value || "").trim().toLowerCase();
  return SORT_MODES.has(raw) ? raw : "name_asc";
}

export function fundingPreferenceToQueryValue(value) {
  const normalized = normalizeFundingPreference(value);
  return normalized === "any" ? "" : normalized;
}
