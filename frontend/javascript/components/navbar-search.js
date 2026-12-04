/* frontend/javascript/components/navbar-search.js */
import {
  API_BASE,
  bindImageFallbacks,
  debounce,
  escapeHtml,
  escapeHtmlAttr,
} from "../utils.js";
import { getCurrentLanguage, t } from "../i18n.js";
import {
  isComparePath,
  routeUniversityDetail,
  routeUniversities,
} from "../routes.js";
import { shouldOpenUniversitiesInNewTab } from "../settings.js";
import { classifyError, isOnline } from "./network-status.js";
import { loadStaticCatalog } from "../utils/static-snapshot.js";
import { queryStaticNavbarSearch } from "../pages/universities/snapshot-filter.js";
import { guideSearchResultsHtml } from "../pages/guide-search.js";
import { isImeComposingEnter, syncSearchClearButton } from "../utils/search-field.js";

const searchCache = new Map();
let activeAbortController = null;
let highlightedIndex = -1;
let globalClickBound = false;

function syncSearchScope(input, host) {
  const guide = document.body.dataset.page === "guide";
  const scope = guide ? "guide" : "universities";
  if (input.dataset.searchScope === scope) return;
  if (input.dataset.searchScope) {
    activeAbortController?.abort();
    input.value = "";
    syncSearchClearButton(input, document.getElementById("searchClearBtn"));
    hideGlobalSearchSuggestions();
    closeMobileSearch();
  }
  const placeholderKey = guide ? "guide.search.placeholder" : "universities.search_placeholder";
  input.dataset.searchScope = scope;
  input.dataset.i18nPlaceholder = placeholderKey;
  input.dataset.i18nAriaLabel = placeholderKey;
  input.placeholder = t(placeholderKey);
  input.setAttribute("aria-label", input.placeholder);
  const toggle = document.getElementById("navbarSearchToggle");
  const toggleKey = guide ? placeholderKey : "navbar.search.open";
  if (toggle) {
    toggle.dataset.i18nAriaLabel = toggleKey;
    toggle.dataset.i18nTitle = toggleKey;
    toggle.title = t(toggleKey);
    toggle.setAttribute("aria-label", toggle.title);
  }
  if (guide) {
    input.setAttribute("role", "combobox");
    input.setAttribute("aria-autocomplete", "list");
    input.setAttribute("aria-expanded", "false");
  } else {
    for (const attribute of ["role", "aria-autocomplete", "aria-expanded", "aria-controls", "aria-activedescendant"]) {
      input.removeAttribute(attribute);
    }
  }
  host.querySelector(".navbar-search-suggestions")?.remove();
}

export function isGlobalSearchDisabledWorkspace() {
  if (typeof document === "undefined") return false;
  const page = String(document.body?.dataset?.page || "").trim().toLowerCase();
  if (page === "compare") return true;
  if (page && page !== "home") return false;

  const path = typeof window !== "undefined" ? String(window.location?.pathname || "") : "";
  return Boolean(
    (typeof document.getElementById === "function" && document.getElementById("compareResultsPane")) ||
    (typeof isComparePath === "function" && isComparePath(path))
  );
}

function ensureSuggestionsContainer(host) {
  if (!host) return null;
  let container = host.querySelector(".navbar-search-suggestions");
  if (!container) {
    container = document.createElement("div");
    container.className = "navbar-search-suggestions";
    container.setAttribute("role", "listbox");
    container.setAttribute("aria-label", t("universities.search_placeholder", "Search university..."));
    host.appendChild(container);
  }
  return container;
}

// Matches --motion-snappy: suggestions keep their content until the fade-out has finished.
const SUGGESTIONS_EXIT_MS = 120;
let pendingSuggestionsClear = null;

function cancelPendingSuggestionsClear() {
  if (pendingSuggestionsClear === null) return;
  clearTimeout(pendingSuggestionsClear);
  pendingSuggestionsClear = null;
}

/**
 * Marks the container open with fresh content, cancelling a clear left by a previous hide.
 * @param {HTMLElement} container
 */
function showSuggestionsContainer(container) {
  cancelPendingSuggestionsClear();
  container.classList.add("is-open");
}

export function hideGlobalSearchSuggestions() {
  const container = document.querySelector(".navbar-search-suggestions");
  if (container) {
    container.classList.remove("is-open");
    cancelPendingSuggestionsClear();
    pendingSuggestionsClear = setTimeout(() => {
      pendingSuggestionsClear = null;
      if (!container.classList.contains("is-open")) container.replaceChildren();
    }, SUGGESTIONS_EXIT_MS);
  }
  const guideInput = document.querySelector('#qInput[data-search-scope="guide"]');
  guideInput?.setAttribute("aria-expanded", "false");
  guideInput?.removeAttribute("aria-activedescendant");
  guideInput?.removeAttribute("aria-controls");
  highlightedIndex = -1;
}

function updateHighlightedItem() {
  const container = document.querySelector(".navbar-search-suggestions");
  if (!container) return;
  const nodes = Array.from(container.querySelectorAll(".navbar-search-suggestion"));
  nodes.forEach((node, idx) => {
    const isCur = idx === highlightedIndex;
    node.classList.toggle("is-highlighted", isCur);
    node.setAttribute("aria-selected", isCur ? "true" : "false");
    if (isCur && node.id) document.getElementById("qInput")?.setAttribute("aria-activedescendant", node.id);
    if (isCur && typeof node.scrollIntoView === "function") {
      node.scrollIntoView({ block: "nearest" });
    }
  });
}

export async function fetchUniversitySearchResults(query, signal) {
  const trimmed = String(query || "").trim();
  if (!trimmed) return [];
  const lang = (typeof getCurrentLanguage === "function" ? getCurrentLanguage() : "") || "eng";
  const cacheKey = `${lang}:${trimmed.toLowerCase()}`;
  if (searchCache.has(cacheKey)) {
    return searchCache.get(cacheKey);
  }

  const staticCatalog = await loadStaticCatalog(lang, { signal }).catch(() => null);
  if (staticCatalog) {
    const items = queryStaticNavbarSearch(staticCatalog, trimmed, 5);
    searchCache.set(cacheKey, items);
    return items;
  }

  const url = `${API_BASE}/universities?q=${encodeURIComponent(trimmed)}&limit=5&fields=card&lang=${encodeURIComponent(lang)}`;
  const res = await fetch(url, {
    signal,
    headers: { Accept: "application/json" },
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = await res.json();
  const items = Array.isArray(data?.items) ? data.items.slice(0, 5) : [];
  searchCache.set(cacheKey, items);
  return items;
}

export function highlightMatchText(text, query) {
  const str = String(text || "");
  const q = String(query || "").trim();
  if (!q || !str) return escapeHtml(str);

  const escaped = q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const regex = new RegExp(`(${escaped})`, "gi");
  const parts = str.split(regex);
  if (parts.length <= 1) return escapeHtml(str);

  return parts.map((part) => {
    if (part.toLowerCase() === q.toLowerCase()) {
      return `<mark class="navbar-search-highlight">${escapeHtml(part)}</mark>`;
    }
    return escapeHtml(part);
  }).join("");
}

export function generateSuggestionsHtml(items, highlightedIdx = -1, query = "") {
  if (!items || !items.length) {
    return `
      <div class="navbar-search-empty" role="status">
        <span class="navbar-search-empty__text">${escapeHtml(t("universities.no_matches", "No universities found"))}</span>
      </div>
    `;
  }

  const openNewTab = typeof shouldOpenUniversitiesInNewTab === "function" && shouldOpenUniversitiesInNewTab();
  const targetAttrs = openNewTab ? ' target="_blank" rel="noopener noreferrer"' : "";
  const trimmedQ = String(query || "").trim();

  return items.map((item, idx) => {
    const id = String(item?.id || "").trim();
    const name = String(item?.name || "").trim();
    const city = String(item?.location?.city || "").trim();
    const country = String(item?.location?.country || "").trim();
    const locationText = [city, country].filter(Boolean).join(", ");
    const href = routeUniversityDetail(id);
    const isHigh = idx === highlightedIdx;

    const nameHtml = trimmedQ ? highlightMatchText(name, trimmedQ) : escapeHtml(name);
    const locationHtml = trimmedQ ? highlightMatchText(locationText, trimmedQ) : escapeHtml(locationText);

    const abbreviations = Array.isArray(item?.abbreviations) ? item.abbreviations : [];
    let matchedAliasBadge = "";
    if (trimmedQ && abbreviations.length > 0) {
      const lowerQ = trimmedQ.toLowerCase();
      const foundAlias = abbreviations.find((a) => String(a || "").toLowerCase() === lowerQ);
      if (foundAlias) {
        matchedAliasBadge = ` <span class="ui-badge ui-badge--accent navbar-search-suggestion__badge">${escapeHtml(foundAlias.toUpperCase())}</span>`;
      }
    }

    return `
      <a href="${escapeHtmlAttr(href)}" class="navbar-search-suggestion${isHigh ? " is-highlighted" : ""}" role="option" data-uni-id="${escapeHtmlAttr(id)}" aria-selected="${isHigh ? "true" : "false"}"${targetAttrs}>
        <span class="navbar-search-suggestion__body">
          <span class="navbar-search-suggestion__name">${nameHtml}${matchedAliasBadge}</span>
          ${locationText ? `<span class="navbar-search-suggestion__location">${locationHtml}</span>` : ""}
        </span>
      </a>
    `;
  }).join("");
}

export function generateOfflineNoticeHtml() {
  return `
    <div class="navbar-search-empty navbar-search-empty--offline" role="status">
      <span class="navbar-search-empty__text" data-i18n="navbar.search.offline_notice">${escapeHtml(t("navbar.search.offline_notice", "Search is unavailable while offline."))}</span>
    </div>
  `;
}

export function renderGlobalSearchOfflineNotice(host) {
  const container = ensureSuggestionsContainer(host);
  if (!container) return;
  container.innerHTML = generateOfflineNoticeHtml();
  showSuggestionsContainer(container);
}

export function renderGlobalSearchSuggestions(host, items, query) {
  const container = ensureSuggestionsContainer(host);
  if (!container) return;
  container.innerHTML = generateSuggestionsHtml(items, highlightedIndex, query);
  showSuggestionsContainer(container);
  bindImageFallbacks(container);
}

function bindGlobalClick() {
  if (globalClickBound || typeof document === "undefined") return;
  globalClickBound = true;
  document.addEventListener("click", (event) => {
    const host = document.getElementById("universitySearch");
    if (!host) return;
    if (!host.contains(event.target)) {
      hideGlobalSearchSuggestions();
    }
  });
}

const MOBILE_SEARCH_MEDIA = "(max-width: 1024px)";
let mobileSearchBound = false;

export function isMobileSearchViewport() {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
  try {
    return window.matchMedia(MOBILE_SEARCH_MEDIA).matches;
  } catch {
    return false;
  }
}

export function isMobileSearchOpen() {
  if (typeof document === "undefined") return false;
  return Boolean(document.querySelector(".navbar.is-search-open"));
}

function setScrimVisible(scrim, visible) {
  if (!scrim) return;
  if (visible) {
    scrim.hidden = false;
    if (typeof window !== "undefined" && typeof window.requestAnimationFrame === "function") {
      window.requestAnimationFrame(() => {
        window.requestAnimationFrame(() => {
          scrim.classList.add("is-visible");
        });
      });
    } else {
      scrim.classList.add("is-visible");
    }
    return;
  }
  scrim.classList.remove("is-visible");
  if (typeof window !== "undefined") {
    window.setTimeout(() => {
      if (!isMobileSearchOpen() && scrim && !scrim.classList.contains("is-visible")) {
        scrim.hidden = true;
      }
    }, 180);
  } else {
    scrim.hidden = true;
  }
}

export function openMobileSearch() {
  if (typeof document === "undefined") return false;
  const navbar = document.querySelector(".navbar");
  const host = document.getElementById("universitySearch");
  const qInput = document.getElementById("qInput");
  const backBtn = document.getElementById("navbarSearchBack");
  const toggle = document.getElementById("navbarSearchToggle");
  const scrim = document.getElementById("navbarSearchScrim");
  if (!navbar || !host || !qInput) return false;
  if (isGlobalSearchDisabledWorkspace()) return false;
  if (!isMobileSearchViewport()) return false;
  if (navbar.classList.contains("is-search-open")) {
    if (document.activeElement !== qInput) qInput.focus({ preventScroll: true });
    return true;
  }
  navbar.classList.add("is-search-open");
  if (backBtn) backBtn.hidden = false;
  setScrimVisible(scrim, true);
  if (toggle) toggle.setAttribute("aria-expanded", "true");
  qInput.focus({ preventScroll: true });
  return true;
}

export function closeMobileSearch(options = {}) {
  if (typeof document === "undefined") return false;
  const { returnFocus = false } = options || {};
  const navbar = document.querySelector(".navbar");
  const backBtn = document.getElementById("navbarSearchBack");
  const toggle = document.getElementById("navbarSearchToggle");
  const scrim = document.getElementById("navbarSearchScrim");
  const qInput = document.getElementById("qInput");
  if (!navbar || !navbar.classList.contains("is-search-open")) return false;
  navbar.classList.remove("is-search-open");
  hideGlobalSearchSuggestions();
  if (backBtn) backBtn.hidden = true;
  setScrimVisible(scrim, false);
  if (toggle) {
    toggle.setAttribute("aria-expanded", "false");
    if (returnFocus && isMobileSearchViewport() && toggle.hidden !== true) {
      toggle.focus({ preventScroll: true });
    }
  }
  if (qInput && document.activeElement === qInput && !returnFocus) {
    qInput.blur();
  }
  return true;
}

export function syncMobileSearchOverlay() {
  if (typeof document === "undefined") return;
  const navbar = document.querySelector(".navbar");
  const host = document.getElementById("universitySearch");
  const qInput = document.getElementById("qInput");
  const toggle = document.getElementById("navbarSearchToggle");
  const backBtn = document.getElementById("navbarSearchBack");
  const available = Boolean(
    navbar && host && qInput &&
    navbar.classList.contains("has-university-search") &&
    !isGlobalSearchDisabledWorkspace()
  );
  if (toggle) toggle.hidden = !available;
  if (!available || !isMobileSearchViewport()) {
    if (navbar && navbar.classList.contains("is-search-open")) {
      closeMobileSearch();
    } else if (backBtn) {
      backBtn.hidden = true;
    }
  }
}

function bindMobileSearchOverlay() {
  if (mobileSearchBound || typeof document === "undefined") return;
  mobileSearchBound = true;

  const toggle = document.getElementById("navbarSearchToggle");
  if (toggle && toggle.dataset.mobileSearchBound !== "1") {
    toggle.dataset.mobileSearchBound = "1";
    toggle.addEventListener("click", () => {
      openMobileSearch();
    });
  }

  const backBtn = document.getElementById("navbarSearchBack");
  if (backBtn && backBtn.dataset.mobileSearchBound !== "1") {
    backBtn.dataset.mobileSearchBound = "1";
    backBtn.addEventListener("click", () => {
      closeMobileSearch({ returnFocus: true });
    });
  }

  const scrim = document.getElementById("navbarSearchScrim");
  if (scrim && scrim.dataset.mobileSearchBound !== "1") {
    scrim.dataset.mobileSearchBound = "1";
    scrim.addEventListener("click", () => {
      closeMobileSearch({ returnFocus: true });
    });
  }

  document.addEventListener("keydown", (event) => {
    if (event && event.key === "Escape" && isMobileSearchOpen()) {
      closeMobileSearch({ returnFocus: true });
    }
  });

  if (typeof window !== "undefined") {
    window.addEventListener("resize", () => syncMobileSearchOverlay());
    window.addEventListener("orientationchange", () => syncMobileSearchOverlay());
  }
}

export function initGlobalNavbarSearch() {
  if (typeof document === "undefined") return;
  bindMobileSearchOverlay();
  syncMobileSearchOverlay();
  if (isGlobalSearchDisabledWorkspace()) {
    hideGlobalSearchSuggestions();
    return;
  }

  const host = document.getElementById("universitySearch");
  const qInput = document.getElementById("qInput");
  const searchClearBtn = document.getElementById("searchClearBtn");
  const navbar = document.querySelector(".navbar");

  if (navbar) navbar.classList.add("has-university-search");
  if (host) host.hidden = false;

  if (!qInput || !host) return;
  syncSearchScope(qInput, host);
  syncMobileSearchOverlay();
  if (qInput.dataset.globalSearchBound === "1") return;
  qInput.dataset.globalSearchBound = "1";

  bindGlobalClick();

  const syncClearButton = () => syncSearchClearButton(qInput, searchClearBtn);
  const isGuideSearch = () => qInput.dataset.searchScope === "guide";

  const showGuideResults = (showAll = false) => {
    const page = document.getElementById("guidePage");
    const query = qInput.value.trim();
    if (!page || !query) {
      hideGlobalSearchSuggestions();
      return;
    }
    const container = ensureSuggestionsContainer(host);
    const label = escapeHtmlAttr(t("guide.search.placeholder"));
    container.removeAttribute("role");
    container.removeAttribute("aria-label");
    container.classList.add("navbar-search-suggestions--guide");
    const { hasOptions, html } = guideSearchResultsHtml(page, query, showAll);
    container.innerHTML = hasOptions
      ? `<div role="listbox" id="guideSearchResults" aria-label="${label}">${html}</div>`
      : html;
    highlightedIndex = -1;
    qInput.removeAttribute("aria-activedescendant");
    qInput.setAttribute("aria-expanded", String(hasOptions));
    if (hasOptions) qInput.setAttribute("aria-controls", "guideSearchResults");
    else qInput.removeAttribute("aria-controls");
    showSuggestionsContainer(container);
  };

  const doSearch = debounce(async () => {
    if (isGuideSearch()) return;
    if (isGlobalSearchDisabledWorkspace()) {
      hideGlobalSearchSuggestions();
      return;
    }
    const q = qInput.value.trim();
    if (!q) {
      hideGlobalSearchSuggestions();
      return;
    }

    if (!isOnline()) {
      renderGlobalSearchOfflineNotice(host);
      return;
    }

    if (activeAbortController) {
      activeAbortController.abort();
    }
    activeAbortController = new AbortController();

    try {
      const items = await fetchUniversitySearchResults(q, activeAbortController.signal);
      if (isGuideSearch()) return;
      if (isGlobalSearchDisabledWorkspace()) {
        hideGlobalSearchSuggestions();
        return;
      }
      if (qInput.value.trim() === q) {
        highlightedIndex = -1;
        renderGlobalSearchSuggestions(host, items, q);
      }
    } catch (err) {
      if (err.name !== "AbortError") {
        const errorInfo = classifyError(err);
        if (errorInfo.isOffline) {
          renderGlobalSearchOfflineNotice(host);
        } else {
          hideGlobalSearchSuggestions();
        }
      }
    }
  }, 180);

  qInput.addEventListener("input", () => {
    if (isGlobalSearchDisabledWorkspace()) {
      hideGlobalSearchSuggestions();
      return;
    }
    syncClearButton();
    if (isGuideSearch()) showGuideResults();
    else doSearch();
  });

  qInput.addEventListener("focus", () => {
    if (isGlobalSearchDisabledWorkspace()) {
      hideGlobalSearchSuggestions();
      return;
    }
    const q = qInput.value.trim();
    if (q && isGuideSearch()) showGuideResults();
    else if (q) doSearch();
  });

  window.addEventListener("languageChanged", () => {
    if (isGuideSearch()) hideGlobalSearchSuggestions();
  });

  qInput.addEventListener("keydown", (event) => {
    if (isGlobalSearchDisabledWorkspace()) {
      return;
    }
    const container = host.querySelector(".navbar-search-suggestions");
    const isOpen = container && container.classList.contains("is-open");
    const suggestions = isOpen ? Array.from(container.querySelectorAll(".navbar-search-suggestion")) : [];

    if (event.key === "ArrowDown") {
      event.preventDefault();
      if (!isOpen || !suggestions.length) return;
      highlightedIndex = (highlightedIndex + 1) % suggestions.length;
      updateHighlightedItem();
      return;
    }

    if (event.key === "ArrowUp") {
      event.preventDefault();
      if (!isOpen || !suggestions.length) return;
      highlightedIndex = highlightedIndex <= 0 ? suggestions.length - 1 : highlightedIndex - 1;
      updateHighlightedItem();
      return;
    }

    if (event.key === "Enter") {
      if (isImeComposingEnter(event)) return;
      if (isGuideSearch()) {
        event.preventDefault();
        const target = suggestions[highlightedIndex];
        if (target) target.click();
        else showGuideResults(true);
        return;
      }
      if (isOpen && suggestions.length > 0 && highlightedIndex >= 0) {
        event.preventDefault();
        const target = suggestions[highlightedIndex];
        if (target) {
          const href = target.getAttribute("href");
          hideGlobalSearchSuggestions();
          closeMobileSearch();
          if (href) {
            const openNewTab = target.getAttribute("target") === "_blank";
            if (openNewTab) {
              window.open(href, "_blank", "noopener,noreferrer");
            } else {
              window.location.href = href;
            }
          }
        }
        return;
      }

      // If no suggestion dropdown item is actively highlighted with arrow keys:
      // On the universities catalog page, close suggestions and let the catalog keep the query!
      const isCatalogPage = typeof document !== "undefined" && document.body?.dataset?.page === "universities";
      hideGlobalSearchSuggestions();

      if (isCatalogPage) {
        event.preventDefault();
        closeMobileSearch({ returnFocus: true });
        return;
      }

      // On other pages, pressing enter with a query opens catalog
      const q = qInput.value.trim();
      if (q) {
        event.preventDefault();
        closeMobileSearch();
        window.location.href = routeUniversities({ q });
      }
      return;
    }

    if (event.key === "Escape") {
      hideGlobalSearchSuggestions();
      if (isMobileSearchOpen()) {
        closeMobileSearch({ returnFocus: true });
      } else {
        qInput.blur();
      }
    }
  });

  if (searchClearBtn) {
    searchClearBtn.addEventListener("click", () => {
      qInput.value = "";
      syncClearButton();
      hideGlobalSearchSuggestions();
      qInput.focus();
    });
  }

  // Close suggestions when user clicks an item
  host.addEventListener("click", (event) => {
    const link = event.target instanceof Element ? event.target.closest(".navbar-search-suggestion") : null;
    if (link) {
      hideGlobalSearchSuggestions();
      closeMobileSearch();
    }
  });
}
