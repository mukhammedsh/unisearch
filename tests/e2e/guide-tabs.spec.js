const { test, expect } = require("./helpers/coverage-test.cjs");
const { readFile } = require("node:fs/promises");
const { openProfileTab } = require("./helpers/selectors");

async function expectReadingOptionSpacing(group, expectedGaps) {
  await expect.poll(() => group.locator("label").evaluateAll((labels) => {
    const rows = labels.map((label) => label.getBoundingClientRect());
    return rows.slice(1).map((row, index) => row.top - rows[index].bottom);
  })).toEqual(expectedGaps);
}

test.describe("guide navigation", () => {
  test.beforeEach(async ({ page }) => {
    await page.goto("/guide.html");
    await page.waitForSelector("#guidePage");
    await expect(page.locator("#guide-start.is-active")).toBeVisible();
  });

  test("shows a single active article with a grouped sidebar", async ({ page }) => {
    await expect(page.locator(".guide-nav-group")).toHaveCount(4);
    await expect(page.locator(".guide-section")).toHaveCount(11);
    await expect(page.locator(".guide-section.is-active")).toHaveCount(1);
    await expect(page.locator("#guide-glossary")).toBeHidden();
  });

  test("switches articles via sidebar navigation and does not render in-article toc", async ({ page }) => {
    await page.locator('.guide-nav a[href$="#guide-tags"]').click();
    await expect(page.locator("#guide-tags.is-active")).toBeVisible();
    await expect(page.locator("#guide-start")).toBeHidden();
    await expect(page.locator("#guideToc")).toHaveCount(0);

    await page.locator('.guide-nav a[href$="#guide-glossary"]').click();
    await expect(page.locator("#guide-glossary.is-active")).toBeVisible();
    await expect(page.locator("#guide-tags")).toBeHidden();
    await expect(page.locator(".guide-content")).toBeVisible();
  });

  test("jumps to nested subsections and follows the reader's scroll position", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    const contents = page.locator("#guideNav");
    const topic = contents.getByRole("link", { name: "UniFit", exact: true });
    await topic.click();
    const budget = contents.getByRole("link", { name: "Annual budget" });
    await budget.click();
    await expect(page).toHaveURL(/#guide-unifit-budget$/);
    await expect(page.getByRole("heading", { name: "Annual budget" })).toBeFocused();
    await expect(budget).toHaveAttribute("aria-current", "location");

    await page.getByRole("heading", { name: "Preference sliders" }).evaluate((heading) => {
      heading.scrollIntoView({ block: "start", behavior: "instant" });
    });
    await expect(contents.getByRole("link", { name: "Preference sliders" })).toHaveAttribute("aria-current", "location");
    await expect(page).toHaveURL(/#guide-unifit-budget$/);
    await topic.click();
    await expect(page).toHaveURL(/#guide-unifit$/);
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);

    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByRole("button", { name: "Contents: UniFit" }).click();
    const sheet = page.getByRole("dialog", { name: "Contents" });
    await sheet.getByRole("link", { name: "Preference sliders" }).click();
    await expect(sheet).toBeHidden();
    await expect(page).toHaveURL(/#guide-unifit-preferences$/);
    await expect(page.getByRole("heading", { name: "Preference sliders" })).toBeFocused();
  });

  test("applies and remembers reading settings across desktop and phone layouts", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/guide.html#guide-unifit");
    const article = page.locator("#guide-unifit .guide-doc");
    const reading = page.locator("#guideReadingSettings");
    await expect(reading.getByRole("radio", { name: "Large" })).toBeVisible();
    await expectReadingOptionSpacing(reading.getByRole("group", { name: "Text size" }), [4, 4]);
    await expectReadingOptionSpacing(reading.getByRole("group", { name: "Article width" }), [4]);
    await expect(article).toHaveCSS("width", "656px");
    await reading.getByRole("radio", { name: "Large" }).check();
    await reading.getByRole("radio", { name: "Wide" }).check();
    await expect(article).toHaveCSS("font-size", "18px");
    await expect.poll(async () => (await article.boundingBox())?.width ?? 0).toBeGreaterThan(656);
    await expect.poll(async () => {
      const panel = await reading.boundingBox();
      const body = await article.boundingBox();
      return Boolean(panel && body && panel.x >= body.x + body.width);
    }).toBe(true);
    await page.reload();
    await expect(reading.getByRole("radio", { name: "Large" })).toBeChecked();
    await expect(reading.getByRole("radio", { name: "Wide" })).toBeChecked();

    await page.setViewportSize({ width: 390, height: 844 });
    const mobileReading = page.getByRole("button", { name: "Reading settings", exact: true });
    await mobileReading.click();
    await expect(mobileReading).toHaveAttribute("aria-expanded", "true");
    await expect(reading.getByRole("radio", { name: "Large" })).toBeChecked();
    await expect(reading.getByRole("group", { name: "Article width" })).toBeHidden();
    await expectReadingOptionSpacing(reading.getByRole("group", { name: "Text size" }), [4, 4]);
    await reading.getByRole("radio", { name: "Small" }).check();
    await expect(article).toHaveCSS("font-size", "14px");
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    await mobileReading.click();
    await expect(reading).toBeHidden();
  });

  test("skip link jumps directly to the Guide article on desktop and falls back to main in mobile hub", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto("/guide.html?lang=eng");
    await expect(page.locator("#siteInitialLoader")).toBeHidden();

    await page.keyboard.press("Tab");
    await expect(page.locator(".skip-link")).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.locator("#guideContent")).toBeFocused();

    await page.keyboard.press("Tab");
    const nextInsideArticle = await page.evaluate(() => Boolean(document.activeElement?.closest("#guideContent")));
    expect(nextInsideArticle).toBe(true);

    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/guide.html?lang=eng");
    await expect(page.locator("#siteInitialLoader")).toBeHidden();
    await expect(page.locator("#guidePage")).toHaveAttribute("data-guide-view", "hub");

    await page.keyboard.press("Tab");
    await expect(page.locator(".skip-link")).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.locator("#guidePage")).toBeFocused();
  });

  test("transitions reading settings options and contents highlights and respects reduced motion", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.goto("/guide.html#guide-unifit");
    await page.waitForSelector("#guidePage");

    const reading = page.locator("#guideReadingSettings");
    const largeRadio = reading.locator('input[name="textSize"][value="large"]');
    const largeLabel = reading.locator('label:has(input[name="textSize"][value="large"])');
    const standardLabel = reading.locator('label:has(input[name="textSize"][value="standard"])');

    await expect(standardLabel).toHaveCSS("cursor", "default");
    await expect(largeLabel).toHaveCSS("cursor", "pointer");

    const animatedState = await page.evaluate(() => {
      const label = document.querySelector("#guideReadingSettings label");
      const checkedInput = document.querySelector("#guideReadingSettings input:checked");
      const uncheckedInput = document.querySelector("#guideReadingSettings input:not(:checked)");
      const navLink = document.querySelector("#guideNav a");
      const dotChecked = checkedInput ? getComputedStyle(checkedInput, "::before") : null;
      const dotUnchecked = uncheckedInput ? getComputedStyle(uncheckedInput, "::before") : null;
      return {
        labelProps: label ? getComputedStyle(label).transitionProperty : "",
        labelDuration: label ? getComputedStyle(label).transitionDuration : "",
        dotProps: dotChecked ? dotChecked.transitionProperty : "",
        dotDuration: dotChecked ? dotChecked.transitionDuration : "",
        dotCheckedOpacity: dotChecked ? dotChecked.opacity : "",
        dotUncheckedOpacity: dotUnchecked ? dotUnchecked.opacity : "",
        navProps: navLink ? getComputedStyle(navLink).transitionProperty : "",
      };
    });

    expect(animatedState.labelProps).toContain("background-color");
    expect(animatedState.labelProps).toContain("color");
    expect(animatedState.labelDuration).not.toBe("0s");
    expect(animatedState.dotProps).toContain("opacity");
    expect(animatedState.dotProps).toContain("transform");
    expect(animatedState.dotDuration).not.toBe("0s");
    expect(animatedState.dotCheckedOpacity).toBe("1");
    expect(animatedState.dotUncheckedOpacity).toBe("0");
    expect(animatedState.navProps).toContain("background-color");
    expect(animatedState.navProps).toContain("color");

    await largeRadio.check();
    await expect(largeLabel).toHaveCSS("cursor", "default");
    await expect(standardLabel).toHaveCSS("cursor", "pointer");
    await expect.poll(() => largeRadio.evaluate((el) => getComputedStyle(el, "::before").opacity)).toBe("1");

    await page.emulateMedia({ reducedMotion: "reduce" });
    await expect.poll(() => page.evaluate(() => document.documentElement.hasAttribute("data-reduced-motion"))).toBe(true);

    const reducedState = await page.evaluate(() => {
      const label = document.querySelector("#guideReadingSettings label");
      const checkedInput = document.querySelector("#guideReadingSettings input:checked");
      const navLink = document.querySelector("#guideNav a");
      return {
        labelDuration: label ? getComputedStyle(label).transitionDuration : "",
        inputDuration: checkedInput ? getComputedStyle(checkedInput).transitionDuration : "",
        dotDuration: checkedInput ? getComputedStyle(checkedInput, "::before").transitionDuration : "",
        dotOpacity: checkedInput ? getComputedStyle(checkedInput, "::before").opacity : "",
        navDuration: navLink ? getComputedStyle(navLink).transitionDuration : "",
      };
    });

    expect(reducedState.labelDuration).toBe("0s");
    expect(reducedState.inputDuration).toBe("0s");
    expect(reducedState.dotDuration).toBe("0s");
    expect(reducedState.dotOpacity).toBe("1");
    expect(reducedState.navDuration).toBe("0s");
  });

  test("scales headings, step cards, and action buttons with the Guide text size setting", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/guide.html#guide-start");
    await page.waitForSelector("#guide-start.is-active");

    const measure = () =>
      page.evaluate(() => {
        const read = (selector) => parseFloat(getComputedStyle(document.querySelector(selector)).fontSize);
        return {
          heading: read("#guide-start h2"),
          intro: read("#guide-start .guide-doc > p"),
          stepTitle: read("#guide-start .guide-step-card h3"),
          stepBody: read("#guide-start .guide-step-card p"),
          action: read("#guide-start .guide-start-actions .ui-btn"),
        };
      });

    const reading = page.locator("#guideReadingSettings");
    const standardSizes = await measure();

    await reading.locator('input[name="textSize"][value="small"]').check();
    const smallSizes = await measure();

    await reading.locator('input[name="textSize"][value="large"]').check();
    const largeSizes = await measure();

    for (const key of Object.keys(standardSizes)) {
      expect(smallSizes[key], `${key} should shrink in small mode`).toBeLessThan(standardSizes[key]);
      expect(largeSizes[key], `${key} should grow in large mode`).toBeGreaterThan(standardSizes[key]);
    }
  });

  test("reclaims both desktop side columns and leaves icon buttons available", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    const reading = page.locator("#guideReadingSettings");
    const readingToggle = reading.getByLabel("Reading settings", { exact: true });
    const contentsToggle = page.getByRole("button", { name: "Contents", exact: true });
    const article = page.locator(".guide-content");
    await expect(reading).toHaveAttribute("open", "");
    const leftWithPanels = (await article.boundingBox()).x;
    await readingToggle.click();
    await expect(reading).not.toHaveAttribute("open", "");
    await expect(reading.locator(".guide-reading-title")).toBeHidden();
    await expect.poll(async () => (await article.boundingBox()).x).toBeGreaterThan(leftWithPanels);
    await contentsToggle.click();
    await expect(contentsToggle).toHaveAttribute("aria-expanded", "false");
    await expect(page.locator("#guideNav")).toBeHidden();
    await expect.poll(async () => {
      const { x, width } = await article.boundingBox();
      return x + width / 2;
    }).toBeCloseTo(716, -1);
    await contentsToggle.click();
    await expect(page.locator("#guideNav")).toBeVisible();
    await readingToggle.click();
    await expect(reading.getByRole("radio", { name: "Large" })).toBeVisible();
  });

  test("exports and restores Guide preferences and resets them from Settings", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    const reading = page.locator("#guideReadingSettings");
    await reading.getByRole("radio", { name: "Large" }).check();
    await reading.getByRole("radio", { name: "Wide" }).check();
    const article = page.locator("#guide-start .guide-doc");
    await expect(article).toHaveCSS("font-size", "18px");

    await page.locator(".settings-trigger-btn").click();
    const modal = page.locator("#settingsModal");
    await modal.locator('[data-settings-section="data"]').click();
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      modal.getByRole("button", { name: "Export JSON" }).click(),
    ]);
    const buffer = await readFile(await download.path());
    expect(JSON.parse(buffer.toString()).data.settings).toEqual(expect.arrayContaining([
      { key: "guide_text_size", value: "large" },
      { key: "guide_article_width", value: "wide" },
    ]));

    await modal.getByRole("button", { name: "Reset settings" }).click();
    await expect(article).toHaveCSS("font-size", "16px");
    await expect(article).toHaveCSS("width", "656px");
    await modal.locator("#settingsImportFileInput").setInputFiles({
      name: "unisearch-backup.json",
      mimeType: "application/json",
      buffer,
    });
    await modal.getByRole("button", { name: "Replace data" }).click();
    await expect(article).toHaveCSS("font-size", "18px");
    await expect(article).toHaveCSS("width", "784px");
  });

  test("highlights all three Getting started steps in a short desktop article", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.setViewportSize({ width: 1440, height: 900 });
    await expect(page.locator("#siteInitialLoader")).toBeHidden();
    const contents = page.locator("#guideNav");
    const range = await page.evaluate(() => document.documentElement.scrollHeight - window.innerHeight);
    const step = Math.ceil(range / 3);
    await page.mouse.move(700, 400);
    for (const [delta, id] of [
      [step, "guide-start-profile"],
      [step, "guide-start-filters"],
      [step, "guide-start-compare"],
      [-step, "guide-start-filters"],
    ]) {
      await page.mouse.wheel(0, delta);
      await expect(contents.locator('[aria-current="location"]')).toHaveAttribute("href", new RegExp(`#${id}$`));
    }
  });

  test("opens topics from a list on mobile and switches them from the contents sheet", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });

    const nav = page.locator("#guideNav");
    const sheet = page.locator("#guideNavSheet");
    const contents = page.locator("#guideMobileNavToggle");
    await expect(nav).toBeVisible();
    await expect(page.locator(".guide-content")).toBeHidden();
    await expect(page.locator("#guideSectionBar")).toBeHidden();
    await expect(page.locator('[data-guide-group="unifit"] .guide-nav-title')).toHaveText("Discovery & comparison");

    await page.locator('.guide-nav a[href$="#guide-tags"]').click();
    await expect(page).toHaveURL(/#guide-tags$/);
    await expect(page.locator("#guide-tags.is-active")).toBeVisible();
    await expect(page.locator("#guide-tags h2")).toBeFocused();
    await expect(nav).toBeHidden();
    await expect(page.locator("#guideSectionBarTitle")).toHaveText("Catalog labels");
    await expect(page.locator("#guideSectionBarGroup")).toHaveText("Discovery & comparison");
    await expect(contents).toHaveAttribute("aria-label", "Contents: Catalog labels");

    await contents.click();
    await expect(sheet).toBeVisible();
    await expect(contents).toHaveAttribute("aria-expanded", "true");
    await expect(sheet.locator('a[aria-current="page"]')).toHaveAttribute("href", /#guide-tags$/);
    await sheet.locator('a[href$="#guide-glossary"]').click();
    await expect(sheet).toBeHidden();
    await expect(contents).toHaveAttribute("aria-expanded", "false");
    await expect(page.locator("#guide-glossary.is-active")).toBeVisible();
    await expect(page.locator("#guide-glossary h2")).toBeFocused();

    await page.locator("#guideHubLink").click();
    await expect(page).toHaveURL(/\/guide(\.html)?$/);
    await expect(nav).toBeVisible();
    await expect(page.locator(".guide-content")).toBeHidden();

    await page.locator('.guide-nav a[href$="#guide-comparison"]').click();
    await expect(page.locator("#guide-comparison.is-active")).toBeVisible();
    await page.goBack();
    await expect(nav).toBeVisible();
    await expect(page.locator("#guide-comparison")).toBeHidden();
  });

  test("returns to the topic list on mobile after following a link inside an article", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.locator('.guide-nav a[href$="#guide-tags"]').click();
    await page.locator("#guide-tags").getByRole("link", { name: "UniFit", exact: true }).first().click();
    await expect(page.locator("#guide-unifit.is-active")).toBeVisible();

    await page.locator("#guideHubLink").click();
    await expect(page).toHaveURL(/\/guide(\.html)?$/);
    await expect(page.locator("#guideNav")).toBeVisible();
    await expect(page.locator(".guide-content")).toBeHidden();
  });

  test("closes the contents sheet with Escape on mobile", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/guide.html#guide-ml");
    await page.waitForSelector("#guidePage");
    const contents = page.locator("#guideMobileNavToggle");
    await contents.click();
    await expect(page.locator("#guideNavSheet")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.locator("#guideNavSheet")).toBeHidden();
    await expect(contents).toHaveAttribute("aria-expanded", "false");
    await expect(contents).toBeFocused();
    await expect(page.locator("#guide-ml.is-active")).toBeVisible();
  });

  test("moves between neighbouring articles with previous and next buttons", async ({ page }) => {
    const navigation = page.locator("#guideSectionNavigation");
    const previous = navigation.locator(".guide-section-navigation__button--previous");
    const next = navigation.locator(".guide-section-navigation__button--next");

    await expect(navigation).toBeVisible();
    await expect(previous).toBeHidden();
    await expect(next).toBeVisible();
    await expect(next).toContainText("Next section");
    await expect(next).toContainText("UniFit");

    await next.click();
    await expect(page.locator("#guide-unifit.is-active")).toBeVisible();
    await expect(previous).toBeVisible();
    await expect(previous).toContainText("Previous section");
    await expect(previous).toContainText("Getting started");

    await previous.click();
    await expect(page.locator("#guide-start.is-active")).toBeVisible();

    await page.locator('.guide-nav a[href$="#guide-glossary"]').click();
    await expect(previous).toBeVisible();
    await expect(next).toBeHidden();
  });

  test("supports deep links to guide sections", async ({ page }) => {
    await page.goto("/guide.html#guide-comparison");
    await page.waitForSelector("#guidePage");
    await expect(page.locator("#guide-comparison.is-active")).toBeVisible();
    await expect(page.locator("#guide-start")).toBeHidden();
  });

  test("Back returns to the catalog after opening the Guide from the app", async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem("unisearch_universities_tour_seen_v1", "1"));
    await page.goto("/index.html");
    await expect(page.locator("#universitiesList .uni-card:not(.is-skeleton)").first()).toBeVisible();
    await page.locator(".footer-product-links a[data-route='guide']").click();
    await expect(page.locator("#guidePage")).toBeVisible();
    await page.locator(".guide-back").click();
    await expect(page.locator("body")).toHaveAttribute("data-page", "universities");
  });

  test("Back falls back to the catalog when the Guide is opened directly", async ({ page }) => {
    await page.goto("/guide.html");
    await page.waitForSelector("#guidePage");
    await page.locator(".guide-back").click();
    await expect(page.locator("body")).toHaveAttribute("data-page", "universities");
    await expect(page).toHaveURL(/\/index\.html$/);
  });

  test("keeps the active article in sync with browser history, external updates, and resizing", async ({ page }) => {
    await page.goto("/guide.html");
    await page.waitForSelector("#guidePage");
    await page.evaluate(() => { window.location.hash = "#guide-glossary"; });
    await expect(page.locator("#guide-glossary.is-active")).toBeVisible();
    await page.evaluate(() => { window.location.hash = "#not-a-guide-section"; });
    await expect(page.locator("#guide-glossary.is-active")).toBeVisible();
    await page.evaluate(() => { window.location.hash = ""; });
    await expect(page.locator("#guide-start.is-active")).toBeVisible();

    await page.setViewportSize({ width: 390, height: 844 });
    await page.locator('.guide-nav a[href$="#guide-tags"]').click();
    const contents = page.locator("#guideMobileNavToggle");
    await contents.click();
    await expect(contents).toHaveAttribute("aria-expanded", "true");
    await page.setViewportSize({ width: 1280, height: 844 });
    await expect(contents).toHaveAttribute("aria-expanded", "false");
    await expect(page.locator(".guide-sidebar #guideNav")).toBeVisible();
    await expect(page.locator("#guide-tags.is-active")).toBeVisible();
    await page.evaluate(() => window.dispatchEvent(new Event("examConfigLoaded")));
    await expect(page.locator("#guideAcademicExams")).not.toBeEmpty();
  });

  test("collapses and auto-expands contents groups and subsections, marks visited sections, and supports Top, anchor copy, and See also", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/guide.html?lang=eng");
    await page.waitForSelector("#guide-start.is-active");

    const examsGroup = page.locator('[data-guide-group="exams"]');
    const examsToggle = examsGroup.locator(".guide-nav-group__toggle");
    const examsCollapse = examsGroup.locator(":scope > .guide-nav-collapse");
    await expect(examsToggle).toHaveAttribute("aria-expanded", "true");
    await expect(examsCollapse).toHaveAttribute("data-open", "true");

    // Manually collapse the Exams group.
    await examsToggle.click();
    await expect(examsToggle).toHaveAttribute("aria-expanded", "false");
    await expect(examsCollapse).toHaveAttribute("data-open", "false");

    // Navigating via an in-article link into the closed group auto-opens it.
    await page.locator('#guide-start a[href$="#guide-academic-exams"]').click();
    await expect(page.locator("#guide-academic-exams.is-active")).toBeVisible();
    await expect(examsToggle).toHaveAttribute("aria-expanded", "true");
    await expect(examsCollapse).toHaveAttribute("data-open", "true");

    // Even when active, the user can still close the group manually.
    await examsToggle.click();
    await expect(examsToggle).toHaveAttribute("aria-expanded", "false");

    // Visited sections are marked and desktop browser Back steps to the previous article.
    const startNavLink = page.locator('#guideNav a[href$="#guide-start"]');
    await expect(startNavLink).toHaveAttribute("data-visited", "true");
    await page.goBack();
    await expect(page.locator("#guide-start.is-active")).toBeVisible();

    // Active article subsections are open by default, can be manually toggled, and auto-open on navigation.
    const startItemToggle = page.locator('#guideNav .guide-nav-item:has(a[href$="#guide-start"]) .guide-nav-item__toggle');
    await expect(startItemToggle).toHaveAttribute("aria-expanded", "true");
    await startItemToggle.click();
    await expect(startItemToggle).toHaveAttribute("aria-expanded", "false");

    // See also navigates to related articles and opens their subsections.
    const seeAlso = page.locator("#guide-start .guide-see-also");
    await expect(seeAlso).toBeVisible();
    await seeAlso.getByRole("link", { name: "UniFit", exact: true }).click();
    await expect(page.locator("#guide-unifit.is-active")).toBeVisible();
    const uniFitToggle = page.locator('#guideNav .guide-nav-item:has(a[href$="#guide-unifit"]) .guide-nav-item__toggle');
    await expect(uniFitToggle).toHaveAttribute("aria-expanded", "true");

    // Heading anchor copy button exists with accessible label and Top link scrolls back to 0.
    const copyBtn = page.locator("#guide-unifit .guide-anchor-copy__btn").first();
    await expect(copyBtn).toHaveAttribute("aria-label", /Copy link to/);
    await page.evaluate(() => window.scrollTo(0, 300));
    await page.locator("#guideNav a[data-guide-top]").click();
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
  });

  test("opens mobile reading settings as a floating panel below the section bar while scrolled and closes on Escape", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/guide.html?lang=eng#guide-unifit");
    await page.waitForSelector("#guide-unifit.is-active");
    await page.evaluate(() => window.scrollTo(0, 400));

    const toggle = page.locator("#guideMobileReadingToggle");
    const panel = page.locator("#guideReadingSettings");
    const bar = page.locator("#guideSectionBar");

    await toggle.click();
    await expect(panel).toBeVisible();
    await expect(panel).toHaveCSS("position", "fixed");

    const [barBox, panelBox] = await Promise.all([bar.boundingBox(), panel.boundingBox()]);
    expect(barBox && panelBox).toBeTruthy();
    expect(panelBox.y).toBeGreaterThanOrEqual(barBox.y + barBox.height);
    expect(panelBox.y).toBeLessThan(844);

    await page.keyboard.press("Escape");
    await expect(panel).toBeHidden();
    await expect(toggle).toBeFocused();
  });
});

test.describe("Guide article links", () => {
  for (const { language, width, budgetHeading } of [
    { language: "eng", width: 1519, budgetHeading: "Annual budget" },
    { language: "rus", width: 390, budgetHeading: "Годовой бюджет" },
    { language: "kaz", width: 1519, budgetHeading: "Жылдық бюджет" },
  ]) {
    test(`opens a linked Guide article and returns to the source in ${language}`, async ({ page }) => {
      await page.setViewportSize({ width, height: 844 });
      await page.addInitScript((lang) => localStorage.setItem("unisearch_ui_language_v1", lang), language);
      await page.goto("/guide.html#guide-tags");
      const badges = page.locator("#guide-tags");
      const uniFitLink = badges.getByRole("link", { name: "UniFit", exact: true }).first();
      await expect(uniFitLink).toBeVisible();
      await uniFitLink.press("Enter");

      const uniFit = page.locator("#guide-unifit");
      await expect(page).toHaveURL(/#guide-unifit$/);
      await expect(uniFit.getByRole("heading", { level: 2 })).toBeFocused();
      await expect(uniFit.getByRole("heading", { name: budgetHeading })).toBeVisible();
      await expect(page.locator('#guideNav a[aria-current="page"]')).toHaveAttribute("href", /#guide-unifit$/);
      await expect(uniFit.locator(".guide-doc > details:last-child")).toBeVisible();
      await expect(uniFit.locator("details[open]")).toHaveCount(0);

      await page.goBack();
      await expect(page).toHaveURL(/#guide-tags$/);
      await expect(badges).toBeVisible();
      await expect(uniFit).toBeHidden();
    });
  }
});

test.describe("Guide subsections and link previews", () => {
  test("opens a subsection from a deep link and from a link inside an article", async ({ page }) => {
    await page.goto("/guide.html#guide-unifit-budget");
    await page.waitForSelector("#guidePage");
    await expect(page.locator("#guide-unifit.is-active")).toBeVisible();
    await expect(page.locator("#guide-unifit-budget")).toBeInViewport();
    await expect(page.locator('#guideNav a[aria-current="page"]')).toHaveAttribute("href", /#guide-unifit$/);

    await page.goto("/guide.html#guide-tags");
    await page.locator('#guide-tags a[href$="#guide-unifit-missing-results"]').click();
    await expect(page).toHaveURL(/#guide-unifit-missing-results$/);
    await expect(page.locator("#guide-unifit-missing-results")).toBeFocused();
    await expect(page.locator("#guide-unifit-missing-results")).toBeInViewport();
    await page.goBack();
    await expect(page).toHaveURL(/#guide-tags$/);
    await expect(page.locator("#guide-tags.is-active")).toBeVisible();
  });

  test("previews the linked article on hover and keyboard focus", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/guide.html#guide-tags");
    await page.waitForSelector("#guidePage");
    const link = page.locator('#guide-tags a[href$="#guide-unifit-budget"]');
    const preview = page.locator("#guidePreview-guide-unifit-budget");
    await expect(link).toHaveAttribute("aria-describedby", "guidePreview-guide-unifit-budget");
    await expect(preview).toBeHidden();

    await link.hover();
    await expect(preview).toBeVisible();
    await expect(preview.locator(".guide-link-preview__title")).toHaveText("Annual budget");
    await expect(preview.locator(".guide-link-preview__eyebrow")).toContainText("UniFit");
    await expect(preview.locator(".guide-link-preview__text")).not.toBeEmpty();
    await page.mouse.move(5, 5);
    await expect(preview).toBeHidden();

    await link.focus();
    await page.keyboard.press("Shift+Tab");
    await page.keyboard.press("Tab");
    await expect(preview).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(preview).toBeHidden();
  });
});

for (const layout of [
  { name: "desktop", viewport: { width: 1440, height: 900 }, hasTouch: false },
  { name: "phone", viewport: { width: 320, height: 640 }, hasTouch: true },
]) {
  test.describe(`profile guide links on ${layout.name}`, () => {
    test.use({ viewport: layout.viewport, hasTouch: layout.hasTouch });

    for (const [tab, article, label] of [
      ["preferences", "guide-unifit-budget", "How UniFit uses your budget"],
      ["scores", "guide-academic-exams", "Which grades and exams are supported"],
      ["languages", "guide-language-exams", "Which language exams are supported"],
    ]) {
      test(`opens ${article} from its section heading`, async ({ page }) => {
        await page.goto("/profile.html?lang=eng");
        await openProfileTab(page, tab);
        const header = page.locator(`[data-profile-section="${tab}"] > header`);
        const link = header.getByRole("link", { name: label });
        const tooltip = header.locator(".ui-tooltip-bubble");
        await expect(link.locator('[data-heroicon="question-mark-circle"] svg')).toBeVisible();
        await expect(link).not.toHaveAttribute("title");
        await expect(link).toBeInViewport();
        if (layout.hasTouch) {
          await link.tap();
        } else {
          const heading = header.getByRole("heading");
          await expect(heading).toBeFocused();
          await link.hover();
          await expect(tooltip).toBeVisible();
          await expect(tooltip).toHaveText(label);
          await heading.hover();
          await expect(tooltip).toBeHidden();
          await page.keyboard.press("Tab");
          await expect(link).toBeFocused();
          await expect(tooltip).toBeVisible();
          await page.keyboard.press("Escape");
          await expect(tooltip).toBeHidden();
          await expect(link).toBeFocused();
          await page.keyboard.press("Enter");
        }
        await expect(page).toHaveURL(new RegExp(`#${article}$`));
        await expect(page.locator(`#${article}`)).toBeInViewport();
      });
    }
  });
}
