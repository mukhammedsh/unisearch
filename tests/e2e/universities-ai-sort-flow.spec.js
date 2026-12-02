const { test, expect } = require("./helpers/coverage-test.cjs");
const { personas, seedProfile } = require("./helpers/personas");
const { selectors, setRangeValue } = require("./helpers/selectors");
const { mockAllExpensiveEndpoints } = require("./helpers/mocks");

test.beforeEach(async ({ page }) => {
  await mockAllExpensiveEndpoints(page);
});

test("universities page uses AI sort with realistic search/filter interactions", async ({ page }) => {
  await seedProfile(page, personas.ruStemGrant.profile);

  const firstAiSort = page.waitForResponse(
    (response) =>
      response.url().includes("/universities/ai-sort") &&
      response.request().method() === "POST"
  );
  await page.goto("/index.html");
  expect((await firstAiSort).status()).toBe(200);

  await expect(page.locator(".uni-card:not(.is-skeleton)").first()).toBeVisible();

  const queryFetch = page.waitForResponse(
    (response) =>
      response.url().includes("/universities/ai-sort") &&
      response.request().method() === "POST"
  );
  await page.fill(selectors.queryInput, "Cambrdge");
  expect((await queryFetch).status()).toBe(200);

  const focusFetch = page.waitForResponse(
    (response) =>
      response.url().includes("/universities/ai-sort") &&
      response.request().method() === "POST"
  );
  await setRangeValue(page, "focusSlider", 80);
  expect((await focusFetch).status()).toBe(200);

  await expect(page).not.toHaveURL(/practice_vs_science=80/);
  await expect.poll(async () => page.evaluate(() =>
    JSON.parse(localStorage.getItem("unisearch_filters") || "{}").practice_vs_science
  )).toBe(80);
  await expect(page.locator(selectors.focusLabel)).not.toHaveText("");
  await expect(page.locator(".uni-card:not(.is-skeleton)").first()).toBeVisible();

  const atmosphereFetch = page.waitForResponse(
    (response) =>
      response.url().includes("/universities/ai-sort") &&
      response.request().method() === "POST"
  );
  await setRangeValue(page, "atmosphereSlider", 70);
  expect((await atmosphereFetch).status()).toBe(200);
  await expect(page).not.toHaveURL(/social_vs_hardcore=70/);
  await expect.poll(async () => page.evaluate(() =>
    JSON.parse(localStorage.getItem("unisearch_filters") || "{}").social_vs_hardcore
  )).toBe(70);
  await expect(page.locator(selectors.atmosphereLabel)).not.toHaveText("");

  const financeFetch = page.waitForResponse(
    (response) =>
      response.url().includes("/universities/ai-sort") &&
      response.request().method() === "POST"
  );
  await setRangeValue(page, "financeSlider", 25);
  expect((await financeFetch).status()).toBe(200);
  await expect(page).not.toHaveURL(/budget_vs_prestige=25/);
  await expect.poll(async () => page.evaluate(() =>
    JSON.parse(localStorage.getItem("unisearch_filters") || "{}").budget_vs_prestige
  )).toBe(25);
  await expect(page.locator(selectors.financeLabel)).not.toHaveText("");

  const locationFetch = page.waitForResponse(
    (response) =>
      response.url().includes("/universities/ai-sort") &&
      response.request().method() === "POST"
  );
  await setRangeValue(page, "locationSlider", 60);
  expect((await locationFetch).status()).toBe(200);
  await expect(page).not.toHaveURL(/city_vs_campus=60/);
  await expect.poll(async () => page.evaluate(() =>
    JSON.parse(localStorage.getItem("unisearch_filters") || "{}").city_vs_campus
  )).toBe(60);
  await expect(page.locator(selectors.locationLabel)).not.toHaveText("");
});

test("profile discovery context stays soft and removed general entry cycle and fee status never reach the catalog", async ({ page }) => {
  await seedProfile(page, {
    ...personas.ruStemGrant.profile,
    studyLevel: "masters",
    feeStatusContext: "self_reported_international_overseas",
    intendedEntryCycle: "2027 entry",
  });
  let aiRequest;
  page.on("request", request => {
    if (new URL(request.url()).pathname.endsWith("/universities/ai-sort")) aiRequest = request;
  });

  await page.goto("/index.html?sort=uni_ai&study_level=undergraduate");
  await expect(page.locator("body")).toHaveAttribute("data-page", "universities");
  await expect(page.locator("#universitiesList .uni-card:not(.is-skeleton)").first()).toBeVisible();
  await expect.poll(() => aiRequest?.postDataJSON()).toBeTruthy();
  const ranking = aiRequest.postDataJSON();
  expect(ranking.profile.major).toBe("Computer Science");
  expect(ranking.major).toBeUndefined();
  expect(ranking.study_level).toBe("undergraduate");

  let catalogPayload;
  page.on("request", request => {
    const url = new URL(request.url());
    if (url.pathname.endsWith("/universities/profiled") && request.method() === "POST") {
      catalogPayload = request.postDataJSON();
    } else if (url.pathname.endsWith("/universities") && request.method() === "GET") {
      catalogPayload = Object.fromEntries(url.searchParams);
    }
  });
  await page.goto("/index.html?sort=name_asc&study_level=undergraduate");
  await expect(page.locator("#universitiesList .uni-card:not(.is-skeleton)").first()).toBeVisible();
  await expect.poll(() => catalogPayload).toBeTruthy();
  expect(catalogPayload.major || null).toBeNull();
  expect(catalogPayload.format || null).toBeNull();
  expect(catalogPayload.study_level).toBe("undergraduate");
  // The general profile no longer carries entry cycle or fee status; they are per-university choices.
  expect(catalogPayload.fee_status_context || null).toBeNull();
  expect(catalogPayload.intended_entry_cycle || null).toBeNull();
});

test("unifit tradeoff tooltips are hidden by default and toggle on interaction", async ({ page }) => {
  await seedProfile(page, personas.ruStemGrant.profile);
  await page.goto("/index.html");

  const prefsPanel = page.locator("#unifitPreferencesPanel");
  await expect(prefsPanel).toBeVisible();
  if (!(await prefsPanel.evaluate((el) => el.open))) {
    await prefsPanel.locator("> summary").click();
  }

  const tooltips = prefsPanel.locator(".ui-tooltip-bubble");
  const count = await tooltips.count();
  expect(count).toBeGreaterThan(0);

  // All tooltips must be hidden by default
  for (let i = 0; i < count; i++) {
    const tooltip = tooltips.nth(i);
    const opacity = await tooltip.evaluate((el) => window.getComputedStyle(el).opacity);
    const visibility = await tooltip.evaluate((el) => window.getComputedStyle(el).visibility);
    expect(opacity).toBe("0");
    expect(visibility).toBe("hidden");
  }

  // Hovering an info button on desktop opens its tooltip transiently in the top layer without clipping
  const firstInfoBtn = prefsPanel.locator(".ui-tooltip-trigger--info").first();
  const firstInfoWrap = firstInfoBtn.locator("..");
  await firstInfoBtn.hover();
  const activeTooltip = firstInfoWrap.locator(".ui-tooltip-bubble");
  await expect(activeTooltip).toBeVisible();
  const desktopGeometry = await activeTooltip.evaluate((el) => {
    const rect = el.getBoundingClientRect();
    const sidebarRect = document.getElementById("uSidebar").getBoundingClientRect();
    return {
      popoverOpen: el.matches(":popover-open"),
      position: getComputedStyle(el).position,
      left: rect.left,
      right: rect.right,
      top: rect.top,
      bottom: rect.bottom,
      width: rect.width,
      height: rect.height,
      sidebarRight: sidebarRect.right,
      viewportWidth: document.documentElement.clientWidth,
      viewportHeight: document.documentElement.clientHeight,
    };
  });
  expect(desktopGeometry.popoverOpen).toBe(true);
  expect(desktopGeometry.position).toBe("fixed");
  expect(desktopGeometry.left).toBeGreaterThanOrEqual(11);
  expect(desktopGeometry.right).toBeLessThanOrEqual(desktopGeometry.viewportWidth - 11);
  expect(desktopGeometry.top).toBeGreaterThanOrEqual(11);
  expect(desktopGeometry.bottom).toBeLessThanOrEqual(desktopGeometry.viewportHeight - 11);
  expect(desktopGeometry.width).toBeGreaterThan(200);

  await firstInfoBtn.click();
  await expect(firstInfoWrap).not.toHaveClass(/is-open/);
  await expect(activeTooltip).toBeVisible();

  // Moving the pointer away closes the tooltip
  await page.mouse.move(10, 10);
  await expect(activeTooltip).toBeHidden();
});

test.describe("mobile filter dialog tooltip", () => {
  test.use({ hasTouch: true });

  test("filter tooltips escape dialog clipping and stay inside viewport", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await seedProfile(page, personas.ruStemGrant.profile);
    await page.goto("/index.html");

    await page.locator("#mobileFilterToggle").click();
    await expect(page.locator("#filterDialog")).toHaveAttribute("open", "");

    const prefsPanel = page.locator("#unifitPreferencesPanel");
    if (!(await prefsPanel.evaluate((el) => el.open))) {
      await prefsPanel.locator("> summary").click();
    }
    await prefsPanel.evaluate(async (panel) => {
      await Promise.allSettled(panel.getAnimations({ subtree: true }).map((animation) => animation.finished));
    });

    const lastInfoBtn = prefsPanel.locator(".ui-tooltip-trigger--info").last();
    await lastInfoBtn.scrollIntoViewIfNeeded();
    const triggerBox = await lastInfoBtn.boundingBox();
    const footerBox = await page.locator(".u-filter-footer").boundingBox();
    expect(triggerBox).not.toBeNull();
    expect(footerBox).not.toBeNull();
    expect(triggerBox.y + triggerBox.height / 2).toBeLessThan(footerBox.y);
    await page.touchscreen.tap(triggerBox.x + triggerBox.width / 2, triggerBox.y + triggerBox.height / 2);

    const lastTooltip = lastInfoBtn.locator("..").locator(".ui-tooltip-bubble");
    await expect(lastInfoBtn).toHaveAttribute("aria-expanded", "true");
    await expect(lastTooltip).toBeVisible();
    await expect.poll(() => lastTooltip.evaluate((el) => el.matches(":popover-open"))).toBe(true);
    const mobileGeometry = await lastTooltip.evaluate((el) => {
      const rect = el.getBoundingClientRect();
      const hitEl = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
      return {
        popoverOpen: el.matches(":popover-open"),
        left: rect.left,
        right: rect.right,
        top: rect.top,
        bottom: rect.bottom,
        viewportWidth: document.documentElement.clientWidth,
        viewportHeight: document.documentElement.clientHeight,
        isTopmostAtCenter: Boolean(hitEl && (hitEl === el || el.contains(hitEl))),
      };
    });
    expect(mobileGeometry.popoverOpen).toBe(true);
    expect(mobileGeometry.left).toBeGreaterThanOrEqual(11);
    expect(mobileGeometry.right).toBeLessThanOrEqual(mobileGeometry.viewportWidth - 11);
    expect(mobileGeometry.top).toBeGreaterThanOrEqual(11);
    expect(mobileGeometry.bottom).toBeLessThanOrEqual(mobileGeometry.viewportHeight - 11);
    expect(mobileGeometry.isTopmostAtCenter).toBe(true);
  });
});

