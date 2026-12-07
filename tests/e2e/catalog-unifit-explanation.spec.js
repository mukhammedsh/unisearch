const { test, expect } = require("./helpers/coverage-test.cjs");

const TOUR_SEEN_KEY = "unisearch_universities_tour_seen_v1";
const PROFILE_KEY = "unisearch_profile";

async function seed(page, { profile, tourSeen = true } = {}) {
  await page.addInitScript(({ profile: value, tourSeen: seen, tourKey, profileKey }) => {
    localStorage.setItem("unisearch_ui_language_v1", "eng");
    localStorage.removeItem("unisearch_filters");
    if (seen) localStorage.setItem(tourKey, "1");
    if (value) localStorage.setItem(profileKey, JSON.stringify(value));
  }, { profile, tourSeen, tourKey: TOUR_SEEN_KEY, profileKey: PROFILE_KEY });
}

test("the compact UniFit toolbar line summarizes top profile inputs, keeps full details in its info tooltip, and aligns the grid with filters", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await seed(page, {
    profile: {
      studyLevel: "Bachelor",
      major: "Computer Science",
      budget: "6000",
      budgetCurrency: "USD",
      gpa: "3.8",
      gpaScale: 4,
      exams: [{ exam: "SAT", score: 1450 }],
    },
  });
  await page.goto("/index.html?sort=uni_ai&study_level=bachelor");
  await expect(page.locator("body")).toHaveAttribute("data-page", "universities");
  await expect(page.locator("#universitiesList .uni-card:not(.is-skeleton)").first()).toBeVisible();

  const contextBar = page.locator("#unifitContextBar");
  await expect(contextBar).toBeVisible();
  const title = page.locator("#unifitBannerTitle");
  await expect(title).toHaveText("UniFit: Bachelor's · Computer Science · +3");
  await expect(page.locator("#unifitBannerEdit")).toBeHidden();

  // No standalone notice card pushes the grid down: the first card row starts flush with the filter card.
  const alignment = await page.evaluate(() => {
    const filterTop = document.querySelector(".u-filter-card").getBoundingClientRect().top;
    const gridTop = document.getElementById("universitiesList").getBoundingClientRect().top;
    return Math.abs(gridTop - filterTop);
  });
  expect(alignment).toBeLessThanOrEqual(2);

  await page.locator("#unifitContextInfoBtn").click();
  const tooltip = page.locator("#unifitContextTooltip");
  await expect(tooltip).toBeVisible();
  await expect(page.locator("#unifitTooltipProfile")).toContainText("Bachelor's · Computer Science · up to $6,000/yr · GPA 3.8 / 4 · SAT");
  await expect(page.locator("#unifitTooltipProfile")).not.toContainText("Grant");
  await expect(tooltip).toContainText("not an admission prediction");
});

test("an empty profile shows a compact generic-order prompt and links to profile setup", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await seed(page, { profile: {} });
  await page.goto("/index.html?sort=uni_ai");
  await expect(page.locator("body")).toHaveAttribute("data-page", "universities");

  await expect(page.locator("#unifitBannerTitle")).toContainText(/generic order/i);
  await expect(page.locator("#unifitBannerEdit")).toBeVisible();
  await expect(page.locator("#unifitBannerEdit")).toHaveText("Set up profile");
  await expect(page.locator("#unifitBannerEdit")).toHaveAttribute("href", /profile/);
  await expect(page.locator("#unifitTooltipProfile")).toBeHidden();
});

test("cards stay compact and non-UniFit sorts hide the UniFit toolbar context", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await seed(page, { profile: { studyLevel: "Bachelor", major: "Computer Science", budget: "6000", budgetCurrency: "USD" } });
  await page.goto("/index.html?sort=uni_ai&study_level=bachelor");
  await expect(page.locator("body")).toHaveAttribute("data-page", "universities");

  const cards = page.locator("#universitiesList .uni-card:not(.is-skeleton)");
  await expect(cards.first()).toBeVisible();
  await expect(page.locator("#universitiesList .uni-reasons")).toHaveCount(0);
  await expect(page.locator("#unifitContextBar")).toBeVisible();

  await page.goto("/index.html?sort=name_asc");
  await expect(cards.first()).toBeVisible();
  await expect(page.locator("#unifitContextBar")).toBeHidden();
  await expect(page.locator("#universitiesList .uni-reasons")).toHaveCount(0);
});

test("icon tooltips name the missing exam and the amount over budget", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await seed(page, { profile: { studyLevel: "Bachelor", major: "Computer Science", budget: "6000", budgetCurrency: "USD" } });
  await page.goto("/index.html?sort=uni_ai&study_level=bachelor");
  await expect(page.locator("body")).toHaveAttribute("data-page", "universities");
  await expect(page.locator("#universitiesList .uni-card:not(.is-skeleton)").first()).toBeVisible();

  const tipText = (legend) => page.locator(`#universitiesList .ui-tooltip-wrap--card:has([data-legend="${legend}"]) .ui-tooltip-text`);
  const exam = await tipText("exam_needed").allTextContents();
  expect(exam.length).toBeGreaterThan(0);
  for (const text of exam) expect(text).toMatch(/^To check the requirements, add to your profile: .+\./);
  // Language rules are alternatives, so they read as one language test, never as a single option such as "Native en".
  for (const text of exam) expect(text.split(". ")[0]).not.toMatch(/Native|CEFR/);
  const over = await tipText("over_budget").allTextContents();
  expect(over.length).toBeGreaterThan(0);
  for (const text of over) expect(text).toMatch(/^\$[\d,]+ a year, \$[\d,]+ more than your budget\. Financial aid is not deducted\./);
});

test("on a phone the UniFit context wraps inside the toolbar without sideways scrolling and hides the duplicate profile link when filled", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await seed(page, { profile: { studyLevel: "Bachelor", major: "Computer Science", budget: "6000", budgetCurrency: "USD" } });
  await page.goto("/index.html?sort=uni_ai&study_level=bachelor");
  await expect(page.locator("body")).toHaveAttribute("data-page", "universities");
  await expect(page.locator("#universitiesList .uni-card:not(.is-skeleton)").first()).toBeVisible();
  const contextBar = page.locator("#unifitContextBar");
  await expect(contextBar).toBeVisible();
  await expect(page.locator("#unifitBannerEdit")).toBeHidden();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
  const box = await contextBar.boundingBox();
  const toolbar = await page.locator(".u-section-bar").boundingBox();
  expect(box.x + box.width).toBeLessThanOrEqual(toolbar.x + toolbar.width + 1);
});

test("on a phone an empty profile keeps the UniFit setup link visible on its own clean row without inflating text line height", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await seed(page, { profile: {} });
  await page.goto("/index.html?sort=uni_ai");
  await expect(page.locator("body")).toHaveAttribute("data-page", "universities");
  const edit = page.locator("#unifitBannerEdit");
  await expect(edit).toBeVisible();
  await expect(edit).toHaveText("Set up profile");

  const metrics = await page.evaluate(() => {
    const tRect = document.getElementById("unifitBannerTitle").getBoundingClientRect();
    const eRect = document.getElementById("unifitBannerEdit").getBoundingClientRect();
    const infoBtn = document.getElementById("unifitContextInfoBtn");
    const iRect = infoBtn.getBoundingClientRect();
    const after = getComputedStyle(infoBtn, "::after");
    const infoHitHeight = iRect.height
      - (Number.parseFloat(after.top) || 0)
      - (Number.parseFloat(after.bottom) || 0);
    return {
      titleHeight: tRect.height,
      titleLeft: tRect.left,
      editLeft: eRect.left,
      editTop: eRect.top,
      titleBottom: tRect.bottom,
      infoHeight: iRect.height,
      infoHitHeight,
      editHeight: eRect.height,
    };
  });
  // Two wrapped lines at 13px * 1.5 = ~39px (never stretched by a 36px inline button).
  expect(metrics.titleHeight).toBeLessThanOrEqual(46);
  expect(Math.abs(metrics.editLeft - metrics.titleLeft)).toBeLessThanOrEqual(1);
  expect(metrics.editTop).toBeGreaterThanOrEqual(metrics.titleBottom - 1);
  expect(metrics.infoHeight).toBeGreaterThanOrEqual(32);
  expect(metrics.infoHitHeight).toBeGreaterThanOrEqual(36);
  expect(metrics.editHeight).toBeGreaterThanOrEqual(36);
});

test("a visitor who opens the catalog directly gets the 4-step spotlight tour", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await seed(page, { tourSeen: false });
  await page.goto("/index.html");
  await expect(page.locator("#uTourModal")).toBeVisible();
  await expect(page.locator("#uTourModal .u-tour-steps__item")).toHaveCount(4);
});

test("the first-visit spotlight tour closes with Escape or its close button and then counts as seen", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await seed(page, { tourSeen: false });
  await page.goto("/index.html");
  await expect(page.locator("#uTourModal")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator("#uTourModal")).toBeHidden();
  expect(await page.evaluate((key) => localStorage.getItem(key), TOUR_SEEN_KEY)).toBe("1");

  await page.evaluate((key) => localStorage.removeItem(key), TOUR_SEEN_KEY);
  await page.reload();
  await expect(page.locator("#uTourModal")).toBeVisible();
  await page.locator("#uTourModal [data-action='close']").click();
  await expect(page.locator("#uTourModal")).toBeHidden();
  await expect(page.locator("#languageSelect")).toBeVisible();
  expect(await page.evaluate((key) => localStorage.getItem(key), TOUR_SEEN_KEY)).toBe("1");
});

test("an empty catalog names the price filter that hides results and offers a way out", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await seed(page, {});
  await page.goto("/index.html?q=MIT&max_tuition=1000");
  await expect(page.locator("#listState [data-empty-filters]")).toBeVisible();
  await expect(page.locator("#listState [data-action='reset-filters']")).toBeVisible();
});
