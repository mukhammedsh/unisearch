/* frontend/javascript/pages/universities/profile-filter-defaults.js */

/**
 * Fill the catalog's level filter from the profile study level. The profile only suggests it:
 * a level the visitor chose in the catalog stays until the profile level itself changes.
 * The first time (nothing recorded yet) only an empty filter is filled.
 * @param {string | undefined} currentLevel The catalog's level filter ("" means all levels).
 * @param {unknown} seed The profile level recorded the last time, from the stored catalog state.
 * @param {string} profileLevel The catalog level the profile suggests now ("" for any level).
 * @returns {{ study_level: string, profile_level_seed: string }}
 */
export function applyProfileLevelDefault(currentLevel, seed, profileLevel) {
    const current = String(currentLevel || "");
    let level = current || profileLevel;
    if (typeof seed === "string") level = seed === profileLevel ? current : profileLevel;
    return { study_level: level, profile_level_seed: profileLevel };
}
