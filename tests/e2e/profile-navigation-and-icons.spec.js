const { test, expect } = require("./helpers/coverage-test.cjs");
const { markTourAsSeen } = require("./helpers/personas");
const { openProfileTab, selectors } = require("./helpers/selectors");

test.describe("Compact profile controls on touchscreens", () => {
  test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });

  test("help icons stay compact and scores keep native numeric editing", async ({ page }) => {
    await page.goto("/profile.html?lang=eng");
    await openProfileTab(page, "scores");

    const help = page.getByRole("button", { name: "How GPA works here" });
    const guide = page.getByRole("link", { name: "Which grades and exams are supported" });
    await expect(help).toHaveCSS("width", "32px");
    await expect(guide).toHaveCSS("width", "32px");
    await expect(help).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");

    const box = await help.boundingBox();
    await page.touchscreen.tap(box.x - 4, box.y + box.height / 2);
    await expect(help).toHaveAttribute("aria-expanded", "true");
    await page.keyboard.press("Escape");
    await expect(help).toHaveAttribute("aria-expanded", "false");

    // Some WebKit touch clicks report a mouse pointer type.
    await help.dispatchEvent("pointerdown", { pointerType: "touch" });
    await help.dispatchEvent("click", { pointerType: "mouse", detail: 1 });
    await expect(help).toHaveAttribute("aria-expanded", "true");
    await page.keyboard.press("Escape");

    const gpa = page.locator("#gpaInput");
    const score = page.locator("#examScoreInput");
    for (const field of [gpa, score]) {
      await expect(field).toHaveAttribute("type", "number");
      await expect(field).toHaveAttribute("inputmode", "decimal");
      await expect(field).toHaveCSS("appearance", "textfield");
    }
    await gpa.fill("3.82");
    await page.locator('[aria-controls="gpaInput"][data-number-step="1"]').tap();
    await expect(gpa).toHaveValue("3.83");
    await page.locator('[aria-controls="gpaInput"][data-number-step="-1"]').tap();
    await expect(gpa).toHaveValue("3.82");
    await gpa.press("ArrowUp");
    await expect(gpa).toHaveValue("3.83");
    await gpa.fill("4.00");
    await page.locator('[aria-controls="gpaInput"][data-number-step="1"]').tap();
    expect(Number(await gpa.inputValue())).toBe(4);

    await score.fill("12.5");
    await page.locator('[aria-controls="examScoreInput"][data-number-step="-1"]').tap();
    await expect(score).toHaveValue("12.4");
  });
});

test.describe("Profile page icons and navigation", () => {
  test("top back button protects unsaved changes", async ({ page }) => {
    await markTourAsSeen(page);
    await page.goto("/profile.html");
    await openProfileTab(page, "preferences");
    await page.locator("#budgetInput").fill("12000");
    await page.locator("#profileCloseBtn").click();
    await expect(page.locator("#profileUnsavedModal")).toHaveAttribute("open", "");
  });
  test("profile page renders clean action buttons and Heroicons inside badges", async ({ page }) => {
    await markTourAsSeen(page);
    await page.goto("/profile.html");

    // Verify back and save buttons do not have icons (clean text buttons)
    expect(await page.locator("#profileCloseBtn svg").count()).toBe(0);
    expect(await page.locator("#saveProfileBtn svg").count()).toBe(0);

    // Switch to scores tab to verify compact GPA block (tooltip sits by the hint, not the title)
    await openProfileTab(page, "scores");
    await expect(page.locator('[data-profile-section="scores"]')).toBeVisible();
    // The radio choices control the GPA scale shown next to the input.
    const gpaUnit = page.locator("#gpaUnit");
    await expect(gpaUnit).toBeVisible();
    await expect(page.locator("#gpaInput")).toBeVisible();
    await expect(page.locator("#gpaHint")).toBeEmpty();
    await expect(gpaUnit).toHaveText("/ 4.0");
    await page.locator('#gpaScaleChoice input[value="5"]').check();
    await expect(gpaUnit).toHaveText("/ 5.0");
    await expect(page.locator("#gpaInput")).toHaveAttribute("max", "5");
    await page.locator('#gpaScaleChoice input[value="4"]').check();
    await expect(gpaUnit).toHaveText("/ 4.0");
    await expect(page.locator("#gpaInput")).toHaveAttribute("max", "4");
    // Title stays clean; the scale tooltip lives in the hint row.
    expect(await page.locator('.profile-card-block:has(#gpaInput) .profile-card-head .ui-tooltip-trigger--info').count()).toBe(0);
    await expect(page.locator(".profile-field--gpa .ui-tooltip-trigger--info svg")).toBeVisible();
    expect(await page.locator(".profile-field--gpa .ui-tooltip-trigger--info").count()).toBe(1);
    // Compact layout: narrow input, text centered.
    const inputBox = await page.locator(".profile-field--gpa .profile-budget--with-unit").boundingBox();
    expect(inputBox.width).toBeLessThanOrEqual(120);
    expect(await page.$eval("#gpaInput", (el) => getComputedStyle(el).textAlign)).toBe("center");
    // Regression: a full 4-char value (e.g. 4.58) must not slide under the / 4.0 suffix.
    await page.fill("#gpaInput", "4.58");
    const gpaValueClearOfUnit = await page.evaluate(() => {
      const input = document.getElementById("gpaInput");
      const unit = document.getElementById("gpaUnit");
      const inputRect = input.getBoundingClientRect();
      const unitRect = unit.getBoundingClientRect();
      const valueRight = inputRect.right - parseFloat(getComputedStyle(input).paddingRight);
      return valueRight <= unitRect.left;
    });
    expect(gpaValueClearOfUnit).toBe(true);
  });

  test("back button returns to the university catalog opened from the root entry", async ({ page }) => {
    await markTourAsSeen(page);
    await page.goto("/index.html");

    const profileBtn = page.locator(selectors.profileBtn);
    await expect(profileBtn).toBeVisible();
    await profileBtn.click();

    // Verify we are on profile page
    await expect(page).toHaveURL(/profile/);
    await expect(page.locator(selectors.profileModal)).toBeVisible();

    // Click back button
    await page.click(selectors.profileCloseBtn);

    // The root entry now serves the university catalog.
    await expect(page).toHaveURL(/\/(?:index\.html)?(?:\?.*)?$/);
    await expect(page.locator("body")).toHaveAttribute("data-page", "universities");
  });

  test("back button preserves catalog query parameters", async ({ page }) => {
    await markTourAsSeen(page);
    await page.goto("/index.html?view=list");

    const profileBtn = page.locator(selectors.profileBtn);
    await expect(profileBtn).toBeVisible();
    await profileBtn.click();

    await expect(page).toHaveURL(/profile/);
    await expect(page.locator(selectors.profileModal)).toBeVisible();

    // Click back button
    await page.click(selectors.profileCloseBtn);

    // Verify we are back on the catalog with query parameters preserved.
    await expect(page).toHaveURL(/\/index\.html\?.*view=list/);
    await expect(page.locator("body")).toHaveAttribute("data-page", "universities");
  });

  test("back button falls back to the catalog when directly navigated without referrer", async ({ page }) => {
    await markTourAsSeen(page);
    await page.goto("/profile.html");

    await expect(page.locator(selectors.profileModal)).toBeVisible();
    await page.click(selectors.profileCloseBtn);

    // Fallback should be the root catalog route.
    await expect(page).toHaveURL(/\/(?:index\.html)?$/);
    await expect(page.locator("body")).toHaveAttribute("data-page", "universities");
  });
});
