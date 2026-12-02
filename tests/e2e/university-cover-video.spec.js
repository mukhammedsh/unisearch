const { test, expect } = require("./helpers/coverage-test.cjs");

test.use({ serviceWorkers: "block" });

const SAMPLE_VIDEOS_PAYLOAD = {
  schema_version: "university-videos-1.0",
  videos: {
    "mit-usa-cambridge": [
      {
        id: "dQw4w9WgXcQ",
        title: "MIT Campus Tour",
        languages: ["en", "ru"],
        category: "campus",
        channel: "Massachusetts Institute of Technology (MIT)",
      },
      {
        id: "M7lc1UVf-VE",
        title: "Day in the Life at MIT",
        languages: ["en"],
        category: "student_life",
        channel: "MIT Admissions",
      },
      {
        id: "aqz-KE-bpKQ",
        title: "MIT auf Deutsch",
        languages: ["de"],
        channel: "MIT Official",
      },
    ],
  },
};

async function openUniversity(page, id, { lang = "eng", mockVideos = null } = {}) {
  if (mockVideos) {
    await page.route("**/assets/videos.json*", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        headers: {
          "Access-Control-Allow-Origin": "*",
        },
        body: JSON.stringify(mockVideos),
      });
    });
    // Avoid live network requests to YouTube during deterministic E2E runs.
    await page.route("https://www.youtube-nocookie.com/**", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "text/html",
        body: "<!doctype html><html><body style='margin:0;background:#111;color:#fff'>Mock YouTube Player</body></html>",
      });
    });
    await page.route("https://i.ytimg.com/**", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "image/svg+xml",
        body: "<svg xmlns='http://www.w3.org/2000/svg' width='1280' height='720'><rect width='1280' height='720' fill='#182026'/></svg>",
      });
    });
  }

  await page.addInitScript((value) => {
    localStorage.setItem("unisearch_ui_language_v1", value);
    localStorage.setItem("unisearch_theme", "light");
    localStorage.setItem("unisearch_universities_tour_seen_v1", "1");
  }, lang);

  await page.goto(`/university.html?id=${id}`);
  await expect(page.locator("#detailCard")).toBeVisible();
  await expect(page.locator("#detailName")).not.toBeEmpty();
  await expect(page.locator("#siteInitialLoader")).toBeHidden();
}

test("hides the Video mode button when a university has no curated videos", async ({ page }) => {
  await openUniversity(page, "mit-usa-cambridge", {
    mockVideos: { schema_version: "university-videos-1.0", videos: {} },
  });
  const modeSwitch = page.locator("#detailCover .d-cover-mode");
  await expect(modeSwitch).toBeVisible();
  await expect(modeSwitch.locator('[data-cover-mode="video"]')).toHaveCount(0);
});

test("video mode supports lite facade, language fallback (kk -> ru), gallery arrows, categories, and draggable floating PiP", async ({ page }) => {
  await openUniversity(page, "mit-usa-cambridge", { lang: "kaz", mockVideos: SAMPLE_VIDEOS_PAYLOAD });
  const cover = page.locator("#detailCover");
  const videoBtn = cover.locator('.d-cover-mode [data-cover-mode="video"]');
  await expect(videoBtn).toBeVisible();

  await videoBtn.click();
  await expect(cover).toHaveClass(/\bis-cover-video\b/);
  await expect(cover.locator(".d-cover-video")).toBeVisible();

  // Kazakh UI falls back to Russian because kk has no videos while ru has the multi-audio video.
  const langSelect = cover.locator(".d-cover-video-lang-select");
  await expect(langSelect).toHaveValue("ru");
  await expect(cover.locator(".d-cover-video-badges")).toContainText("Бірнеше аудиожол");
  // Russian has only 1 video -> gallery arrows and category tabs stay hidden.
  await expect(cover.locator(".d-cover-video-nav")).toBeHidden();
  await expect(page.locator(".d-cover-video-categories")).toBeHidden();

  // Switch to English via the shared custom select dropdown.
  await cover.locator(".d-cover-video-lang .custom-select-trigger").click();
  await cover.locator('.d-cover-video-lang .custom-option[data-value="en"]').click();
  await expect(langSelect).toHaveValue("en");

  // English has 2 videos across 2 categories -> both gallery nav and category tabs appear.
  await expect(cover.locator(".d-cover-video-nav")).toBeVisible();
  await expect(cover.locator(".d-cover-video-nav .d-gallery-count")).toHaveText("1 / 2");
  await expect(page.locator(".d-cover-video-categories")).toBeVisible();
  await expect(cover.locator(".d-cover-video-iframe")).toHaveCount(0);

  // Step through videos with gallery arrow button.
  await cover.locator(".d-cover-video-nav .d-gallery-button--next").click();
  await expect(cover.locator(".d-cover-video-nav .d-gallery-count")).toHaveText("2 / 2");
  await expect(cover.locator(".d-cover-video-title")).toHaveText("Day in the Life at MIT");

  // Filter by category tab -> gallery updates to 1 video and hides arrows.
  await page.locator('.d-cover-video-categories [data-video-category="campus"]').click();
  await expect(cover.locator(".d-cover-video-title")).toHaveText("MIT Campus Tour");
  await expect(cover.locator(".d-cover-video-nav")).toBeHidden();
  await page.locator('.d-cover-video-categories [data-video-category="all"]').click();
  await expect(cover.locator(".d-cover-video-nav")).toBeVisible();

  // Clicking Play mounts the privacy-enhanced YouTube iframe.
  await cover.locator(".d-cover-video-facade").click();
  const iframe = cover.locator(".d-cover-video-iframe");
  await expect(iframe).toHaveCount(1);
  await expect(iframe).toHaveAttribute("src", /^https:\/\/www\.youtube-nocookie\.com\/embed\/dQw4w9WgXcQ\?/);

  // Scroll down past the cover -> shell becomes a floating PiP mini-player without recreating the iframe.
  const shell = cover.locator(".d-cover-video-shell");
  await page.evaluate(() => window.scrollTo(0, 900));
  await expect(shell).toHaveClass(/\bis-floating\b/);
  await expect(shell).toHaveAttribute("data-pip-corner", "bottom-right");
  await expect(shell).toHaveAttribute("data-pip-size", "sm");

  // Resize mini-player sm (320px) -> md (440px).
  await expect.poll(async () => Math.round((await shell.boundingBox()).width)).toBe(320);
  await shell.locator('[data-pip-action="resize"]').click();
  await expect(shell).toHaveAttribute("data-pip-size", "md");
  await expect.poll(async () => Math.round((await shell.boundingBox()).width)).toBe(440);

  // Drag mini-player to the top-left quadrant and verify it snaps to top-left.
  const barBox = await shell.locator(".d-cover-video-pip-bar").boundingBox();
  await page.mouse.move(barBox.x + 24, barBox.y + barBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(140, 140, { steps: 6 });
  await page.mouse.up();
  await expect(shell).toHaveAttribute("data-pip-corner", "top-left");

  // Close mini-player -> dismisses floating state and restores facade cleanly.
  await shell.locator('[data-pip-action="close"]').click();
  await expect(shell).not.toHaveClass(/\bis-floating\b/);
  await expect(cover.locator(".d-cover-video-facade")).toBeVisible();
});

test("mobile video layout stacks controls outside the 16:9 frame and keeps floating PiP inside the viewport", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await openUniversity(page, "mit-usa-cambridge", { lang: "eng", mockVideos: SAMPLE_VIDEOS_PAYLOAD });
  const cover = page.locator("#detailCover");
  await cover.locator('.d-cover-mode [data-cover-mode="video"]').click();
  await expect(cover.locator(".d-cover-video")).toBeVisible();

  const frameBox = await cover.locator(".d-cover-video-slot").boundingBox();
  const modeBox = await cover.locator(".d-cover-mode").boundingBox();
  const backBox = await cover.locator("#detailBackBtn").boundingBox();
  expect(backBox.y + backBox.height).toBeLessThanOrEqual(frameBox.y + 1);
  expect(modeBox.y).toBeGreaterThanOrEqual(frameBox.y + frameBox.height - 1);

  const hasOverflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
  expect(hasOverflow).toBe(false);

  // Start playback and scroll down -> floating PiP stays completely inside the 375px viewport.
  await cover.locator(".d-cover-video-facade").click();
  await page.evaluate(() => window.scrollTo(0, 900));
  const shell = cover.locator(".d-cover-video-shell");
  await expect(shell).toHaveClass(/\bis-floating\b/);
  const pipBox = await shell.boundingBox();
  expect(pipBox.x).toBeGreaterThanOrEqual(0);
  expect(pipBox.x + pipBox.width).toBeLessThanOrEqual(375);
});
