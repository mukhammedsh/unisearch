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
});
