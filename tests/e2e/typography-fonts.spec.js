const { test, expect } = require("./helpers/coverage-test.cjs");

const KAZAKH_LETTERS = "Ә Ғ Қ Ң Ө Ұ Ү Һ І ә ғ қ ң ө ұ ү һ і";

const LANGUAGES = [
  { code: "eng", htmlLang: "en" },
  { code: "rus", htmlLang: "ru" },
  { code: "kaz", htmlLang: "kk" },
];

async function expectPageReady(page, pageName, htmlLang) {
  await expect(page.locator("body")).toHaveAttribute("data-page", pageName);
  await expect(page.locator("#siteInitialLoader")).toBeHidden();
  await expect(page.locator("body")).not.toHaveClass(/initial-loading/);
  await expect(page.locator("html")).toHaveAttribute("lang", htmlLang);
  await page.evaluate(() => document.fonts.ready);
}

async function expectNoHorizontalOverflow(page) {
  const fits = await page.evaluate(
    () => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1,
  );
  expect(fits).toBe(true);
}

async function readFontState(page, selector) {
  return page.evaluate((sel) => {
    const el = document.querySelector(sel);
    if (!el) return null;
    const style = getComputedStyle(el);
    const loadedFamilies = Array.from(document.fonts)
      .filter((face) => face.status === "loaded")
      .map((face) => face.family.replace(/^["']|["']$/g, ""));
    return {
      text: el.textContent?.trim() || "",
      fontFamily: style.fontFamily,
      textWrap: style.textWrap,
      fontVariantNumeric: style.fontVariantNumeric,
      loadedFamilies: Array.from(new Set(loadedFamilies)),
    };
  }, selector);
}

test.describe("Unified Inter typography and tabular figures", () => {
  for (const { code, htmlLang } of LANGUAGES) {
    test(`keeps unified Inter headings and tabular figures without overflow (${code})`, async ({ page }) => {
      await page.setViewportSize({ width: 1280, height: 900 });
      await page.addInitScript((lang) => {
        localStorage.setItem("unisearch_ui_language_v1", lang);
        localStorage.setItem("unisearch_universities_tour_seen_v1", "1");
      }, code);

      await page.goto("/university.html?id=nazarbayev-university-kaz-astana");
      await expectPageReady(page, "university", htmlLang);
      await expect(page.locator("#detailName")).toBeVisible();

      const uniTitle = await readFontState(page, "#detailName");
      expect(uniTitle.fontFamily).toMatch(/Inter/i);
      expect(uniTitle.textWrap).toBe("balance");
      expect(uniTitle.loadedFamilies).toContain("Inter");
      await expectNoHorizontalOverflow(page);

      await page.goto("/guide.html");
      await expectPageReady(page, "guide", htmlLang);
      const guideH1 = await readFontState(page, ".guide-hero h1");
      expect(guideH1.fontFamily).toMatch(/Inter/i);
      expect(guideH1.textWrap).toBe("balance");
      await expectNoHorizontalOverflow(page);

      await page.goto("/about.html");
      await expectPageReady(page, "about", htmlLang);
      const aboutH1 = await readFontState(page, ".about-header h1");
      expect(aboutH1.fontFamily).toMatch(/Inter/i);
      expect(aboutH1.textWrap).toBe("balance");
      await expectNoHorizontalOverflow(page);

      await page.goto("/index.html");
      await expectPageReady(page, "universities", htmlLang);
      await page.waitForSelector("#universitiesList .uni-card:not(.is-skeleton)");

      const foundCount = await readFontState(page, ".u-found-count");
      expect(foundCount.fontFamily).toMatch(/Inter/i);
      expect(foundCount.fontVariantNumeric).toContain("tabular-nums");

      const priceVal = await readFontState(page, "#universitiesList .uni-card:not(.is-skeleton) .uni-price-val");
      expect(priceVal.fontVariantNumeric).toContain("tabular-nums");
      await expectNoHorizontalOverflow(page);
    });
  }

  test("loads Inter cyrillic and cyrillic-ext subsets for all 9 Kazakh letters", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.addInitScript(() => {
      localStorage.setItem("unisearch_ui_language_v1", "kaz");
      localStorage.setItem("unisearch_universities_tour_seen_v1", "1");
    });

    await page.goto("/about.html");
    await expectPageReady(page, "about", "kk");

    const kazakhCheck = await page.evaluate(async (sample) => {
      await document.fonts.load('600 28px "Inter"', sample);
      await document.fonts.ready;

      const loadedInterRanges = Array.from(document.fonts)
        .filter((f) => f.family.replace(/^["']|["']$/g, "") === "Inter" && f.status === "loaded")
        .map((f) => f.unicodeRange);
      const loadedFontResources = performance
        .getEntriesByType("resource")
        .map((entry) => entry.name)
        .filter((name) => name.includes("inter-"));

      return { loadedInterRanges, loadedFontResources };
    }, KAZAKH_LETTERS);

    expect(kazakhCheck.loadedInterRanges.some((r) => /U\+0?400-0?45F/i.test(r))).toBe(true);
    expect(kazakhCheck.loadedInterRanges.some((r) => /U\+0?460-0?52F/i.test(r))).toBe(true);
    expect(kazakhCheck.loadedFontResources.some((u) => u.includes("inter-cyrillic-wght-normal.woff2"))).toBe(true);
    expect(kazakhCheck.loadedFontResources.some((u) => u.includes("inter-cyrillic-ext-wght-normal.woff2"))).toBe(true);
  });

  test("keeps centered budget inputs symmetric, trims compact primitives cleanly, and renders SVG disclosure/navigation icons", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.addInitScript(() => {
      localStorage.setItem("unisearch_ui_language_v1", "rus");
      localStorage.setItem("unisearch_universities_tour_seen_v1", "1");
    });

    await page.goto("/index.html");
    await expectPageReady(page, "universities", "ru");
    await page.waitForSelector("#universitiesList .uni-card:not(.is-skeleton)");

    const catalogAlignment = await page.evaluate(() => {
      const supportsTrim = CSS.supports("text-box: trim-both cap alphabetic") && CSS.supports("align-content: center");
      const maxInput = document.querySelector("#maxCostInput");
      const maxCs = maxInput ? getComputedStyle(maxInput) : null;
      const prefsChevron = document.querySelector(".u-unifit-prefs__summary .u-unifit-prefs__chevron svg.ui-icon");
      const prefsAfter = getComputedStyle(document.querySelector(".u-unifit-prefs__summary"), "::after").content;
      const badge = document.querySelector(".ui-badge:not([hidden]):not(:has(> *))");
      const badgeCs = badge ? getComputedStyle(badge) : null;
      return {
        supportsTrim,
        maxPadLeft: maxCs ? parseFloat(maxCs.paddingLeft) : -1,
        maxPadRight: maxCs ? parseFloat(maxCs.paddingRight) : -1,
        maxTextBoxTrim: maxCs ? maxCs.getPropertyValue("text-box-trim").trim() : "",
        hasPrefsSvg: Boolean(prefsChevron),
        prefsAfter,
        badgeDisplay: badgeCs?.display || "",
        badgeTextBoxTrim: badgeCs ? badgeCs.getPropertyValue("text-box-trim").trim() : "",
      };
    });

    expect(catalogAlignment.maxPadLeft).toBe(catalogAlignment.maxPadRight);
    expect(catalogAlignment.hasPrefsSvg).toBe(true);
    expect(catalogAlignment.prefsAfter).toBe("none");
    if (catalogAlignment.supportsTrim) {
      expect(catalogAlignment.maxTextBoxTrim).toBe("trim-both");
      if (catalogAlignment.badgeDisplay) {
        expect(["block", "inline-block"]).toContain(catalogAlignment.badgeDisplay);
        expect(catalogAlignment.badgeTextBoxTrim).toBe("trim-both");
      }
    }

    // Verify map zoom buttons render Heroicon SVGs instead of raw + / - glyphs.
    const viewMapBtn = page.locator("#viewMapBtn");
    await expect(viewMapBtn).toBeEnabled();
    await viewMapBtn.click();
    await expect(page.locator("#mapContainer .leaflet-control-zoom-in svg.ui-icon")).toBeVisible();
    await expect(page.locator("#mapContainer .leaflet-control-zoom-out svg.ui-icon")).toBeVisible();

    // Verify university counters and guide navigation/disclosure icons.
    await page.goto("/university.html?id=mit-usa-cambridge");
    await expectPageReady(page, "university", "ru");
    const counterInfo = await page.evaluate(() => {
      const supportsTrim = CSS.supports("text-box: trim-both cap alphabetic") && CSS.supports("align-content: center");
      const counter = document.querySelector(".ui-counter:not([hidden])");
      const cs = counter ? getComputedStyle(counter) : null;
      return {
        supportsTrim,
        found: Boolean(counter),
        display: cs?.display || "",
        alignContent: cs?.alignContent || "",
        textBoxTrim: cs ? cs.getPropertyValue("text-box-trim").trim() : "",
      };
    });
    if (counterInfo.found && counterInfo.supportsTrim) {
      expect(["block", "inline-block"]).toContain(counterInfo.display);
      expect(counterInfo.alignContent).toBe("center");
      expect(counterInfo.textBoxTrim).toBe("trim-both");
    }

    await page.goto("/404.html");
    const homeLink = page.locator(".error-btn");
    await expect(homeLink).toBeVisible();
    if (await page.evaluate(() => CSS.supports("text-box: trim-both cap alphabetic") && CSS.supports("align-content: center"))) {
      await expect(homeLink).toHaveCSS("display", /^(block|inline-block)$/);
      await expect(homeLink).toHaveCSS("text-box-trim", "trim-both");
    }

    await page.goto("/guide.html");
    await expectPageReady(page, "guide", "ru");
    const guideIcons = await page.evaluate(() => ({
      backSvg: Boolean(document.querySelector(".guide-back svg.ui-icon")),
      backBefore: getComputedStyle(document.querySelector(".guide-back"), "::before").content,
      nextSvg: Boolean(document.querySelector(".guide-section-navigation__button--next svg.ui-icon")),
      nextAfter: getComputedStyle(document.querySelector(".guide-section-navigation__button--next"), "::after").content,
      formulaSvg: Boolean(document.querySelector(".guide-formula-summary svg.ui-icon")),
      formulaAfter: getComputedStyle(document.querySelector(".guide-formula-summary"), "::after").content,
    }));
    expect(guideIcons).toEqual({
      backSvg: true,
      backBefore: "none",
      nextSvg: true,
      nextAfter: "none",
      formulaSvg: true,
      formulaAfter: "none",
    });
  });
});
