/* frontend/javascript/pages/universities/saved-view.js */

// The saved-universities view (`?saved=1`) is the catalog page showing every saved university.
// query-state.js keeps the catalog's stored filters out of it; this module names the view and
// links the sidebar "All / Saved" switch to the two addresses.

import { t } from "../../i18n.js";
import { navigateToAppRoute, routeSavedUniversities, routeUniversities } from "../../routes.js";

/** Name the view in its heading and count ("Saved 3 universities"); the next route resets them. */
export function applySavedViewLabels() {
    const relabel = (id, key, fallback) => {
        const node = document.getElementById(id);
        if (!node) return;
        node.setAttribute("data-i18n", key);
        node.textContent = t(key, fallback);
    };
    relabel("universitiesPageHeading", "universities.saved_view.heading", "Saved universities");
    relabel("totalCountPrefix", "universities.saved_view.found_prefix", "Saved");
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
