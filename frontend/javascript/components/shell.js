import { frontendStaticAsset, getCurrentTheme } from "../utils.js";

const NAV_LOGO_LIGHT = frontendStaticAsset("images/whitelogo.svg");
const NAV_LOGO_DARK = frontendStaticAsset("images/darklogo.svg");
const NAV_LOGO_FALLBACK = frontendStaticAsset("images/minilogo.svg");
let themeUiSyncBound = false;

export function syncNavbarLogo(themeOverride = "") {
  const navbarLogo = document.querySelector(".logo[data-logo-light][data-logo-dark]");
  if (!navbarLogo) return;
  const theme = (themeOverride || getCurrentTheme() || "light").toLowerCase();
  const nextLogo = theme === "dark" ? NAV_LOGO_DARK : NAV_LOGO_LIGHT;
  if (!nextLogo || navbarLogo.getAttribute("src") === nextLogo) return;
  navbarLogo.dataset.fallback = "0";
  navbarLogo.setAttribute("src", nextLogo);
}

export function bindThemeUiSync() {
  if (themeUiSyncBound) return;
  themeUiSyncBound = true;

  const syncNow = () => syncNavbarLogo();
  if (typeof MutationObserver === "function" && document.documentElement) {
    try {
      const observer = new MutationObserver(syncNow);
      observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    } catch (error) {
      console.warn("Failed to observe theme changes for navbar logo:", error);
    }
  }

  window.addEventListener("load", syncNow);
  window.addEventListener("pageshow", syncNow);
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) syncNow();
  });
}

export { NAV_LOGO_DARK, NAV_LOGO_FALLBACK, NAV_LOGO_LIGHT };
