import {
  SETTINGS_CACHE_KEY,
  SETTING_GUIDE_TEXT_SIZE,
  SETTING_GUIDE_ARTICLE_WIDTH,
  getSettingValue,
  setSettingValue,
} from "../settings.js";

/** @param {HTMLElement} page @param {AbortSignal} signal */
export function setupGuideReadingSettings(page, signal) {
  const panel = page.querySelector("#guideReadingSettings");
  if (!(panel instanceof HTMLDetailsElement)) return;

  const wideLayout = window.matchMedia("(min-width: 1400px)");
  const mobileToggle = page.querySelector("#guideMobileReadingToggle");
  panel.open = wideLayout.matches;
  wideLayout.addEventListener("change", () => { panel.open = wideLayout.matches; }, { signal });
  mobileToggle?.addEventListener("click", () => { panel.open = !panel.open; }, { signal });
  panel.addEventListener("toggle", () => {
    mobileToggle?.setAttribute("aria-expanded", String(panel.open));
  }, { signal });

  for (const [name, key] of [
    ["textSize", SETTING_GUIDE_TEXT_SIZE],
    ["articleWidth", SETTING_GUIDE_ARTICLE_WIDTH],
  ]) {
    const inputs = [...panel.querySelectorAll(`input[name="${name}"]`)]
      .filter((input) => input instanceof HTMLInputElement);
    const sync = () => {
      const saved = getSettingValue(key);
      const selected = inputs.find((input) => input.value === saved);
      if (!selected) return;
      selected.checked = true;
      page.dataset[name] = selected.value;
    };
    sync();
    window.addEventListener("settingsChanged", sync, { signal });
    window.addEventListener("storage", (event) => {
      if (event.key === SETTINGS_CACHE_KEY || event.key === null) sync();
    }, { signal });
    for (const input of inputs) {
      input.addEventListener("change", () => {
        if (!input.checked) return;
        setSettingValue(key, input.value);
      }, { signal });
    }
  }
}
