/* frontend/javascript/pages/universities/saved-view.js */

// The saved-universities view (`?saved=1`) is the catalog page showing every saved university.
// query-state.js keeps the catalog's stored filters out of it; this module names the view and
// links the sidebar "All / Saved" switch to the two addresses.

import { t, tPlural } from "../../i18n.js";
import { navigateToAppRoute, routeSavedUniversities, routeUniversities } from "../../routes.js";

/** Update the catalog found/saved prefix and noun suffix using Intl.PluralRules for `count`. */
export function updateCatalogCountLabels(count, { savedView = false } = {}) {
    const prefixKey = savedView ? "universities.saved_view.found_prefix" : "universities.found_prefix";
    const prefixFallback = savedView ? "Saved" : "Found";
    const prefixNode = document.getElementById("totalCountPrefix");
    if (prefixNode) {
        prefixNode.setAttribute("data-i18n", prefixKey);
        prefixNode.textContent = tPlural(prefixKey, count, {}, prefixFallback);
    }
    const suffixNode = document.getElementById("totalCountSuffix");
    if (suffixNode) {
        suffixNode.textContent = tPlural("universities.found_suffix", count, {}, "universities");
    }
}

/** Name the view in its heading and count ("Saved 3 universities"); the next route resets them. */
export function applySavedViewLabels() {
    const heading = document.getElementById("universitiesPageHeading");
    if (heading) {
        heading.setAttribute("data-i18n", "universities.saved_view.heading");
        heading.textContent = t("universities.saved_view.heading", "Saved universities");
    }
    const currentCount = Number(document.getElementById("totalCount")?.textContent || 0);
    updateCatalogCountLabels(currentCount, { savedView: true });
}

/**
 * Make the "All / Saved" switch open the catalog or the saved view.
 * @param {HTMLElement[]} buttons `[data-saved-filter="all" | "favorites"]`
 * @param {{ saved_view?: boolean }} state
 * @param {{ signal?: AbortSignal }} [options]
 */
export function bindSavedViewSwitch(buttons, state, options = {}) {
    const listenerOpts = options.signal ? { signal: options.signal } : undefined;
    buttons.forEach((btn) => {
        btn.addEventListener("click", () => {
            const toSavedView = btn.getAttribute("data-saved-filter") === "favorites";
            if (Boolean(state.saved_view) === toSavedView) return;
            navigateToAppRoute(toSavedView ? routeSavedUniversities() : routeUniversities());
        }, listenerOpts);
    });
}
