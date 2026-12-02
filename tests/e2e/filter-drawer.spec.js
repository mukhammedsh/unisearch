const { test, expect } = require("./helpers/coverage-test.cjs");
const { markTourAsSeen } = require("./helpers/personas");

const PHONE = { width: 390, height: 844 };
const TABLET = { width: 900, height: 900 };
const DESKTOP = { width: 1280, height: 900 };

async function openCatalog(page, viewport) {
  await page.setViewportSize(viewport);
  await markTourAsSeen(page);
  await page.goto("/index.html?lang=eng");
  await expect(page.locator("#universitiesList .uni-card:not(.is-skeleton)").first()).toBeVisible();
  await expect(page.locator("#siteInitialLoader")).toBeHidden();
}

async function openDrawer(page) {
  await page.locator("#mobileFilterToggle").click();
  await expect(page.locator("#mobileFilterToggle")).toHaveAttribute("aria-expanded", "true");
  await expect(page.locator(".u-filter-card")).toBeInViewport();
  await expect(page.locator("#closeMobileFilters")).toBeFocused();
}

async function expectDrawerClosed(page) {
  await expect(page.locator("#mobileFilterToggle")).toHaveAttribute("aria-expanded", "false");
  await expect(page.locator(".u-filter-card")).not.toBeInViewport();
  await expect(page.locator("html")).not.toHaveCSS("overflow-y", "hidden");
}

async function chooseLevel(page, value) {
  await page.locator("#studyLevelSelect").evaluate((select, next) => {
    select.value = next;
    select.dispatchEvent(new Event("change", { bubbles: true }));
  }, value);
  await expect(page.locator("#studyLevelSelect")).toHaveValue(value);
}

const DISMISSALS = {
  "the close button": (page) => page.locator("#closeMobileFilters").click(),
  Escape: (page) => page.keyboard.press("Escape"),
  // Above the phone sheet, right of the tablet drawer.
  "a click outside": (page) => page.mouse.click(page.viewportSize().width - 20, 84),
};

for (const [size, viewport] of [["phone", PHONE], ["tablet", TABLET]]) {
  for (const [name, dismiss] of Object.entries(DISMISSALS)) {
    test(`${size} filters closed with ${name} drop unapplied changes and return focus`, async ({ page }) => {
      await openCatalog(page, viewport);
      const before = await page.locator("#studyLevelSelect").inputValue();
      await openDrawer(page);
      await chooseLevel(page, "master");
      await dismiss(page);
      await expectDrawerClosed(page);
      await expect(page.locator("#mobileFilterToggle")).toBeFocused();
      await expect(page.locator("#studyLevelSelect")).toHaveValue(before);

      await openDrawer(page);
      await expect(page.locator("#studyLevelSelect")).toHaveValue(before);
    });
  }
}

test("applying phone filters keeps the change and closes the drawer", async ({ page }) => {
  await openCatalog(page, PHONE);
  await openDrawer(page);
  const sheet = page.locator("#filterDialog");
  await expect(sheet.locator(".u-filter-title")).toHaveCSS("border-block-end-width", "1px");
  await expect(sheet.locator(".u-filter-footer")).toHaveCSS("border-block-start-width", "1px");
  await chooseLevel(page, "master");
  await page.locator("#mobileApplyFilters").click();
  await expectDrawerClosed(page);
  await expect(page.locator("#studyLevelSelect")).toHaveValue("master");
  await expect(page).toHaveURL(/study_level=master/);
});

test("widening the screen closes the drawer, drops changes, and shows the filter column", async ({ page }) => {
  await openCatalog(page, TABLET);
  const before = await page.locator("#studyLevelSelect").inputValue();
  await openDrawer(page);
  await chooseLevel(page, "master");

  await page.setViewportSize(DESKTOP);
  await expect(page.locator("#uSidebar .u-filter-card")).toBeInViewport();
  await expect(page.locator("html")).not.toHaveCSS("overflow-y", "hidden");
  await expect(page.locator("#studyLevelSelect")).toHaveValue(before);
  await page.locator("#settingsBtn").click();
  await expect(page.locator("#settingsModal")).toHaveAttribute("open", "");
  await page.keyboard.press("Escape");

  await page.setViewportSize(TABLET);
  await expectDrawerClosed(page);
  await openDrawer(page);
});

test("leaving the catalog with the drawer open frees the next page", async ({ page }) => {
  await openCatalog(page, PHONE);
  await page.evaluate(() => { window.__sameDocument = true; });
  await page.locator(".bottom-nav a[href*='profile']").click();
  await expect(page.locator("body")).toHaveAttribute("data-page", "profile");
  await page.goBack();
  await expect(page.locator("body")).toHaveAttribute("data-page", "universities");
  await expect(page.locator("#universitiesList .uni-card:not(.is-skeleton)").first()).toBeVisible();
  await openDrawer(page);

  await page.goForward();
  await expect(page.locator("body")).toHaveAttribute("data-page", "profile");
  expect(await page.evaluate(() => window.__sameDocument)).toBe(true);
  await expect(page.locator("html")).not.toHaveCSS("overflow-y", "hidden");
  await expect(page.locator("dialog[open]")).toHaveCount(0);
  await page.locator("#settingsBtn").click();
  await expect(page.locator("#settingsModal")).toHaveAttribute("open", "");
});

test("Escape in an open filter list closes the list and leaves the drawer open", async ({ page }) => {
  await openCatalog(page, PHONE);
  await openDrawer(page);
  const trigger = page.locator("#catalogLevelFilter .custom-select-trigger");
  await trigger.click();
  await expect(trigger).toHaveAttribute("aria-expanded", "true");
  await page.keyboard.press("Escape");
  await expect(trigger).toHaveAttribute("aria-expanded", "false");
  await expect(page.locator("#filterDialog")).toHaveAttribute("open", "");
});
