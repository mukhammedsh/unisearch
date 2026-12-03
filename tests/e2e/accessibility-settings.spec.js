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
    if (layout === "phone") await page.getByRole("button", { name: "Accessibility", exact: true }).click();

    const group = page.getByRole("region", { name: "Accessibility", exact: true });
    const resetBtn = group.getByRole("button", { name: "Reset accessibility settings" });
    await expect(resetBtn).toBeDisabled();
    if (layout === "phone") {
      await expect(group.locator('[data-setting-key="reduced_motion"]')).toHaveCSS("flex-direction", "column");
      await expect(group.locator('[data-setting-key="more_contrast"]')).toHaveCSS("flex-direction", "column");
    }
    const defaultMuted = await root.evaluate((element) => getComputedStyle(element).getPropertyValue("--text-muted").trim());

    await group.getByRole("combobox", { name: "Motion", exact: true }).press("Enter");
    await group.getByRole("option", { name: "Reduce motion" }).click();
    await group.getByRole("combobox", { name: "Contrast", exact: true }).click();
    await group.getByRole("option", { name: "Higher contrast" }).click();
    await group.getByRole("switch", { name: "Underline text links" }).press("Space");
    await expect(resetBtn).toBeEnabled();
    await expect(root).toHaveAttribute("data-reduced-motion", "");
    await expect(root).toHaveAttribute("data-more-contrast", "");
    await expect(root).toHaveAttribute("data-underline-links", "");
    await expect(page.getByRole("switch", { name: "Underline text links" })).toHaveCSS("transition-property", "none");
    await expect(resetBtn).toHaveCSS("outline-style", "solid");
    expect(await root.evaluate((element, prevMuted) => {
      const styles = getComputedStyle(element);
      const nextMuted = styles.getPropertyValue("--text-muted").trim();
      const primaryText = styles.getPropertyValue("--text").trim();
      return nextMuted !== prevMuted && nextMuted !== primaryText;
    }, defaultMuted)).toBe(true);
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
    const reportLink = page.getByRole("link", { name: "Report an accessibility barrier" });
    await expect(reportLink).toBeVisible();
    await expect(reportLink).toHaveAttribute("href", "mailto:unisearch.sup@gmail.com");
    await expect(root).toHaveAttribute("data-reduced-motion", "");

    await page.locator("#settingsBtn").click();
    if (layout === "phone") await page.getByRole("button", { name: "Accessibility", exact: true }).click();
    await resetBtn.click();
    await expect(resetBtn).toBeDisabled();
    await expect(root).not.toHaveAttribute("data-reduced-motion", "");
    await expect(root).not.toHaveAttribute("data-more-contrast", "");
    await expect(root).not.toHaveAttribute("data-underline-links", "");

    await page.emulateMedia({ reducedMotion: "reduce", contrast: "more", forcedColors: "none" });
    await expect(root).toHaveAttribute("data-reduced-motion", "");
    await expect(root).toHaveAttribute("data-more-contrast", "");

    await group.getByRole("combobox", { name: "Motion", exact: true }).click();
    await group.getByRole("listbox", { name: "Motion", exact: true }).getByRole("option", { name: "Standard" }).click();
    await group.getByRole("combobox", { name: "Contrast", exact: true }).click();
    await group.getByRole("listbox", { name: "Contrast", exact: true }).getByRole("option", { name: "Standard" }).click();
    await expect(root).not.toHaveAttribute("data-reduced-motion", "");
    await expect(root).not.toHaveAttribute("data-more-contrast", "");

    await resetBtn.click();
    await page.emulateMedia({ reducedMotion: "reduce", forcedColors: "active" });
    await expect(root).toHaveAttribute("data-reduced-motion", "");
    await expect(group.getByRole("switch")).toHaveCSS("outline-style", "solid");
  });
}
