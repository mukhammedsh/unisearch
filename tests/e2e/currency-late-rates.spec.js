const { test, expect } = require("./helpers/coverage-test.cjs");
const { openAdmissionSelectionEditor } = require("./helpers/selectors");
const { markTourAsSeen } = require("./helpers/personas");

// Live rates can arrive after the page has rendered (for example while the API wakes up). They must not rebuild a
// university page the reader is already working in.
test("live rates that arrive late keep an open admissions editor open", async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("unisearch_ui_language_v1", "eng");
    localStorage.setItem("unisearch_universities_tour_seen_v1", "1");
  });
  let releaseRates;
  const ratesGate = new Promise((resolve) => { releaseRates = resolve; });
  await page.route("**/currency/rates", async (route) => {
    await ratesGate;
    await route.fulfill({ contentType: "application/json", body: JSON.stringify({ rates: { USD: 1, KZT: 470 }, date: "2026-11-16", source: "test" }) });
  });

  await page.goto("/university.html?id=mit-usa-cambridge&admission_option=&admission_application_route=mit-first-year&admission_level=undergraduate&admission_cycle=&admission_fee=unknown#tab-admission");
  await expect(page.locator("body")).toHaveAttribute("data-page", "university");
  await expect(page.locator("#detailCard")).toHaveClass(/is-mounted/);
  await expect(page.locator("#admissionsContext")).toHaveAttribute("data-state", "ready");
  await openAdmissionSelectionEditor(page);

  await page.evaluate(() => {
    window.__lateRatesSeen = false;
    window.addEventListener("currencyRatesUpdated", () => { window.__lateRatesSeen = true; }, { once: true });
  });
  releaseRates();
  await page.waitForFunction(() => window.__lateRatesSeen === true);
  // Give a rebuild, if one were triggered, time to replace the editor.
  await page.waitForTimeout(500);
  await expect(page.locator("#admissionsSelectionEditor")).toBeVisible();
  await expect(page.locator("#admissionsContext")).toHaveAttribute("data-state", "ready");
});

// The catalog redraws its cards in place when live rates arrive after the first render.
test("live rates that arrive late redraw reviewed catalog prices", async ({ page }) => {
  await markTourAsSeen(page);
  await page.addInitScript(() => {
    localStorage.setItem("unisearch_ui_language_v1", "eng");
    localStorage.setItem("unisearch_settings_cache_v1", JSON.stringify([
      { key: "preferred_currency", value: "KZT" },
      { key: "currency_display_mode", value: "preferred" },
    ]));
  });
  let releaseRates;
  const ratesGate = new Promise((resolve) => { releaseRates = resolve; });
  await page.route("**/currency/rates", async (route) => {
    await ratesGate;
    await route.fulfill({ contentType: "application/json", body: JSON.stringify({ rates: { USD: 1, KZT: 225 }, date: "2026-11-16", source: "test" }) });
  });

  await page.goto("/index.html?q=MIT&study_level=undergraduate&cost_basis=tuition");
  const card = page.locator('#universitiesList .uni-card[data-uni-id="mit-usa-cambridge"]');
  const price = card.locator(".uni-footer .uni-price");
  await expect(price).toBeVisible();
  const initialPrice = await price.innerText();
  releaseRates();
  await expect(price).not.toHaveText(initialPrice);
  await expect(price).toContainText(/15[\s,\u00a0]?012[\s,\u00a0]?000/);
});
