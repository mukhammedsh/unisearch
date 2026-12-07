const { test, expect } = require("./helpers/coverage-test.cjs");
const { markTourAsSeen } = require("./helpers/personas");
const { openProfileTab, selectors } = require("./helpers/selectors");
const { "common.javascript_required": englishNotice } = require("../../frontend/Localization/eng/common.json");
const { "common.javascript_required": kazakhNotice } = require("../../frontend/Localization/kaz/common.json");
const { "common.javascript_required": russianNotice } = require("../../frontend/Localization/rus/common.json");

test.describe("with JavaScript disabled", () => {
  test.use({ javaScriptEnabled: false });

  test("interactive pages replace the workspace with a readable warning", async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 800 });
    for (const url of ["/", "/compare.html", "/profile.html", "/university.html?id=mit-usa-cambridge"]) {
      await page.goto(url);

      const notice = page.getByRole("main");
      await expect(notice.locator("p[lang=en]")).toHaveText(englishNotice);
      await expect(notice.locator("p[lang=ru]")).toHaveText(russianNotice);
      await expect(notice.locator("p[lang=kk]")).toHaveText(kazakhNotice);
      await expect(notice).toBeInViewport();
      await expect(page.locator("body > main")).toBeHidden();
      await expect(page.locator("#siteInitialLoader")).toBeHidden();
    }
  });

  test("informational pages stay readable", async ({ page }) => {
    for (const url of ["/guide.html", "/about.html", "/privacy.html", "/terms.html"]) {
      await page.goto(url);

      await expect(page.getByRole("main").getByRole("heading", { level: 1 })).toBeVisible();
      await expect(page.locator(".javascript-notice")).toHaveCount(0);
    }
  });
});

test("root page opens the university catalog as the main workspace", async ({ page }) => {
  await markTourAsSeen(page);
  await page.goto("/index.html");

  await expect(page.locator("body")).toHaveAttribute("data-page", "universities");
  await expect(page.locator(".u-layout")).toBeVisible();
  await expect(page.locator(".javascript-notice")).toHaveCount(0);
  await expect(page.locator("#universitiesList .uni-card:not(.is-skeleton)").first()).toBeVisible();
  await expect(page.locator(".navbar-center")).toHaveCount(0);
  await expect(page.locator(".navbar-logo-link")).toHaveAttribute("href", "index.html");
  await expect(page.locator("#universitySearch")).toBeVisible();
  await expect(page.locator(selectors.profileBtn)).toBeVisible();
  await expect(page.locator("main h1")).toHaveCount(1);

  await page.locator("#compareModeBtn").click();
  await expect(page.locator("#compareModeBtn")).toHaveAttribute("aria-pressed", "true");
  await expect(page).toHaveURL(/tab=compare/);
  await expect(page.locator("main h1")).toHaveCount(1);
});

test("browser theme color and slider follow the shared accent token", async ({ page }) => {
  await markTourAsSeen(page);
  await page.goto("/index.html");
  await expect(page.locator("#universitiesList .uni-card:not(.is-skeleton)").first()).toBeVisible();

  const themeColor = page.locator('meta[name="theme-color"]');
  const accent = await page.locator("html").evaluate((root) => getComputedStyle(root).getPropertyValue("--accent").trim());
  await expect(themeColor).toHaveAttribute("content", accent);

  const sliderColors = await page.locator("#sliderTrack").evaluate((track) => {
    const normalize = (value) => {
      const probe = document.createElement("span");
      probe.style.color = value;
      document.body.append(probe);
      const color = getComputedStyle(probe).color;
      probe.remove();
      return color;
    };
    const active = normalize(getComputedStyle(track).getPropertyValue("--slider-track-active").trim());
    const accent = normalize(getComputedStyle(document.documentElement).getPropertyValue("--accent").trim());
    return { active, accent, background: getComputedStyle(track).background };
  });
  expect(sliderColors.active).toBe(sliderColors.accent);
  expect(sliderColors.background).toContain(sliderColors.active);

  await page.locator("html").evaluate((root) => root.setAttribute("data-theme", "dark"));
  const darkAccent = await page.locator("html").evaluate((root) => getComputedStyle(root).getPropertyValue("--accent").trim());
  await expect(themeColor).toHaveAttribute("content", darkAccent);

  await page.addStyleTag({ content: ':root[data-theme="dark"] { --accent: #123456; }' });
  await page.locator("html").evaluate((root) => root.setAttribute("data-theme", "light"));
  await expect(themeColor).toHaveAttribute("content", accent);
  await page.locator("html").evaluate((root) => root.setAttribute("data-theme", "dark"));
  await expect(themeColor).toHaveAttribute("content", "#123456");
});

test("first-visit spotlight tour opens on clean entry, skips deep-linked searches, and dismisses cleanly", async ({ page }) => {
  await page.goto("/index.html");
  const tour = page.locator("#uTourModal");
  await expect(tour).toHaveAttribute("open", "");
  await expect(tour.locator(".u-tour-steps__item")).toHaveCount(4);
  const inactiveStepContrast = await tour.locator(".u-tour-steps__item").nth(1).evaluate((element) => {
    const luminance = (color) => {
      const channels = color.match(/[\d.]+/g).slice(0, 3).map(Number).map((value) => {
        const channel = value / 255;
        return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
      });
      return channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722;
    };
    const style = getComputedStyle(element);
    const [lighter, darker] = [luminance(style.color), luminance(style.backgroundColor)].sort((a, b) => b - a);
    return (lighter + 0.05) / (darker + 0.05);
  });
  expect(inactiveStepContrast).toBeGreaterThanOrEqual(4.5);
  await expect(tour.locator("[data-action='next']")).toBeFocused();
  await tour.locator("[data-action='skip']").click();
  await expect(tour).toBeHidden();
  await expect.poll(() => page.evaluate(() => localStorage.getItem("unisearch_universities_tour_seen_v1"))).toBe("1");

  await page.reload();
  await expect(page.locator("#universitiesList .uni-card:not(.is-skeleton)").first()).toBeVisible();
  await expect(page.locator("#uTourModal")).toHaveCount(0);

  await page.evaluate(() => localStorage.clear());
  await page.goto("/index.html?q=MIT");
  await expect(page.locator("#universitiesList .uni-card:not(.is-skeleton)").first()).toBeVisible();
  await expect(page.locator("#uTourModal")).toHaveCount(0);
});

test("spotlight tour closes with Escape or close button and can be relaunched from the Guide", async ({ page }) => {
  await page.goto("/index.html");
  const tour = page.locator("#uTourModal");
  await expect(tour).toHaveAttribute("open", "");
  await page.keyboard.press("Escape");
  await expect(tour).toBeHidden();
  await expect.poll(() => page.evaluate(() => localStorage.getItem("unisearch_universities_tour_seen_v1"))).toBe("1");

  await page.goto("/guide.html");
  await page.locator("#guideLaunchTourBtn").click();
  await expect(page).toHaveURL(/index\.html|\/$/);
  await expect(tour).toHaveAttribute("open", "");
  const close = tour.locator("[data-action='close']");
  await expect(close).toBeVisible();
  await expect(close).toHaveAccessibleName("Close tutorial");
  await close.click();
  await expect(tour).toBeHidden();
});

test("setting up a profile from the spotlight tour activates UniFit when returning to the catalog", async ({ page }) => {
  await page.goto("/index.html");

  const tour = page.locator("#uTourModal");
  await expect(tour).toBeVisible();
  await tour.locator("[data-action='next']").click();
  await tour.locator("[data-action='open-profile']").click();

  await expect(page).toHaveURL(/profile\.html/);
  await expect(page.locator("#profileMajorSelect option").nth(1)).toBeAttached();
  await openProfileTab(page, "preferences");
  await page.locator("#budgetInput").fill("10000");
  await expect(page.locator("#saveProfileBtn")).toBeEnabled();
  await page.locator("#saveProfileBtn").click();
  await page.locator("#profileCloseBtn").click();

  await expect(page).toHaveURL(/index\.html|\/(\?|$)/);
  await expect(page.locator("#uTourModal")).toBeHidden();
  await expect(page.locator("#sortSelect")).toHaveValue("uni_ai");
});

test("spotlight tour completes all 4 steps on mobile without horizontal overflow", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 667 });
  await page.goto("/index.html");

  const tour = page.locator("#uTourModal");
  await expect(tour).toBeVisible();
  await expect(tour.locator(".u-tour-steps__item")).toHaveCount(4);
  for (let step = 1; step <= 4; step += 1) {
    // The card fits its content instead of a fixed cap, so its buttons are never clipped.
    const card = await tour.locator(".u-tour-card").evaluate((element) => ({
      clipped: element.scrollHeight > element.clientHeight + 1,
    }));
    expect(card.clipped, `tour step ${step} card is clipped`).toBe(false);
    if (step === 2) {
      // The header Profile button lives in the tab bar on phones: spotlight it and keep the card clear of it.
      await expect(tour).not.toHaveClass(/has-no-target/);
      const tab = await page.locator('#bottomNav [data-bottom-nav-tab="profile"]').boundingBox();
      // The spotlight glides to the tab, so wait for it to arrive.
      await expect.poll(async () => {
        const spot = await tour.locator(".u-tour-spotlight").boundingBox();
        const centerX = tab.x + tab.width / 2;
        const centerY = tab.y + tab.height / 2;
        return spot.x <= centerX && centerX <= spot.x + spot.width && spot.y <= centerY && centerY <= spot.y + spot.height;
      }).toBe(true);
      const cardBox = await tour.locator(".u-tour-card").boundingBox();
      expect(cardBox.y + cardBox.height).toBeLessThanOrEqual(tab.y);
    }
    await tour.locator("[data-action='next']").click();
  }
  await expect(tour).toBeHidden();
  const dimensions = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  expect(dimensions.scrollWidth).toBeLessThanOrEqual(dimensions.clientWidth + 1);
});

test("keyboard users can skip the header and enter comparison mode", async ({ page }) => {
  await markTourAsSeen(page);
  await page.goto("/index.html");
  await expect(page.locator("#universitiesList .uni-card:not(.is-skeleton)").first()).toBeVisible();

  await page.keyboard.press("Tab");
  await expect(page.locator(".skip-link")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.locator("main")).toBeFocused();

  const compareModeButton = page.locator("#compareModeBtn");
  await compareModeButton.focus();
  await page.keyboard.press("Enter");
  await expect(compareModeButton).toHaveAttribute("aria-pressed", "true");
  await expect(page).toHaveURL(/tab=compare/);
});

test("mobile catalog omits an empty active-filter summary", async ({ page }) => {
  await markTourAsSeen(page);
  await page.setViewportSize({ width: 375, height: 667 });
  await page.goto("/index.html");

  await expect(page.locator("#universitiesList .uni-card:not(.is-skeleton)").first()).toBeVisible();
  await expect(page.locator("#mobileFilterSummary")).toBeHidden();
});

test("desktop university search remains visible in the redesigned navbar", async ({ page }) => {
  await markTourAsSeen(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/index.html");

  const search = page.locator("#universitySearch");
  await expect(search).toBeVisible();
  await expect(search.locator("input")).toBeVisible();
});

test("root catalog shows university suggestions below the navbar search", async ({ page }) => {
  await markTourAsSeen(page);
  await page.goto("/index.html");

  await expect(page.locator("#universitiesList .uni-card:not(.is-skeleton)").first()).toBeVisible();
  await page.locator("#qInput").fill("Harvard");

  await expect(page.locator(".navbar-search-suggestions.is-open .navbar-search-suggestion").first()).toBeVisible();
});

test("root catalog has no horizontal overflow on narrow and wide screens", async ({ page }) => {
  await markTourAsSeen(page);
  for (const viewport of [
    { width: 375, height: 667 },
    { width: 1280, height: 800 },
    { width: 1920, height: 1080 },
  ]) {
    await page.setViewportSize(viewport);
    await page.goto("/index.html");
    await expect(page.locator(".u-page")).toBeVisible();

    const dimensions = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
    }));
    expect(dimensions.scrollWidth).toBeLessThanOrEqual(dimensions.clientWidth + 1);
  }
});
