const { test, expect } = require("./helpers/coverage-test.cjs");
const { personas, seedProfile } = require("./helpers/personas");
const { setNativeSelect, setRangeValue } = require("./helpers/selectors");
const { mockAiSort } = require("./helpers/mocks");

test.describe("UniFit Tradeoff Sliders Interaction", () => {
  test("sliders are displayed and dynamic when UniFit sort strategy is active", async ({ page }) => {
    // 1. Mock AI Sort and set user profile with research interest
    await mockAiSort(page);
    await seedProfile(page, personas.enResearch.profile);
    
    // 2. Open university catalog and wait for initial load
    const initialSort = page.waitForResponse(
      (res) =>
        res.url().includes("/universities/ai-sort") &&
        res.request().method() === "POST"
    );
    await page.goto("/index.html");
    await initialSort;
    await expect(page.locator(".uni-card:not(.is-skeleton)").first()).toBeVisible();

    // 3. Open mobile filters if hidden
    const mobileFilterBtn = page.locator("#mobileFilterToggle");
    if (await mobileFilterBtn.isVisible()) {
      await mobileFilterBtn.click();
    }

    // 4. Verify slider container visibility toggling on sort change
    const aiSliderContainer = page.locator("#aiSliderContainer");
    await setNativeSelect(page, "sortSelect", "name_asc");
    await expect(aiSliderContainer).toBeHidden();

    // 5. Switch sort strategy to "UniFit: AI Smart Sort" (uni_ai)
    await setNativeSelect(page, "sortSelect", "uni_ai");

    // 6. Open the UniFit preferences disclosure and ensure slider container becomes visible
    const prefsPanel = page.locator("#unifitPreferencesPanel");
    await expect(prefsPanel).toBeVisible();
    const tour = page.getByRole("dialog", { name: "Personalize your UniFit results" });
    await tour.getByRole("button", { name: "Got it" }).click();
    if (!(await prefsPanel.evaluate((node) => node.open))) {
      await prefsPanel.locator(":scope > summary").click();
    }
    await expect(aiSliderContainer).toBeVisible();

    // 7. A centred Focus slider means the factor does not matter
    const focusLabel = page.locator("#focusLabel");
    await expect(focusLabel).toContainText("Doesn't matter");

    // 8. Shift Focus slider toward Science & Research (value 80 -> 60% from centre)
    await setRangeValue(page, "focusSlider", 80);
    await expect(focusLabel).toContainText("Science & Research · moderate (60%)");
    await expect(page.locator("#focusSlider")).toHaveAttribute("aria-valuetext", "Science & Research · moderate (60%)");

    // 9. Shift Location slider toward City (value 20 -> 60% from centre)
    const locationLabel = page.locator("#locationLabel");
    await setRangeValue(page, "locationSlider", 20);
    await expect(locationLabel).toContainText("City · moderate (60%)");
    await expect(page.locator("#locationSlider")).toHaveAttribute("aria-valuetext", "City · moderate (60%)");

    // 10. Double-clicking Focus slider resets it cleanly to the neutral center (50)
    await page.locator("#focusSlider").dblclick();
    await expect(page.locator("#focusSlider")).toHaveValue("50");
    await expect(focusLabel).toContainText("Doesn't matter");

    // 11. Clicking along the budget track jumps the nearest thumb and updates inputs
    const trackContainer = page.locator(".dual-slider-container");
    await trackContainer.scrollIntoViewIfNeeded();
    const box = await trackContainer.boundingBox();
    expect(box).not.toBeNull();
    await page.mouse.click(box.x + box.width * 0.25, box.y + box.height / 2);
    await expect.poll(() => page.locator("#minCostSlider").evaluate((el) => Number(el.value))).toBeGreaterThan(15000);
    await page.mouse.click(box.x + box.width * 0.75, box.y + box.height / 2);
    await expect.poll(() => page.locator("#maxCostSlider").evaluate((el) => Number(el.value))).toBeLessThan(85000);

    // 12. Verify universities are re-sorted and catalog list displays correctly
    await expect(page.locator("#universitiesList .uni-card").first()).toBeVisible();
  });
});
