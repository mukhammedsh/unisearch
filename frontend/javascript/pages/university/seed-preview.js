import { escapeHtml, getFlagImg } from "../../utils.js";
import { t } from "../../i18n.js";
import { heroIcon } from "../../icons.js";
import { routeUniversities } from "../../routes.js";
import {
  translateDataValue,
  translateUniversityName,
  translateUnknownWord,
} from "../../university-translations.js";
import {
  getCachedUniversityDetailSync,
  readIdListStorage,
  SAVED_UNIVERSITIES_KEY,
} from "../shared/cache.js";
import { hasReviewedAdmissions } from "../../utils/admissions-membership.js";

/** @type {{ id: string, href: string, university: Record<string, any> } | null} */
let pendingUniversitySeed = null;

function safeHttpUrl(raw) {
  const s = String(raw || "").trim();
  if (!s) return "";
  const candidate = /^https?:\/\//i.test(s) ? s : (s.startsWith("//") ? `https:${s}` : (/^www\./i.test(s) ? `https://${s}` : ""));
  if (!candidate) return "";
  try {
    const parsed = new URL(candidate);
    if ((parsed.protocol === "http:" || parsed.protocol === "https:") && !parsed.username && !parsed.password) {
      return parsed.href;
    }
  } catch {
    return "";
  }
  return "";
}

/**
 * Normalizes a route URL string to `pathname + search` for matching seed navigations.
 * @param {string} href
 * @returns {string}
 */
function normalizeSeedPath(href) {
  if (!href) return "";
  try {
    const base = typeof window !== "undefined" && window.location?.href ? window.location.href : "https://unisearch.local/";
    const parsed = new URL(href, base);
    return `${parsed.pathname}${parsed.search}`;
  } catch {
    return "";
  }
}

/**
 * Stores a one-shot catalog university object so the detail shell can mount synchronously
 * inside a View Transition while full university details load in the background.
 * @param {Record<string, any> | null | undefined} university
 * @param {string} [href=""]
 */
export function rememberUniversitySeed(university, href = "") {
  const id = String(university?.id || "").trim();
  if (!id || !university || typeof university !== "object") {
    pendingUniversitySeed = null;
    return;
  }
  pendingUniversitySeed = {
    id,
    href: normalizeSeedPath(href),
    university,
  };
}

/**
 * Returns the remembered seed (or an already-cached detail payload) for `universityId`, without clearing it.
 * @param {string} universityId
 * @param {string} [href=""]
 * @returns {Record<string, any> | null}
 */
export function peekUniversitySeed(universityId, href = "") {
  const id = String(universityId || "").trim();
  if (!id) return null;
  if (pendingUniversitySeed && pendingUniversitySeed.id === id) {
    const targetPath = normalizeSeedPath(href);
    if (!pendingUniversitySeed.href || !targetPath || pendingUniversitySeed.href === targetPath) {
      return pendingUniversitySeed.university;
    }
  }
  return getCachedUniversityDetailSync(id);
}

/** Clears any pending one-shot university seed. */
export function clearUniversitySeed() {
  pendingUniversitySeed = null;
}

/**
 * Updates the detail page's official website link button from a raw URL string.
 * @param {string | null | undefined} rawWebsite
 * @param {(raw: string | null | undefined) => string} [urlSanitizer]
 */
export function syncDetailWebsiteLink(rawWebsite, urlSanitizer = safeHttpUrl) {
  const websiteBtn = document.getElementById("detailWebsite");
  if (!websiteBtn) return;
  if (typeof HTMLAnchorElement !== "undefined" && !(websiteBtn instanceof HTMLAnchorElement)) return;
  const anchor = /** @type {HTMLAnchorElement} */ (websiteBtn);
  const website = urlSanitizer(rawWebsite);
  if (website) {
    anchor.href = website;
    anchor.style.display = "inline-flex";
    anchor.title = t("university.visit_website", "Visit Official Website");
  } else {
    anchor.removeAttribute("href");
    anchor.style.display = "none";
  }
}

/**
 * Populates the university detail header and shell from a catalog card or cached summary so
 * the route transition lands directly on `#detailCard` without flashing `#detailLoading`.
 * @param {Record<string, any> | null | undefined} university
 * @returns {boolean}
 */
export function mountUniversitySeedShell(university) {
  const id = String(university?.id || "").trim();
  const cardEl = document.getElementById("detailCard");
  if (!id || !cardEl) return false;

  const translatedName = String(translateUniversityName(id, String(university.name || "")) || "").trim()
    || translateUnknownWord("placeholder.field.university_name", "University name");
  const nameEl = document.getElementById("detailName");
  if (nameEl) {
    nameEl.removeAttribute("data-i18n");
    nameEl.textContent = translatedName;
  }
  const titleEl = document.querySelector("head > title");
  if (titleEl) titleEl.removeAttribute("data-i18n");
  document.title = `${translatedName} | UniSearch`;

  const locationEl = document.getElementById("detailLocation");
  if (locationEl) {
    locationEl.removeAttribute("data-i18n");
    const rawCity = university?.location?.city || "";
    const rawCountry = university?.location?.country || "";
    const cityText = String(translateDataValue("city", rawCity, rawCity) || "").trim();
    const countryText = String(translateDataValue("country", rawCountry, rawCountry) || "").trim();
    const detailFlag = getFlagImg(rawCountry);
    if (!cityText && !countryText) {
      locationEl.textContent = translateUnknownWord("placeholder.field.location", "Location");
    } else {
      const cityHtml = cityText
        ? `<span class="d-location-city">${escapeHtml(cityText)}${countryText ? "," : ""}</span>`
        : "";
      const countryHtml = countryText
        ? (detailFlag
          ? `<span class="d-location-country">${detailFlag}<span>${escapeHtml(countryText)}</span></span>`
          : `<span class="d-location-country"><span>${escapeHtml(countryText)}</span></span>`)
        : "";
      locationEl.innerHTML = `${cityHtml}${countryHtml}`;
    }
  }

  syncDetailWebsiteLink(university.website);

  const mapBtn = document.getElementById("detailMapLink");
  if (mapBtn instanceof HTMLAnchorElement) {
    const mapParams = new URLSearchParams();
    mapParams.set("view", "map");
    mapParams.set("focus_uni", id);
    mapBtn.href = routeUniversities(mapParams);
    mapBtn.style.display = "inline-flex";
  }

  const saveBtn = document.getElementById("detailSaveBtn");
  if (saveBtn) {
    const isSaved = readIdListStorage(SAVED_UNIVERSITIES_KEY).includes(id);
    saveBtn.setAttribute("aria-pressed", isSaved ? "true" : "false");
    saveBtn.classList.toggle("is-saved", isSaved);
    const iconSpan = saveBtn.querySelector(".uni-action-icon");
    if (iconSpan) {
      iconSpan.removeAttribute("data-heroicon");
      iconSpan.innerHTML = heroIcon("star", "ui-icon ui-icon--20");
    }
    const labelText = isSaved
      ? t("university.action.saved", "Saved")
      : t("university.action.save_label", "Save");
    const labelEl = saveBtn.querySelector(".d-site-link-label");
    if (labelEl) labelEl.textContent = labelText;
    saveBtn.setAttribute("aria-label", labelText);
  }

  const recEl = document.getElementById("detailRecommendations");
  if (recEl) {
    recEl.innerHTML = `<div class="d-loading-head" aria-hidden="true">
      <div class="skeleton-line d-loading-text"></div>
      <div class="skeleton-line d-loading-text d-loading-text--short"></div>
    </div>`;
  }

  const loadingEl = document.getElementById("detailLoading");
  if (loadingEl) {
    loadingEl.classList.remove("is-visible", "has-cover-handoff");
    loadingEl.setAttribute("aria-hidden", "true");
    loadingEl.querySelector(".d-loading-cover")?.classList.remove("has-cover-handoff");
  }

  document.body.classList.toggle("university--reviewed", hasReviewedAdmissions(university));
  cardEl.style.display = "block";
  cardEl.classList.add("is-mounted", "has-cover-handoff", "is-cover-entered");
  return true;
}
