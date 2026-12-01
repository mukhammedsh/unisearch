import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import {
  buildFrontend,
  extractInlineScripts,
  extractLocalStylesheetLinks,
  readFirebaseScriptCspHashes,
} from "../../scripts/build-frontend.mjs";
import {
  DEFAULT_BUNDLE_BUDGETS,
  evaluateBundleBudgets,
  measureBundleReport,
} from "../../scripts/check-bundle-budget.mjs";

const testDir = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(testDir, "..", "..");
const frontendDir = path.join(rootDir, "frontend");

const EXPECTED_HTML_PAGES = [
  "404.html",
  "about.html",
  "compare.html",
  "guide.html",
  "index.html",
  "privacy.html",
  "profile.html",
  "terms.html",
  "university.html",
];

function extractAttrValues(html, tagName, attrName, filterRe = null) {
  const values = [];
  const tagRe = new RegExp(`<${tagName}\\b([^>]*)>`, "gi");
  const attrRe = new RegExp(`\\b${attrName}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, "i");
  for (const match of html.matchAll(tagRe)) {
    const attrs = match[1];
    if (filterRe && !filterRe.test(attrs)) continue;
    const attrMatch = attrs.match(attrRe);
    if (!attrMatch) continue;
    const value = (attrMatch[1] ?? attrMatch[2] ?? "").trim();
    if (value) values.push(value);
  }
  return values;
}

function extractCssUrls(cssText) {
  const urls = [];
  for (const match of cssText.matchAll(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^)'"\s]+))\s*\)/gi)) {
    const value = (match[1] ?? match[2] ?? match[3] ?? "").trim();
    if (value) urls.push(value);
  }
  return urls;
}

test("buildFrontend outputs valid hashed bundles, preserves university.html CSP hash, and resolves all CSS urls", async (t) => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "unisearch-build-test-"));
  const outDir = path.join(tempRoot, "frontend");
  t.after(() => {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  });

  const summary = await buildFrontend({ rootDir, frontendDir, outDir, silent: true });
  assert.equal(summary.pages.length, EXPECTED_HTML_PAGES.length);

  // 1. Verify all 9 HTML pages, their scripts, stylesheets, icons, and font preloads.
  for (const pageName of EXPECTED_HTML_PAGES) {
    const htmlPath = path.join(outDir, pageName);
    assert.ok(fs.existsSync(htmlPath), `Missing built page: ${pageName}`);
    const html = fs.readFileSync(htmlPath, "utf8");

    const stylesheets = extractLocalStylesheetLinks(html);
    assert.equal(stylesheets.length, 2, `${pageName} must load exactly 2 bundled CSS files`);
    assert.ok(html.includes('<base href="/" />'), `${pageName} must pin <base href="/" /> for root deployment`);
    assert.match(stylesheets[0].href, /^assets\/css\/shared-[a-f0-9]{8}\.css$/);
    assert.match(stylesheets[1].href, /^assets\/css\/[a-z0-9-]+-[a-f0-9]{8}\.css$/);
    for (const link of stylesheets) {
      assert.ok(fs.existsSync(path.join(outDir, link.href)), `Missing stylesheet ${link.href} in ${pageName}`);
    }

    const scriptSrcs = extractAttrValues(html, "script", "src");
    assert.equal(scriptSrcs.length, 4, `${pageName} should have 4 external script tags (theme-init, env, config, main)`);
    assert.ok(scriptSrcs.includes("env.js"), `${pageName} must keep unhashed env.js`);
    assert.ok(scriptSrcs.some((src) => /^assets\/js\/theme-init-[a-f0-9]{8}\.js$/.test(src)));
    assert.ok(scriptSrcs.some((src) => /^assets\/js\/config-[a-f0-9]{8}\.js$/.test(src)));
    assert.ok(scriptSrcs.some((src) => /^assets\/js\/main-[A-Za-z0-9]{8}\.js$/.test(src)));
    for (const src of scriptSrcs) {
      assert.ok(fs.existsSync(path.join(outDir, src)), `Missing script ${src} referenced by ${pageName}`);
    }

    const linkHrefs = extractAttrValues(html, "link", "href");
    for (const href of linkHrefs) {
      if (/^(?:https?:|\/\/|data:)/i.test(href)) continue;
      assert.ok(fs.existsSync(path.join(outDir, href)), `Missing linked asset ${href} referenced by ${pageName}`);
    }
  }

  // 2. Verify inline <script> in university.html is untouched and matches firebase.json CSP sha256.
  const srcUniInline = extractInlineScripts(fs.readFileSync(path.join(frontendDir, "university.html"), "utf8"));
  const distUniInline = extractInlineScripts(fs.readFileSync(path.join(outDir, "university.html"), "utf8"));
  assert.equal(srcUniInline.length, 1);
  assert.equal(distUniInline.length, 1);
  assert.equal(distUniInline[0].content, srcUniInline[0].content);

  const cspHashes = readFirebaseScriptCspHashes(rootDir);
  assert.ok(
    cspHashes.has(distUniInline[0].cspHash),
    `firebase.json CSP must allow university.html inline script hash ${distUniInline[0].cspHash}`,
  );

  // 3. Verify root service worker, runtime config, and static assets are present.
  for (const requiredRel of [
    "sw.js",
    "javascript/sw-worker.js",
    "env.js",
    "robots.txt",
    "sitemap.xml",
    ".htaccess",
    "Localization/eng/common.json",
    "Localization/eng/catalog.json",
    "Localization/eng/university.json",
    "Localization/rus/common.json",
    "Localization/rus/catalog.json",
    "Localization/kaz/common.json",
    "Localization/kaz/legal.json",
    "images/minilogo.svg",
    "fonts/inter/inter-latin-wght-normal.woff2",
  ]) {
    assert.ok(fs.existsSync(path.join(outDir, requiredRel)), `Missing required built asset: ${requiredRel}`);
  }

  // 4. Verify every relative url(...) in every bundled CSS file resolves to an existing file in outDir.
  const cssDir = path.join(outDir, "assets", "css");
  const cssFiles = fs.readdirSync(cssDir).filter((file) => file.endsWith(".css"));
  assert.ok(cssFiles.length >= 8, "Expected shared + page CSS bundles");
  let verifiedCssUrlCount = 0;
  for (const cssFile of cssFiles) {
    const cssPath = path.join(cssDir, cssFile);
    const cssText = fs.readFileSync(cssPath, "utf8");
    for (const rawUrl of extractCssUrls(cssText)) {
      if (/^(?:data:|https?:|\/\/|#)/i.test(rawUrl)) continue;
      const cleanUrl = rawUrl.split(/[?#]/)[0];
      const resolvedTarget = path.resolve(cssDir, cleanUrl);
      assert.ok(
        resolvedTarget.startsWith(outDir),
        `CSS url(${rawUrl}) in ${cssFile} escapes dist root`,
      );
      assert.ok(
        fs.existsSync(resolvedTarget),
        `Broken CSS url(${rawUrl}) in ${cssFile} -> ${resolvedTarget}`,
      );
      verifiedCssUrlCount += 1;
    }
  }
  assert.ok(verifiedCssUrlCount >= 6, "Expected to verify font and icon url(...) references in bundled CSS");

  // 5. Verify bundle budget check passes with default budgets and fails on tighter budgets.
  const report = measureBundleReport({ rootDir, frontendDir, distDir: outDir });
  const defaultEval = evaluateBundleBudgets(report, DEFAULT_BUNDLE_BUDGETS);
  assert.equal(defaultEval.ok, true, `Expected budgets to pass, got:\n${defaultEval.failures.join("\n")}`);

  const strictEval = evaluateBundleBudgets(report, {
    ...DEFAULT_BUNDLE_BUDGETS,
    jsEntryGzip: { main: 100 },
  });
  assert.equal(strictEval.ok, false);
  assert.ok(strictEval.failures.some((msg) => msg.includes("JS entry main (gzip)")));
});

test("firebase.json configures dist/frontend public root, predeploy build chain, and Cache-Control headers", () => {
  const firebaseConfig = JSON.parse(fs.readFileSync(path.join(rootDir, "firebase.json"), "utf8"));
  const hosting = firebaseConfig.hosting;

  assert.equal(hosting.public, "dist/frontend");
  assert.deepEqual(hosting.predeploy, [
    "node scripts/build-firebase-env.mjs",
    "node scripts/build-frontend.mjs",
  ]);

  const cacheHeaderBySource = new Map();
  for (const rule of hosting.headers || []) {
    const cacheHeader = (rule.headers || []).find((h) => String(h.key || "").toLowerCase() === "cache-control");
    if (cacheHeader) cacheHeaderBySource.set(rule.source, cacheHeader.value);
  }

  assert.equal(cacheHeaderBySource.get("/assets/**"), "public, max-age=31536000, immutable");
  assert.equal(cacheHeaderBySource.get("/fonts/**"), "public, max-age=31536000, immutable");
  assert.equal(cacheHeaderBySource.get("/images/**"), "public, max-age=86400, stale-while-revalidate=604800");
  assert.equal(cacheHeaderBySource.get("/sw.js"), "no-cache");
  assert.equal(cacheHeaderBySource.get("/env.js"), "no-cache");
  assert.equal(cacheHeaderBySource.get("/**/*.html"), "no-cache");
  assert.equal(cacheHeaderBySource.get("/"), "no-cache");
  assert.equal(cacheHeaderBySource.get("/universities/*"), "no-cache");
  assert.equal(cacheHeaderBySource.get("/snapshot/assets/**"), "public, max-age=86400, stale-while-revalidate=604800");
  assert.equal(cacheHeaderBySource.get("/snapshot/**"), "public, max-age=300, stale-while-revalidate=3600");
});
