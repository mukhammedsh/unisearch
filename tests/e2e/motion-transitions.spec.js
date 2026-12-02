// Transition motion (stage 3 of docs/superpowers/specs/2026-11-25-motion-system-design.md).
const { test, expect } = require("./helpers/coverage-test.cjs");
const { installMotionRecorder, motionSeen } = require("./helpers/motion");

async function openUniversity(page, reducedMotion, id = "mit-usa-cambridge") {
  await page.emulateMedia({ reducedMotion });
  await page.addInitScript(() => {
    localStorage.setItem("unisearch_ui_language_v1", "eng");
    localStorage.setItem("unisearch_universities_tour_seen_v1", "1");
  });
  await page.goto(`/university.html?id=${id}`);
  await expect(page.locator("#siteInitialLoader")).toBeHidden();
  await expect(page.locator(".d-tab-btn").nth(1)).toBeVisible();
}

test("university tabs slide in from the side they come from", async ({ page }) => {
  await openUniversity(page, "no-preference");
  await installMotionRecorder(page);
  await page.locator(".d-tab-btn").nth(1).click();
  await expect.poll(() => motionSeen(page, "motion-tab-forward")).toBe(true);
  await page.locator(".d-tab-btn").nth(1).press("Home");
  await expect.poll(() => motionSeen(page, "motion-tab-back")).toBe(true);
});

test("university tabs switch instantly with reduced motion", async ({ page }) => {
  await openUniversity(page, "reduce");
  await page.locator(".d-tab-btn").nth(1).click();
  const running = await page.locator(".d-tab-pane.active").evaluate((el) => el.getAnimations().length);
  expect(running).toBe(0);
});

test("comparison steps move in their direction and re-renders stay still", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.addInitScript(() => {
    localStorage.setItem("unisearch_ui_language_v1", "eng");
    localStorage.setItem("unisearch_universities_tour_seen_v1", "1");
  });
  await page.goto("/compare.html?lang=eng&ids=university-of-oxford-uk-oxford,kimep-university-kaz-almaty");
  const back = page.locator('[data-action="back-to-tracks"]');
  await expect(back).toBeVisible();
  await installMotionRecorder(page);

  await back.click();
  await expect(page.locator(".compare-config-column").first()).toBeVisible();
  await expect.poll(() => motionSeen(page, "motion-tab-back")).toBe(true);

  await page.evaluate(() => { window.__motionSeen = []; });
  await page.goBack();
  await expect(back).toBeVisible();
  await expect.poll(() => motionSeen(page, "motion-tab-forward")).toBe(true);
});

/** Records the pseudo-elements, wall-clock duration, and mounted detail card state for each View Transition. */
async function recordViewTransitions(page) {
  await page.evaluate(() => {
    window.__vtNames = [];
    window.__vtDurations = [];
    window.__vtCardStates = [];
    const original = document.startViewTransition.bind(document);
    document.startViewTransition = (callback) => {
      const startedAt = performance.now();
      const transition = original(async () => {
        await callback();
        const card = document.getElementById("detailCard");
        if (card?.classList.contains("is-mounted")) {
          const style = getComputedStyle(card);
          window.__vtCardStates.push({ opacity: style.opacity, animationName: style.animationName });
        }
      });
      transition.ready.then(() => {
        window.__vtNames.push(...document.getAnimations().map((animation) => animation.effect?.pseudoElement).filter(Boolean));
      }).catch(() => {});
      transition.finished.then(() => {
        window.__vtDurations.push(Math.round(performance.now() - startedAt));
      }).catch(() => {});
      return transition;
    };
  });
}

async function openCatalogForCards(page, reducedMotion) {
  await page.emulateMedia({ reducedMotion });
  await page.addInitScript(() => {
    localStorage.setItem("unisearch_ui_language_v1", "eng");
    localStorage.setItem("unisearch_universities_tour_seen_v1", "1");
  });
  await page.goto("/index.html");
  await expect(page.locator(".uni-card:not(.is-skeleton) .uni-media-img").first()).toBeVisible();
}

test("opening a university from its card carries the photo into the cover", async ({ page }) => {
  await openCatalogForCards(page, "no-preference");
  const card = page.locator(".uni-card:not(.is-skeleton)").filter({ has: page.locator(".uni-media-img") }).first();
  await expect.poll(() => card.locator(".uni-media-img").evaluate((img) => img.complete && img.naturalWidth > 0)).toBe(true);
  await recordViewTransitions(page);
  const errors = [];
  page.on("console", (message) => { if (message.type() === "error") errors.push(message.text()); });

  await card.locator(".uni-card-link-overlay").click();
  await expect(page.locator("body")).toHaveAttribute("data-page", "university");
  await expect.poll(() => page.evaluate(() => window.__vtNames || [])).toContain("::view-transition-group(uni-cover)");
  await expect.poll(() => page.evaluate(() => window.__vtDurations?.[0] ?? 0)).toBeGreaterThanOrEqual(180);

  const cover = page.locator("#detailCover");
  await expect(cover.locator(".d-gallery-preview img")).toBeVisible();
  await expect(cover.locator(".d-cover-handoff")).toHaveCount(0);
  await expect(page.locator(".vt-uni-cover")).toHaveCount(0);
  await expect(page.locator(".vt-uni-cover-stage")).toHaveCount(0);
  await expect(page.locator(".vt-uni-cover-hidden")).toHaveCount(0);
  await expect(page.locator(".has-cover-morph")).toHaveCount(0);
  expect(errors.filter((text) => /view.?transition/i.test(text))).toEqual([]);
});

test("a card without a photo or map preview opens with the plain page fade", async ({ page }) => {
  await openCatalogForCards(page, "no-preference");
  const card = page.locator(".uni-card:not(.is-skeleton)").filter({ hasNot: page.locator(".uni-media-img, .uni-media-map") }).first();
  test.skip(await card.count() === 0, "every catalog card on the first page has a photo or map preview");
  await recordViewTransitions(page);
  await card.locator(".uni-card-link-overlay").click();
  await expect(page.locator("body")).toHaveAttribute("data-page", "university");
  await page.waitForTimeout(400);
  expect(await page.evaluate(() => window.__vtNames || [])).not.toContain("::view-transition-group(uni-cover)");
});

test("the loading cover has the same box as the university cover", async ({ page }) => {
  for (const viewport of [{ width: 1280, height: 800 }, { width: 900, height: 900 }, { width: 390, height: 844 }]) {
    await page.setViewportSize(viewport);
    await openUniversity(page, "reduce");
    const heights = await page.evaluate(() => {
      const loading = document.getElementById("detailLoading");
      loading.classList.add("is-visible");
      const skeletonNode = loading.querySelector(".d-loading-cover");
      const skeleton = Math.round(skeletonNode.getBoundingClientRect().height);
      const skeletonRadius = getComputedStyle(skeletonNode).borderTopLeftRadius;
      loading.classList.remove("is-visible");
      const coverNode = document.getElementById("detailCover");
      return {
        skeleton,
        cover: Math.round(coverNode.getBoundingClientRect().height),
        skeletonRadius,
        coverRadius: getComputedStyle(coverNode).borderTopLeftRadius,
      };
    });
    expect(Math.abs(heights.skeleton - heights.cover), `${viewport.width}px`).toBeLessThanOrEqual(1);
    // The carried photo lands with the cover's corners, so nothing snaps when the page mounts.
    expect(heights.skeletonRadius, `${viewport.width}px`).toBe(heights.coverRadius);
  }
});

test("guide sections come in from their direction", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.addInitScript(() => localStorage.setItem("unisearch_ui_language_v1", "eng"));
  await page.goto("/guide.html");
  const next = page.locator(".guide-section-navigation__button--next");
  await expect(next).toBeVisible();
  await installMotionRecorder(page);
  await next.click();
  await expect.poll(() => motionSeen(page, "motion-tab-forward")).toBe(true);
  await page.locator(".guide-section-navigation__button--previous").click();
  await expect.poll(() => motionSeen(page, "motion-tab-back")).toBe(true);
  expect(await motionSeen(page, "motion-state-pulse")).toBe(false);
});

async function openFirstCatalogCardWithPhoto(page, { scrollY = 0, selector = ".uni-card:not(.is-skeleton)" } = {}) {
  await openCatalogForCards(page, "no-preference");
  if (scrollY > 0) {
    await page.evaluate((y) => window.scrollTo(0, y), scrollY);
  }
  const card = page.locator(selector).filter({ has: page.locator(".uni-media-img") }).first();
  await card.scrollIntoViewIfNeeded();
  await expect.poll(() => card.locator(".uni-media-img").evaluate((img) => img.complete && img.naturalWidth > 0)).toBe(true);
  const uniId = await card.getAttribute("data-uni-id");
  const catalogScroll = await page.evaluate(() => Math.round(window.scrollY));
  await recordViewTransitions(page);
  await card.locator(".uni-card-link-overlay").click();
  await expect(page.locator("body")).toHaveAttribute("data-page", "university");
  await expect(page.locator("#detailCard")).toHaveClass(/is-mounted/);
  const coverImg = page.locator("#detailCover .d-gallery-preview img");
  await expect(coverImg).toBeVisible();
  await expect.poll(() => coverImg.evaluate((img) => img.complete && img.naturalWidth > 0)).toBe(true);
  return { uniId, catalogScroll };
}

test("returning via the back button morphs the cover back into its catalog card and keeps scroll", async ({ page }) => {
  const { catalogScroll } = await openFirstCatalogCardWithPhoto(page, { scrollY: 220 });
  await expect.poll(() => page.evaluate(() => (window.__vtDurations || []).length)).toBeGreaterThan(0);
  await page.evaluate(() => {
    window.__vtNames = [];
    window.__vtDurations = [];
  });

  await page.locator("#detailBackBtn").click();
  await expect(page.locator("body")).toHaveAttribute("data-page", "universities");
  await expect.poll(() => page.evaluate(() => window.__vtNames || [])).toContain("::view-transition-group(uni-cover)");
  await expect.poll(() => page.evaluate(() => window.__vtDurations?.[0] ?? 0)).toBeGreaterThanOrEqual(180);
  await expect(page.locator(".vt-uni-cover")).toHaveCount(0);
  await expect(page.locator(".vt-uni-cover-stage")).toHaveCount(0);
  await expect(page.locator(".vt-uni-cover-hidden")).toHaveCount(0);
  await expect(page.locator(".has-cover-morph")).toHaveCount(0);
  await expect.poll(() => page.evaluate((expected) => Math.abs(window.scrollY - expected), catalogScroll), { timeout: 2000 }).toBeLessThanOrEqual(4);
  if (catalogScroll > 0) {
    expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
  }
});

test("returning via browser back morphs the cover back into its catalog card", async ({ page }) => {
  await openFirstCatalogCardWithPhoto(page);
  await expect.poll(() => page.evaluate(() => (window.__vtDurations || []).length)).toBeGreaterThan(0);
  await page.evaluate(() => {
    window.__vtNames = [];
    window.__vtDurations = [];
  });

  await page.goBack();
  await expect(page.locator("body")).toHaveAttribute("data-page", "universities");
  await expect.poll(() => page.evaluate(() => window.__vtNames || [])).toContain("::view-transition-group(uni-cover)");
  await expect.poll(() => page.evaluate(() => window.__vtDurations?.[0] ?? 0)).toBeGreaterThanOrEqual(180);
  await expect(page.locator(".vt-uni-cover")).toHaveCount(0);
});

test("returning when the cover is scrolled out of view uses the plain page fade", async ({ page }) => {
  await openFirstCatalogCardWithPhoto(page);
  await page.evaluate(() => {
    window.scrollTo(0, 1200);
    window.__vtNames = [];
  });
  await expect.poll(() => page.evaluate(() => document.getElementById("detailCover").getBoundingClientRect().bottom)).toBeLessThan(0);

  await page.goBack();
  await expect(page.locator("body")).toHaveAttribute("data-page", "universities");
  await expect.poll(() => page.evaluate(() => window.__vtNames || [])).toContain("::view-transition-group(root)");
  expect(await page.evaluate(() => window.__vtNames || [])).not.toContain("::view-transition-group(uni-cover)");
  await expect(page.locator(".vt-uni-cover")).toHaveCount(0);
});

test("returning when the cover is in map mode uses the plain page fade", async ({ page }) => {
  await openFirstCatalogCardWithPhoto(page);
  const mapModeBtn = page.locator('#detailCover [data-cover-mode="map"]');
  test.skip(await mapModeBtn.count() === 0, "cover map switch unavailable for this university");
  await mapModeBtn.click();
  await expect(page.locator("#detailCover .d-cover-map")).toBeVisible();
  await page.evaluate(() => { window.__vtNames = []; });

  await page.locator("#detailBackBtn").click();
  await expect(page.locator("body")).toHaveAttribute("data-page", "universities");
  await expect.poll(() => page.evaluate(() => window.__vtNames || [])).toContain("::view-transition-group(root)");
  expect(await page.evaluate(() => window.__vtNames || [])).not.toContain("::view-transition-group(uni-cover)");
  await expect(page.locator(".vt-uni-cover")).toHaveCount(0);
});

test("reopening a cached university morphs directly into the mounted page without flashing the loading skeleton", async ({ page }) => {
  const nonReviewedSelector = [
    ".uni-card:not(.is-skeleton)",
    ':not([data-uni-id="mit-usa-cambridge"])',
    ':not([data-uni-id="imperial-college-london-uk"])',
    ':not([data-uni-id="stanford-university-usa-ca"])',
    ':not([data-uni-id="nazarbayev-university-kaz-astana"])',
  ].join("");
  const { uniId } = await openFirstCatalogCardWithPhoto(page, { selector: nonReviewedSelector });
  await expect.poll(() => page.evaluate(() => (window.__vtDurations || []).length)).toBeGreaterThan(0);
  await page.locator("#detailBackBtn").click();
  await expect(page.locator("body")).toHaveAttribute("data-page", "universities");
  await expect.poll(() => page.evaluate(() => (window.__vtDurations || []).length)).toBeGreaterThan(1);

  const card = page.locator(`.uni-card[data-uni-id="${uniId}"]`);
  await expect(card).toBeVisible();
  await expect.poll(() => card.locator(".uni-media-img").evaluate((img) => img.complete && img.naturalWidth > 0)).toBe(true);

  await page.evaluate(() => {
    window.__vtNames = [];
    window.__vtDurations = [];
    window.__vtCardStates = [];
    window.__loadingShown = false;
    const observer = new MutationObserver(() => {
      const loading = document.getElementById("detailLoading");
      if (loading?.classList.contains("is-visible")) window.__loadingShown = true;
    });
    observer.observe(document.body, { subtree: true, attributes: true, attributeFilter: ["class"], childList: true });
    window.__loadingObserver = observer;
  });

  await card.locator(".uni-card-link-overlay").click();
  await expect(page.locator("body")).toHaveAttribute("data-page", "university");
  await expect(page.locator("#detailCard")).toHaveClass(/is-mounted/);
  await expect.poll(() => page.evaluate(() => window.__vtNames || [])).toContain("::view-transition-group(uni-cover)");
  await expect.poll(() => page.evaluate(() => window.__vtDurations?.[0] ?? 0)).toBeGreaterThanOrEqual(180);
  expect(await page.evaluate(() => window.__vtCardStates?.[0])).toEqual({ opacity: "1", animationName: "none" });
  expect(await page.evaluate(() => {
    window.__loadingObserver?.disconnect();
    return window.__loadingShown;
  })).toBe(false);
});

test("returning to the catalog skips view transitions when reduced motion is enabled", async ({ page }) => {
  await openCatalogForCards(page, "reduce");
  const card = page.locator(".uni-card:not(.is-skeleton)").filter({ has: page.locator(".uni-media-img") }).first();
  await card.locator(".uni-card-link-overlay").click();
  await expect(page.locator("body")).toHaveAttribute("data-page", "university");
  await expect(page.locator("#detailCard")).toHaveClass(/is-mounted/);

  await page.evaluate(() => {
    window.__vtStarted = false;
    const original = document.startViewTransition?.bind(document);
    if (original) {
      document.startViewTransition = (cb) => {
        window.__vtStarted = true;
        return original(cb);
      };
    }
  });
  await page.locator("#detailBackBtn").click();
  await expect(page.locator("body")).toHaveAttribute("data-page", "universities");
  expect(await page.evaluate(() => window.__vtStarted)).toBe(false);
});

test("first-click forward morph mounts seeded university card without cover placeholder or skeleton flash", async ({ page }) => {
  await openCatalogForCards(page, "no-preference");
  const card = page.locator(".uni-card:not(.is-skeleton)").filter({ has: page.locator(".uni-media-img") }).first();
  await expect.poll(() => card.locator(".uni-media-img").evaluate((img) => img.complete && img.naturalWidth > 0)).toBe(true);

  await page.evaluate(() => {
    window.__loadingShown = false;
    window.__placeholderBgDuringMorph = null;
    window.__spinnerVisibleWithHandoff = false;
    const checkState = () => {
      const loading = document.getElementById("detailLoading");
      if (loading?.classList.contains("is-visible")) {
        window.__loadingShown = true;
      }
      const cover = document.getElementById("detailCover");
      if (cover && (cover.classList.contains("has-cover-morph") || cover.querySelector(".d-cover-handoff"))) {
        const bg = getComputedStyle(cover).backgroundColor;
        if (bg !== "rgba(0, 0, 0, 0)" && bg !== "transparent") {
          window.__placeholderBgDuringMorph = bg;
        }
        const spinner = cover.querySelector(".d-gallery-preview-media > .ui-spinner");
        if (spinner && getComputedStyle(spinner).display !== "none") {
          window.__spinnerVisibleWithHandoff = true;
        }
      }
    };
    const observer = new MutationObserver(checkState);
    observer.observe(document.body, { subtree: true, attributes: true, attributeFilter: ["class"], childList: true });
    window.__seedMorphObserver = observer;
  });

  await card.locator(".uni-card-link-overlay").click();
  await expect(page.locator("body")).toHaveAttribute("data-page", "university");
  await expect(page.locator("#detailCard")).toHaveClass(/is-mounted/);
  await expect(page.locator("#detailCover .d-gallery-preview img")).toBeVisible();
  await expect(page.locator("#detailCover .d-cover-handoff")).toHaveCount(0);
  await expect(page.locator(".vt-uni-cover")).toHaveCount(0);
  await expect(page.locator(".vt-uni-cover-stage")).toHaveCount(0);
  await expect(page.locator(".has-cover-morph")).toHaveCount(0);

  const probe = await page.evaluate(() => {
    window.__seedMorphObserver?.disconnect();
    return {
      loadingShown: window.__loadingShown,
      placeholderBgDuringMorph: window.__placeholderBgDuringMorph,
      spinnerVisibleWithHandoff: window.__spinnerVisibleWithHandoff,
    };
  });
  expect(probe.loadingShown).toBe(false);
  expect(probe.placeholderBgDuringMorph).toBeNull();
  expect(probe.spinnerVisibleWithHandoff).toBe(false);
});

test("forward and reverse cover morphs from catalog map mode clean up without cover placeholder", async ({ page }) => {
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
    localStorage.removeItem("unisearch_filters");
  });
  await page.goto("/index.html?view=map&sort=rank_asc");
  await expect(page.locator("#mapStage")).toBeVisible();
  const firstRailCard = page.locator("#mapResultsPanel .u-map-results-list .uni-card:not(.is-skeleton)").first();
  await expect(firstRailCard).toBeVisible();
  const uniId = await firstRailCard.getAttribute("data-uni-id");

  await firstRailCard.click();
  const popup = page.locator(`.leaflet-popup .uni-card[data-uni-id="${uniId}"]`);
  await expect(popup).toBeVisible();
  const popupImg = popup.locator("img.uni-media-img");
  if (await popupImg.count() > 0) {
    await expect.poll(() => popupImg.evaluate((img) => img.complete && img.naturalWidth > 0)).toBe(true);
  }

  await recordViewTransitions(page);
  await page.evaluate(() => {
    window.__loadingShown = false;
    window.__placeholderBgDuringMorph = null;
    const observer = new MutationObserver(() => {
      if (document.getElementById("detailLoading")?.classList.contains("is-visible")) {
        window.__loadingShown = true;
      }
      const cover = document.getElementById("detailCover");
      if (cover && (cover.classList.contains("has-cover-morph") || cover.querySelector(".d-cover-handoff"))) {
        const bg = getComputedStyle(cover).backgroundColor;
        if (bg !== "rgba(0, 0, 0, 0)" && bg !== "transparent") {
          window.__placeholderBgDuringMorph = bg;
        }
      }
    });
    observer.observe(document.body, { subtree: true, attributes: true, attributeFilter: ["class"], childList: true });
    window.__mapMorphObserver = observer;
  });

  await popup.locator("a.uni-card-link-overlay").click();
  await expect(page.locator("body")).toHaveAttribute("data-page", "university");
  await expect(page.locator("#detailCard")).toHaveClass(/is-mounted/);
  await expect.poll(() => page.evaluate(() => window.__vtNames || [])).toContain("::view-transition-group(uni-cover)");
  await expect(page.locator("#detailCover .d-cover-handoff")).toHaveCount(0);
  await expect(page.locator(".vt-uni-cover-stage")).toHaveCount(0);
  await expect(page.locator(".has-cover-morph")).toHaveCount(0);

  const forwardProbe = await page.evaluate(() => {
    window.__mapMorphObserver?.disconnect();
    window.__vtNames = [];
    return {
      loadingShown: window.__loadingShown,
      placeholderBgDuringMorph: window.__placeholderBgDuringMorph,
    };
  });
  expect(forwardProbe.loadingShown).toBe(false);
  expect(forwardProbe.placeholderBgDuringMorph).toBeNull();

  await page.locator("#detailBackBtn").click();
  await expect(page.locator("body")).toHaveAttribute("data-page", "universities");
  await expect(page.locator("#mapStage")).toBeVisible();
  await expect.poll(() => page.evaluate(() => window.__vtNames || [])).toContain("::view-transition-group(uni-cover)");
  await expect(page.locator(".vt-uni-cover-stage")).toHaveCount(0);
  await expect(page.locator(".vt-uni-cover-hidden")).toHaveCount(0);
  await expect(page.locator(".has-cover-morph")).toHaveCount(0);
});

test("cover-morphed university entry never replays detail-enter or motion-backdrop-in after handoff settles", async ({ page }) => {
  await openCatalogForCards(page, "no-preference");
  const card = page.locator(".uni-card:not(.is-skeleton)").filter({ has: page.locator(".uni-media-img") }).first();
  await expect.poll(() => card.locator(".uni-media-img").evaluate((img) => img.complete && img.naturalWidth > 0)).toBe(true);
  await recordViewTransitions(page);

  await page.evaluate(() => {
    window.__coverAnimStarts = [];
    document.addEventListener("animationstart", (event) => {
      const target = event.target instanceof Element ? event.target : null;
      window.__coverAnimStarts.push({
        name: event.animationName,
        id: target?.id || "",
        isPrimaryCover: Boolean(target?.classList?.contains("d-cover-primary")),
      });
    }, true);
  });

  await card.locator(".uni-card-link-overlay").click();
  await expect(page.locator("body")).toHaveAttribute("data-page", "university");
  await expect(page.locator("#detailCard")).toHaveClass(/is-mounted/);
  await expect(page.locator("#detailCard")).toHaveClass(/is-cover-entered/);
  await expect.poll(() => page.evaluate(() => window.__vtNames || [])).toContain("::view-transition-group(uni-cover)");
  await expect(page.locator("#detailCover .d-cover-handoff")).toHaveCount(0);
  await expect(page.locator(".has-cover-morph")).toHaveCount(0);
  await expect(page.locator("#detailCover .d-gallery-preview img")).toBeVisible();

  await page.waitForTimeout(80);
  const animState = await page.evaluate(() => {
    const detailCard = document.getElementById("detailCard");
    const primaryImg = document.querySelector("#detailCover .d-gallery-preview img");
    const runningNames = [detailCard, primaryImg]
      .filter(Boolean)
      .flatMap((el) => el.getAnimations().map((anim) => anim.animationName).filter(Boolean));
    return {
      cardClasses: detailCard ? Array.from(detailCard.classList) : [],
      starts: window.__coverAnimStarts || [],
      runningNames,
    };
  });

  expect(animState.cardClasses).toContain("is-cover-entered");
  expect(
    animState.starts.filter((entry) => entry.name === "detail-enter" || entry.name === "motion-backdrop-in"),
  ).toEqual([]);
  expect(
    animState.runningNames.filter((name) => name === "detail-enter" || name === "motion-backdrop-in"),
  ).toEqual([]);
});

test("reverse cover morph hides cover placeholder background and overlay controls before snapshot", async ({ page }) => {
  await openCatalogForCards(page, "no-preference");
  const card = page.locator(".uni-card:not(.is-skeleton)").filter({ has: page.locator(".uni-media-img") }).first();
  await expect.poll(() => card.locator(".uni-media-img").evaluate((img) => img.complete && img.naturalWidth > 0)).toBe(true);

  await card.locator(".uni-card-link-overlay").click();
  await expect(page.locator("body")).toHaveAttribute("data-page", "university");
  await expect(page.locator("#detailCard")).toHaveClass(/is-mounted/);
  await expect(page.locator("#detailCover .d-cover-handoff")).toHaveCount(0);
  await expect(page.locator("#detailCover .d-gallery-preview img")).toBeVisible();

  await page.evaluate(() => {
    window.__reverseSnapshotProbe = null;
    window.__reverseVtNames = [];
    const original = document.startViewTransition.bind(document);
    document.startViewTransition = (callback) => {
      const cover = document.getElementById("detailCover");
      const backBtn = document.getElementById("detailBackBtn");
      window.__reverseSnapshotProbe = {
        hasCoverMorph: Boolean(cover?.classList.contains("has-cover-morph")),
        coverBgColor: cover ? getComputedStyle(cover).backgroundColor : "",
        backBtnOpacity: backBtn ? getComputedStyle(backBtn).opacity : "",
      };
      const transition = original(callback);
      transition.ready.then(() => {
        window.__reverseVtNames.push(...document.getAnimations().map((a) => a.effect?.pseudoElement).filter(Boolean));
      }).catch(() => {});
      return transition;
    };
  });

  await page.locator("#detailBackBtn").click();
  await expect(page.locator("body")).toHaveAttribute("data-page", "universities");
  await expect.poll(() => page.evaluate(() => window.__reverseVtNames || [])).toContain("::view-transition-group(uni-cover)");
  await expect(page.locator(".has-cover-morph")).toHaveCount(0);
  await expect(page.locator(".vt-uni-cover-hidden")).toHaveCount(0);

  const probe = await page.evaluate(() => window.__reverseSnapshotProbe);
  expect(probe?.hasCoverMorph).toBe(true);
  expect(probe?.coverBgColor).toBe("rgba(0, 0, 0, 0)");
  expect(probe?.backBtnOpacity).toBe("0");
});

test("Keep-Alive preserves live list and map DOM nodes across back navigation, syncs Save toggle, and evicts on unrelated routes", async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.removeItem("unisearch_saved_university_ids_v1");
  });
  await openCatalogForCards(page, "no-preference");
  const firstCard = page.locator(".uni-card:not(.is-skeleton)").filter({ has: page.locator(".uni-media-img") }).first();
  const uniId = await firstCard.getAttribute("data-uni-id");
  expect(uniId).toBeTruthy();

  await page.evaluate(() => {
    window.__catalogListNode = document.getElementById("universitiesList");
  });

  await firstCard.locator(".uni-card-link-overlay").click();
  await expect(page.locator("body")).toHaveAttribute("data-page", "university");
  await expect(page.locator("#detailCard")).toHaveClass(/is-mounted/);
  await expect(page.locator("main.spa-view-parked")).toHaveCount(1);

  await expect(page.locator("#detailSaveBtn")).toHaveAttribute("aria-pressed", "false");
  await page.locator("#detailSaveBtn").click();
  await expect(page.locator("#detailSaveBtn")).toHaveAttribute("aria-pressed", "true");

  await page.locator("#detailBackBtn").click();
  await expect(page.locator("body")).toHaveAttribute("data-page", "universities");
  await expect(page.locator("main.spa-view-parked")).toHaveCount(0);

  const sameListNode = await page.evaluate(() => document.getElementById("universitiesList") === window.__catalogListNode);
  expect(sameListNode).toBe(true);

  await page.locator('button[data-saved-filter="favorites"]').click();
  await expect(page.locator(`#universitiesList .uni-card[data-uni-id="${uniId}"]`)).toBeVisible();
  await page.locator('button[data-saved-filter="all"]').click();
  await expect(page.locator(`#universitiesList .uni-card[data-uni-id="${uniId}"]`)).toBeVisible();

  // Return to a university (parks catalog), then leave to an unrelated route (evicts Keep-Alive cache).
  await page.locator(`.uni-card[data-uni-id="${uniId}"] .uni-card-link-overlay`).click();
  await expect(page.locator("body")).toHaveAttribute("data-page", "university");
  await expect(page.locator("main.spa-view-parked")).toHaveCount(1);
  await page.locator('.nav-links a[data-route="guide"], a[data-route="guide"]').first().click();
  await expect(page.locator("body")).toHaveAttribute("data-page", "guide");
  await expect(page.locator("main.spa-view-parked")).toHaveCount(0);

  // Map mode Keep-Alive preserves live Leaflet #mapContainer across back navigation.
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
  await page.goto("/index.html?view=map&sort=rank_asc");
  await expect(page.locator("#mapStage")).toBeVisible();
  const railCard = page.locator("#mapResultsPanel .u-map-results-list .uni-card:not(.is-skeleton)").first();
  await expect(railCard).toBeVisible();
  const mapUniId = await railCard.getAttribute("data-uni-id");
  await page.evaluate(() => {
    window.__catalogMapNode = document.getElementById("mapContainer");
  });

  await railCard.click();
  const popup = page.locator(`.leaflet-popup .uni-card[data-uni-id="${mapUniId}"]`);
  await expect(popup).toBeVisible();
  await popup.locator("a.uni-card-link-overlay").click();
  await expect(page.locator("body")).toHaveAttribute("data-page", "university");
  await expect(page.locator("main.spa-view-parked")).toHaveCount(1);

  await page.goBack();
  await expect(page.locator("body")).toHaveAttribute("data-page", "universities");
  await expect(page.locator("#mapStage")).toBeVisible();
  await expect(page.locator("main.spa-view-parked")).toHaveCount(0);
  const mapCheck = await page.evaluate(() => {
    const mapNode = document.getElementById("mapContainer");
    const rect = mapNode ? mapNode.getBoundingClientRect() : null;
    return {
      sameNode: mapNode === window.__catalogMapNode,
      width: rect ? Math.round(rect.width) : 0,
      height: rect ? Math.round(rect.height) : 0,
    };
  });
  expect(mapCheck.sameNode).toBe(true);
  expect(mapCheck.width).toBeGreaterThan(100);
  expect(mapCheck.height).toBeGreaterThan(100);
});
