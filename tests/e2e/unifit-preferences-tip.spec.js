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

async function expectSpotlightOverPreferences(page) {
  await expect(page.locator("body > #uTourModal:modal")).toBeVisible();
  await expect.poll(() => page.evaluate(() => {
    const modal = document.querySelector("#uTourModal");
    const row = document.querySelector("#unifitPreferencesPanel summary").getBoundingClientRect();
    const spot = modal.querySelector(".u-tour-spotlight").getBoundingClientRect();
    const card = modal.querySelector(".u-tour-card").getBoundingClientRect();
    const coversRow = spot.left <= row.left + 1 && spot.right >= row.right - 1
      && spot.top <= row.top + 1 && spot.bottom >= row.bottom - 1
      && (card.bottom <= row.top || card.top >= row.bottom
        || card.right <= row.left || card.left >= row.right);
    return coversRow || { row: row.toJSON(), spot: spot.toJSON(), card: card.toJSON() };
  })).toBe(true);
}

async function expectCompactTour(tip) {
  const layout = await tip.evaluate((dialog) => {
    const rect = (selector) => dialog.querySelector(selector).getBoundingClientRect();
    const centerY = ({ y, height }) => y + height / 2;
    return {
      closeTop: rect("[data-action='close']").top,
      titleBottom: rect("#uTourTitle").bottom,
      actionRowOffset: centerY(rect("[data-action='next']")) - centerY(rect("[data-action='prev']")),
    };
  });
  expect(layout.closeTop).toBeLessThan(layout.titleBottom);
  expect(Math.abs(layout.actionRowOffset)).toBeLessThan(1);
}

test("shows the tip once on manual selection and reopens it from the help button", async ({ page }) => {
  await openCatalog(page, "name_asc");
  const panel = page.locator("#unifitPreferencesPanel");
  const summary = panel.locator("summary");
  const help = page.getByRole("button", { name: "How to use UniFit preferences" });
  const tip = page.getByRole("dialog", { name: "Personalize your UniFit results" });
  const gotIt = tip.getByRole("button", { name: "Got it" });

  await expect(help).toBeHidden();
  await chooseSort(page, "uni_ai");
  await expectSpotlightOverPreferences(page);
  await expectCompactTour(tip);
  await expect(tip.getByRole("tablist")).toHaveCount(0);
  await expect(panel).not.toHaveAttribute("open");
  await gotIt.click();
  await expect(tip).toBeHidden();

  await page.goto("/index.html?sort=name_asc");
  await expect(page.locator("#universitiesList .uni-card:not(.is-skeleton)").first()).toBeVisible();
  await chooseSort(page, "uni_ai");
  await expect(tip).toBeHidden();
  const rowBox = await summary.boundingBox();
  const helpBox = await help.boundingBox();
  expect(helpBox.x).toBeGreaterThan(rowBox.x);
  expect(helpBox.x + helpBox.width).toBeLessThan(rowBox.x + rowBox.width);
  expect(helpBox.width).toBeLessThan(rowBox.height);
  await expect(help).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
  await help.click();
  await expect(gotIt).toBeFocused();
  await expect(panel).not.toHaveAttribute("open");
  await gotIt.press("Escape");
  await expect(help).toBeFocused();
  await expect(tip).toBeHidden();
  await help.click();
  await tip.getByRole("button", { name: "Open preferences" }).click();
  await expect(panel).toHaveAttribute("open");
  await expect(tip).toBeHidden();
  await expect(summary).toBeFocused();
  await help.click();
  await expectSpotlightOverPreferences(page);
  await expect(panel).toHaveAttribute("open");
  const slidersTip = page.getByRole("dialog", { name: "How UniFit sliders work" });
  await expect(slidersTip).toContainText("A centered slider has no effect.");
  await expect(slidersTip.getByRole("button", { name: "Open preferences" })).toHaveCount(0);
  await slidersTip.getByRole("button", { name: "Got it" }).click();
  await expect(panel).toHaveAttribute("open");
});

test("skips automatic help for preferences already discovered on an initial UniFit view", async ({ page }) => {
  await openCatalog(page, "uni_ai");
  const panel = page.locator("#unifitPreferencesPanel");
  const tip = page.getByRole("dialog", { name: "Personalize your UniFit results" });

  await expect(tip).toBeHidden();
  expect(await page.evaluate((key) => localStorage.getItem(key), seenKey)).toBeNull();
  await panel.locator("summary").click();
  await expect.poll(() => page.evaluate((key) => localStorage.getItem(key), seenKey)).toBe("1");
  await panel.locator("summary").click();
  await chooseSort(page, "name_asc");
  await chooseSort(page, "uni_ai");
  await expect(tip).toBeHidden();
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
    const tip = page.getByRole("dialog", { name: "Personalize your UniFit results" });
    await expectSpotlightOverPreferences(page);
    await expectCompactTour(tip);
    await tip.getByRole("button", { name: "Open preferences" }).tap();
    await expect(tip).toBeHidden();
    await expect(panel).toHaveAttribute("open");
    expect((await help.boundingBox()).width).toBeGreaterThanOrEqual(44);
    await help.tap();
    await expectSpotlightOverPreferences(page);
    const slidersTip = page.getByRole("dialog", { name: "How UniFit sliders work" });
    await expect(slidersTip.getByRole("button", { name: "Got it" })).toBeInViewport();
    await expect(slidersTip.getByRole("button", { name: "Open preferences" })).toHaveCount(0);
  });
});
