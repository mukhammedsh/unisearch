const { test, expect } = require("./helpers/coverage-test.cjs");
const { markTourAsSeen } = require("./helpers/personas");

for (const [layout, viewport, colorScheme] of [
  ["desktop", { width: 1280, height: 900 }, "light"],
  ["phone", { width: 390, height: 844 }, "dark"],
]) {
  test(`accessibility options apply, persist, and reset on ${layout}`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await page.emulateMedia({ reducedMotion: "no-preference", colorScheme });
    await markTourAsSeen(page);
    await page.goto("/index.html?lang=eng");
    await expect(page.locator("#siteInitialLoader")).toBeHidden();
    const root = page.locator("html");
    const footerLink = page.locator(".site-footer").getByRole("link", { name: "Accessibility", exact: true });
    await expect(footerLink).toHaveCSS("text-decoration-line", "none");
    await page.locator("#settingsBtn").click();

    const group = page.getByRole("region", { name: "Accessibility", exact: true });
    await group.getByRole("combobox", { name: "Motion", exact: true }).press("Enter");
    await group.getByRole("option", { name: "Reduce motion" }).click();
    await group.getByRole("combobox", { name: "Contrast", exact: true }).click();
    await group.getByRole("option", { name: "Higher contrast" }).click();
    await group.getByRole("switch", { name: "Underline text links" }).press("Space");
    await expect(root).toHaveAttribute("data-reduced-motion", "");
    await expect(root).toHaveAttribute("data-more-contrast", "");
    await expect(root).toHaveAttribute("data-underline-links", "");
    await expect(page.getByRole("switch", { name: "Underline text links" })).toHaveCSS("transition-property", "none");
    expect(await root.evaluate((element) => {
      const styles = getComputedStyle(element);
      return styles.getPropertyValue("--text-muted") === styles.getPropertyValue("--text");
    })).toBe(true);
    await page.locator("#settingsCloseBtn").click();
    await expect(footerLink).toHaveCSS("text-decoration-line", "underline");

    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(root).toHaveAttribute("data-reduced-motion", "");
    await expect(root).toHaveAttribute("data-more-contrast", "");
    await expect(footerLink).toHaveCSS("text-decoration-line", "underline");
    const firstUniversity = page.locator("#universitiesList .uni-card:not(.is-skeleton)").first();
    await expect(firstUniversity).toBeVisible();
    await firstUniversity.locator(".uni-card-link-overlay").press("Enter", { timeout: 12_000 });
    await expect(page).toHaveURL(/university/);
    await expect(root).toHaveAttribute("data-reduced-motion", "");
    await page.goto("/index.html?lang=eng", { waitUntil: "domcontentloaded" });
    await expect(page.locator("#siteInitialLoader")).toBeHidden();
    await footerLink.click();
    await expect(page).toHaveURL(/about(?:\.html)?(?:\?.*)?#accessibility$/);
    await expect(page.getByRole("link", { name: "Report an accessibility barrier" })).toBeVisible();
    await expect(root).toHaveAttribute("data-reduced-motion", "");

    await page.locator("#settingsBtn").click();
    await group.getByRole("button", { name: "Reset accessibility settings" }).click();
    await expect(root).not.toHaveAttribute("data-reduced-motion", "");
    await expect(root).not.toHaveAttribute("data-more-contrast", "");
    await expect(root).not.toHaveAttribute("data-underline-links", "");
    await page.emulateMedia({ reducedMotion: "reduce", forcedColors: "active" });
    await expect(root).toHaveAttribute("data-reduced-motion", "");
    await expect(group.getByRole("switch")).toHaveCSS("outline-style", "solid");
  });
}
