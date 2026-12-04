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
  if (!panel || panel.tagName !== "DETAILS") return;

  const wideLayout = window.matchMedia("(min-width: 1400px)");
  const compactLayout = window.matchMedia("(max-width: 1024px)");
  const mobileToggle = page.querySelector("#guideMobileReadingToggle");
  const sectionBar = page.querySelector("#guideSectionBar");

  const positionCompactPanel = () => {
    if (!compactLayout.matches || !(sectionBar instanceof HTMLElement)) {
      panel.style.removeProperty("--guide-reading-panel-top");
      return;
    }
    const barRect = sectionBar.getBoundingClientRect();
    const top = Math.max(0, Math.round(barRect.bottom + 6));
    panel.style.setProperty("--guide-reading-panel-top", `${top}px`);
  };

  panel.open = wideLayout.matches;
  wideLayout.addEventListener("change", () => {
    panel.open = wideLayout.matches;
    positionCompactPanel();
  }, { signal });
  compactLayout.addEventListener("change", () => {
    if (!compactLayout.matches) panel.style.removeProperty("--guide-reading-panel-top");
    else if (panel.open) positionCompactPanel();
  }, { signal });

  mobileToggle?.addEventListener("click", () => {
    panel.open = !panel.open;
    if (panel.open) positionCompactPanel();
  }, { signal });

  panel.addEventListener("toggle", () => {
    mobileToggle?.setAttribute("aria-expanded", String(panel.open));
    if (panel.open && compactLayout.matches) positionCompactPanel();
  }, { signal });

  document.addEventListener("pointerdown", (event) => {
    if (!compactLayout.matches || !panel.open || !(event.target instanceof Node)) return;
    if (panel.contains(event.target) || mobileToggle?.contains(event.target)) return;
    panel.open = false;
  }, { signal });

  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || !compactLayout.matches || !panel.open) return;
    panel.open = false;
    if (mobileToggle instanceof HTMLElement) mobileToggle.focus();
  }, { signal });

  window.addEventListener("resize", () => {
    if (panel.open && compactLayout.matches) positionCompactPanel();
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
