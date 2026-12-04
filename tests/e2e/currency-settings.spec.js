const { test, expect } = require("./helpers/coverage-test.cjs");
const { markTourAsSeen } = require("./helpers/personas");

async function switchLanguage(page, value) {
  await page.evaluate((lang) => {
    const select = document.getElementById("languageSelect");
    if (!select) return;
    select.value = lang;
    select.dispatchEvent(new Event("change", { bubbles: true }));
  }, value);
}

test.describe("Settings Modal — Multi-Currency Controls", () => {
  test.beforeEach(async ({ page }) => {
    await markTourAsSeen(page);
  });

  for (const colorScheme of ["light", "dark"]) {
    test(`Desktop settings show one active section beside the menu in ${colorScheme} mode`, async ({ page }) => {
      await page.setViewportSize({ width: 1280, height: 900 });
      await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
      await page.addInitScript(() => {
        localStorage.setItem("unisearch_recent_university_ids_v1", JSON.stringify(["mit-usa-cambridge"]));
      });
      await page.goto("/profile.html?lang=eng");
      const profileMenu = page.locator(".profile-overview");
      const profileSurface = await profileMenu.evaluate((node) => getComputedStyle(node).backgroundColor);
      await page.goto("/index.html?lang=eng");
      await expect(page.locator("#siteInitialLoader")).toBeHidden();
      await page.locator("#settingsBtn").click();

      const modal = page.getByRole("dialog", { name: "Settings" });
      const menu = modal.getByRole("navigation", { name: "Settings" });
      const content = modal.getByRole("region");
      const appearance = menu.getByRole("button", { name: "Appearance" });
      const browsing = menu.getByRole("button", { name: "Browsing" });
      await expect(menu.getByRole("list")).toHaveCSS("row-gap", "8px");
      await expect(menu).toHaveCSS("background-color", profileSurface);
      await expect(modal).not.toHaveCSS("background-color", profileSurface);
      const header = modal.locator(".ui-dialog__header");
      await expect(header).toHaveCSS("border-block-end-width", "1px");
      await expect(header).toHaveCSS("padding-block-start", "8px");
      await expect(appearance).toHaveAttribute("aria-current", "true");
      await expect(content).toHaveAccessibleName("Appearance");
      const menuBox = await menu.boundingBox();
      const contentBox = await content.boundingBox();
      const dialogBox = await modal.boundingBox();
      const headerBox = await header.boundingBox();
      expect(menuBox.x).toBeCloseTo(dialogBox.x);
      expect(menuBox.y).toBeCloseTo(headerBox.y + headerBox.height);
      expect(menuBox.y + menuBox.height).toBeCloseTo(dialogBox.y + dialogBox.height);
      expect(menuBox.x + menuBox.width).toBeLessThanOrEqual(contentBox.x);
      const historyLength = await page.evaluate(() => history.length);

      await browsing.press("Enter");
      await expect(content).toHaveAccessibleName("Browsing");
      await expect(content.getByRole("heading", { name: "Browsing", exact: true })).toBeFocused();
      await expect(browsing).toHaveAttribute("aria-current", "true");
      await expect(appearance).not.toHaveAttribute("aria-current");
      await expect(menu).toBeVisible();
      expect(await page.evaluate(() => history.length)).toBe(historyLength);

      const clear = content.getByRole("button", { name: /^Clear history/ });
      await expect(clear).toHaveText("Clear history (1)");
      await expect(clear).toBeEnabled();
      await clear.press("Enter");
      await expect(clear).toBeDisabled();
      await expect(modal.getByRole("heading", { name: "Settings", exact: true })).toBeInViewport();
    });
  }

  test("Settings keep the selected section when resized to a tablet", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto("/index.html?lang=eng");
    await page.locator("#settingsBtn").click();
    const modal = page.locator("#settingsModal");
    const menu = modal.locator("#settingsMenu");
    const regional = menu.getByRole("button", { name: "Language & region" });
    await regional.click();
    await expect(modal.getByRole("region")).toHaveAccessibleName("Language & region");

    await page.setViewportSize({ width: 768, height: 900 });
    await expect(menu).toBeHidden();
    await expect(modal.getByRole("heading", { level: 2 })).toHaveText("Language & region");
    await page.goBack();
    await expect(menu).toBeVisible();
    await expect(regional).toBeFocused();

    await page.setViewportSize({ width: 1280, height: 900 });
    await expect(menu).toBeVisible();
    await expect(modal.getByRole("region")).toHaveAccessibleName("Appearance");
    await modal.getByRole("button", { name: "Close", exact: true }).click();
    await expect(modal).toBeHidden();
  });

  test("Pricing section renders with default options and handles light/dark themes and en/ru localization", async ({ page }) => {
    await page.goto("/index.html");

    // Open settings modal
    const settingsBtn = page.locator("#settingsBtn");
    await expect(settingsBtn).toBeVisible();
    await settingsBtn.click();

    const modal = page.locator("#settingsModal");
    await expect(modal).toHaveAttribute("open", "");
    await modal.locator('[data-settings-section="regional"]').click();
    const ratesStatus = modal.locator("#currencyRatesStatus");
    await expect(ratesStatus).toBeVisible();
    await expect(ratesStatus).toHaveText(/^(Updated: |Offline rates from ).+\d{4}/);

    // Preferred currency custom trigger and select
    const currencySelect = modal.locator('[data-setting-input="preferred_currency"]');
    await expect(currencySelect).toBeAttached();
    await expect(currencySelect).toHaveValue("USD");

    // Theme toggle lives in Settings → Appearance now; the navbar has no separate button.
    await expect(page.locator("#themeToggleBtn")).toHaveCount(0);

    const currencyTrigger = modal.locator('[data-setting-key="preferred_currency"] .custom-select-trigger');
    await expect(currencyTrigger).toBeVisible();

    // Price display mode custom trigger and select
    const displaySelect = modal.locator('[data-setting-input="currency_display_mode"]');
    await expect(displaySelect).toBeAttached();
    await expect(displaySelect).toHaveValue("preferred");

    const displayTrigger = modal.locator('[data-setting-key="currency_display_mode"] .custom-select-trigger');
    await expect(displayTrigger).toBeVisible();

    // Verify 6 regional optgroups exist in the select
    const optgroups = await currencySelect.locator("optgroup").all();
    expect(optgroups.length).toBe(6);
    const optgroupLabels = await Promise.all(optgroups.map((g) => g.getAttribute("label")));
    expect(optgroupLabels).toEqual([
      "Post-Soviet",
      "Europe",
      "Americas",
      "Asia-Pacific",
      "Middle East & Africa",
      "Other currencies",
    ]);

    // Verify currencies count and presence of key regional currencies
    const options = await currencySelect.locator("option").all();
    const values = await Promise.all(options.map((opt) => opt.getAttribute("value")));
    expect(values.length).toBe(166);
    expect(values).toContain("USD");
    expect(values).toContain("EUR");
    expect(values).toContain("GBP");
    expect(values).toContain("KZT");
    expect(values).toContain("UZS");
    expect(values).toContain("KGS");
    expect(values).toContain("TRY");
    expect(values).toContain("AED");

    // Verify option label in English contains full name first
    const uzsOptionEn = currencySelect.locator('option[value="UZS"]');
    await expect(uzsOptionEn).toHaveText("Uzbekistani Som (UZS, soʻm)");

    // --- THEME VERIFICATION (SYSTEM / LIGHT / DARK via Settings → Appearance) ---
    await modal.locator('[data-settings-section="appearance"]').click();
    const themeSelect = modal.locator('[data-theme-input="theme_preference"]');
    await expect(themeSelect).toBeAttached();

    const themeTrigger = modal.locator('[data-setting-key="theme_preference"] .custom-select-trigger');
    await expect(themeTrigger).toBeVisible();

    // Default preference follows the system theme without an explicit choice.
    await expect(themeSelect).toHaveValue("system");

    // Select light explicitly for a deterministic baseline.
    await themeTrigger.click();
    await modal.locator('[data-setting-key="theme_preference"] .custom-option[data-value="light"]').click();
    await expect(themeSelect).toHaveValue("light");
    await expect(page.locator("html")).toHaveAttribute("data-theme", "light");

    // In light theme:
    const lightBg = await currencyTrigger.evaluate((el) => window.getComputedStyle(el).backgroundColor);
    const lightColor = await currencyTrigger.evaluate((el) => window.getComputedStyle(el).color);
    expect(lightBg).not.toBe("");
    expect(lightColor).not.toBe("");

    // Switch to dark via Settings → Appearance.
    await themeTrigger.click();
    await modal.locator('[data-setting-key="theme_preference"] .custom-option[data-value="dark"]').click();
    await expect(themeSelect).toHaveValue("dark");
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");

    // In dark theme: verify trigger adapts to dark theme
    const darkBg = await currencyTrigger.evaluate((el) => window.getComputedStyle(el).backgroundColor);
    const darkColor = await currencyTrigger.evaluate((el) => window.getComputedStyle(el).color);
    expect(darkBg).not.toBe(lightBg);
    expect(darkColor).not.toBe(lightColor);

    // Switch back to following the system theme.
    await themeTrigger.click();
    await modal.locator('[data-setting-key="theme_preference"] .custom-option[data-value="system"]').click();
    await expect(themeSelect).toHaveValue("system");
    await expect(page.locator("html")).toHaveAttribute("data-theme", "light");

    // --- LOCALIZATION VERIFICATION (ENG / RU) ---
    // Switch to Russian
    await switchLanguage(page, "rus");

    await modal.locator('[data-settings-section="regional"]').click();
    const currencyTitleRu = modal.locator('[data-setting-key="preferred_currency"]').getByRole("heading", { level: 4 });
    await expect(currencyTitleRu).toHaveText("Предпочитаемая валюта");

    const displayTitleRu = modal.locator('[data-setting-key="currency_display_mode"]').getByRole("heading", { level: 4 });
    await expect(displayTitleRu).toHaveText("Отображение цен");

    const appearanceSectionRu = modal.getByRole("button", { name: "Оформление", exact: true });
    await expect(appearanceSectionRu).toHaveText("Оформление");
    await expect(modal.getByRole("heading", { level: 3, name: "Язык и регион" })).toBeVisible();

    const themeTitleRu = modal.locator('[data-setting-key="theme_preference"] h4');
    await expect(themeTitleRu).toHaveText("Тема");
    await expect(modal.locator("#currencyRatesStatus")).toHaveText(/^(Обновлено: |Офлайн-курсы · на ).+\d{4}/);

    // Verify optgroup labels in Russian
    const optgroupLabelsRu = await Promise.all(
      (await currencySelect.locator("optgroup").all()).map((g) => g.getAttribute("label"))
    );
    expect(optgroupLabelsRu).toEqual([
      "Постсоветские страны",
      "Европа",
      "Северная и Южная Америка",
      "Азиатско-Тихоокеанский регион",
      "Ближний Восток и Африка",
      "Другие валюты",
    ]);

    // Verify currency option labels in Russian
    await expect(currencySelect.locator('option[value="UZS"]')).toHaveText("Узбекский сум (UZS, soʻm)");
    await expect(currencySelect.locator('option[value="KZT"]')).toHaveText("Казахстанский тенге (KZT, ₸)");

    // Verify option labels in Russian
    const displayOptionsRu = await displaySelect.locator("option").all();
    const displayTextsRu = await Promise.all(displayOptionsRu.map((opt) => opt.textContent()));
    expect(displayTextsRu[0].trim()).toBe("В предпочитаемой валюте");
    expect(displayTextsRu[1].trim()).toBe("Обе валюты (выбранная и оригинальная)");
    expect(displayTextsRu[2].trim()).toBe("В оригинальной валюте");

    // Switch back to English
    await switchLanguage(page, "eng");

    // --- INTERACTION AND PERSISTENCE ---
    // Select UZS via custom dropdown
    await currencyTrigger.click();
    const uzsOption = modal.locator('[data-setting-key="preferred_currency"] .custom-option[data-value="UZS"]');
    await expect(uzsOption).toBeVisible();
    await uzsOption.click();

    // Select "both" via custom dropdown
    await displayTrigger.click();
    const bothOption = modal.locator('[data-setting-key="currency_display_mode"] .custom-option[data-value="both"]');
    await expect(bothOption).toBeVisible();
    await bothOption.click();

    // Select dark theme so persistence is verified across reload as well.
    await modal.locator('[data-settings-section="appearance"]').click();
    await themeTrigger.click();
    const themeDarkOption = modal.locator('[data-setting-key="theme_preference"] .custom-option[data-value="dark"]');
    await expect(themeDarkOption).toBeVisible();
    await themeDarkOption.click();
    await expect(themeSelect).toHaveValue("dark");

    // No toast should show
    await expect(page.locator("#toast-container .toast")).toHaveCount(0);

    // Close settings modal
    const closeBtn = page.locator("#settingsCloseBtn");
    await closeBtn.click();
    await expect(modal).not.toHaveAttribute("open", "");

    // Reload page and check persistence
    await page.reload();

    const settingsBtnAfter = page.locator("#settingsBtn");
    await expect(settingsBtnAfter).toBeVisible();
    await settingsBtnAfter.click();
    await expect(modal).toHaveAttribute("open", "");

    const currencySelectAfter = modal.locator('[data-setting-input="preferred_currency"]');
    await expect(currencySelectAfter).toHaveValue("UZS");

    const displaySelectAfter = modal.locator('[data-setting-input="currency_display_mode"]');
    await expect(displaySelectAfter).toHaveValue("both");

    const themeSelectAfter = modal.locator('[data-theme-input="theme_preference"]');
    await expect(themeSelectAfter).toHaveValue("dark");
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  });

  test("Phone settings open one section at a time and follow browser history", async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 667 });
    await page.goto("/index.html?lang=eng");

    const settingsBtn = page.locator("#settingsBtn");
    await expect(settingsBtn).toBeVisible();
    await settingsBtn.click();

    const modal = page.locator("#settingsModal");
    const overview = modal.locator("#settingsMenu");
    const heading = modal.getByRole("heading", { level: 2 });
    const regional = overview.getByRole("button", { name: "Language & region" });
    const browsing = overview.getByRole("button", { name: "Browsing" });
    await expect(heading).toHaveText("Settings");
    await expect(overview.getByRole("button")).toHaveText([
      "Appearance", "Accessibility", "Browsing", "Language & region", "Data on this device",
    ]);
    await expect(modal.getByRole("region")).toHaveCount(0);
    await browsing.press("Enter");
    await expect(heading).toBeFocused();
    await expect(heading).toHaveText("Browsing");
    await expect(modal.getByRole("region")).toHaveCount(1);
    await expect(modal.locator("#settingsClearRecentBtn")).toBeVisible();
    await modal.getByRole("button", { name: "Settings", exact: true }).click();
    await expect(browsing).toBeFocused();
    await regional.click();
    await expect(heading).toHaveText("Language & region");
    await expect(overview).toBeHidden();
    await expect(modal.getByRole("region")).toHaveCount(1);
    const ratesStatus = modal.locator("#currencyRatesStatus");
    await expect(ratesStatus).toBeVisible();
    await expect(ratesStatus).toHaveText(/^(Updated: |Offline rates from ).+\d{4}/);

    const currencyWrapper = modal.locator('[data-setting-key="preferred_currency"] .custom-select-wrapper');
    await expect(currencyWrapper).toBeVisible();

    // On mobile, custom select wrapper should take full width of row
    const box = await currencyWrapper.boundingBox();
    expect(box.width).toBeGreaterThan(250);

    await page.goBack();
    await expect(regional).toBeFocused();
    await page.goForward();
    await expect(heading).toHaveText("Language & region");
    await modal.getByRole("button", { name: "Close", exact: true }).click();
    await expect(modal).toBeHidden();
    await expect(settingsBtn).toBeFocused();
    await settingsBtn.click();
    await expect(heading).toHaveText("Settings");
    await page.goBack();
    await expect(modal).toBeHidden();
  });

  test("Custom select supports typeahead keyboard navigation", async ({ page }) => {
    await page.goto("/index.html");

    // Open settings modal
    await page.click("#settingsBtn");
    const modal = page.locator("#settingsModal");
    await expect(modal).toHaveAttribute("open", "");
    await modal.locator('[data-settings-section="regional"]').click();
    const ratesStatus = modal.locator("#currencyRatesStatus");
    await expect(ratesStatus).toBeVisible();
    await expect(ratesStatus).toHaveText(/^(Updated: |Offline rates from ).+\d{4}/);

    const currencyTrigger = modal.locator('[data-setting-key="preferred_currency"] .custom-select-trigger');
    await expect(currencyTrigger).toBeVisible();
    await currencyTrigger.focus();

    // Press 'k' -> immediately jumps to Kazakhstani Tenge
    await page.keyboard.press("k");
    const currencySelect = modal.locator('[data-setting-input="preferred_currency"]');
    await expect(currencySelect).toHaveValue("KZT");
    await expect(currencyTrigger).toContainText("Kazakhstani Tenge (KZT, ₸)");

    // Wait for buffer to reset before starting a new search
    await page.waitForTimeout(900);

    // Press 'u', then 'z' within 800ms -> matches Uzbekistani Som
    await page.keyboard.press("u");
    await page.keyboard.press("z");
    await expect(currencySelect).toHaveValue("UZS");
    await expect(currencyTrigger).toContainText("Uzbekistani Som (UZS, soʻm)");
  });

  test("Searchable currency filter hides empty optgroups and Escape keeps modal open", async ({ page }) => {
    await page.goto("/index.html");
    await page.click("#settingsBtn");
    const modal = page.locator("#settingsModal");
    await expect(modal).toHaveAttribute("open", "");

    await modal.locator('[data-settings-section="regional"]').click();
    const currencyRow = modal.locator('[data-setting-key="preferred_currency"]');
    await currencyRow.locator(".custom-select-trigger").click();

    const searchInput = currencyRow.locator(".custom-select-search");
    await expect(searchInput).toBeVisible();
    await expect(searchInput).toHaveAccessibleName("Search currency...");
    await searchInput.fill("KZT");

    await expect(currencyRow.locator('.custom-option[data-value="KZT"]')).toBeVisible();
    await expect(currencyRow.locator('.custom-option[data-value="USD"]')).toBeHidden();
    await expect(currencyRow.locator(".custom-optgroup-label:visible")).toHaveCount(1);

    // Pressing Escape inside the currency search closes the dropdown without dismissing Settings.
    await searchInput.press("Escape");
    await expect(currencyRow.locator(".custom-select-trigger")).toHaveAttribute("aria-expanded", "false");
    await expect(modal).toHaveAttribute("open", "");
  });

  test("Price preview, clear history, tour launch, and JSON export/import work in Settings", async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.setItem("unisearch_recent_university_ids_v1", JSON.stringify(["mit", "stanford"]));
      localStorage.setItem("unisearch_saved_university_ids_v1", JSON.stringify(["mit"]));
    });
    await page.goto("/index.html");
    await page.click("#settingsBtn");

    const modal = page.locator("#settingsModal");
    await expect(modal).toHaveAttribute("open", "");

    // Live price preview responds to display mode changes.
    await modal.locator('[data-settings-section="regional"]').click();
    const preview = modal.locator("#settingsPricePreview");
    await expect(preview).toContainText("≈");
    await modal.locator('[data-setting-key="currency_display_mode"] .custom-select-trigger').click();
    await modal.locator('[data-setting-key="currency_display_mode"] .custom-option[data-value="original"]').click();
    await expect(preview).not.toContainText("≈");

    // Clear history button shows count and clears recent history.
    await modal.locator('[data-settings-section="browsing"]').click();
    const clearRecentBtn = modal.locator("#settingsClearRecentBtn");
    await expect(clearRecentBtn).toBeEnabled();
    await expect(clearRecentBtn).toContainText("2");
    await clearRecentBtn.click();
    await expect(clearRecentBtn).toBeDisabled();
    const recentAfterClear = await page.evaluate(() => JSON.parse(localStorage.getItem("unisearch_recent_university_ids_v1") || "[]"));
    expect(recentAfterClear).toEqual([]);

    // Export JSON produces a valid UniSearch backup download.
    await modal.locator('[data-settings-section="data"]').click();
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      modal.locator("#settingsExportDataBtn").click(),
    ]);
    expect(download.suggestedFilename()).toMatch(/^unisearch-backup-\d{4}-\d{2}-\d{2}\.json$/);

    const importInput = modal.locator("#settingsImportFileInput");
    const confirmPanel = modal.locator("#settingsImportConfirm");
    await importInput.setInputFiles({
      name: "invalid.json",
      mimeType: "application/json",
      buffer: Buffer.from("{", "utf8"),
    });
    await expect(page.getByText("Could not read this JSON file.")).toBeVisible();
    await expect(confirmPanel).toBeHidden();

    // Import JSON previews backup and restores data on confirm.
    const backupPayload = JSON.stringify({
      app: "UniSearch",
      format: "unisearch-user-data",
      version: 1,
      exportedAt: "2026-12-02T00:00:00.000Z",
      data: {
        profile: { major: "Computer Science", budget: 20000, budgetCurrency: "USD" },
        savedUniversities: ["stanford", "imperial"],
        compareUniversities: ["stanford", "imperial"],
        recentUniversities: ["imperial"],
        settings: [
          { key: "preferred_currency", value: "KZT" },
          { key: "currency_display_mode", value: "both" },
          { key: "open_universities_new_tab", value: true },
        ],
        theme: "dark",
      },
    });
    await importInput.setInputFiles({
      name: "backup.json",
      mimeType: "application/json",
      buffer: Buffer.from(backupPayload, "utf8"),
    });
    await expect(confirmPanel).toBeVisible();
    await expect(modal.locator("#settingsImportSummary")).toContainText("saved (2)");
    await modal.locator("#settingsImportApplyBtn").click();
    await expect(confirmPanel).toBeHidden();
    await expect(modal.locator('[data-setting-input="preferred_currency"]')).toHaveValue("KZT");
    await expect(modal.locator('[data-setting-input="currency_display_mode"]')).toHaveValue("both");
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");

    // Erase all data opens confirmation dialog and wipes local data when confirmed.
    await modal.locator("#settingsClearAllBtn").click();
    const clearAllModal = page.locator("#settingsClearAllModal");
    await expect(clearAllModal).toHaveAttribute("open", "");
    await expect(clearAllModal.locator("#settingsClearAllCancelBtn")).toBeFocused();
    await clearAllModal.locator("#settingsClearAllCancelBtn").click();
    await expect(clearAllModal).not.toHaveAttribute("open", "");
    await expect(modal.locator('[data-setting-input="preferred_currency"]')).toHaveValue("KZT");
    await modal.locator("#settingsClearAllBtn").click();
    await clearAllModal.locator("#settingsClearAllConfirmBtn").click();
    await expect(clearAllModal).not.toHaveAttribute("open", "");
    await expect(modal.locator('[data-setting-input="currency_display_mode"]')).toHaveValue("preferred");
    await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
    const savedAfterErase = await page.evaluate(() => JSON.parse(localStorage.getItem("unisearch_saved_university_ids_v1") || "[]"));
    expect(savedAfterErase).toEqual([]);

    // Start tour closes Settings and launches the interactive catalog tour.
    await modal.locator('[data-settings-section="browsing"]').click();
    await modal.locator("#settingsStartTourBtn").click();
    await expect(modal).not.toHaveAttribute("open", "");
    await expect(page.locator("#uTourModal")).toHaveAttribute("open", "");
  });
});
