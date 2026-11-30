const { test, expect } = require("./helpers/coverage-test.cjs");
const { markTourAsSeen } = require("./helpers/personas");

test("offline and restored connections show one accessible status banner", async ({ page }) => {
  await markTourAsSeen(page);
  await page.goto("/index.html");
  await expect(page.locator("body")).toHaveAttribute("data-page", "universities");
  await expect(page.locator("#profileBtn")).toBeVisible();

  const banner = page.locator("#networkStatusBanner");
  await page.context().setOffline(true);
  await expect(banner).toHaveAttribute("role", "status");
  await expect(banner).toHaveClass(/network-status-banner--offline/);
  await expect(banner).toContainText("You are offline.");
  await expect(page.locator("#networkStatusBanner")).toHaveCount(1);

  await page.context().setOffline(false);
  await expect(banner).toHaveClass(/network-status-banner--online/);
  await expect(banner).toContainText("Connection restored.");
  await expect(banner).not.toHaveClass(/is-visible/, { timeout: 5000 });
});

for (const order of ["before", "after"]) {
  test(`the offline banner stays above a dialog opened ${order} it appears`, async ({ page }) => {
    await page.addInitScript(() => {
      window.__topLayer = [];
      for (const [proto, method] of [[HTMLDialogElement.prototype, "showModal"], [HTMLElement.prototype, "showPopover"]]) {
        const original = proto[method];
        proto[method] = function show(...args) {
          original.apply(this, args);
          window.__topLayer.push(this.id);
        };
      }
    });
    await markTourAsSeen(page);
    await page.goto("/index.html");
    await expect(page.locator("body")).toHaveAttribute("data-page", "universities");
    await expect(page.locator("#siteInitialLoader")).toBeHidden();

    const banner = page.locator("#networkStatusBanner");
    const openSettings = async () => {
      await page.locator("#settingsBtn").click();
      await expect(page.locator("#settingsModal")).toHaveAttribute("open", "");
    };
    if (order === "before") await openSettings();
    await page.context().setOffline(true);
    await expect(banner).toHaveClass(/is-visible/);
    if (order === "after") await openSettings();

    // Hit testing skips content outside a modal, so check the order instead: the last one shown paints on top.
    await expect.poll(() => page.evaluate(() => window.__topLayer.at(-1))).toBe("networkStatusBanner");
    await expect.poll(() => banner.evaluate((element) => element.matches(":popover-open"))).toBe(true);
    await page.context().setOffline(false);
  });
}
