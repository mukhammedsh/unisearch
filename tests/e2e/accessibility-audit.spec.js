const { test, expect } = require("./helpers/coverage-test.cjs");
const { markTourAsSeen } = require("./helpers/personas");
const AxePackage = require("@axe-core/playwright");

const AxeBuilder = AxePackage.default || AxePackage.AxeBuilder || AxePackage;

const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];

async function runScreenAudit(page, label, findings) {
  const axe = await new AxeBuilder({ page })
    .withTags(WCAG_TAGS)
    .analyze();

  const domChecks = await page.evaluate(() => {
    const issues = [];

    // 1. Positive tabindex check
    document.querySelectorAll("[tabindex]").forEach((el) => {
      const val = Number.parseInt(el.getAttribute("tabindex") || "0", 10);
      if (val > 0) {
        issues.push({ kind: "positive-tabindex", selector: el.tagName + (el.id ? `#${el.id}` : ""), value: val });
      }
    });

    // 2. Visible heading hierarchy check (skipped levels)
    const visibleHeadings = Array.from(document.querySelectorAll("h1,h2,h3,h4,h5,h6")).filter((h) => {
      const rect = h.getBoundingClientRect();
      const style = getComputedStyle(h);
      if (style.display === "none" || style.visibility === "hidden") return false;
      if (h.closest("[hidden], dialog:not([open])")) return false;
      return rect.width > 0 && rect.height > 0;
    });
    let prevLevel = 0;
    const headingLevels = [];
    for (const h of visibleHeadings) {
      const level = Number(h.tagName.slice(1));
      headingLevels.push(`${h.tagName}:${(h.textContent || "").trim().slice(0, 40)}`);
      if (prevLevel > 0 && level > prevLevel + 1) {
        issues.push({
          kind: "skipped-heading-level",
          from: `h${prevLevel}`,
          to: `h${level}`,
          text: (h.textContent || "").trim().slice(0, 60),
          className: h.className,
        });
      }
      prevLevel = level;
    }

    // 3. Target size check (WCAG 2.5.8: visible interactive controls < 24x24 outside inline prose)
    const smallTargets = [];
    const interactive = document.querySelectorAll(
      "button, a[href], input:not([type='hidden']), select, [role='button'], [role='tab'], [role='switch'], [role='combobox']"
    );
    for (const el of interactive) {
      if (el.closest("[hidden], dialog:not([open]), .leaflet-container")) continue;
      const style = getComputedStyle(el);
      if (style.display === "none" || style.visibility === "hidden" || Number(style.opacity) === 0) continue;
      if (el.classList.contains("sr-only") || el.classList.contains("u-select-hidden") || el.classList.contains("skip-link")) continue;
      if (el.tagName === "A" && el.closest("p, li, .footer-attribution, .footer-legal-links")) continue;
      const rect = el.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) continue;
      if (rect.width < 23.5 || rect.height < 23.5) {
        smallTargets.push({
          tag: el.tagName,
          id: el.id || "",
          className: String(el.className || "").slice(0, 60),
          ariaLabel: el.getAttribute("aria-label") || (el.textContent || "").trim().slice(0, 30),
          w: Math.round(rect.width * 10) / 10,
          h: Math.round(rect.height * 10) / 10,
        });
      }
    }

    // 4. Duplicate IDs
    const seenIds = new Map();
    document.querySelectorAll("[id]").forEach((el) => {
      seenIds.set(el.id, (seenIds.get(el.id) || 0) + 1);
    });
    const duplicateIds = [...seenIds.entries()].filter(([, count]) => count > 1).map(([id, count]) => ({ id, count }));

    // 5. Horizontal overflow check
    const overflowPx = Math.round(document.documentElement.scrollWidth - document.documentElement.clientWidth);

    return {
      issues,
      smallTargets: smallTargets.slice(0, 20),
      duplicateIds,
      overflowPx,
      headingCount: headingLevels.length,
    };
  });

  const entry = {
    label,
    violations: axe.violations.map((v) => ({
      id: v.id,
      impact: v.impact,
      help: v.help,
      tags: v.tags.filter((t) => t.startsWith("wcag")),
      nodes: v.nodes.slice(0, 8).map((n) => ({
        target: n.target,
        html: n.html.slice(0, 180),
        failureSummary: n.failureSummary,
      })),
    })),
    domChecks,
  };
  findings.push(entry);
  return entry;
}

async function applyMode(page, { theme = "light", moreContrast = false } = {}) {
  await page.evaluate(({ nextTheme, hc }) => {
    localStorage.setItem("unisearch_theme", nextTheme);
    document.documentElement.setAttribute("data-theme", nextTheme);
    document.documentElement.style.colorScheme = nextTheme;
    const raw = JSON.parse(localStorage.getItem("unisearch_settings_cache_v1") || "[]");
    const rows = Array.isArray(raw) ? raw.filter((r) => r?.key !== "more_contrast") : [];
    rows.push({ key: "more_contrast", type: "select", value: hc ? "more" : "system" });
    localStorage.setItem("unisearch_settings_cache_v1", JSON.stringify(rows));
    window.dispatchEvent(new CustomEvent("settingsChanged", { detail: { key: "more_contrast" } }));
  }, { nextTheme: theme, hc: moreContrast });
}

test("comprehensive WCAG 2.2 audit across complex screens", async ({ page }) => {
  test.setTimeout(180_000);
  const findings = [];
  await markTourAsSeen(page);

  // 1. Catalog (Desktop Light, Dark, HC Light, HC Dark, Settings, Map, Compare tray, Phone Filter Drawer)
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/index.html?lang=rus");
  await expect(page.locator("#siteInitialLoader")).toBeHidden();
  await expect(page.locator("#universitiesList .uni-card:not(.is-skeleton)").first()).toBeVisible();

  await applyMode(page, { theme: "light", moreContrast: false });
  await runScreenAudit(page, "catalog-desktop-light", findings);

  await applyMode(page, { theme: "dark", moreContrast: false });
  await runScreenAudit(page, "catalog-desktop-dark", findings);

  await applyMode(page, { theme: "light", moreContrast: true });
  await runScreenAudit(page, "catalog-desktop-light-hc", findings);

  await applyMode(page, { theme: "dark", moreContrast: true });
  await runScreenAudit(page, "catalog-desktop-dark-hc", findings);

  // Settings dialog open (Dark HC & Light)
  await applyMode(page, { theme: "light", moreContrast: false });
  await page.locator("#settingsBtn").click();
  await expect(page.locator("#settingsModal")).toBeVisible();
  await runScreenAudit(page, "settings-dialog-light", findings);
  await page.locator("#settingsCloseBtn").click();
  await expect(page.locator("#settingsModal")).toBeHidden();

  // Map mode on desktop
  await page.locator("#viewMapBtn").click();
  await expect(page.locator("#mapStage")).toBeVisible();
  await runScreenAudit(page, "catalog-map-light", findings);
  await page.locator("#viewListBtn").click();

  // Compare mode + tray on desktop
  await page.locator("#compareModeBtn").click();
  await page.locator("#universitiesList .uni-card:not(.is-skeleton)").first().click();
  await expect(page.locator("#compareTray")).toBeVisible();
  await runScreenAudit(page, "catalog-compare-tray-light", findings);
  await page.locator("#compareModeBtn").click();
  await expect(page.locator("#compareTray")).toBeHidden();

  // Phone viewport (320px reflow + 390px filter drawer)
  await page.setViewportSize({ width: 320, height: 740 });
  await runScreenAudit(page, "catalog-phone-320-reflow", findings);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator("#mobileFilterToggle").click();
  await expect(page.locator("#filterDialog")).toBeVisible();
  await runScreenAudit(page, "catalog-phone-filter-drawer", findings);
  await page.locator("#closeMobileFilters").click();

  // 2. University detail (MIT — all 5 tabs, Light + Dark + HC)
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/university.html?id=mit-usa-cambridge&lang=rus");
  await expect(page.locator("#detailCard")).toHaveClass(/is-mounted/);
  await applyMode(page, { theme: "light", moreContrast: false });
  await runScreenAudit(page, "university-mit-overview-light", findings);

  await applyMode(page, { theme: "dark", moreContrast: false });
  await runScreenAudit(page, "university-mit-overview-dark", findings);

  await applyMode(page, { theme: "light", moreContrast: true });
  await runScreenAudit(page, "university-mit-overview-light-hc", findings);

  await applyMode(page, { theme: "light", moreContrast: false });
  for (const [tabId, label] of [
    ["tab-programs", "university-mit-programs-light"],
    ["tab-admission", "university-mit-admission-light"],
    ["tab-deadlines", "university-mit-deadlines-light"],
    ["tab-finance", "university-mit-finance-light"],
  ]) {
    await page.locator(`[data-tab="${tabId}"]`).click();
    await expect(page.locator(`#${tabId}`)).toHaveClass(/active/);
    await runScreenAudit(page, label, findings);
  }
  await applyMode(page, { theme: "dark", moreContrast: false });
  await runScreenAudit(page, "university-mit-finance-dark", findings);
  await page.locator('[data-tab="tab-admission"]').click();
  await runScreenAudit(page, "university-mit-admission-dark", findings);

  // 3. Compare page (Light + Dark + Phone)
  await applyMode(page, { theme: "light", moreContrast: false });
  await page.goto("/compare.html?ids=mit-usa-cambridge,imperial-college-london-uk&lang=rus");
  await expect(page.locator("#siteInitialLoader")).toBeHidden();
  await expect(page.locator("#compareResultsPane > *").first()).toBeVisible();
  await runScreenAudit(page, "compare-desktop-light", findings);

  await applyMode(page, { theme: "dark", moreContrast: false });
  await runScreenAudit(page, "compare-desktop-dark", findings);

  await page.setViewportSize({ width: 390, height: 844 });
  await applyMode(page, { theme: "light", moreContrast: false });
  await runScreenAudit(page, "compare-phone-light", findings);

  // 4. Profile page (Desktop Light, Dark, HC + sections + Phone)
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/profile.html?lang=rus");
  await expect(page.locator("#siteInitialLoader")).toBeHidden();
  await expect(page.locator(".profile-shell")).toBeVisible();
  await applyMode(page, { theme: "light", moreContrast: false });
  await runScreenAudit(page, "profile-desktop-light", findings);

  const profileTabs = page.locator(".profile-section-tab");
  const tabCount = await profileTabs.count();
  for (let i = 0; i < tabCount; i++) {
    const tab = profileTabs.nth(i);
    if (await tab.isVisible()) {
      const tabKey = (await tab.getAttribute("data-section-tab")) || String(i);
      await tab.click();
      await runScreenAudit(page, `profile-tab-${tabKey}-light`, findings);
    }
  }
  await applyMode(page, { theme: "dark", moreContrast: false });
  await runScreenAudit(page, "profile-desktop-dark", findings);

  await page.setViewportSize({ width: 390, height: 844 });
  await applyMode(page, { theme: "light", moreContrast: false });
  await runScreenAudit(page, "profile-phone-light", findings);

  // 5. Info & Legal pages
  await page.setViewportSize({ width: 1280, height: 900 });
  for (const [url, label] of [
    ["/guide.html?lang=rus", "guide-light"],
    ["/about.html?lang=rus#accessibility", "about-light"],
    ["/privacy.html?lang=rus", "privacy-light"],
    ["/terms.html?lang=rus", "terms-light"],
  ]) {
    await page.goto(url);
    await expect(page.locator("#siteInitialLoader")).toBeHidden();
    await applyMode(page, { theme: "light", moreContrast: false });
    await runScreenAudit(page, label, findings);
  }

  const allViolations = findings.flatMap((f) => f.violations.map((v) => ({ screen: f.label, ...v })));
  const allDomIssues = findings.flatMap((f) => f.domChecks.issues.map((i) => ({ screen: f.label, ...i })));
  const allDuplicateIds = findings.flatMap((f) => f.domChecks.duplicateIds.map((d) => ({ screen: f.label, ...d })));
  const allOverflows = findings.filter((f) => f.domChecks.overflowPx > 0).map((f) => ({ screen: f.label, px: f.domChecks.overflowPx }));

  expect(allViolations).toEqual([]);
  expect(allDomIssues).toEqual([]);
  expect(allDuplicateIds).toEqual([]);
  expect(allOverflows).toEqual([]);
});

test("keyboard navigation, focus restoration, and ARIA widget flows", async ({ page }) => {
  test.setTimeout(90_000);
  const failures = [];
  const check = (name, ok, detail = "") => {
    if (!ok) failures.push({ name, detail });
  };

  await markTourAsSeen(page);
  await page.setViewportSize({ width: 1280, height: 900 });

  // 1. Skip link works across key pages
  for (const url of [
    "/index.html?lang=eng",
    "/university.html?id=mit-usa-cambridge&lang=eng",
    "/compare.html?ids=mit-usa-cambridge,imperial-college-london-uk&lang=eng",
    "/profile.html?lang=eng",
    "/guide.html?lang=eng",
    "/about.html?lang=eng",
  ]) {
    await page.goto(url);
    await expect(page.locator("#siteInitialLoader")).toBeHidden();
    await page.keyboard.press("Tab");
    const onSkip = await page.evaluate(() => document.activeElement?.classList?.contains("skip-link"));
    check(`skip-link-first-tab:${url}`, onSkip, await page.evaluate(() => document.activeElement?.outerHTML?.slice(0, 120) || "none"));
    await page.keyboard.press("Enter");
    const inMain = await page.evaluate(() => {
      const active = document.activeElement;
      return Boolean(active && (active.tagName === "MAIN" || active.closest("main")));
    });
    check(`skip-link-moves-to-main:${url}`, inMain, await page.evaluate(() => document.activeElement?.outerHTML?.slice(0, 120) || "none"));
  }

  // 2. Settings dialog focus enters dialog and returns to trigger on Escape
  await page.goto("/index.html?lang=eng");
  await expect(page.locator("#siteInitialLoader")).toBeHidden();
  await expect(page.locator("#universitiesList .uni-card:not(.is-skeleton)").first()).toBeVisible();
  await page.locator("#settingsBtn").focus();
  await page.keyboard.press("Enter");
  await expect(page.locator("#settingsModal")).toBeVisible();
  const focusInSettings = await page.evaluate(() => Boolean(document.activeElement?.closest("#settingsModal")));
  check("settings-dialog-focus-inside", focusInSettings, await page.evaluate(() => document.activeElement?.outerHTML?.slice(0, 120) || "none"));
  await page.keyboard.press("Escape");
  await expect(page.locator("#settingsModal")).toBeHidden();
  const focusReturnedSettings = await page.evaluate(() => document.activeElement?.id === "settingsBtn");
  check("settings-dialog-focus-return", focusReturnedSettings, await page.evaluate(() => document.activeElement?.outerHTML?.slice(0, 120) || "none"));

  // 3. Phone filter drawer focus enters dialog and returns to trigger on Escape
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator("#mobileFilterToggle").focus();
  await page.keyboard.press("Enter");
  await expect(page.locator("#filterDialog")).toBeVisible();
  const focusInFilter = await page.evaluate(() => Boolean(document.activeElement?.closest("#filterDialog")));
  check("filter-drawer-focus-inside", focusInFilter, await page.evaluate(() => document.activeElement?.outerHTML?.slice(0, 120) || "none"));
  await page.keyboard.press("Escape");
  await expect(page.locator("#filterDialog")).toBeHidden();
  const focusReturnedFilter = await page.evaluate(() => document.activeElement?.id === "mobileFilterToggle");
  check("filter-drawer-focus-return", focusReturnedFilter, await page.evaluate(() => document.activeElement?.outerHTML?.slice(0, 120) || "none"));

  // 4. Custom select keyboard navigation & Escape close
  await page.setViewportSize({ width: 1280, height: 900 });
  const sortCombo = page.locator("#uSidebar").getByRole("combobox").first();
  await sortCombo.focus();
  await page.keyboard.press("Enter");
  const expanded = await sortCombo.getAttribute("aria-expanded");
  check("custom-select-keyboard-open", expanded === "true", `aria-expanded=${expanded}`);
  await page.keyboard.press("ArrowDown");
  const activeDescValid = await sortCombo.evaluate((el) => {
    const id = el.getAttribute("aria-activedescendant");
    return Boolean(id && document.getElementById(id));
  });
  check("custom-select-activedescendant-valid", activeDescValid);
  await page.keyboard.press("Escape");
  const closedAfterEsc = await sortCombo.getAttribute("aria-expanded");
  check("custom-select-escape-closes", closedAfterEsc === "false", `aria-expanded=${closedAfterEsc}`);

  // 5. Tooltip dismissable via Escape (WCAG 1.4.13)
  const infoTrigger = page.locator("#unifitContextInfoBtn");
  if (await infoTrigger.isVisible()) {
    await infoTrigger.focus();
    await expect(page.locator("#unifitContextTooltip")).toBeVisible();
    await page.keyboard.press("Escape");
    const hiddenAfterEsc = await page.locator("#unifitContextTooltip").isHidden().catch(() => false);
    check("tooltip-dismiss-escape", hiddenAfterEsc, "Tooltip stayed visible after pressing Escape");
  }

  // 6. University detail tabs keyboard roving tabindex + ArrowRight / Home / End
  await page.goto("/university.html?id=mit-usa-cambridge&lang=eng");
  await expect(page.locator("#detailCard")).toHaveClass(/is-mounted/);
  const firstTab = page.locator('[role="tablist"] [role="tab"]').first();
  await firstTab.focus();
  await page.keyboard.press("ArrowRight");
  const secondSelected = await page.locator('[role="tablist"] [role="tab"]').nth(1).getAttribute("aria-selected");
  check("tabs-arrow-right-selects", secondSelected === "true", `aria-selected=${secondSelected}`);
  await page.keyboard.press("End");
  const lastSelected = await page.locator('[role="tablist"] [role="tab"]').last().getAttribute("aria-selected");
  check("tabs-end-key-selects-last", lastSelected === "true", `aria-selected=${lastSelected}`);
  await page.keyboard.press("Home");
  const firstSelectedAgain = await firstTab.getAttribute("aria-selected");
  check("tabs-home-key-selects-first", firstSelectedAgain === "true", `aria-selected=${firstSelectedAgain}`);

  expect(failures).toEqual([]);
});
