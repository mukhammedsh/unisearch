const { test, expect } = require("./helpers/coverage-test.cjs");
const { markTourAsSeen } = require("./helpers/personas");

test("navbar stays available when a localization pack is slow", async ({ page }) => {
  await markTourAsSeen(page);
  await page.addInitScript(() => {
    localStorage.setItem("unisearch_ui_language_v1", "rus");
  });

  await page.route("**/Localization/rus/*.json*", async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 4_200));
    try {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ "meta.code": "RU" }),
      });
    } catch (e) {
      // request can be aborted by i18n timeout logic
    }
  });

  await page.goto("/index.html");
  await expect(page.locator("#profileBtn")).toBeVisible({ timeout: 7_000 });
  await expect(page.locator("#languageSelect")).toHaveValue("rus");
});
