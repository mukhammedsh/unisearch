const { test, expect } = require("./helpers/coverage-test.cjs");
const { markTourAsSeen } = require("./helpers/personas");
const { openDisclosureParents } = require("./helpers/selectors");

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
    const footer = page.locator(".site-footer");
    const footerLink = footer.getByRole("link", { name: "About Us", exact: true });
    const footerSettings = footer.getByRole("button", { name: "Accessibility settings", exact: true });
    const modal = page.locator("#settingsModal");
    const currentUrl = page.url();
    await expect(footerLink).toHaveCSS("text-decoration-line", "none");
    await expect(footerSettings).toHaveCSS("text-decoration-line", "none");
    await expect.poll(async () => (await footerSettings.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(24);
    if (layout === "desktop") await footerSettings.press("Enter");
    else await footerSettings.click();
    await expect(page).toHaveURL(currentUrl);
    await expect(modal.getByRole("heading", { name: "Accessibility", exact: true, level: layout === "phone" ? 2 : 3 })).toBeFocused();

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
    await expect(modal).toBeHidden();
    await expect(footerSettings).toBeFocused();
    await expect(footerLink).toHaveCSS("text-decoration-line", "underline");
    await expect(footerSettings).toHaveCSS("text-decoration-line", "underline");

    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(root).toHaveAttribute("data-reduced-motion", "");
    await expect(root).toHaveAttribute("data-more-contrast", "");
    await expect(footerLink).toHaveCSS("text-decoration-line", "underline");
    const firstUniversity = page.locator("#universitiesList .uni-card:not(.is-skeleton)").first();
    await expect(firstUniversity).toBeVisible();
    await firstUniversity.locator(".uni-card-link-overlay").press("Enter", { timeout: 12_000 });
    await expect(page).toHaveURL(/university/);
    await expect(root).toHaveAttribute("data-reduced-motion", "");
    const universityUrl = page.url();
    await footerSettings.click();
    await expect(group).toBeVisible();
    await expect(page).toHaveURL(universityUrl);
    if (layout === "phone") {
      await page.goBack();
      await expect(modal.locator('[data-settings-section="accessibility"]')).toBeFocused();
      await page.goBack();
    } else {
      await page.keyboard.press("Escape");
    }
    await expect(modal).toBeHidden();
    await expect(page).toHaveURL(universityUrl);
    await footerLink.click();
    await expect(page).toHaveURL(/about(?:\.html)?(?:\?.*)?$/);
    const reportLink = page.getByRole("link", { name: "Report an accessibility barrier" });
    await expect(reportLink).toBeVisible();
    await expect(reportLink).toHaveAttribute("href", "mailto:unisearch.sup@gmail.com");
    await expect(root).toHaveAttribute("data-reduced-motion", "");

    await page.locator("#settingsBtn").click();
    await page.getByRole("button", { name: "Accessibility", exact: true }).click();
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

test("underline links covers Guide contents, comparison, and admission sources", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await markTourAsSeen(page);
  await page.goto("/guide.html?lang=eng");
  const topic = page.locator('#guideNav a[href$="#guide-unifit"]');
  const github = page.locator(".site-footer").getByRole("link", { name: "GitHub" });
  await expect(page.locator("#siteInitialLoader")).toBeHidden();
  await expect(topic).toBeVisible();
  await expect(topic).toHaveCSS("text-decoration-line", "none");
  await page.getByRole("button", { name: "Accessibility settings", exact: true }).click();
  await page.getByRole("switch", { name: "Underline text links" }).check();
  await page.locator("#settingsCloseBtn").click();
  await expect(topic).toHaveCSS("text-decoration-line", "underline");
  await expect(github).toHaveCSS("text-decoration-line", "underline");
  await expect(page.locator('.guide-doc a.ui-btn[data-route="profile"]')).toHaveCSS("text-decoration-line", "none");

  await page.goto("/compare.html?lang=eng&ids=mit-usa-cambridge,university-of-oxford-uk-oxford");
  const detail = page.locator("[data-compare-mixed] .compare-mixed__link").first();
  await expect(detail).toBeVisible();
  await expect(detail).toHaveCSS("text-decoration-line", "underline");

  const stanfordId = "stanford-university-usa-ca";
  await page.goto(`/compare.html?lang=eng&ids=${stanfordId},mit-usa-cambridge`);
  const requirements = page.locator('.compare-reviewed__link[href$="#tab-admission"]').first();
  await expect(requirements).toBeVisible();
  await expect(requirements).toHaveCSS("text-decoration-line", "underline");

  await page.goto(`/university.html?lang=eng&id=${stanfordId}`);
  await expect(page.locator("#admissionsContext")).toHaveAttribute("data-state", "ready");
  await page.locator("#tab-btn-admission").click();
  const profileLink = page.locator("a.admissions-key-facts__link").first();
  await expect(profileLink).toBeVisible();
  await expect(profileLink).toHaveCSS("text-decoration-line", "underline");
  const source = page.locator("#detailRequirements [data-reading-sources] a").first();
  await expect(source).toBeAttached();
  await openDisclosureParents(source);
  await expect(source).toBeVisible();
  await expect(source).toHaveCSS("text-decoration-line", "underline");
});
