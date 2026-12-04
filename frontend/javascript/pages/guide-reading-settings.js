import { safeLocalStorage } from "../utils/safe-storage.js";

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

  for (const name of ["textSize", "articleWidth"]) {
    const key = `unisearch_guide_${name}`;
    const inputs = [...panel.querySelectorAll(`input[name="${name}"]`)]
      .filter((input) => input instanceof HTMLInputElement);
    const saved = safeLocalStorage.get(key, "standard");
    const selected = inputs.find((input) => input.value === saved) || inputs.find((input) => input.defaultChecked);
    if (!selected) continue;
    selected.checked = true;
    page.dataset[name] = selected.value;
    for (const input of inputs) {
      input.addEventListener("change", () => {
        if (!input.checked) return;
        page.dataset[name] = input.value;
        safeLocalStorage.set(key, input.value);
      }, { signal });
    }
  }
}
