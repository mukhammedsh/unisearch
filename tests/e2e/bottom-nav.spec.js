const { test, expect } = require("./helpers/coverage-test.cjs");

const SAVED_KEY = "unisearch_saved_university_ids_v1";
const FILTERS_KEY = "unisearch_filters";

test.describe("phone bottom tab bar", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test.beforeEach(async ({ page }) => {
    await page.addInitScript(([savedKey, filtersKey]) => {
      if (sessionStorage.getItem("bottom-nav-seeded")) return;
      sessionStorage.setItem("bottom-nav-seeded", "1");
      localStorage.setItem("unisearch_universities_tour_seen_v1", "1");
      localStorage.setItem(savedKey, JSON.stringify(["mit-usa-cambridge"]));
      // A catalog filter that would hide the saved university.
      localStorage.setItem(filtersKey, JSON.stringify({ country: "Kazakhstan", sort: "name_asc", viewMode: "list" }));
    }, [SAVED_KEY, FILTERS_KEY]);
  });

  test("Saved lists every saved university and leaves the catalog filters alone", async ({ page }) => {
    await page.goto("/index.html");
    const nav = page.locator("#bottomNav");
    await expect(nav).toBeVisible();
    await expect(page.locator("#profileBtn")).toBeHidden();
    await expect(nav.locator("[data-bottom-nav-tab='universities']")).toHaveAttribute("aria-current", "page");
    await expect(nav.locator("[data-bottom-nav-badge]")).toHaveText("1");
    await expect(page.locator("#universitiesList .uni-card:not(.is-skeleton)").first()).toBeVisible();
    await expect(page.locator("#universitiesList [data-uni-id='mit-usa-cambridge']")).toHaveCount(0);

    await nav.locator("[data-bottom-nav-tab='saved']").click();
    await expect(page).toHaveURL(/[?&]saved=1/);
    await expect(nav.locator("[data-bottom-nav-tab='saved']")).toHaveAttribute("aria-current", "page");
    await expect(page.locator("#universitiesList [data-uni-id='mit-usa-cambridge']").first()).toBeVisible();
    await expect(page.locator(".u-field--saved-scope")).toBeHidden();

    await nav.locator("[data-bottom-nav-tab='universities']").click();
    await expect(page).not.toHaveURL(/saved=1/);
    await expect.poll(() => page.evaluate((key) => JSON.parse(localStorage.getItem(key)).country, FILTERS_KEY)).toBe("Kazakhstan");
  });

  test("the bar steps aside in the profile section editor and stays below the compare tray", async ({ page }) => {
    await page.goto("/index.html");
    const nav = page.locator("#bottomNav");
    await expect(page.locator("#universitiesList .uni-card:not(.is-skeleton)").first()).toBeVisible();

    await page.locator("#compareModeBtn").click();
    await page.locator("#universitiesList .uni-card[data-uni-id] .uni-card-link-overlay").first().click();
    const tray = page.locator("#compareTray");
    await expect(tray).toBeVisible();
    const trayBox = await tray.boundingBox();
    const navBox = await nav.boundingBox();
    expect(trayBox.y + trayBox.height).toBeLessThanOrEqual(navBox.y);
    await page.locator("#compareModeBtn").click();

    await nav.locator("[data-bottom-nav-tab='profile']").click();
    await expect(page.locator("#profileModal")).toBeVisible();
    await expect(nav.locator("[data-bottom-nav-tab='profile']")).toHaveAttribute("aria-current", "page");
    await page.locator("[data-profile-tab='preferences']").click();
    await expect(nav).toBeHidden();
    await page.locator("#profileSectionBackBtn").click();
    await expect(nav).toBeVisible();
  });

  test("desktop keeps the header and has no tab bar", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/index.html");
    await expect(page.locator("#profileBtn")).toBeVisible();
    await expect(page.locator("#bottomNav")).toBeHidden();
  });
});
