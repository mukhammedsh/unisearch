import { safeLocalStorage } from "../../utils/safe-storage.js";

const SEEN_KEY = "unisearch_unifit_preferences_tip_seen";

/**
 * @param {HTMLElement | null} group
 * @param {AbortSignal} signal
 * @returns {(active: boolean) => void}
 */
export function bindUnifitPreferencesTip(group, signal) {
    const panel = group?.querySelector("details");
    const summary = panel?.querySelector("summary");
    const help = group?.querySelector("#unifitPreferencesHelp");
    const tip = group?.querySelector("#unifitPreferencesTip");
    const dismiss = tip?.querySelector("button");
    if (!group || !panel || !summary || !(help instanceof HTMLButtonElement)
        || !(tip instanceof HTMLElement) || !dismiss) return () => {};

    let seen = Boolean(safeLocalStorage.get(SEEN_KEY));
    const remember = () => {
        if (seen) return;
        seen = true;
        safeLocalStorage.set(SEEN_KEY, "1");
    };

    const close = () => {
        tip.hidden = true;
        help.setAttribute("aria-expanded", "false");
    };

    const show = () => {
        remember();
        tip.hidden = false;
        help.setAttribute("aria-expanded", "true");
    };

    const observer = new IntersectionObserver(([entry]) => {
        if (entry.intersectionRatio < 1 || group.hidden || group.inert) return;
        observer.disconnect();
        if (!seen && !panel.open) show();
    }, { threshold: 1 });

    help.addEventListener("click", () => {
        if (!tip.hidden) {
            close();
            return;
        }
        show();
        dismiss.focus();
    }, { signal });
    dismiss.addEventListener("click", () => {
        close();
        summary.focus();
    }, { signal });
    group.addEventListener("keydown", (event) => {
        if (event.key !== "Escape" || tip.hidden) return;
        event.stopPropagation();
        if (tip.contains(document.activeElement)) help.focus();
        close();
    }, { signal });
    panel.addEventListener("toggle", () => {
        if (!panel.open) return;
        observer.disconnect();
        remember();
        close();
    }, { signal });
    signal.addEventListener("abort", () => {
        observer.disconnect();
        close();
    }, { once: true });

    if (panel.open) remember();
    return (active) => {
        observer.disconnect();
        if (!active) close();
        else if (!seen && !panel.open) observer.observe(help);
    };
}
