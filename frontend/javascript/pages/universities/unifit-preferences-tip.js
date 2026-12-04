import { safeLocalStorage } from "../../utils/safe-storage.js";
import { showUniversitiesTour } from "./tour-modals.js";

const SEEN_KEY = "unisearch_unifit_preferences_tip_seen";

/**
 * @param {HTMLElement | null} group
 * @param {AbortSignal} signal
 * @returns {(active: boolean) => void}
 */
export function bindUnifitPreferencesTip(group, signal) {
    const panel = group?.querySelector("details");
    const help = group?.querySelector("#unifitPreferencesHelp");
    if (!group || !panel || !help) return () => {};

    let seen = Boolean(safeLocalStorage.get(SEEN_KEY));
    const remember = () => {
        if (seen) return;
        seen = true;
        safeLocalStorage.set(SEEN_KEY, "1");
    };

    const show = () => {
        remember();
        void showUniversitiesTour({ preferencesPanel: panel });
    };

    help.addEventListener("click", show, { signal });
    panel.addEventListener("toggle", () => {
        if (panel.open) remember();
    }, { signal });
    if (panel.open) remember();

    return (active) => {
        if (!active || seen || panel.open) return;
        // Wait for the collapsed row to reach its full size before placing the spotlight.
        void Promise.allSettled(group.getAnimations({ subtree: true }).map(({ finished }) => finished)).then(() => {
            if (!signal.aborted && !seen && !panel.open && !group.hidden && !group.inert) show();
        });
    };
}
