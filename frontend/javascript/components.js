/* frontend/javascript/components.js - Interface shell and layout components */
import {
  prefersReducedMotion,
  escapeHtml,
  initCustomSelect,
} from "./utils.js";
import {
    applyTranslations,
    ensureNamespaces,
    getActiveNamespaces,
    getCurrentLanguage,
    setLanguage,
    t,
} from "./i18n.js";
import { heroIcon } from "./icons.js";
import {
  loadUniversityTranslationsForLanguage,
} from "./university-translations.js";
import { routeProfile, routeUniversities } from "./routes.js";
import {
  bindThemeUiSync,
  NAV_LOGO_DARK,
  NAV_LOGO_FALLBACK,
  NAV_LOGO_LIGHT,
  syncNavbarLogo,
} from "./components/shell.js";
import { initSettingsUI } from "./components/settings-ui.js";
import { initGlobalNavbarSearch } from "./components/navbar-search.js";
import { mountBottomNav } from "./components/bottom-nav.js";
import { renderSearchFieldHtml } from "./utils/search-field.js";
import { CURRENCY_GROUPS } from "./data/currency-options.js";
import {
  SETTING_STORE_RECENT_UNIVERSITIES,
  SETTING_OPEN_UNIVERSITIES_NEW_TAB,
  SETTING_PREFERRED_COVER,
  SETTING_PREFERRED_CURRENCY,
  SETTING_CURRENCY_DISPLAY,
  SETTING_REDUCED_MOTION,
  SETTING_MORE_CONTRAST,
  SETTING_UNDERLINE_LINKS,
} from "./settings.js";
import { safeSessionStorage } from "./utils/safe-storage.js";

function renderCurrencyOptionsHtml() {
  const attr = (name, value) => (value ? ` ${name}="${escapeHtml(value)}"` : "");
  return CURRENCY_GROUPS.map((group) => {
    const optionsHtml = group.options.map((opt) => (
      `<option value="${escapeHtml(opt.value)}"${attr("data-i18n", opt.labelKey)}>${escapeHtml(opt.label)}</option>`
    )).join("");
    return `<optgroup label="${escapeHtml(group.label)}"${attr("data-i18n-label", group.labelKey)}>${optionsHtml}</optgroup>`;
  }).join("");
}

const PROFILE_RETURN_URL_KEY = "unisearch_profile_return_url";
const LANGUAGE_TRANSITION_DELAY_MS = 160;
const UNIVERSITY_TRANSLATION_PAGES = new Set([
    "universities",
    "university",
    "compare",
    "profile",
]);

let languageTransitionSequence = 0;

function dispatchLanguageTransitionEvent(type, detail) {
    window.dispatchEvent(new CustomEvent(type, { detail }));
}

function pageNeedsUniversityTranslations() {
    const page = String(document.body?.dataset?.page || "").trim().toLowerCase();
    return UNIVERSITY_TRANSLATION_PAGES.has(page);
}

function setLanguageControlPending(languageSelect, isPending) {
    const wrapper = languageSelect.closest(".custom-select-wrapper");
    languageSelect.disabled = isPending;
    languageSelect.dataset.loading = isPending ? "1" : "0";
    wrapper?.classList.toggle("is-language-loading", isPending);
    wrapper?.setAttribute("aria-busy", isPending ? "true" : "false");
    if (languageSelect.id) initCustomSelect(languageSelect.id);
}

// Base HTML layout for navbar and settings dialog
const LAYOUT_HTML = `
<a class="skip-link" href="#mainContent" data-i18n="accessibility.skip_to_main">Skip to main content</a>
<header class="navbar">
  <div class="navbar-left">
    <a href="${routeUniversities()}" data-route="universities" class="navbar-logo-link">
      <img
        src="${NAV_LOGO_LIGHT}"
        data-logo-light="${NAV_LOGO_LIGHT}"
        data-logo-dark="${NAV_LOGO_DARK}"
        data-fallback-src="${NAV_LOGO_FALLBACK}"
        alt="UniSearch"
        class="logo"
      />
    </a>
  </div>

  <search class="navbar-search" id="universitySearch" hidden>
    <button id="navbarSearchBack" class="ui-btn ui-btn--icon ui-btn--ghost navbar-search-back" type="button" aria-label="Back to navigation" data-i18n-aria-label="navbar.search.back" title="Back to navigation" data-i18n-title="navbar.search.back" hidden>${heroIcon("arrow-left", "ui-icon ui-icon--18")}</button>
    ${renderSearchFieldHtml({
      size: "lg",
      wrapperClass: "navbar-search-field",
      id: "qInput",
      placeholder: "Search university...",
      ariaLabel: "Search university",
      inputAttrs: 'data-i18n-placeholder="universities.search_placeholder" data-i18n-aria-label="universities.search_placeholder"',
      clearId: "searchClearBtn",
      clearClass: "navbar-search-clear",
      clearLabel: "Clear search",
      clearAttrs: 'data-i18n-aria-label="universities.search_clear" data-i18n-title="universities.search_clear"',
    })}
  </search>

  <div class="navbar-right">
    <button class="ui-btn ui-btn--icon navbar-search-toggle" id="navbarSearchToggle" type="button" title="Open search" aria-label="Open search" data-i18n-title="navbar.search.open" data-i18n-aria-label="navbar.search.open" aria-expanded="false" aria-controls="universitySearch" hidden>${heroIcon("magnifying-glass", "ui-icon ui-icon--18")}</button>
    <div class="lang-control">
      <select id="languageSelect" class="ui-select lang-switch" aria-label="Language" data-i18n-aria-label="nav.language">
        <option value="eng" data-i18n="nav.lang.eng">English (US)</option>
        <option value="rus" data-i18n="nav.lang.rus">Русский</option>
        <option value="kaz" data-i18n="nav.lang.kaz">Қазақша</option>
      </select>
    </div>
    <button
      class="ui-btn ui-btn--icon settings-trigger-btn"
      id="settingsBtn"
      type="button"
      title="Settings"
      aria-label="Settings"
      aria-haspopup="dialog"
      data-i18n-title="nav.settings"
      data-i18n-aria-label="nav.settings"
    >${heroIcon("cog-6-tooth", "ui-icon ui-icon--18")}</button>
    <a
      class="profile-trigger-btn"
      id="profileBtn"
      href="${routeProfile()}"
      data-route="profile"
      title="Profile"
      aria-label="Profile"
      data-i18n-title="nav.profile"
      data-i18n-aria-label="nav.profile"
    >${heroIcon("user-circle", "ui-icon ui-icon--18")}</a>
  </div>
</header>

<div id="navbarSearchScrim" class="navbar-search-scrim" hidden aria-hidden="true"></div>

<dialog class="ui-dialog ui-dialog--sheet ui-dialog--settings motion-top-layer" id="settingsModal" closedby="any" aria-labelledby="settingsTitle">
    <div class="ui-dialog__header">
      <button class="ui-btn ui-btn--icon ui-btn--ghost settings-back" id="settingsBackBtn" type="button" aria-label="Settings" data-i18n-aria-label="settings.title" hidden>
        ${heroIcon("chevron-left", "ui-icon ui-icon--18")}
      </button>
      <h2 class="ui-dialog__title" id="settingsTitle" data-i18n="settings.title" tabindex="-1">Settings</h2>
      <button class="ui-btn ui-btn--icon ui-btn--ghost ui-dialog__close" id="settingsCloseBtn" type="button" data-dialog-close autofocus title="Close" aria-label="Close" data-i18n-title="profile.action.close" data-i18n-aria-label="profile.action.close">
        ${heroIcon("x-mark", "ui-icon ui-icon--18")}
      </button>
    </div>
    <div class="settings-layout">
      <nav class="settings-menu" id="settingsMenu" aria-label="Settings" data-i18n-aria-label="settings.title">
        <ul class="settings-menu__list">
          ${[
            ["appearance", "window", '<span data-i18n="settings.section.appearance">Appearance</span>'],
            ["accessibility", null, '<span data-i18n="settings.accessibility.title">Accessibility</span>'],
            ["browsing", "squares-2x2", '<span data-i18n="settings.section.browsing">Browsing</span>'],
            ["regional", "globe-alt", '<span data-i18n="settings.section.regional">Language &amp; region</span>'],
            ["data", "server-stack", '<span data-i18n="settings.section.data">Data on this device</span>'],
          ].map(([id, icon, label]) => `
            <li>
              <button class="ui-btn ui-btn--ghost settings-menu__item" type="button" data-settings-section="${id}" aria-controls="settings-section-${id}">
                ${icon ? heroIcon(icon, "ui-icon ui-icon--20") : `
                  <svg class="ui-icon ui-icon--20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                    <circle cx="12" cy="4.75" r="2" />
                    <path d="M4.5 8.5 12 10l7.5-1.5M12 10v5m0 0-3.5 6m3.5-6 3.5 6" />
                  </svg>`}
                ${label}
                ${heroIcon("chevron-right", "ui-icon ui-icon--16 settings-menu__chevron")}
              </button>
            </li>`).join("")}
        </ul>
      </nav>
      <div class="ui-dialog__body settings-list" id="settingsList">
        <section class="settings-group" id="settings-section-appearance" aria-labelledby="settingsAppearanceTitle">
          <h3 class="settings-section-title" id="settingsAppearanceTitle" data-i18n="settings.section.appearance" tabindex="-1">Appearance</h3>
          <article class="settings-row" data-setting-key="theme_preference">
            <div class="settings-copy">
              <h4 data-i18n="settings.option.theme.title">Theme</h4>
            </div>
            <select id="settingTheme" class="ui-select ui-select--sm settings-select" data-theme-input="theme_preference" aria-label="Theme" data-i18n-aria-label="settings.option.theme.title">
              <option value="system" data-i18n="theme.opt.system">System</option>
              <option value="light" data-i18n="theme.opt.light">Light</option>
              <option value="dark" data-i18n="theme.opt.dark">Dark</option>
            </select>
          </article>
        </section>
        <section class="settings-group" id="settings-section-accessibility" aria-labelledby="settingsAccessibilityTitle">
          <h3 id="settingsAccessibilityTitle" class="settings-section-title" data-i18n="settings.accessibility.title" tabindex="-1">Accessibility</h3>
          <article class="settings-row" data-setting-key="${SETTING_REDUCED_MOTION}">
            <div class="settings-copy">
              <label id="settingReducedMotionLabel" class="settings-copy__title" for="settingReducedMotion" data-i18n="settings.accessibility.motion">Motion</label>
            </div>
            <select id="settingReducedMotion" class="ui-select ui-select--sm settings-select" data-setting-input="${SETTING_REDUCED_MOTION}" aria-labelledby="settingReducedMotionLabel">
              <option value="system" data-i18n="settings.accessibility.system">Follow device</option>
              <option value="normal" data-i18n="settings.accessibility.motion_standard">Standard</option>
              <option value="reduce" data-i18n="settings.accessibility.reduce">Reduce motion</option>
            </select>
          </article>
          <article class="settings-row" data-setting-key="${SETTING_MORE_CONTRAST}">
            <div class="settings-copy">
              <label id="settingMoreContrastLabel" class="settings-copy__title" for="settingMoreContrast" data-i18n="settings.accessibility.contrast">Contrast</label>
            </div>
            <select id="settingMoreContrast" class="ui-select ui-select--sm settings-select" data-setting-input="${SETTING_MORE_CONTRAST}" aria-labelledby="settingMoreContrastLabel">
              <option value="system" data-i18n="settings.accessibility.system">Follow device</option>
              <option value="normal" data-i18n="settings.accessibility.contrast_standard">Standard</option>
              <option value="more" data-i18n="settings.accessibility.more">Higher contrast</option>
            </select>
          </article>
          <article class="settings-row settings-row--switch settings-row--recent" data-setting-key="${SETTING_UNDERLINE_LINKS}">
            <label class="settings-switch" for="settingUnderlineLinks">
              <span class="settings-copy">
                <span class="settings-copy__title" data-i18n="settings.accessibility.underline">Underline text links</span>
              </span>
              <input id="settingUnderlineLinks" class="ui-switch" type="checkbox" role="switch" data-setting-input="${SETTING_UNDERLINE_LINKS}" />
            </label>
            <div class="settings-subaction">
              <button class="ui-btn ui-btn--sm ui-btn--subtle" id="resetAccessibilitySettings" type="button" data-i18n="settings.accessibility.reset">Reset accessibility settings</button>
            </div>
          </article>
        </section>

        <section class="settings-group" id="settings-section-browsing" aria-labelledby="settingsBrowsingTitle">
          <h3 class="settings-section-title" id="settingsBrowsingTitle" data-i18n="settings.section.browsing" tabindex="-1">Browsing</h3>
          <article class="settings-row settings-row--priority" data-setting-key="${SETTING_PREFERRED_COVER}">
            <div class="settings-copy">
              <h4 data-i18n="settings.option.preferred_cover.title">University cover priority</h4>
              <p data-i18n="settings.option.preferred_cover.desc">Drag or use arrows to choose which cover opens first on university pages when available.</p>
            </div>
            <ol id="settingCoverPriority" class="settings-priority-list" data-setting-order="${SETTING_PREFERRED_COVER}" aria-label="University cover priority" data-i18n-aria-label="settings.option.preferred_cover.title">
              <li class="settings-priority-item is-primary" data-order-value="photo">
                <button type="button" class="ui-btn ui-btn--icon ui-btn--ghost settings-priority-handle" data-drag-handle aria-label="Drag to reorder" data-i18n-aria-label="settings.option.preferred_cover.drag">
                  ${heroIcon("bars-3", "ui-icon ui-icon--16")}
                </button>
                <span class="settings-priority-rank" aria-hidden="true">1</span>
                <span class="settings-priority-icon" aria-hidden="true">${heroIcon("photo", "ui-icon ui-icon--16")}</span>
                <span class="settings-priority-label" data-i18n="settings.option.preferred_cover.photo">Photo</span>
                <span class="settings-priority-moves">
                  <button type="button" class="ui-btn ui-btn--icon ui-btn--ghost settings-priority-move" data-move="-1" disabled aria-label="Move up" data-i18n-aria-label="settings.option.preferred_cover.move_up">${heroIcon("chevron-up", "ui-icon ui-icon--16")}</button>
                  <button type="button" class="ui-btn ui-btn--icon ui-btn--ghost settings-priority-move" data-move="1" aria-label="Move down" data-i18n-aria-label="settings.option.preferred_cover.move_down">${heroIcon("chevron-down", "ui-icon ui-icon--16")}</button>
                </span>
              </li>
              <li class="settings-priority-item" data-order-value="map">
                <button type="button" class="ui-btn ui-btn--icon ui-btn--ghost settings-priority-handle" data-drag-handle aria-label="Drag to reorder" data-i18n-aria-label="settings.option.preferred_cover.drag">
                  ${heroIcon("bars-3", "ui-icon ui-icon--16")}
                </button>
                <span class="settings-priority-rank" aria-hidden="true">2</span>
                <span class="settings-priority-icon" aria-hidden="true">${heroIcon("map", "ui-icon ui-icon--16")}</span>
                <span class="settings-priority-label" data-i18n="settings.option.preferred_cover.map">Campus map</span>
                <span class="settings-priority-moves">
                  <button type="button" class="ui-btn ui-btn--icon ui-btn--ghost settings-priority-move" data-move="-1" aria-label="Move up" data-i18n-aria-label="settings.option.preferred_cover.move_up">${heroIcon("chevron-up", "ui-icon ui-icon--16")}</button>
                  <button type="button" class="ui-btn ui-btn--icon ui-btn--ghost settings-priority-move" data-move="1" aria-label="Move down" data-i18n-aria-label="settings.option.preferred_cover.move_down">${heroIcon("chevron-down", "ui-icon ui-icon--16")}</button>
                </span>
              </li>
              <li class="settings-priority-item" data-order-value="video">
                <button type="button" class="ui-btn ui-btn--icon ui-btn--ghost settings-priority-handle" data-drag-handle aria-label="Drag to reorder" data-i18n-aria-label="settings.option.preferred_cover.drag">
                  ${heroIcon("bars-3", "ui-icon ui-icon--16")}
                </button>
                <span class="settings-priority-rank" aria-hidden="true">3</span>
                <span class="settings-priority-icon" aria-hidden="true">${heroIcon("video-camera", "ui-icon ui-icon--16")}</span>
                <span class="settings-priority-label" data-i18n="settings.option.preferred_cover.video">Video</span>
                <span class="settings-priority-moves">
                  <button type="button" class="ui-btn ui-btn--icon ui-btn--ghost settings-priority-move" data-move="-1" aria-label="Move up" data-i18n-aria-label="settings.option.preferred_cover.move_up">${heroIcon("chevron-up", "ui-icon ui-icon--16")}</button>
                  <button type="button" class="ui-btn ui-btn--icon ui-btn--ghost settings-priority-move" data-move="1" disabled aria-label="Move down" data-i18n-aria-label="settings.option.preferred_cover.move_down">${heroIcon("chevron-down", "ui-icon ui-icon--16")}</button>
                </span>
              </li>
            </ol>
            <span class="sr-only" id="settingCoverPriorityStatus" role="status" aria-live="polite"></span>
          </article>
          <article class="settings-row settings-row--switch" data-setting-key="${SETTING_OPEN_UNIVERSITIES_NEW_TAB}">
            <label class="settings-switch">
              <span class="settings-copy">
                <span class="settings-copy__title" data-i18n="settings.option.open_universities_new_tab.title">Open universities in a new tab</span>
              </span>
              <input class="ui-switch" type="checkbox" role="switch" data-setting-input="${SETTING_OPEN_UNIVERSITIES_NEW_TAB}" />
            </label>
          </article>
          <article class="settings-row settings-row--switch settings-row--recent" data-setting-key="${SETTING_STORE_RECENT_UNIVERSITIES}">
            <label class="settings-switch">
              <span class="settings-copy">
                <span class="settings-copy__title" data-i18n="settings.option.store_recent.title">Save recently opened</span>
              </span>
              <input class="ui-switch" type="checkbox" role="switch" data-setting-input="${SETTING_STORE_RECENT_UNIVERSITIES}" />
            </label>
            <div class="settings-subaction">
              <button id="settingsClearRecentBtn" class="ui-btn ui-btn--sm ui-btn--subtle" type="button"></button>
            </div>
          </article>
          <article class="settings-row" data-setting-key="site_tour">
            <div class="settings-copy">
              <h4 data-i18n="settings.option.tour.title">Quick site tour</h4>
              <p data-i18n="settings.option.tour.desc">Walk through catalog filters, profile matching, and comparison.</p>
            </div>
            <button id="settingsStartTourBtn" class="ui-btn ui-btn--sm" type="button" data-i18n="settings.option.tour.action">Start tour</button>
          </article>
        </section>
        <section class="settings-group" id="settings-section-regional" aria-labelledby="settingsRegionalTitle">
          <h3 class="settings-section-title" id="settingsRegionalTitle" data-i18n="settings.section.regional" tabindex="-1">Language &amp; region</h3>
          <article class="settings-row" data-setting-key="site_language">
            <div class="settings-copy">
              <h4 data-i18n="settings.option.language.title">Site language</h4>
            </div>
            <select id="settingLanguage" class="ui-select ui-select--sm settings-select" data-language-input data-flags="off" aria-label="Site language" data-i18n-aria-label="settings.option.language.title">
              <option value="eng" data-i18n="nav.lang.eng">English (US)</option>
              <option value="rus" data-i18n="nav.lang.rus">Русский</option>
              <option value="kaz" data-i18n="nav.lang.kaz">Қазақша</option>
            </select>
          </article>

          <article class="settings-row" data-setting-key="${SETTING_PREFERRED_CURRENCY}">
            <div class="settings-copy">
              <h4 data-i18n="settings.option.preferred_currency.title">Preferred Currency</h4>
            </div>
            <select
              id="settingPreferredCurrency"
              class="ui-select ui-select--sm settings-select"
              data-setting-input="${SETTING_PREFERRED_CURRENCY}"
              data-searchable="true"
              data-search-placeholder-key="settings.option.preferred_currency.search_placeholder"
              aria-label="Preferred Currency"
              data-i18n-aria-label="settings.option.preferred_currency.title"
            >${renderCurrencyOptionsHtml()}</select>
          </article>

          <article class="settings-row" data-setting-key="${SETTING_CURRENCY_DISPLAY}">
            <div class="settings-copy">
              <h4 data-i18n="settings.option.currency_display.title">Price Display</h4>
              <p class="settings-preview" id="settingsPricePreview" aria-live="polite"></p>
            </div>
            <select id="settingCurrencyDisplay" class="ui-select ui-select--sm settings-select" data-setting-input="${SETTING_CURRENCY_DISPLAY}" aria-label="Price Display" data-i18n-aria-label="settings.option.currency_display.title">
              <option value="preferred" data-i18n="currency.display.preferred">In preferred currency</option>
              <option value="both" data-i18n="currency.display.both">Both (preferred + original)</option>
              <option value="original" data-i18n="currency.display.original">In original currency</option>
            </select>
          </article>
          <div class="settings-attribution">
            <p class="settings-attribution-provider">
              <span data-i18n="currency.attribution">Rates provided by</span>
              <a href="https://www.exchangerate-api.com" target="_blank" rel="noopener noreferrer">ExchangeRate-API</a>
            </p>
            <p class="settings-attribution-status" id="currencyRatesStatus" aria-live="polite" hidden></p>
          </div>
        </section>
        <section class="settings-group" id="settings-section-data" aria-labelledby="settingsDataTitle">
          <h3 class="settings-section-title" id="settingsDataTitle" data-i18n="settings.section.data" tabindex="-1">Data on this device</h3>
          <article class="settings-row settings-row--data" data-setting-key="device_data">
            <div class="settings-copy">
              <h4 data-i18n="settings.data.backup.title">Backup and transfer</h4>
              <p data-i18n="settings.data.backup.desc">Export your profile, saved universities, comparison, and preferences to a JSON file, or restore a backup on another device.</p>
            </div>
            <div class="settings-data-actions">
              <button id="settingsExportDataBtn" class="ui-btn ui-btn--sm" type="button" data-i18n="settings.data.export">Export JSON</button>
              <button id="settingsImportDataBtn" class="ui-btn ui-btn--sm" type="button" data-i18n="settings.data.import">Import JSON</button>
              <button id="settingsResetBtn" class="ui-btn ui-btn--sm ui-btn--subtle" type="button" data-i18n="settings.data.reset_settings">Reset settings</button>
              <input id="settingsImportFileInput" type="file" accept="application/json,.json" hidden />
            </div>
            <div id="settingsImportConfirm" class="settings-import-confirm" hidden>
              <p id="settingsImportSummary" class="settings-import-confirm__summary"></p>
              <p class="settings-import-confirm__warning" data-i18n="settings.data.import_warning">Importing replaces your current profile, saved list, and preferences on this device.</p>
              <div class="settings-import-confirm__actions">
                <button id="settingsImportCancelBtn" class="ui-btn ui-btn--sm ui-btn--ghost" type="button" data-i18n="settings.data.import_cancel">Cancel</button>
                <button id="settingsImportApplyBtn" class="ui-btn ui-btn--sm ui-btn--primary" type="button" data-i18n="settings.data.import_apply">Replace data</button>
              </div>
            </div>
          </article>
          <article class="settings-row settings-row--danger" data-setting-key="clear_all_data">
            <div class="settings-copy">
              <h4 data-i18n="settings.data.clear_all.title">Erase all data on this device</h4>
              <p data-i18n="settings.data.clear_all.desc">Removes your profile, saved universities, comparison, history, and settings from this browser.</p>
            </div>
            <button id="settingsClearAllBtn" class="ui-btn ui-btn--sm ui-btn--danger-soft settings-clear-all-btn" type="button" data-i18n="settings.data.clear_all.action">Erase all data</button>
          </article>
        </section>
      </div>
    </div>
</dialog>

<dialog class="ui-dialog ui-dialog--sm motion-top-layer" id="settingsClearAllModal" closedby="any" aria-labelledby="settingsClearAllTitle" aria-describedby="settingsClearAllMessage">
  <div class="ui-dialog__header">
    <h2 class="ui-dialog__title" id="settingsClearAllTitle" data-i18n="settings.data.clear_all.confirm_title">Erase all data on this device?</h2>
  </div>
  <p class="ui-dialog__body" id="settingsClearAllMessage" data-i18n="settings.data.clear_all.confirm_message">This removes your profile, saved universities, comparison list, browsing history, and settings from this browser. Export a backup first if you want to keep a copy.</p>
  <div class="ui-dialog__footer">
    <button id="settingsClearAllCancelBtn" class="ui-btn ui-btn--sm" type="button" data-dialog-close autofocus data-i18n="settings.data.import_cancel">Cancel</button>
    <button id="settingsClearAllConfirmBtn" class="ui-btn ui-btn--sm ui-btn--danger-soft" type="button" data-i18n="settings.data.clear_all.confirm_action">Erase all data</button>
  </div>
</dialog>

<div id="toast-container" class="toast-container" role="region" aria-label="Notifications" data-i18n-aria-label="common.notifications"></div>
`;

function bindProfileNavAction() {
    const profileBtn = document.getElementById("profileBtn");
    if (!profileBtn || profileBtn.dataset.profileBound === "1") return;
    profileBtn.dataset.profileBound = "1";

    profileBtn.addEventListener("click", (event) => {
        const isProfile = Boolean(
            document.body.dataset.page === "profile" ||
            /\/profile(?:\.html)?$/i.test(window.location.pathname)
        );
        if (isProfile) {
            event.preventDefault();
            window.scrollTo({ top: 0, behavior: prefersReducedMotion() ? "auto" : "smooth" });
        } else {
            safeSessionStorage.set(PROFILE_RETURN_URL_KEY, window.location.href);
        }
    });
}

function syncAdaptiveNavbarLayout() {
    const navbar = document.querySelector(".navbar");
    const left = document.querySelector(".navbar-left");
    const center = document.querySelector(".navbar-search:not([hidden])");
    const right = document.querySelector(".navbar-right");
    if (!navbar || !left || !right) return;

    // Mobile/tablet layout is handled via CSS media rules.
    if (window.matchMedia("(max-width: 1024px)").matches || navbar.classList.contains("has-university-search")) {
        navbar.classList.remove("is-compact");
        return;
    }

    navbar.classList.remove("is-compact");

    const navStyle = window.getComputedStyle(navbar);
    const navPadLeft = Number.parseFloat(navStyle.paddingLeft || "0") || 0;
    const navPadRight = Number.parseFloat(navStyle.paddingRight || "0") || 0;
    const availableWidth = Math.max(0, navbar.clientWidth - navPadLeft - navPadRight);

    const leftWidth = left.getBoundingClientRect().width || 0;
    const rightWidth = right.getBoundingClientRect().width || 0;
    const centerWidth = center ? Math.max(center.scrollWidth || 0, center.getBoundingClientRect().width || 0) : 0;
    const columnGap = Number.parseFloat(navStyle.columnGap || navStyle.gap || "0") || 0;
    const requiredWidth = Math.ceil((Math.max(leftWidth, rightWidth) * 2) + centerWidth + (columnGap * 2));

    if (requiredWidth > availableWidth + 1) {
        navbar.classList.add("is-compact");
    }
}

let __adaptiveNavbarBound = false;
function initAdaptiveNavbarLayout() {
    syncAdaptiveNavbarLayout();
    if (__adaptiveNavbarBound) return;
    __adaptiveNavbarBound = true;

    let rafId = 0;
    const scheduleSync = () => {
        if (rafId) return;
        rafId = window.requestAnimationFrame(() => {
            rafId = 0;
            syncAdaptiveNavbarLayout();
        });
    };

    window.addEventListener("resize", scheduleSync);
    window.addEventListener("orientationchange", scheduleSync);
    window.addEventListener("languageChanged", scheduleSync);
    window.addEventListener("load", scheduleSync);
}

function initLanguageSwitcher() {
    const languageSelects = Array.from(document.querySelectorAll("#languageSelect, [data-language-input]"));
    if (!languageSelects.length) return;

    const syncLanguageSelects = () => {
        languageSelects.forEach((select) => {
            select.value = getCurrentLanguage();
            if (select.id) initCustomSelect(select.id);
        });
    };

    languageSelects.forEach((languageSelect) => {
      if (languageSelect.dataset.bound === "1") {
          languageSelect.value = getCurrentLanguage();
          if (languageSelect.id) initCustomSelect(languageSelect.id);
          return;
      }
      languageSelect.dataset.bound = "1";
      languageSelect.value = getCurrentLanguage();

      languageSelect.addEventListener("change", async () => {
        if (languageSelect.dataset.loading === "1") return;
        const previousLanguage = getCurrentLanguage();
        const next = String(languageSelect.value || "").trim().toLowerCase();
        const nextLang = next || "eng";
        if (nextLang === previousLanguage) return;

        const transitionSequence = ++languageTransitionSequence;
        let visualPending = false;
        const visualTimer = window.setTimeout(() => {
            if (transitionSequence !== languageTransitionSequence) return;
            visualPending = true;
            document.documentElement.classList.add("is-language-switching");
            dispatchLanguageTransitionEvent("languageChangeVisualPending", {
                language: nextLang,
                previousLanguage,
            });
        }, LANGUAGE_TRANSITION_DELAY_MS);

        languageSelects.forEach((select) => setLanguageControlPending(select, true));
        dispatchLanguageTransitionEvent("languageChangeStarted", {
            language: nextLang,
            previousLanguage,
        });

        try {
            const preloadTasks = [
                ensureNamespaces(getActiveNamespaces(), nextLang).catch((error) => {
                    console.warn("Failed to load localization namespaces for language switch:", error);
                    return false;
                }),
            ];
            if (pageNeedsUniversityTranslations()) {
                preloadTasks.push(
                    loadUniversityTranslationsForLanguage(nextLang).catch((error) => {
                        console.warn("Failed to refresh university translations, keeping fallback localization:", error);
                    })
                );
            }
            await Promise.all(preloadTasks);

            if (transitionSequence !== languageTransitionSequence) return;

            setLanguage(nextLang, { persist: true, emit: false });
            applyTranslations(document);
            const waiters = [];
            const detail = {
                language: nextLang,
                previousLanguage,
                waitUntil(promise) {
                    if (promise && typeof promise.then === "function") {
                        waiters.push(Promise.resolve(promise));
                    }
                },
            };
            dispatchLanguageTransitionEvent("languageChanged", detail);
            if (waiters.length) await Promise.allSettled(waiters);
        } finally {
            window.clearTimeout(visualTimer);
            if (transitionSequence === languageTransitionSequence) {
                document.documentElement.classList.remove("is-language-switching");
                dispatchLanguageTransitionEvent("languageChangeFinished", {
                    language: getCurrentLanguage(),
                    previousLanguage,
                    visualPending,
                });
                languageSelects.forEach((select) => setLanguageControlPending(select, false));
            }
        }
      });
    });

    window.addEventListener("languageChanged", syncLanguageSelects);
}

export function addFooterProductLinks() {
    document.querySelectorAll(".site-footer .footer-meta").forEach((meta) => {
        if (meta.querySelector(".footer-product-links")) return;
        const legalNav = meta.querySelector(".footer-legal-links");
        if (!legalNav) return;
        legalNav.insertAdjacentHTML("beforebegin", `
            <nav class="footer-product-links footer-legal-links" aria-label="Product navigation" data-i18n-aria-label="footer.product_nav_aria">
              <a href="guide.html" data-route="guide" data-i18n="nav.guide">Guide</a>
              <span class="footer-divider" aria-hidden="true">&bull;</span>
              <a href="about.html" data-route="about" data-i18n="nav.about">About Us</a>
              <span class="footer-divider" aria-hidden="true">&bull;</span>
              <button class="ui-btn ui-btn--ghost footer-settings-trigger" type="button" aria-haspopup="dialog" aria-controls="settingsModal" data-i18n="settings.accessibility.footer">Accessibility settings</button>
            </nav>
            <span class="footer-divider" aria-hidden="true">&bull;</span>
        `);
    });
}

export async function loadGlobalLayout() {
    if (document.querySelector(".navbar")) return;
    try {
        document.body.insertAdjacentHTML("afterbegin", LAYOUT_HTML);
        mountBottomNav();
        const navbar = document.querySelector(".navbar");
        const search = document.getElementById("universitySearch");
        if (navbar) navbar.classList.add("has-university-search");
        if (search) search.hidden = false;
        syncNavbarLogo();
        bindThemeUiSync();
        initLanguageSwitcher();
        addFooterProductLinks();
        applyTranslations(document);
        if (typeof initCustomSelect === "function") {
            initCustomSelect("languageSelect");
            initCustomSelect("settingLanguage");
        }
        initAdaptiveNavbarLayout();

        initSettingsUI();

        // Initialize profile navigation action
        bindProfileNavAction();

        // Initialize quick global search for non-catalog pages
        initGlobalNavbarSearch();

    } catch (error) {
        console.error("Error loading layout:", error);
    }
}
/**
 * Renders an error screen based on classified error type (offline, server, generic, not_found).
 * @param {Object} options 
 * @param {'offline' | 'server' | 'not_found' | 'generic'} [options.type='generic']
 * @param {Function} [options.onRetry] Retry callback
 * @param {string} [options.containerId] Container ID
 * @param {HTMLElement} [options.targetEl] Container element
 * @param {string} [options.title] Optional title override
 * @param {string} [options.desc] Optional description override
 * @param {boolean} [options.fullHeight=true] Whether to use full viewport height
 * @returns {string} HTML string
 */
export function renderErrorScreen(options = {}) {
  const {
    type = "generic",
    onRetry,
    containerId,
    targetEl,
    title,
    desc,
    fullHeight = true,
  } = options;

  let iconName = "exclamation-circle";
  let titleAttr = 'data-i18n="error.generic.title"';
  let descAttr = 'data-i18n="error.generic.desc"';
  let resolvedTitle = t("error.generic.title", "Something Went Wrong");
  let resolvedDesc = t("error.generic.desc", "An unexpected error occurred while loading this view. Please try reloading.");

  if (type === "offline") {
    iconName = "signal-slash";
    titleAttr = 'data-i18n="error.no_connection.title"';
    descAttr = 'data-i18n="error.no_connection.desc"';
    resolvedTitle = t("error.no_connection.title", "No Internet Connection");
    resolvedDesc = t("error.no_connection.desc", "We couldn't reach the server. Please check your internet connection and try again.");
  } else if (type === "server") {
    iconName = "server-stack";
    titleAttr = 'data-i18n="error.server_error.title"';
    descAttr = 'data-i18n="error.server_error.desc"';
    resolvedTitle = t("error.server_error.title", "Server Unavailable");
    resolvedDesc = t("error.server_error.desc", "The server encountered an issue or is temporarily unreachable. Please try again in a moment.");
  } else if (type === "not_found") {
    iconName = "magnifying-glass";
    titleAttr = 'data-i18n="error.not_found.title"';
    descAttr = 'data-i18n="error.not_found.desc"';
    resolvedTitle = t("error.not_found.title", "Resource Not Found");
    resolvedDesc = t("error.not_found.desc", "The requested page or resource could not be found.");
  }

  if (title) {
    resolvedTitle = title;
    titleAttr = "";
  }
  if (desc) {
    resolvedDesc = desc;
    descAttr = "";
  }

  const heightClass = fullHeight ? "error-screen--full" : "";
  const typeClass = `error-screen--${type}`;

  const html = `
    <div class="error-screen ${heightClass} ${typeClass} fadeIn" role="alert" aria-live="polite">
      <div class="error-icon-wrap" aria-hidden="true">
        ${heroIcon(iconName, "ui-icon ui-icon--32") || heroIcon("exclamation-triangle", "ui-icon ui-icon--32")}
      </div>
      <h2 class="error-title" ${titleAttr}>${escapeHtml(resolvedTitle)}</h2>
      <p class="error-desc" ${descAttr}>${escapeHtml(resolvedDesc)}</p>
      ${
        onRetry
          ? `
      <button class="ui-btn ui-btn--lg ui-btn--primary error-btn" id="errorRetryBtn" type="button">
        ${heroIcon("arrow-path", "ui-icon ui-icon--18")}
        <span data-i18n="error.retry">Retry</span>
      </button>`
          : ""
      }
    </div>
  `;

  const container = targetEl || (containerId ? document.getElementById(containerId) : null);
  
  if (container) {
    container.innerHTML = html;
    applyTranslations(container);
    const btn = container.querySelector("#errorRetryBtn");
    if (btn && typeof onRetry === "function") {
      btn.onclick = async (e) => {
        e.preventDefault();
        if (btn.disabled || btn.classList.contains("is-loading")) return;
        btn.disabled = true;
        btn.classList.add("is-loading");
        btn.setAttribute("aria-busy", "true");
        try {
          await Promise.resolve(onRetry());
        } finally {
          if (document.body.contains(btn)) {
            btn.disabled = false;
            btn.classList.remove("is-loading");
            btn.removeAttribute("aria-busy");
          }
        }
      };
    }
  }

  const siteLoader = document.getElementById("siteInitialLoader");
  if (siteLoader) {
    siteLoader.classList.add("is-hidden");
    document.body.classList.remove("initial-loading");
    setTimeout(() => {
      if (siteLoader.parentNode) siteLoader.remove();
    }, 600);
  }

  return html;
}

/**
 * Convenience helper for rendering offline / no internet screen.
 */
export function renderNoConnection(options = {}) {
  return renderErrorScreen({ ...options, type: "offline" });
}

/**
 * Convenience helper for rendering server error (5xx) screen.
 */
export function renderServerError(options = {}) {
  return renderErrorScreen({ ...options, type: "server" });
}

/**
 * Convenience helper for rendering generic unexpected error screen.
 */
export function renderGenericError(options = {}) {
  return renderErrorScreen({ ...options, type: "generic" });
}
