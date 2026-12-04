import { bindDialogDismiss, closeDialog, openDialog } from "./dialog.js";
import { t } from "../i18n.js";

const historyKey = "unisearchSettings";
const defaultSection = "appearance";
let settingsHistoryUrl = "";

function settingsEntry(state = window.history.state) {
  const entry = state?.[historyKey];
  return entry && entry.routeIndex === state?.appRouteHistoryIndex ? entry : null;
}

export function isSettingsHistoryNavigation(state) {
  return Boolean(settingsEntry(state)) || window.location.href === settingsHistoryUrl;
}

/**
 * Use the same sections in a two-pane dialog and a compact menu.
 * @param {HTMLDialogElement} modal
 * @param {() => void} prepareOpen
 */
export function bindSettingsNavigation(modal, prepareOpen) {
  const compact = window.matchMedia("(max-width: 900px)");
  const list = modal.querySelector("#settingsList");
  const menu = modal.querySelector("#settingsMenu");
  const title = modal.querySelector("#settingsTitle");
  const back = modal.querySelector("#settingsBackBtn");
  const close = modal.querySelector("#settingsCloseBtn");
  const buttons = Array.from(menu.querySelectorAll("[data-settings-section]"));
  const panels = Array.from(list.querySelectorAll(".settings-group"));
  const eraseDialog = document.getElementById("settingsClearAllModal");

  let section = "";
  let dismissing = null;

  const render = (nextSection, focus = false) => {
    const previous = section;
    section = nextSection;
    const activeSection = section || (compact.matches ? "" : defaultSection);
    const panel = panels.find((item) => item.id === `settings-section-${activeSection}`);
    const heading = panel?.querySelector(".settings-section-title");
    const compactDetail = compact.matches && Boolean(panel);
    const labelKey = (compactDetail && heading?.getAttribute("data-i18n")) || "settings.title";
    title.setAttribute("data-i18n", labelKey);
    title.textContent = t(labelKey, (compactDetail && heading?.textContent) || "Settings");
    back.hidden = !compactDetail;
    menu.hidden = compactDetail;
    list.hidden = !panel && compact.matches;
    panels.forEach((item) => { item.hidden = item !== panel; });
    buttons.forEach((button) => {
      if (!compact.matches && button.getAttribute("data-settings-section") === activeSection) {
        button.setAttribute("aria-current", "true");
      } else {
        button.removeAttribute("aria-current");
      }
    });
    list.scrollTop = 0;
    if (focus) {
      const previousButton = !activeSection && buttons.find((button) => button.getAttribute("data-settings-section") === previous);
      (previousButton || (!compact.matches && heading) || title).focus({ preventScroll: true });
    }
    return heading;
  };

  const writeView = (nextSection, replace = false) => {
    const state = window.history.state;
    settingsHistoryUrl = window.location.href;
    window.history[replace ? "replaceState" : "pushState"]({
      ...state,
      [historyKey]: { section: nextSection, routeIndex: state?.appRouteHistoryIndex },
    }, "");
  };

  const open = (initialSection = "") => {
    if (modal.open) return;
    prepareOpen();
    const entry = settingsEntry();
    if (entry) settingsHistoryUrl = window.location.href;
    if (compact.matches && !entry) {
      writeView("");
      if (initialSection) writeView(initialSection);
    }
    const heading = render(entry?.section || initialSection);
    openDialog(modal);
    if (compact.matches) title.focus({ preventScroll: true });
    else if (initialSection) heading?.focus({ preventScroll: true });
  };

  const dismiss = () => {
    const entry = settingsEntry();
    if (!entry) return closeDialog(modal);
    if (!dismissing) {
      dismissing = new Promise((resolve) => {
        window.addEventListener("popstate", () => {
          void closeDialog(modal).then(() => {
            dismissing = null;
            resolve();
          });
        }, { once: true });
        window.history.go(entry.section ? -2 : -1);
      });
    }
    return dismissing;
  };

  buttons.forEach((button) => button.addEventListener("click", () => {
    if (!modal.open || dismissing) return;
    const nextSection = button.getAttribute("data-settings-section");
    if (compact.matches) writeView(nextSection);
    render(nextSection, true);
  }));
  back.addEventListener("click", () => window.history.back());
  bindDialogDismiss(modal, { onDismiss: () => { void dismiss(); } });
  modal.addEventListener("close", () => {
    settingsHistoryUrl = "";
  });

  window.addEventListener("popstate", (event) => {
    const entry = settingsEntry(event.state);
    if (eraseDialog instanceof HTMLDialogElement && eraseDialog.open) void closeDialog(eraseDialog);
    if (!entry) {
      if (modal.open && !dismissing) void closeDialog(modal);
      return;
    }
    if (modal.open) render(entry.section, true);
    else if (compact.matches) open();
  });

  compact.addEventListener("change", () => {
    if (!modal.open) return;
    if (compact.matches) {
      const entry = settingsEntry();
      if (!entry) writeView("");
      if (section && section !== entry?.section) writeView(section, Boolean(entry?.section));
    }
    const focus = modal.contains(document.activeElement) && document.activeElement !== close;
    render(section, focus);
  });

  render("");
  return { open, dismiss };
}
