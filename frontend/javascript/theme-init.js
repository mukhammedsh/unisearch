(() => {
  const KEY = "unisearch_theme";
  const settingsKey = "unisearch_settings_cache_v1";
  const reducedMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)");
  const moreContrast = window.matchMedia?.("(prefers-contrast: more)");

  function applyAccessibility() {
    let saved;
    try {
      saved = JSON.parse(localStorage.getItem(settingsKey) || "[]");
    } catch {
      // Apply system preferences if storage is unavailable or invalid.
      saved = [];
    }
    const rows = Array.isArray(saved) ? saved : [];
    const settings = new Map(rows.filter((row) => row?.key).map((row) => [row.key, row.value]));
    const root = document.documentElement;
    const motionPref = settings.get("reduced_motion");
    const contrastPref = settings.get("more_contrast");
    const isReducedMotion = motionPref === "reduce"
      ? true
      : (motionPref === "normal" ? false : Boolean(reducedMotion?.matches));
    const isMoreContrast = contrastPref === "more"
      ? true
      : (contrastPref === "normal" ? false : Boolean(moreContrast?.matches));
    root.toggleAttribute("data-reduced-motion", isReducedMotion);
    root.toggleAttribute("data-motion-allow", motionPref === "normal");
    root.toggleAttribute("data-more-contrast", isMoreContrast);
    root.toggleAttribute("data-underline-links", settings.get("underline_links") === true);
  }

  applyAccessibility();
  window.addEventListener("settingsChanged", applyAccessibility);
  window.addEventListener("storage", (event) => {
    if (event.key === settingsKey || event.key === null) applyAccessibility();
  });
  reducedMotion?.addEventListener("change", applyAccessibility);
  moreContrast?.addEventListener("change", applyAccessibility);
  try {
    const saved = localStorage.getItem(KEY);
    const hasSaved = saved === "dark" || saved === "light";
    const systemDark =
      !hasSaved &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-color-scheme: dark)").matches;
    const theme = hasSaved ? saved : (systemDark ? "dark" : "light");
    document.documentElement.setAttribute("data-theme", theme);
    document.documentElement.style.colorScheme = theme;
  } catch {
    document.documentElement.setAttribute("data-theme", "light");
    document.documentElement.style.colorScheme = "light";
  }

  const syncBrowserThemeColor = () => {
    const accent = getComputedStyle(document.documentElement).getPropertyValue("--accent").trim();
    if (!accent) return;

    let meta = document.querySelector('meta[name="theme-color"]');
    if (!meta) {
      meta = document.createElement("meta");
      meta.name = "theme-color";
      document.head.append(meta);
    }
    meta.content = accent;
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", syncBrowserThemeColor, { once: true });
  } else {
    syncBrowserThemeColor();
  }

  const themeObserver = new MutationObserver(syncBrowserThemeColor);
  themeObserver.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["data-theme"],
  });
})();
