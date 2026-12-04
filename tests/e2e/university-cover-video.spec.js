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
    await page.context().route("https://www.youtube-nocookie.com/**", async (route) => {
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

  await page.addInitScript(({ value }) => {
    localStorage.setItem("unisearch_ui_language_v1", value);
    localStorage.setItem("unisearch_theme", "light");
    localStorage.setItem("unisearch_universities_tour_seen_v1", "1");
  }, { value: lang });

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

test("video mode supports flag language dropdown, fallback (kk -> ru), category icons, preview queue, and native browser Document PiP", async ({ page }) => {
  await openUniversity(page, "mit-usa-cambridge", { lang: "kaz", mockVideos: SAMPLE_VIDEOS_PAYLOAD });
  const cover = page.locator("#detailCover");
  const videoBtn = cover.locator('.d-cover-mode [data-cover-mode="video"]');
  await expect(videoBtn).toBeVisible();

  await videoBtn.click();
  await expect(cover).toHaveClass(/\bis-cover-video\b/);
  await expect(cover.locator(".d-cover-video")).toBeVisible();

  // Kazakh UI falls back to Russian; closed trigger shows flag + short code "RU".
  const langSelect = cover.locator(".d-cover-video-lang-select");
  const langTrigger = cover.locator(".d-cover-video-lang .custom-select-trigger--language");
  await expect(langSelect).toHaveValue("ru");
  await expect(langTrigger).toContainText("RU");
  await expect(langTrigger.locator("img.flag-icon-inline")).toHaveCount(1);
  await expect(cover.locator(".d-cover-video-badges")).toContainText("Бірнеше аудиожол");
  await expect(cover.locator(".d-cover-video-nav")).toBeHidden();
  await expect(page.locator(".d-cover-video-categories")).toBeHidden();

  // Mini-player button is a crisp square icon button matching the small control height.
  const pipTrigger = cover.locator('[data-pip-action="toggle-pip"]');
  await expect(pipTrigger).toBeVisible();
  const pipBtnBox = await pipTrigger.boundingBox();
  expect(Math.round(pipBtnBox.width)).toBe(Math.round(pipBtnBox.height));

  // Open dropdown -> full language names with flags; switch to English.
  await langTrigger.click();
  const enOption = cover.locator('.d-cover-video-lang .custom-option[data-value="en"]');
  await expect(enOption.locator("img.flag-icon-inline")).toHaveCount(1);
  await enOption.click();
  await expect(langSelect).toHaveValue("en");
  await expect(langTrigger).toContainText("EN");

  // English has 2 videos across 2 categories -> gallery nav, category tabs with Heroicons, and horizontal preview queue appear.
  await expect(cover.locator(".d-cover-video-nav")).toBeVisible();
  await expect(cover.locator(".d-cover-video-nav .d-gallery-count")).toHaveText("1 / 2");
  await expect(page.locator(".d-cover-video-categories")).toBeVisible();
  await expect(page.locator('.d-cover-video-categories [role="group"]')).toHaveCount(1);
  await expect(page.locator('.d-cover-video-categories [data-video-category="campus"] svg.ui-icon')).toHaveCount(1);
  await expect(page.locator(".d-cover-video-queue")).toBeVisible();
  await expect(page.locator(".d-cover-video-queue-item")).toHaveCount(2);
  await expect(page.locator('.d-cover-video-queue-item[data-video-index="0"]')).toHaveAttribute("aria-current", "true");
  await expect(cover.locator(".d-cover-video-iframe")).toHaveCount(0);
  await expect(cover.locator(".d-cover-video-external")).toHaveCount(0);

  // Clicking the second card in the preview queue selects that video and highlights it.
  await page.locator('.d-cover-video-queue-item[data-video-index="1"]').click();
  await expect(cover.locator(".d-cover-video-nav .d-gallery-count")).toHaveText("2 / 2");
  await expect(cover.locator(".d-cover-video-title")).toHaveText("Day in the Life at MIT");
  await expect(page.locator('.d-cover-video-queue-item[data-video-index="1"]')).toHaveAttribute("aria-current", "true");

  // Filter by category tab -> updates aria-pressed in place without losing focus and filters to 1 video.
  const campusTab = page.locator('.d-cover-video-categories [data-video-category="campus"]');
  await campusTab.click();
  await expect(campusTab).toHaveAttribute("aria-pressed", "true");
  await expect(campusTab).toBeFocused();
  await expect(cover.locator(".d-cover-video-title")).toHaveText("MIT Campus Tour");
  await expect(cover.locator(".d-cover-video-nav")).toBeHidden();
  await expect(page.locator(".d-cover-video-queue")).toBeHidden();
  await page.locator('.d-cover-video-categories [data-video-category="all"]').click();
  await expect(cover.locator(".d-cover-video-nav")).toBeVisible();
  await expect(page.locator(".d-cover-video-queue")).toBeVisible();
  await expect(cover.locator(".d-cover-video-title")).toHaveText("Day in the Life at MIT");

  // Queue cards keep a uniform 216px width regardless of channel-name length.
  const queueCard0 = await page.locator('.d-cover-video-queue-item[data-video-index="0"]').boundingBox();
  const queueCard1 = await page.locator('.d-cover-video-queue-item[data-video-index="1"]').boundingBox();
  expect(Math.round(queueCard0.width)).toBe(216);
  expect(Math.round(queueCard1.width)).toBe(216);

  // Clicking Play mounts the privacy-enhanced YouTube iframe with the remembered video and native playlist queue.
  await cover.locator(".d-cover-video-facade").click();
  const iframe = cover.locator(".d-cover-video-iframe");
  await expect(iframe).toHaveCount(1);
  await expect(iframe).toHaveAttribute("src", /^https:\/\/www\.youtube-nocookie\.com\/embed\/M7lc1UVf-VE\?.*playlist=dQw4w9WgXcQ/);

  // Scroll down -> minimal scroll mini-player floats in bottom-right corner with square 28x28 buttons,
  // while category bar scrolls away cleanly so .d-tabs-nav sticks directly below the site header.
  const shell = cover.locator(".d-cover-video-shell");
  await page.evaluate(() => window.scrollTo(0, 1050));
  await expect(shell).toHaveClass(/\bis-floating\b/);
  await expect.poll(async () => Math.round((await shell.boundingBox()).width)).toBe(340);
  const miniCloseBox = await shell.locator('[data-pip-action="close"]').boundingBox();
  expect(Math.round(miniCloseBox.width)).toBe(28);
  expect(Math.round(miniCloseBox.height)).toBe(28);

  const catBox = await page.locator(".d-cover-video-categories").boundingBox();
  const tabsNavBox = await page.locator(".d-tabs-nav").boundingBox();
  expect(catBox.y + catBox.height).toBeLessThanOrEqual(64);
  expect(tabsNavBox.y).toBeGreaterThanOrEqual(50);
  expect(tabsNavBox.y).toBeLessThanOrEqual(80);

  // Hand off from the scroll mini-player into a real Chromium Document PiP window via same-origin wrapper (preserves Referer).
  const pipReferers = [];
  page.context().on("request", (req) => {
    if (req.url().includes("youtube-nocookie.com/embed/")) {
      pipReferers.push({ url: req.url(), referer: req.headers()["referer"] || "" });
    }
  });
  const pipPagePromise = page.context().waitForEvent("page");
  await shell.locator('[data-pip-action="popout"]').click();
  const pipPage = await pipPagePromise;
  await expect(shell).not.toHaveClass(/\bis-floating\b/);
  await expect(cover.locator(".d-cover-video")).toHaveClass(/\bhas-document-pip\b/);
  await expect(cover.locator(".d-cover-video-pip-placeholder")).toBeVisible();
  await expect(pipPage.locator(".pip-video-iframe")).toHaveAttribute("src", /\/embed\/video-pip\.html\?.*v=M7lc1UVf-VE/);
  await expect.poll(() => pipReferers.some((entry) => entry.url.includes("M7lc1UVf-VE") && /^http:\/\/127\.0\.0\.1:5510\//.test(entry.referer))).toBe(true);

  // Scroll back to cover and switch category while Document PiP is open -> updates the wrapper iframe directly.
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.locator('.d-cover-video-categories [data-video-category="campus"]').click();
  await expect(pipPage.locator(".pip-video-iframe")).toHaveAttribute("src", /\/embed\/video-pip\.html\?.*v=dQw4w9WgXcQ/);

  // Returning to the page closes Document PiP and resumes inline playback.
  await cover.locator('[data-pip-action="dock"]').click();
  await expect(cover.locator(".d-cover-video")).not.toHaveClass(/\bhas-document-pip\b/);
  await expect(cover.locator(".d-cover-video-iframe")).toHaveAttribute("src", /^https:\/\/www\.youtube-nocookie\.com\/embed\/dQw4w9WgXcQ\?/);
});

test("remembers cover mode, video language, category, active video, and saved timecode across reloads", async ({ page }) => {
  await openUniversity(page, "mit-usa-cambridge", { lang: "eng", mockVideos: SAMPLE_VIDEOS_PAYLOAD });
  const cover = page.locator("#detailCover");
  await cover.locator('.d-cover-mode [data-cover-mode="video"]').click();
  await expect(cover.locator(".d-cover-video")).toBeVisible();

  // Select student_life category and seed a saved timecode for M7lc1UVf-VE.
  await page.locator('.d-cover-video-categories [data-video-category="student_life"]').click();
  await expect(cover.locator(".d-cover-video-title")).toHaveText("Day in the Life at MIT");
  await page.evaluate(() => {
    localStorage.setItem("unisearch_uni_video_progress_v1", JSON.stringify({
      "M7lc1UVf-VE": { time: 95, updatedAt: Date.now() },
    }));
  });

  // Reload the page -> opens directly in Video mode on the same category & video with resume badge.
  await page.reload();
  await expect(page.locator("#detailCard")).toBeVisible();
  await expect(page.locator("#detailName")).not.toBeEmpty();
  await expect(page.locator("#siteInitialLoader")).toBeHidden();
  await expect(cover).toHaveClass(/\bis-cover-video\b/);
  await expect(cover.locator(".d-cover-video-title")).toHaveText("Day in the Life at MIT");
  await expect(cover.locator(".d-cover-video-meta-badge--resume")).toContainText("1:35");

  await cover.locator(".d-cover-video-facade").click();
  await expect(cover.locator(".d-cover-video-iframe")).toHaveAttribute("src", /start=95/);
});

test("mobile video layout stacks controls outside the 16:9 frame without horizontal overflow", async ({ page }) => {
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
});

test("opens universities directly in Video mode when cover priority puts video first in Settings", async ({ page }) => {
  await openUniversity(page, "mit-usa-cambridge", { lang: "eng", mockVideos: SAMPLE_VIDEOS_PAYLOAD });
  const cover = page.locator("#detailCover");
  await expect(cover).not.toHaveClass(/\bis-cover-video\b/);

  // Open Settings and move Video to priority #1 via the reorderable priority list.
  await page.locator("#settingsBtn").click();
  await page.locator('[data-settings-section="browsing"]').click();
  const priorityList = page.locator("#settingCoverPriority");
  await expect(priorityList).toBeVisible();
  const videoRow = priorityList.locator('.settings-priority-item[data-order-value="video"]');
  await videoRow.locator('[data-move="-1"]').click();
  await videoRow.locator('[data-move="-1"]').click();
  await expect(priorityList.locator(".settings-priority-item").first()).toHaveAttribute("data-order-value", "video");
  await page.locator("#settingsCloseBtn").click();

  await expect(cover).toHaveClass(/\bis-cover-video\b/);
  await expect(cover.locator(".d-cover-video")).toBeVisible();
  await expect(cover.locator(".d-cover-video-title")).toHaveText("MIT Campus Tour");

  // Reloading keeps Video as #1 priority and opens straight in Video mode.
  await page.reload();
  await expect(page.locator("#detailCard")).toBeVisible();
  await expect(page.locator("#siteInitialLoader")).toBeHidden();
  await expect(cover).toHaveClass(/\bis-cover-video\b/);
});

test("preserves selected video and category across language switches", async ({ page }) => {
  const multiLangPayload = {
    schema_version: "university-videos-1.0",
    videos: {
      "mit-usa-cambridge": [
        { id: "dQw4w9WgXcQ", title: "MIT Campus EN 1", languages: ["en"], category: "campus", channel: "MIT" },
        { id: "M7lc1UVf-VE", title: "MIT Lecture EN 2", languages: ["en"], category: "lectures", channel: "MIT" },
        { id: "aqz-KE-bpKQ", title: "MIT Campus RU 1", languages: ["ru"], category: "campus", channel: "MIT RU" },
        { id: "r7R8ewU1Wqc", title: "MIT Overview RU 2", languages: ["ru"], category: "overview", channel: "MIT RU" },
      ],
    },
  };
  await openUniversity(page, "mit-usa-cambridge", { lang: "eng", mockVideos: multiLangPayload });
  const cover = page.locator("#detailCover");
  await cover.locator('.d-cover-mode [data-cover-mode="video"]').click();
  await expect(page.locator(".d-cover-video-categories")).toBeVisible();

  // Select 2nd video in EN ("All"), switch to RU, select 2nd video in RU ("All"), then switch back to EN -> remembers 2nd EN video.
  await page.locator('.d-cover-video-queue-item[data-video-index="1"]').click();
  await expect(cover.locator(".d-cover-video-title")).toHaveText("MIT Lecture EN 2");
  const langTrigger = cover.locator(".d-cover-video-lang .custom-select-trigger--language");
  await langTrigger.click();
  await cover.locator('.d-cover-video-lang .custom-option[data-value="ru"]').click();
  await page.locator('.d-cover-video-queue-item[data-video-index="1"]').click();
  await expect(cover.locator(".d-cover-video-title")).toHaveText("MIT Overview RU 2");

  await langTrigger.click();
  await cover.locator('.d-cover-video-lang .custom-option[data-value="en"]').click();
  await expect(cover.locator(".d-cover-video-title")).toHaveText("MIT Lecture EN 2");

  await langTrigger.click();
  await cover.locator('.d-cover-video-lang .custom-option[data-value="ru"]').click();
  await expect(cover.locator(".d-cover-video-title")).toHaveText("MIT Overview RU 2");

  // Pick "campus" in RU, then switch to EN (which also has "campus") -> category stays "campus".
  await page.locator('.d-cover-video-categories [data-video-category="campus"]').click();
  await expect(cover.locator(".d-cover-video-title")).toHaveText("MIT Campus RU 1");
  await langTrigger.click();
  await cover.locator('.d-cover-video-lang .custom-option[data-value="en"]').click();
  await expect(page.locator('.d-cover-video-categories [data-video-category="campus"]')).toHaveAttribute("aria-pressed", "true");
  await expect(cover.locator(".d-cover-video-title")).toHaveText("MIT Campus EN 1");
});

test("skips mismatched cover morph and animates map-to-map transitions with recenter on return", async ({ page }) => {
  // Stub OSM tiles cleanly with a tiny transparent PNG so map previews and Leaflet load fast and deterministically.
  const transparentPng = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
    "base64",
  );
  await page.route("https://tile.openstreetmap.org/**", (route) => route.fulfill({
    status: 200,
    contentType: "image/png",
    body: transparentPng,
  }));

  // 1) Photo card -> Map-priority university page: mismatched cover modes must NOT run a photo morph.
  await page.addInitScript(() => {
    localStorage.setItem("unisearch_lang", "eng");
    localStorage.setItem("unisearch_settings_cache_v1", JSON.stringify([
      { key: "preferred_university_cover", type: "order", value: ["map", "photo", "video"] },
    ]));
  });
  await page.goto("/index.html?q=MIT");
  await expect(page.locator("#siteInitialLoader")).toBeHidden();
  const mitCard = page.locator('.uni-card[data-uni-id="mit-usa-cambridge"]');
  await expect(mitCard.locator("img.uni-media-img")).toBeVisible();
  await expect(mitCard).toHaveAttribute("data-has-coords", "1");

  await page.evaluate(() => {
    window.__coverMorphStageSeen = false;
    const obs = new MutationObserver((records) => {
      for (const r of records) {
        for (const node of r.addedNodes) {
          if (node instanceof HTMLElement && node.classList.contains("vt-uni-cover-stage")) {
            window.__coverMorphStageSeen = true;
          }
        }
      }
    });
    obs.observe(document.body, { childList: true });
  });

  await mitCard.locator("a.uni-card-link-overlay").click();
  await expect(page.locator("#detailCard")).toBeVisible();
  await expect(page.locator("#detailCover")).toHaveClass(/\bis-cover-map\b/);
  expect(await page.evaluate(() => window.__coverMorphStageSeen)).toBe(false);

  // 2) Map card (no campus photo) -> Map university page -> pan far away -> Back recenters and morphs map -> map.
  await page.goto("/index.html?q=KIMEP");
  await expect(page.locator("#siteInitialLoader")).toBeHidden();
  const kimepCard = page.locator('.uni-card[data-uni-id="kimep-university-kaz-almaty"]');
  await expect(kimepCard.locator(".uni-media-map")).toBeVisible();
  await expect(kimepCard.locator(".uni-media-map")).toHaveAttribute("data-map-lat", /\d/);

  await page.evaluate(() => {
    window.__mapMorphStageCount = 0;
    const obs = new MutationObserver((records) => {
      for (const r of records) {
        for (const node of r.addedNodes) {
          if (node instanceof HTMLElement && node.classList.contains("vt-uni-cover-stage") && node.querySelector(".vt-uni-cover-map-tiles")) {
            window.__mapMorphStageCount += 1;
          }
        }
      }
    });
    obs.observe(document.body, { childList: true });
  });

  await kimepCard.locator("a.uni-card-link-overlay").click();
  await expect(page.locator("#detailCard")).toBeVisible();
  const cover = page.locator("#detailCover");
  await expect(cover).toHaveClass(/\bis-cover-map\b/);
  await expect(cover.locator(".d-cover-map.is-mounted")).toBeVisible();
  expect(await page.evaluate(() => window.__mapMorphStageCount)).toBeGreaterThanOrEqual(1);

  // Pan the map far enough off-campus that the edge recenter button appears (start clear of the centered campus pin).
  await expect(cover.locator(".d-cover-handoff")).toHaveCount(0);
  const mapBox = await cover.locator(".d-cover-map-canvas").boundingBox();
  const startX = mapBox.x + mapBox.width * 0.72;
  const startY = mapBox.y + mapBox.height * 0.5;
  for (let i = 0; i < 3; i += 1) {
    await page.mouse.move(startX, startY);
    await page.mouse.down();
    await page.mouse.move(startX - 420, startY - 120, { steps: 10 });
    await page.mouse.up();
  }
  await expect(cover.locator(".d-cover-map-recenter")).toBeVisible();

  // Click Back -> map recenters onto campus first, then runs the reverse map-to-map morph into the catalog card.
  const morphsBeforeReturn = await page.evaluate(() => window.__mapMorphStageCount);
  await page.locator("#detailBackBtn").click();
  await expect(page.locator("#universitiesList")).toBeVisible();
  await expect(page.locator('.uni-card[data-uni-id="kimep-university-kaz-almaty"] .uni-media-map')).toBeVisible();
  expect(await page.evaluate(() => window.__mapMorphStageCount)).toBeGreaterThan(morphsBeforeReturn);
  await expect(page.locator(".vt-uni-cover-stage")).toHaveCount(0);
  await expect(page.locator(".vt-uni-cover-hidden")).toHaveCount(0);
});

test("preserves live view mode, pagination, map rail scroll, map-to-map reverse morph, and clean non-UniFit popups on Back without reloading", async ({ page }) => {
  const transparentPng = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
    "base64",
  );
  await page.route("https://tile.openstreetmap.org/**", (route) => route.fulfill({
    status: 200,
    contentType: "image/png",
    body: transparentPng,
  }));

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.addInitScript(() => {
    localStorage.setItem("unisearch_ui_language_v1", "eng");
    localStorage.setItem("unisearch_universities_tour_seen_v1", "1");
    localStorage.setItem("unisearch_settings_cache_v1", JSON.stringify([
      { key: "preferred_university_cover", type: "order", value: ["map", "photo", "video"] },
    ]));
    localStorage.removeItem("unisearch_filters");
  });

  // 1) Start in List mode sorted by Global Rank, go to Page 2, open a university, and press Back -> must return to Page 2 in List mode.
  await page.goto("/index.html?sort=rank_asc&view=list");
  await expect(page.locator("#siteInitialLoader")).toBeHidden();
  await expect(page.locator("#universitiesList .uni-card:not(.is-skeleton)").first()).toBeVisible();
  await page.locator('#pagination button.page-btn--num[data-page="2"]').click();
  await expect(page.locator('#pagination button.page-btn--num[data-page="2"]')).toHaveAttribute("aria-current", "page");
  await expect(page).toHaveURL(/[?&]page=2\b/);

  const page2FirstCard = page.locator("#universitiesList .uni-card:not(.is-skeleton)").first();
  const page2FirstId = await page2FirstCard.getAttribute("data-uni-id");
  await page2FirstCard.locator("a.uni-card-link-overlay").click();
  await expect(page.locator("#detailCard")).toBeVisible();
  await page.locator("#detailBackBtn").click();
  await expect(page.locator("#universitiesList")).toBeVisible();
  await expect(page).toHaveURL(/[?&]page=2\b/);
  await expect(page.locator('#pagination button.page-btn--num[data-page="2"]')).toHaveAttribute("aria-current", "page");
  await expect(page.locator(`#universitiesList .uni-card[data-uni-id="${page2FirstId}"]`)).toBeVisible();

  // 2) Switch List -> Map WITHOUT refreshing, scroll map rail, open NUS (map cover), press Back -> returns to Map with reverse map morph & restored rail scroll.
  await page.locator("#viewMapBtn").click();
  await expect(page.locator("#mapStage")).toBeVisible();
  await expect(page).toHaveURL(/[?&]view=map\b/);
  await expect(page.locator("#mapResultsPanel .u-map-results-list .uni-card").first()).toBeVisible();

  // Scroll map results rail down and verify NUS card in rail/popup has no UniFit status badge under rank_asc.
  await page.evaluate(() => {
    const rail = document.querySelector("#mapResultsPanel .u-map-results-list");
    if (rail) rail.scrollTop = 260;
  });
  const nusRailCard = page.locator('#mapResultsPanel .uni-card[data-uni-id="national-university-of-singapore-sg-singapore"]');
  await expect(nusRailCard).toBeVisible();
  await expect(nusRailCard.locator(".uni-card-statuses")).toHaveCount(0);

  await page.evaluate(() => {
    window.__reverseMapMorphSeen = 0;
    const obs = new MutationObserver((records) => {
      for (const r of records) {
        for (const node of r.addedNodes) {
          if (node instanceof HTMLElement && node.classList.contains("vt-uni-cover-stage") && node.querySelector(".vt-uni-cover-map-tiles")) {
            window.__reverseMapMorphSeen += 1;
          }
        }
      }
    });
    obs.observe(document.body, { childList: true });
  });

  // First click selects NUS & opens its popup; check popup has zero UniFit badges; second click opens detail page.
  await nusRailCard.click();
  const popupCard = page.locator('.custom-map-popup .uni-card[data-uni-id="national-university-of-singapore-sg-singapore"]');
  await expect(popupCard).toBeVisible();
  await expect(popupCard.locator(".uni-card-statuses")).toHaveCount(0);

  await nusRailCard.locator("a.uni-details").click();
  await expect(page.locator("#detailCard")).toBeVisible();
  await expect(page.locator("#detailCover")).toHaveClass(/\bis-cover-map\b/);
  await expect(page.locator("#detailCover .d-cover-map.is-mounted")).toBeVisible();

  const morphsBeforeBack = await page.evaluate(() => window.__reverseMapMorphSeen);
  await page.locator("#detailBackBtn").click();
  await expect(page.locator("#mapStage")).toBeVisible();
  await expect(page).toHaveURL(/[?&]view=map\b/);
  expect(await page.evaluate(() => window.__reverseMapMorphSeen)).toBeGreaterThan(morphsBeforeBack);
  await expect.poll(async () => page.evaluate(() => {
    const rail = document.querySelector("#mapResultsPanel .u-map-results-list");
    return rail ? Math.round(rail.scrollTop) : 0;
  })).toBeGreaterThanOrEqual(200);

  // 3) Switch Map -> List WITHOUT refreshing, open a university, press Back -> must stay in List mode (not jump back to Map).
  await page.locator("#viewListBtn").click();
  await expect(page.locator("#universitiesList")).toBeVisible();
  await expect(page).toHaveURL(/[?&]view=list\b/);
  await page.locator("#universitiesList .uni-card:not(.is-skeleton) a.uni-card-link-overlay").first().click();
  await expect(page.locator("#detailCard")).toBeVisible();
  await page.locator("#detailBackBtn").click();
  await expect(page.locator("#universitiesList")).toBeVisible();
  await expect(page.locator("#mapStage")).toBeHidden();
  await expect(page).toHaveURL(/[?&]view=list\b/);
});

test("reverse photo cover morphs back into the open catalog map popup without flicker", async ({ page }) => {
  const transparentPng = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
    "base64",
  );
  await page.route("https://tile.openstreetmap.org/**", (route) => route.fulfill({
    status: 200,
    contentType: "image/png",
    body: transparentPng,
  }));

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.addInitScript(() => {
    localStorage.setItem("unisearch_ui_language_v1", "eng");
    localStorage.setItem("unisearch_universities_tour_seen_v1", "1");
    localStorage.setItem("unisearch_settings_cache_v1", JSON.stringify([
      { key: "preferred_university_cover", type: "order", value: ["photo", "map", "video"] },
    ]));
    localStorage.removeItem("unisearch_filters");
  });

  await page.goto("/index.html?view=map&sort=rank_asc", { waitUntil: "domcontentloaded" });
  await expect(page.locator("#siteInitialLoader")).toBeHidden();
  await expect(page.locator("#mapStage")).toBeVisible();
  await expect(page.locator("#mapContainer")).toHaveClass(/\bleaflet-container\b/);

  const nusRailCard = page.locator('#mapResultsPanel .uni-card[data-uni-id="national-university-of-singapore-sg-singapore"]');
  await expect(nusRailCard).toBeVisible();
  await nusRailCard.click();

  const popupCard = page.locator('.custom-map-popup .uni-card[data-uni-id="national-university-of-singapore-sg-singapore"]');
  await expect(popupCard).toBeVisible();
  await expect(popupCard.locator("img.uni-media-img")).toBeVisible();
  await expect.poll(async () => popupCard.locator("img.uni-media-img").evaluate((img) => img.complete && img.naturalWidth > 0)).toBe(true);
  const originalPopupImage = await popupCard.locator("img.uni-media-img").elementHandle();
  expect(originalPopupImage).toBeTruthy();

  await popupCard.locator("a.uni-card-link-overlay").click();
  await expect(page.locator("#detailCard")).toBeVisible();
  await expect(page.locator("#detailCover")).not.toHaveClass(/\bis-cover-map\b/);
  const detailImg = page.locator("#detailCover .d-gallery-preview-media > img:not([hidden])");
  await expect(detailImg).toBeVisible();
  await expect.poll(async () => detailImg.evaluate((img) => img.complete && img.naturalWidth > 0)).toBe(true);

  await page.evaluate(() => {
    window.__reversePhotoMapMorphSeen = 0;
    window.__popupStandInSeen = 0;
    const obs = new MutationObserver((records) => {
      for (const r of records) {
        for (const node of r.addedNodes) {
          if (!(node instanceof HTMLElement)) continue;
          if (node.classList.contains("vt-uni-cover-stage") && node.querySelector("img.vt-uni-cover-img")) {
            window.__reversePhotoMapMorphSeen += 1;
          }
        }
      }
    });
    obs.observe(document.documentElement, { childList: true, subtree: true });
  });

  await page.locator("#detailBackBtn").click();
  await expect(page.locator("#mapStage")).toBeVisible();
  await expect(page).toHaveURL(/[?&]view=map\b/);
  expect(await page.evaluate(() => window.__reversePhotoMapMorphSeen)).toBeGreaterThan(0);
  expect(await originalPopupImage.evaluate((img) => {
    const rect = img.getBoundingClientRect();
    return img.isConnected && img.complete && img.naturalWidth > 0 && rect.width > 0 && rect.height > 0;
  })).toBe(true);

  // The parked map reuses its live popup image; no cloned popup stand-in is needed on this path.
  await expect(page.locator('.leaflet-popup-pane .custom-map-popup .uni-card[data-uni-id="national-university-of-singapore-sg-singapore"]')).toBeVisible();
  await expect(page.locator("#mapContainer .d-cover-handoff--map-popup")).toHaveCount(0);
});
