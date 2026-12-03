const { devices } = require("@playwright/test");
const { test, expect } = require("./helpers/coverage-test.cjs");
const { seedProfile } = require("./helpers/personas");
const { mockAiSort } = require("./helpers/mocks");

const seenKey = "unisearch_unifit_preferences_tip_seen";

async function openCatalog(page, sort) {
  await mockAiSort(page);
  await seedProfile(page, {});
  await page.goto(`/index.html?sort=${sort}`);
  await expect(page.locator("#universitiesList .uni-card:not(.is-skeleton)").first()).toBeVisible();
}

async function chooseSort(page, sort) {
  const select = page.locator(".custom-select-wrapper").filter({ has: page.locator("#sortSelect") });
  await select.locator(".custom-select-trigger").click();
  await select.locator(`.custom-option[data-value="${sort}"]`).click();
  await expect(page.locator("#sortSelect")).toHaveValue(sort);
}

test("shows the tip once on manual selection and reopens it from the help button", async ({ page }) => {
  await openCatalog(page, "name_asc");
  const panel = page.locator("#unifitPreferencesPanel");
  const summary = panel.locator("summary");
  const help = page.getByRole("button", { name: "How to use UniFit preferences" });
  const tip = page.getByRole("region", { name: "Personalize your UniFit results" });
  const gotIt = tip.getByRole("button", { name: "Got it" });

  await expect(help).toBeHidden();
  await chooseSort(page, "uni_ai");
  await help.scrollIntoViewIfNeeded();
  await expect(tip).toBeVisible();
  await expect(panel).not.toHaveAttribute("open");
  await gotIt.click();
  await expect(tip).toBeHidden();
  await expect(summary).toBeFocused();

  await page.goto("/index.html?sort=name_asc");
  await expect(page.locator("#universitiesList .uni-card:not(.is-skeleton)").first()).toBeVisible();
  await chooseSort(page, "uni_ai");
  await expect(help).toHaveAttribute("aria-expanded", "false");
  await help.click();
  await expect(gotIt).toBeFocused();
  await expect(panel).not.toHaveAttribute("open");
  await gotIt.press("Escape");
  await expect(help).toBeFocused();
  await expect(tip).toBeHidden();
  await help.click();
  await summary.click();
  await expect(panel).toHaveAttribute("open");
  await expect(tip).toBeHidden();
  await help.click();
  await expect(tip).toBeVisible();
  await expect(panel).toHaveAttribute("open");
});

test("skips automatic help for preferences already discovered on an initial UniFit view", async ({ page }) => {
  await openCatalog(page, "uni_ai");
  const panel = page.locator("#unifitPreferencesPanel");
  const help = page.getByRole("button", { name: "How to use UniFit preferences" });

  await expect(help).toHaveAttribute("aria-expanded", "false");
  expect(await page.evaluate((key) => localStorage.getItem(key), seenKey)).toBeNull();
  await panel.locator("summary").click();
  await expect.poll(() => page.evaluate((key) => localStorage.getItem(key), seenKey)).toBe("1");
  await panel.locator("summary").click();
  await chooseSort(page, "name_asc");
  await chooseSort(page, "uni_ai");
  await expect(help).toHaveAttribute("aria-expanded", "false");
});

test.describe("phone", () => {
  const { viewport, isMobile, hasTouch, deviceScaleFactor, userAgent } = devices["Pixel 7"];
  test.use({ viewport, isMobile, hasTouch, deviceScaleFactor, userAgent });

  test("can see the first tip and reopen it inside the filters", async ({ page }) => {
    await openCatalog(page, "name_asc");
    await page.locator("#mobileFilterToggle").tap();
    await chooseSort(page, "uni_ai");
    const panel = page.locator("#unifitPreferencesPanel");
    const help = page.getByRole("button", { name: "How to use UniFit preferences" });
    const tip = page.getByRole("region", { name: "Personalize your UniFit results" });
    await help.scrollIntoViewIfNeeded();
    await expect(tip).toBeVisible();
    await panel.locator("summary").tap();
    await expect(tip).toBeHidden();
    await help.tap();
    await expect(tip.getByRole("button", { name: "Got it" })).toBeInViewport();
  });
});
