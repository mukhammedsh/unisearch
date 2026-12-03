import { bindDialogDismiss, closeDialog, openDialog } from "./dialog.js";
import { t } from "../i18n.js";

const historyKey = "unisearchSettings";

/**
 * Use the same settings controls in a flat desktop dialog and a phone menu.
 * @param {HTMLDialogElement} modal
 * @param {() => void} prepareOpen
 */
export function bindSettingsNavigation(modal, prepareOpen) {
  const phone = window.matchMedia("(max-width: 640px)");
  const list = modal.querySelector("#settingsList");
  const menu = modal.querySelector("#settingsMenu");
  const title = modal.querySelector("#settingsTitle");
  const back = modal.querySelector("#settingsBackBtn");
  const close = modal.querySelector("#settingsCloseBtn");
  const buttons = Array.from(menu.querySelectorAll("[data-settings-section]"));
  const panels = Array.from(list.querySelectorAll(".settings-group"));
  const eraseDialog = document.getElementById("settingsClearAllModal");
  const currentEntry = (state = window.history.state) => {
    const entry = state?.[historyKey];
    return entry && entry.routeIndex === state?.appRouteHistoryIndex ? entry : null;
  };

  let section = "";
  let dismissing = null;

  const render = (nextSection, focus = false) => {
    const previous = section;
    section = nextSection;
    const panel = phone.matches && panels.find((item) => item.id === `settings-section-${section}`);
    const heading = panel ? panel.querySelector(".settings-section-title") : null;
    const labelKey = heading?.getAttribute("data-i18n") || "settings.title";
    title.setAttribute("data-i18n", labelKey);
    title.textContent = t(labelKey, heading?.textContent || "Settings");
    back.hidden = !panel;
    menu.hidden = !phone.matches || Boolean(panel);
    panels.forEach((item) => { item.hidden = phone.matches && item !== panel; });
    list.scrollTop = 0;
    if (!focus) return;
    const previousButton = !menu.hidden && buttons.find((button) => button.getAttribute("data-settings-section") === previous);
    (previousButton || title).focus({ preventScroll: true });
  };

  const pushView = (nextSection) => {
    const state = window.history.state;
    window.history.pushState({
      ...state,
      [historyKey]: { section: nextSection, routeIndex: state?.appRouteHistoryIndex },
    }, "");
  };

  const open = () => {
    if (modal.open) return;
    prepareOpen();
    if (phone.matches && !currentEntry()) pushView("");
    render(currentEntry()?.section || "");
    openDialog(modal);
    if (phone.matches) title.focus({ preventScroll: true });
  };

  const dismiss = () => {
    const entry = currentEntry();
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
    if (!phone.matches || !modal.open || dismissing) return;
    pushView(button.getAttribute("data-settings-section"));
    render(currentEntry().section, true);
  }));
  back.addEventListener("click", () => window.history.back());
  bindDialogDismiss(modal, { onDismiss: () => { void dismiss(); } });

  window.addEventListener("popstate", (event) => {
    const entry = currentEntry(event.state);
    if (eraseDialog instanceof HTMLDialogElement && eraseDialog.open) void closeDialog(eraseDialog);
    if (!entry) {
      if (modal.open && !dismissing) void closeDialog(modal);
      return;
    }
    if (modal.open) render(entry.section, true);
    else if (phone.matches) open();
  });

  phone.addEventListener("change", () => {
    if (phone.matches && modal.open && !currentEntry()) pushView("");
    if (modal.open && modal.contains(document.activeElement) && document.activeElement !== close) {
      render(currentEntry()?.section || "", true);
    } else {
      render(currentEntry()?.section || "");
    }
  });

  render("");
  return { open, dismiss };
}
