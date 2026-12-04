import { applyTheme, getThemePreference, initCustomSelect, replayMotion, showToast } from "../utils.js";
import { numberLocale } from "../utils/format.js";
import { safeDispatchEvent } from "../utils/runtime.js";
import { bindDialogDismiss, closeDialog, openDialog } from "./dialog.js";
import { bindSettingsNavigation } from "./settings-navigation.js";
import { mountReorderList } from "./reorder-list.js";
import { formatPrice, formatRatesTimestamp, getPreferredCurrency, getRatesMetadata } from "../currency.js";
import { getCurrentLanguage, t, tFormat } from "../i18n.js";
import { navigateToAppRoute, routeUniversities } from "../routes.js";
import {
  clearRecentUniversities,
  ID_LIST_CHANGE_EVENT,
  readRecentUniversities,
  RECENT_UNIVERSITIES_KEY,
  requestUniversitiesTourOpen,
} from "../pages/shared/cache.js";
import {
  SETTING_STORE_RECENT_UNIVERSITIES,
  SETTING_PREFERRED_CURRENCY,
  SETTING_CURRENCY_DISPLAY,
  SETTING_REDUCED_MOTION,
  SETTING_MORE_CONTRAST,
  SETTING_UNDERLINE_LINKS,
  getSettingValue,
  readSettingsArray,
  resetSettingsToDefaults,
  resetAccessibilitySettings,
  setSettingValue,
  shouldStoreRecentUniversities,
  writeSettingsArray,
} from "../settings.js";

let settingsInited = false;

const IMPORT_ERROR_MESSAGES = {
  too_large: ["settings.data.import_error_too_large", "Backup file is too large."],
  invalid_json: ["settings.data.import_error_invalid_json", "Could not read this JSON file."],
  invalid_format: ["settings.data.import_error_invalid_format", "This file is not a UniSearch backup."],
  unsupported_version: [
    "settings.data.import_error_unsupported_version",
    "This backup was created by a newer version of UniSearch.",
  ],
};

/**
 * Format a compact human-readable summary of a parsed backup for the inline import preview.
 * @param {{ exportedAt: string, hasProfile: boolean, savedCount: number, compareCount: number, recentCount: number, hasSettings: boolean }} summary
 * @returns {string}
 */
function formatImportSummaryText(summary) {
  /** @type {string[]} */
  const parts = [];
  if (summary.hasProfile) {
    parts.push(t("settings.data.import_part_profile", "profile"));
  }
  if (summary.savedCount > 0) {
    parts.push(tFormat("settings.data.import_part_saved", { count: summary.savedCount }, "saved ({count})"));
  }
  if (summary.compareCount > 0) {
    parts.push(tFormat("settings.data.import_part_compare", { count: summary.compareCount }, "comparison ({count})"));
  }
  if (summary.recentCount > 0) {
    parts.push(tFormat("settings.data.import_part_recent", { count: summary.recentCount }, "history ({count})"));
  }
  if (summary.hasSettings) {
    parts.push(t("settings.data.import_part_settings", "settings"));
  }
  const contents = parts.length
    ? parts.join(", ")
    : t("settings.data.import_part_empty", "empty backup");
  const formattedDate = summary.exportedAt
    ? formatRatesTimestamp(summary.exportedAt, getCurrentLanguage())
    : "";
  if (formattedDate) {
    return tFormat(
      "settings.data.import_summary_dated",
      { date: formattedDate, items: contents },
      "Backup from {date}: {items}.",
    );
  }
  return tFormat(
    "settings.data.import_summary",
    { items: contents },
    "Backup contains: {items}.",
  );
}

/**
 * Build a realistic catalog-style tuition preview that always reflects both the preferred currency and display mode.
 * Uses a GBP sample when USD is preferred so conversion and `≈` remain clearly visible.
 * @returns {string}
 */
function buildPricePreviewText() {
  const preferred = getPreferredCurrency();
  const sampleAmount = preferred === "USD" ? 35000 : 50000;
  const sampleCurrency = preferred === "USD" ? "GBP" : "USD";
  const formatted = formatPrice(sampleAmount, sampleCurrency, {
    presentation: "summary",
    locale: numberLocale(),
  });
  const perYear = t("universities.card.per_year", "/ year");
  return tFormat(
    "settings.option.currency_display.preview",
    { price: `${formatted} ${perYear}` },
    "Example: {price}",
  );
}

/**
 * Manage the inline backup import picker, validation, preview, and apply flow.
 * @param {{ findInModal: (id: string) => HTMLElement | null, onApplied: () => void }} deps
 */
function createImportController({ findInModal, onApplied }) {
  /** @type {Extract<ReturnType<typeof import("../data-transfer.js").parseUserDataBackup>, { ok: true }> | null} */
  let pendingImport = null;

  const clear = () => {
    pendingImport = null;
    const confirmBox = findInModal("settingsImportConfirm");
    const summaryEl = findInModal("settingsImportSummary");
    const fileInput = findInModal("settingsImportFileInput");
    if (confirmBox) confirmBox.hidden = true;
    if (summaryEl) summaryEl.textContent = "";
    if (fileInput) fileInput.value = "";
  };

  const syncSummary = () => {
    if (!pendingImport) return;
    const summaryEl = findInModal("settingsImportSummary");
    if (summaryEl) summaryEl.textContent = formatImportSummaryText(pendingImport.summary);
  };

  const importBtn = findInModal("settingsImportDataBtn");
  const importFileInput = findInModal("settingsImportFileInput");
  const importCancelBtn = findInModal("settingsImportCancelBtn");
  const importApplyBtn = findInModal("settingsImportApplyBtn");

  importBtn?.addEventListener("click", () => {
    if (!importFileInput) return;
    importFileInput.value = "";
    importFileInput.click();
  });

  importFileInput?.addEventListener("change", async () => {
    const file = importFileInput.files?.[0];
    if (!file) return;
    try {
      const [{ parseUserDataBackup }, rawText] = await Promise.all([import("../data-transfer.js"), file.text()]);
      const parsed = parseUserDataBackup(rawText);
      if (!parsed.ok) {
        clear();
        const [key, fallback] = IMPORT_ERROR_MESSAGES[parsed.errorCode] || IMPORT_ERROR_MESSAGES.invalid_json;
        showToast(t(key, fallback), "error");
        return;
      }
      pendingImport = parsed;
      const confirmBox = findInModal("settingsImportConfirm");
      syncSummary();
      if (confirmBox) confirmBox.hidden = false;
      importCancelBtn?.focus?.();
    } catch (error) {
      console.error("Failed to read backup file:", error);
      clear();
      showToast(t("settings.data.import_error_invalid_json", "Could not read this JSON file."), "error");
    }
  });

  importCancelBtn?.addEventListener("click", () => {
    clear();
    importBtn?.focus?.();
  });

  importApplyBtn?.addEventListener("click", async () => {
    if (!pendingImport) return;
    const backupToApply = pendingImport.backup;
    try {
      const { applyUserDataBackup } = await import("../data-transfer.js");
      await applyUserDataBackup(backupToApply);
      clear();
      onApplied();
      showToast(t("settings.data.import_success", "Data restored on this device."), "success");
    } catch (error) {
      console.error("Failed to import UniSearch backup:", error);
      showToast(t("settings.data.import_error_apply", "Could not restore backup data."), "error");
    }
  });

  return { clear, syncSummary };
}

/**
 * Bind action buttons inside Settings (clear recent history, start tour, export backup, reset settings).
 * @param {{
 *   findInModal: (id: string) => HTMLElement | null,
 *   syncAll: () => void,
 *   syncClearRecentBtn: () => void,
 *   dismiss: () => Promise<void>,
 * }} deps
 */
function bindSettingsActionButtons({ findInModal, syncAll, syncClearRecentBtn, dismiss }) {
  findInModal("settingsClearRecentBtn")?.addEventListener("click", () => {
    const count = readRecentUniversities().length;
    if (!count) return;
    clearRecentUniversities();
    syncClearRecentBtn();
    showToast(t("settings.option.store_recent.cleared", "Recently viewed history cleared."), "success");
  });

  findInModal("settingsStartTourBtn")?.addEventListener("click", () => {
    void dismiss().then(() => {
      if (document.body?.dataset?.page === "universities") {
        safeDispatchEvent("unisearch:open-tour", { source: "settings" });
        return;
      }
      requestUniversitiesTourOpen();
      navigateToAppRoute(routeUniversities());
    });
  });

  findInModal("settingsExportDataBtn")?.addEventListener("click", async () => {
    try {
      const { downloadUserDataBackup } = await import("../data-transfer.js");
      downloadUserDataBackup();
      showToast(t("settings.data.export_success", "Backup downloaded."), "success");
    } catch (error) {
      console.error("Failed to export UniSearch backup:", error);
      showToast(t("settings.data.export_error", "Could not download backup file."), "error");
    }
  });

  findInModal("settingsResetBtn")?.addEventListener("click", () => {
    resetSettingsToDefaults();
    applyTheme("system", { persist: true });
    syncAll();
    showToast(t("settings.data.reset_settings_success", "Settings restored to defaults."), "success");
  });

  const clearAllBtn = findInModal("settingsClearAllBtn");
  const clearAllModal = document.getElementById("settingsClearAllModal");
  const clearAllCancelBtn = document.getElementById("settingsClearAllCancelBtn");
  const clearAllConfirmBtn = document.getElementById("settingsClearAllConfirmBtn");

  if (clearAllModal) {
    bindDialogDismiss(clearAllModal);
  }

  clearAllBtn?.addEventListener("click", () => {
    if (!clearAllModal) return;
    openDialog(clearAllModal);
    clearAllCancelBtn?.focus?.();
  });

  clearAllConfirmBtn?.addEventListener("click", async () => {
    if (clearAllConfirmBtn instanceof HTMLButtonElement) clearAllConfirmBtn.disabled = true;
    try {
      const { clearAllDeviceData } = await import("../data-transfer.js");
      clearAllDeviceData();
      syncAll();
      if (clearAllModal) void closeDialog(clearAllModal);
      showToast(t("settings.data.clear_all.success", "All local data erased."), "success");
    } catch (error) {
      console.error("Failed to erase local UniSearch data:", error);
      showToast(t("settings.data.clear_all.error", "Could not erase all local data."), "error");
    } finally {
      if (clearAllConfirmBtn instanceof HTMLButtonElement) clearAllConfirmBtn.disabled = false;
    }
  });
}

export function initSettingsUI() {
  if (settingsInited) return;
  settingsInited = true;

  const modal = document.getElementById("settingsModal");
  const openBtn = document.getElementById("settingsBtn");
  const settingInputs = Array.from(modal?.querySelectorAll("[data-setting-input]") || []);
  const orderLists = Array.from(modal?.querySelectorAll("[data-setting-order]") || [])
    .filter((el) => Boolean(String(el.getAttribute?.("data-setting-order") || "").trim()));
  const themeInputs = Array.from(modal?.querySelectorAll("[data-theme-input]") || []);
  if (modal?.tagName !== "DIALOG" || !openBtn || (!settingInputs.length && !orderLists.length && !themeInputs.length)) return;

  const findInModal = (id) => modal.querySelector?.(`#${id}`) || document.getElementById(id);

  const orderControllers = orderLists.map((listEl) => {
    const key = String(listEl.getAttribute("data-setting-order") || "").trim();
    const statusEl = findInModal("settingCoverPriorityStatus");
    const controller = mountReorderList(listEl, {
      statusEl,
      onChange: (nextOrder) => {
        setSettingValue(key, nextOrder);
      },
      formatMoved: (label, position, total) => tFormat(
        "settings.option.preferred_cover.moved",
        { item: label, position, total },
        "{item} moved to position {position} of {total}.",
      ),
      formatCancelled: (label) => tFormat(
        "settings.option.preferred_cover.cancelled",
        { item: label },
        "Reordering {item} cancelled.",
      ),
    });
    return { key, controller };
  });

  const syncSettingsInputs = () => {
    settingInputs.forEach((input) => {
      const key = String(input.getAttribute("data-setting-input") || "").trim();
      if (input.tagName === "SELECT") {
        const val = getSettingValue(key);
        if (val !== undefined && val !== null) input.value = String(val);
        if (input.id) initCustomSelect(input.id);
      } else {
        input.checked = key === SETTING_STORE_RECENT_UNIVERSITIES
          ? shouldStoreRecentUniversities()
          : getSettingValue(key) === true;
      }
    });
    orderControllers.forEach(({ key, controller }) => {
      const val = getSettingValue(key);
      if (Array.isArray(val)) controller.syncOrder(val);
    });
  };

  const syncThemeInputs = () => {
    themeInputs.forEach((input) => {
      if (input.tagName === "SELECT") {
        input.value = getThemePreference();
        if (input.id) initCustomSelect(input.id);
      }
    });
  };

  const syncRatesAttribution = () => {
    const statusEl = findInModal("currencyRatesStatus");
    if (!statusEl) return;
    const { date, source } = getRatesMetadata();
    const formattedDate = formatRatesTimestamp(date, getCurrentLanguage());
    if (!formattedDate) {
      statusEl.hidden = true;
      statusEl.textContent = "";
      statusEl.removeAttribute?.("data-rates-status");
      return;
    }
    const isFallback = source === "fallback";
    statusEl.textContent = isFallback
      ? tFormat("currency.rates_offline", { date: formattedDate }, "Offline rates from {date}")
      : tFormat("currency.rates_updated", { date: formattedDate }, "Updated: {date}");
    statusEl.hidden = false;
    statusEl.setAttribute("data-rates-status", isFallback ? "fallback" : "live");
  };

  const syncPricePreview = () => {
    const previewEl = findInModal("settingsPricePreview");
    if (previewEl) previewEl.textContent = buildPricePreviewText();
  };

  const syncClearRecentBtn = () => {
    const btn = findInModal("settingsClearRecentBtn");
    if (!btn) return;
    const count = readRecentUniversities().length;
    btn.disabled = count === 0;
    btn.textContent = count > 0
      ? tFormat("settings.option.store_recent.clear_count", { count }, "Clear history ({count})")
      : t("settings.option.store_recent.clear", "Clear history");
  };

  const syncResetAccessibilityBtn = () => {
    const btn = findInModal("resetAccessibilitySettings");
    if (!btn || !(btn instanceof HTMLButtonElement)) return;
    const isDefault =
      getSettingValue(SETTING_REDUCED_MOTION) === "system" &&
      getSettingValue(SETTING_MORE_CONTRAST) === "system" &&
      getSettingValue(SETTING_UNDERLINE_LINKS) !== true;
    btn.disabled = isDefault;
  };

  let importController = null;
  const syncAll = () => {
    syncSettingsInputs();
    syncThemeInputs();
    syncRatesAttribution();
    syncPricePreview();
    syncClearRecentBtn();
    syncResetAccessibilityBtn();
    importController?.syncSummary();
  };

  importController = createImportController({ findInModal, onApplied: syncAll });
  const navigation = bindSettingsNavigation(modal, () => {
    importController.clear();
    syncAll();
  });
  bindSettingsActionButtons({ findInModal, syncAll, syncClearRecentBtn, dismiss: navigation.dismiss });
  findInModal("resetAccessibilitySettings")?.addEventListener("click", () => {
    resetAccessibilitySettings();
    syncResetAccessibilityBtn();
    showToast(t("settings.accessibility.reset_success", "Accessibility settings restored to defaults."), "success");
  });

  writeSettingsArray(readSettingsArray());
  syncAll();

  openBtn.addEventListener("click", () => navigation.open());
  document.addEventListener("click", (event) => {
    const trigger = event.target instanceof Element && event.target.closest(".footer-settings-trigger");
    if (!(trigger instanceof HTMLButtonElement)) return;
    trigger.focus({ preventScroll: true });
    navigation.open("accessibility");
  });
  modal.addEventListener("close", importController.clear);

  settingInputs.forEach((input) => {
    input.addEventListener("change", () => {
      const key = String(input.getAttribute("data-setting-input") || "").trim();
      const nextValue = input.tagName === "SELECT"
        ? input.value
        : (key === SETTING_STORE_RECENT_UNIVERSITIES ? !input.checked : input.checked);
      setSettingValue(key, nextValue);
      syncSettingsInputs();
      if (input.type === "checkbox") replayMotion(input, "motion-switch-toggle", { timeoutMs: 260 });
      if (key === SETTING_PREFERRED_CURRENCY || key === SETTING_CURRENCY_DISPLAY) {
        safeDispatchEvent("currencyChanged", {
          key,
          value: nextValue,
          preferredCurrency: key === SETTING_PREFERRED_CURRENCY ? nextValue : getSettingValue(SETTING_PREFERRED_CURRENCY),
          displayMode: key === SETTING_CURRENCY_DISPLAY ? nextValue : getSettingValue(SETTING_CURRENCY_DISPLAY),
        });
        syncPricePreview();
      }
    });
  });

  themeInputs.forEach((input) => {
    input.addEventListener("change", () => {
      applyTheme(input.value, { persist: true });
      syncThemeInputs();
    });
  });

  window.addEventListener("settingsChanged", () => {
    syncSettingsInputs();
    syncPricePreview();
    syncResetAccessibilityBtn();
  });
  window.addEventListener("themeChanged", syncThemeInputs);
  window.addEventListener("currencyChanged", syncPricePreview);
  window.addEventListener("currencyRatesStatusUpdated", () => { syncRatesAttribution(); syncPricePreview(); });
  window.addEventListener("currencyRatesUpdated", () => { syncRatesAttribution(); syncPricePreview(); });
  window.addEventListener("languageChanged", () => {
    syncRatesAttribution();
    syncPricePreview();
    syncClearRecentBtn();
    importController.syncSummary();
  });
  window.addEventListener(ID_LIST_CHANGE_EVENT, (event) => {
    if (!event?.detail?.key || event.detail.key === RECENT_UNIVERSITIES_KEY) syncClearRecentBtn();
  });
}
