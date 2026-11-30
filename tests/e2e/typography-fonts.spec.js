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
      fontWeight: Number(style.fontWeight),
      textWrap: style.textWrap,
      fontVariantNumeric: style.fontVariantNumeric,
      loadedFamilies: Array.from(new Set(loadedFamilies)),
    };
  }, selector);
}

test.describe("Academic typography pairing (Source Serif 4 + Inter)", () => {
  for (const { code, htmlLang } of LANGUAGES) {
    test(`loads Source Serif 4 for display headings and keeps Inter on controls (${code})`, async ({ page }) => {
      await page.setViewportSize({ width: 1280, height: 900 });
      await page.addInitScript((lang) => {
        localStorage.setItem("unisearch_ui_language_v1", lang);
        localStorage.setItem("unisearch_universities_tour_seen_v1", "1");
      }, code);

      // 1. University detail page: H1 uses Source Serif 4; tabs/buttons stay Inter
      await page.goto("/university.html?id=nazarbayev-university-kaz-astana");
      await expectPageReady(page, "university", htmlLang);
      await expect(page.locator("#detailName")).toBeVisible();
      await expect(page.locator("#detailName")).not.toHaveText("");

      const uniTitle = await readFontState(page, "#detailName");
      expect(uniTitle.fontFamily).toMatch(/Source Serif 4/i);
      expect(uniTitle.fontWeight).toBeGreaterThanOrEqual(500);
      expect(uniTitle.fontWeight).toBeLessThanOrEqual(600);
      expect(uniTitle.textWrap).toBe("balance");
      expect(uniTitle.loadedFamilies).toContain("Source Serif 4");

      const uniTab = await readFontState(page, ".d-tab-btn");
      expect(uniTab.fontFamily).toMatch(/Inter/i);
      expect(uniTab.fontFamily).not.toMatch(/Source Serif 4/i);
      await expectNoHorizontalOverflow(page);

      // 2. Guide page: H1 and active section H2 use Source Serif 4; sidebar nav stays Inter
      await page.goto("/guide.html");
      await expectPageReady(page, "guide", htmlLang);
      await expect(page.locator(".guide-hero h1")).toBeVisible();

      const guideH1 = await readFontState(page, ".guide-hero h1");
      expect(guideH1.fontFamily).toMatch(/Source Serif 4/i);
      expect(guideH1.fontWeight).toBeGreaterThanOrEqual(500);
      expect(guideH1.fontWeight).toBeLessThanOrEqual(600);
      expect(guideH1.textWrap).toBe("balance");
      expect(guideH1.loadedFamilies).toContain("Source Serif 4");

      const guideH2 = await readFontState(page, ".guide-section.is-active h2");
      expect(guideH2.fontFamily).toMatch(/Source Serif 4/i);
      expect(guideH2.textWrap).toBe("balance");

      const guideNavTitle = await readFontState(page, ".guide-nav-title");
      expect(guideNavTitle.fontFamily).toMatch(/Inter/i);
      expect(guideNavTitle.fontFamily).not.toMatch(/Source Serif 4/i);
      await expectNoHorizontalOverflow(page);

      // 3. About page: H1 and section H2 use Source Serif 4; body/role headings stay Inter
      await page.goto("/about.html");
      await expectPageReady(page, "about", htmlLang);
      await expect(page.locator(".about-header h1")).toBeVisible();

      const aboutH1 = await readFontState(page, ".about-header h1");
      expect(aboutH1.fontFamily).toMatch(/Source Serif 4/i);
      expect(aboutH1.fontWeight).toBeGreaterThanOrEqual(500);
      expect(aboutH1.fontWeight).toBeLessThanOrEqual(600);
      expect(aboutH1.textWrap).toBe("balance");
      expect(aboutH1.loadedFamilies).toContain("Source Serif 4");

      const aboutH2 = await readFontState(page, "#about-team-title");
      expect(aboutH2.fontFamily).toMatch(/Source Serif 4/i);
      await expectNoHorizontalOverflow(page);

      // 4. Catalog (index.html): working UI, cards, filters, and tabular numbers use Inter
      await page.goto("/index.html");
      await expectPageReady(page, "universities", htmlLang);
      await page.waitForSelector("#universitiesList .uni-card:not(.is-skeleton)");

      const cardTitle = await readFontState(page, "#universitiesList .uni-card:not(.is-skeleton) .uni-title");
      expect(cardTitle.fontFamily).toMatch(/Inter/i);
      expect(cardTitle.fontFamily).not.toMatch(/Source Serif 4/i);

      const foundCount = await readFontState(page, ".u-found-count");
      expect(foundCount.fontFamily).toMatch(/Inter/i);
      expect(foundCount.fontVariantNumeric).toContain("tabular-nums");

      const priceVal = await readFontState(page, "#universitiesList .uni-card:not(.is-skeleton) .uni-price-val");
      expect(priceVal.fontVariantNumeric).toContain("tabular-nums");
      await expectNoHorizontalOverflow(page);
    });
  }

  test("renders all 9 Kazakh letters in Source Serif 4 without falling back to Georgia or Times", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.addInitScript(() => {
      localStorage.setItem("unisearch_ui_language_v1", "kaz");
      localStorage.setItem("unisearch_universities_tour_seen_v1", "1");
    });

    await page.goto("/about.html");
    await expectPageReady(page, "about", "kk");

    const kazakhCheck = await page.evaluate(async (sample) => {
      await Promise.all([
        document.fonts.load('500 48px "Source Serif 4"', sample),
        document.fonts.load('600 48px "Source Serif 4"', sample),
      ]);
      await document.fonts.ready;

      const loadedSerifRanges = Array.from(document.fonts)
        .filter((f) => f.family.replace(/^["']|["']$/g, "") === "Source Serif 4" && f.status === "loaded")
        .map((f) => f.unicodeRange);
      const loadedFontResources = performance
        .getEntriesByType("resource")
        .map((entry) => entry.name)
        .filter((name) => name.includes("source-serif-4"));

      const renderTextSignature = (font) => {
        const canvas = document.createElement("canvas");
        canvas.width = 900;
        canvas.height = 96;
        const ctx = canvas.getContext("2d");
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.fillStyle = "#000000";
        ctx.font = font;
        ctx.textBaseline = "middle";
        ctx.fillText(sample, 12, 48);
        return {
          width: ctx.measureText(sample).width,
          dataUrl: canvas.toDataURL(),
        };
      };

      const serifRender = renderTextSignature('600 44px "Source Serif 4", Georgia, "Times New Roman", serif');
      const georgiaRender = renderTextSignature('600 44px Georgia, "Times New Roman", serif');
      const timesRender = renderTextSignature('600 44px "Times New Roman", serif');

      // Check each individual Kazakh letter (upper & lower) differs from Georgia/Times fallback
      const perCharDiffers = [];
      for (const ch of sample.replace(/\s+/g, "")) {
        const single = (font) => {
          const c = document.createElement("canvas");
          c.width = 80;
          c.height = 80;
          const x = c.getContext("2d");
          x.fillStyle = "#fff";
          x.fillRect(0, 0, 80, 80);
          x.fillStyle = "#000";
          x.font = font;
          x.textBaseline = "middle";
          x.fillText(ch, 10, 40);
          return c.toDataURL();
        };
        const ss4 = single('600 44px "Source Serif 4", Georgia, serif');
        const geo = single("600 44px Georgia, serif");
        const tnr = single('600 44px "Times New Roman", serif');
        perCharDiffers.push({ ch, differsFromGeorgia: ss4 !== geo, differsFromTimes: ss4 !== tnr });
      }

      return {
        loadedSerifRanges,
        loadedFontResources,
        loadedCount: loadedSerifRanges.length,
        differsFromGeorgia: serifRender.dataUrl !== georgiaRender.dataUrl,
        differsFromTimes: serifRender.dataUrl !== timesRender.dataUrl,
        perCharDiffers,
      };
    }, KAZAKH_LETTERS);

    // Must load both cyrillic and cyrillic-ext subsets of Source Serif 4
    expect(kazakhCheck.loadedCount).toBeGreaterThanOrEqual(2);
    expect(kazakhCheck.loadedSerifRanges.some((r) => /U\+0?400-0?45F/i.test(r))).toBe(true);
    expect(kazakhCheck.loadedSerifRanges.some((r) => /U\+0?460-0?52F/i.test(r))).toBe(true);
    expect(kazakhCheck.loadedFontResources.some((u) => u.includes("source-serif-4-cyrillic-wght-normal.woff2"))).toBe(true);
    expect(kazakhCheck.loadedFontResources.some((u) => u.includes("source-serif-4-cyrillic-ext-wght-normal.woff2"))).toBe(true);
    expect(kazakhCheck.differsFromGeorgia).toBe(true);
    expect(kazakhCheck.differsFromTimes).toBe(true);
    for (const item of kazakhCheck.perCharDiffers) {
      expect(item.differsFromGeorgia, `Glyph "${item.ch}" should not fall back to Georgia`).toBe(true);
      expect(item.differsFromTimes, `Glyph "${item.ch}" should not fall back to Times New Roman`).toBe(true);
    }
  });
});
