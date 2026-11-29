/* frontend/javascript/pages/universities/profile-filter-defaults.js */

import { fundingPreferenceToQueryValue } from "../_shared.js";

/** Study levels the catalog's level filter offers. */
const CATALOG_LEVELS = new Set(["preparation", "bachelor", "master", "doctorate", "mba", "professional", "residency", "non_degree"]);

/**
 * @typedef {{ study_level: string, funding_type: string }} ProfileFilterDefaults
 * Catalog filter values taken from the profile; an empty string means "any".
 */

/**
 * The catalog filter values a profile suggests.
 * @param {Record<string, unknown> | null | undefined} profile The stored applicant profile.
 * @returns {ProfileFilterDefaults}
 */
export function profileFilterDefaults(profile) {
    const level = String(profile?.studyLevel || "").trim().toLowerCase();
    return {
        study_level: CATALOG_LEVELS.has(level) ? level : "",
        funding_type: fundingPreferenceToQueryValue(profile?.fundingType || "any"),
    };
}

/**
 * Normalize the defaults recorded when the catalog last took values from the profile.
 * @param {unknown} value
 * @returns {ProfileFilterDefaults | null} null when nothing was recorded yet
 */
function readSeed(value) {
    if (!value || typeof value !== "object" || Array.isArray(value)) return null;
    const seed = /** @type {Record<string, unknown>} */ (value);
    return { study_level: String(seed.study_level || ""), funding_type: String(seed.funding_type || "") };
}

/**
 * Fill the catalog's level and funding filters from the profile. The profile only suggests
 * them: a value the visitor changed in the catalog stays until the profile itself changes.
 * The first time (no recorded seed) only empty filters are filled.
 * @param {{ study_level?: string, funding_type?: string }} filters The current catalog filter values.
 * @param {unknown} seed The defaults recorded the last time, from the stored catalog state.
 * @param {ProfileFilterDefaults} defaults The defaults the profile suggests now.
 * @returns {{ study_level: string, funding_type: string, profile_seed: ProfileFilterDefaults }}
 */
export function applyProfileFilterDefaults(filters, seed, defaults) {
    const previous = readSeed(seed);
    /** @param {"study_level" | "funding_type"} field */
    const pick = (field) => {
        const current = String(filters[field] || "");
        if (previous) return previous[field] === defaults[field] ? current : defaults[field];
        return current || defaults[field];
    };
    return { study_level: pick("study_level"), funding_type: pick("funding_type"), profile_seed: { ...defaults } };
}
