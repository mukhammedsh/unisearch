import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import zlib from "node:zlib";

import { extractLocalStylesheetLinks } from "./build-frontend.mjs";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const defaultRootDir = path.resolve(scriptDir, "..");

const KIB = 1024;

/**
 * Calibrated production bundle budgets (~18-22% headroom above the initial 10.11.0 build)
 * so routine edits do not flake while regressions or accidental bloat fail CI.
 */
export const DEFAULT_BUNDLE_BUDGETS = {
  jsEntryGzip: {
    main: 10 * KIB,
  },
  jsBootGraphGzip: 106 * KIB,
  jsRouteChunksGzip: {
    universities: 55 * KIB,
    profile: 34 * KIB,
    university: 32 * KIB,
    compare: 26 * KIB,
    guide: 13 * KIB,
    legal: 3 * KIB,
  },
  jsTotalGzip: 385 * KIB,
  jsTotalRaw: 1260 * KIB,
  cssBundlesGzip: {
    shared: 20 * KIB,
    index: 21 * KIB,
    university: 20 * KIB,
    compare: 20 * KIB,
    profile: 7 * KIB,
    guide: 5.5 * KIB,
    about: 2 * KIB,
    legal: 2 * KIB,
    "404": 2 * KIB,
  },
  cssMaxBundleRaw: 145 * KIB,
};

function toPosixPath(filePath) {
  return String(filePath || "").replaceAll("\\", "/");
}

function walkFiles(dir) {
  if (!fs.existsSync(dir)) return [];
  const results = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const absPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkFiles(absPath));
    } else if (entry.isFile()) {
      results.push(absPath);
    }
  }
  return results.sort((a, b) => a.localeCompare(b));
}

function measureFile(absPath) {
  const buffer = fs.readFileSync(absPath);
  const gzip = zlib.gzipSync(buffer, { level: 9 }).byteLength;
  return { raw: buffer.byteLength, gzip };
}

function formatKiB(bytes) {
  return `${(bytes / KIB).toFixed(2)} KiB`;
}

function logicalAssetName(fileName) {
  return fileName.replace(/-[A-Za-z0-9]{8}\.(?:js|css)$/, "");
}

function collectStaticImportGraph(jsDir, entryFileName) {
  const visited = new Set();
  const stack = [entryFileName];
  while (stack.length > 0) {
    const current = path.posix.normalize(stack.pop());
    if (visited.has(current)) continue;
    const absPath = path.join(jsDir, current);
    if (!fs.existsSync(absPath)) continue;
    visited.add(current);
    const source = fs.readFileSync(absPath, "utf8");
    const currentDir = path.posix.dirname(current);
    for (const match of source.matchAll(/(?:from|import)\s*["'](\.[^"']+)["']/g)) {
      const target = path.posix.normalize(path.posix.join(currentDir, match[1]));
      if (!visited.has(target)) stack.push(target);
    }
  }
  return [...visited].sort((a, b) => a.localeCompare(b));
}

function summarizeFiles(files) {
  return files.reduce(
    (acc, filePath) => {
      const size = measureFile(filePath);
      return {
        count: acc.count + 1,
        raw: acc.raw + size.raw,
        gzip: acc.gzip + size.gzip,
      };
    },
    { count: 0, raw: 0, gzip: 0 },
  );
}

/**
 * Inspects `frontend/` and `dist/frontend/` and returns structured size comparisons.
 * @param {{ rootDir?: string, frontendDir?: string, distDir?: string }} [options]
 */
export function measureBundleReport(options = {}) {
  const rootDir = path.resolve(options.rootDir || defaultRootDir);
  const frontendDir = path.resolve(options.frontendDir || path.join(rootDir, "frontend"));
  const distDir = path.resolve(options.distDir || path.join(rootDir, "dist", "frontend"));

  const distJsDir = path.join(distDir, "assets", "js");
  const distCssDir = path.join(distDir, "assets", "css");
  if (!fs.existsSync(distJsDir) || !fs.existsSync(distCssDir)) {
    throw new Error(
      `[check:bundle-budget] Missing built assets in ${toPosixPath(path.relative(rootDir, distDir))}. Run "npm run build:frontend" first.`,
    );
  }

  const sourceJsFiles = walkFiles(path.join(frontendDir, "javascript"))
    .filter((f) => f.endsWith(".js") && path.basename(f) !== "sw-worker.js")
    .concat(fs.existsSync(path.join(frontendDir, "config.js")) ? [path.join(frontendDir, "config.js")] : []);
  const sourceCssFiles = walkFiles(path.join(frontendDir, "css")).filter((f) => f.endsWith(".css"));

  const distJsFiles = walkFiles(distJsDir).filter((f) => f.endsWith(".js"));
  const distCssFiles = walkFiles(distCssDir).filter((f) => f.endsWith(".css"));

  const jsAssets = distJsFiles.map((absPath) => {
    const relFromJs = toPosixPath(path.relative(distJsDir, absPath));
    const relPath = `assets/js/${relFromJs}`;
    const baseName = path.basename(absPath);
    const logicalName = logicalAssetName(baseName);
    const kind = relFromJs.startsWith("chunks/")
      ? (logicalName.startsWith("chunk") ? "shared-chunk" : "route-chunk")
      : (logicalName === "main" ? "entry" : "classic");
    return {
      name: logicalName,
      kind,
      relPath,
      ...measureFile(absPath),
    };
  });

  const mainAsset = jsAssets.find((asset) => asset.kind === "entry" && asset.name === "main");
  if (!mainAsset) {
    throw new Error("[check:bundle-budget] Built JS entry main-[hash].js not found");
  }

  const bootGraphFiles = collectStaticImportGraph(distJsDir, path.basename(mainAsset.relPath));
  const bootGraphTotals = summarizeFiles(bootGraphFiles.map((rel) => path.join(distJsDir, rel)));

  const cssAssets = distCssFiles.map((absPath) => {
    const baseName = path.basename(absPath);
    return {
      name: logicalAssetName(baseName),
      relPath: `assets/css/${baseName}`,
      ...measureFile(absPath),
    };
  });

  const htmlFiles = fs
    .readdirSync(frontendDir)
    .filter((name) => name.endsWith(".html"))
    .sort();
  const pages = htmlFiles.map((fileName) => {
    const srcHtml = fs.readFileSync(path.join(frontendDir, fileName), "utf8");
    const distHtmlPath = path.join(distDir, fileName);
    const distHtml = fs.readFileSync(distHtmlPath, "utf8");
    const srcLinks = extractLocalStylesheetLinks(srcHtml);
    const distLinks = extractLocalStylesheetLinks(distHtml);
    const srcCss = summarizeFiles(srcLinks.map((link) => path.resolve(frontendDir, link.href)));
    const distCss = summarizeFiles(distLinks.map((link) => path.resolve(distDir, link.href)));
    return {
      fileName,
      srcLinks: srcLinks.length,
      distLinks: distLinks.length,
      srcCssRaw: srcCss.raw,
      srcCssGzip: srcCss.gzip,
      distCssRaw: distCss.raw,
      distCssGzip: distCss.gzip,
    };
  });

  return {
    sourceTotals: {
      js: summarizeFiles(sourceJsFiles),
      css: summarizeFiles(sourceCssFiles),
    },
    distTotals: {
      js: summarizeFiles(distJsFiles),
      css: summarizeFiles(distCssFiles),
    },
    bootGraph: {
      files: bootGraphFiles,
      ...bootGraphTotals,
    },
    jsAssets,
    cssAssets,
    pages,
  };
}

/**
 * Evaluates a bundle report against configured budgets.
 * @param {ReturnType<typeof measureBundleReport>} report
 * @param {typeof DEFAULT_BUNDLE_BUDGETS} [budgets]
 */
export function evaluateBundleBudgets(report, budgets = DEFAULT_BUNDLE_BUDGETS) {
  const failures = [];
  const check = (label, actual, limit) => {
    if (actual > limit) {
      failures.push(`${label}: ${formatKiB(actual)} exceeds budget ${formatKiB(limit)}`);
    }
  };

  for (const [entryName, limit] of Object.entries(budgets.jsEntryGzip)) {
    const asset = report.jsAssets.find((item) => item.kind === "entry" && item.name === entryName);
    if (!asset) {
      failures.push(`JS entry "${entryName}" missing from dist/frontend/assets/js`);
      continue;
    }
    check(`JS entry ${entryName} (gzip)`, asset.gzip, limit);
  }

  check("JS initial boot graph (gzip)", report.bootGraph.gzip, budgets.jsBootGraphGzip);
  check("JS total built (gzip)", report.distTotals.js.gzip, budgets.jsTotalGzip);
  check("JS total built (raw)", report.distTotals.js.raw, budgets.jsTotalRaw);

  for (const [chunkName, limit] of Object.entries(budgets.jsRouteChunksGzip)) {
    const asset = report.jsAssets.find((item) => item.kind === "route-chunk" && item.name === chunkName);
    if (!asset) {
      failures.push(`JS route chunk "${chunkName}" missing from dist/frontend/assets/js/chunks`);
      continue;
    }
    check(`JS route chunk ${chunkName} (gzip)`, asset.gzip, limit);
  }

  for (const [bundleName, limit] of Object.entries(budgets.cssBundlesGzip)) {
    const asset = report.cssAssets.find((item) => item.name === bundleName);
    if (!asset) {
      failures.push(`CSS bundle "${bundleName}" missing from dist/frontend/assets/css`);
      continue;
    }
    check(`CSS bundle ${bundleName} (gzip)`, asset.gzip, limit);
  }

  for (const asset of report.cssAssets) {
    check(`CSS bundle ${asset.name} (raw)`, asset.raw, budgets.cssMaxBundleRaw);
  }

  return {
    ok: failures.length === 0,
    failures,
  };
}

export function formatBundleReport(report, budgets = DEFAULT_BUNDLE_BUDGETS) {
  const lines = [];
  lines.push("[check:bundle-budget] Production bundle size report (dist/frontend vs frontend)");
  lines.push("");
  lines.push("JS Bundles:");
  lines.push("  Asset".padEnd(36) + "Raw".padStart(12) + "Gzip".padStart(12) + "Budget (gz)".padStart(14));

  const mainAsset = report.jsAssets.find((item) => item.kind === "entry" && item.name === "main");
  if (mainAsset) {
    lines.push(
      `  ${mainAsset.name} (entry)`.padEnd(36)
      + formatKiB(mainAsset.raw).padStart(12)
      + formatKiB(mainAsset.gzip).padStart(12)
      + formatKiB(budgets.jsEntryGzip.main).padStart(14),
    );
  }
  lines.push(
    `  initial boot (${report.bootGraph.count} files)`.padEnd(36)
    + formatKiB(report.bootGraph.raw).padStart(12)
    + formatKiB(report.bootGraph.gzip).padStart(12)
    + formatKiB(budgets.jsBootGraphGzip).padStart(14),
  );

  for (const asset of report.jsAssets.filter((item) => item.kind === "route-chunk")) {
    const budget = budgets.jsRouteChunksGzip[asset.name];
    lines.push(
      `  route:${asset.name}`.padEnd(36)
      + formatKiB(asset.raw).padStart(12)
      + formatKiB(asset.gzip).padStart(12)
      + (budget ? formatKiB(budget) : "-").padStart(14),
    );
  }

  const sharedChunks = report.jsAssets.filter((item) => item.kind === "shared-chunk");
  const sharedRaw = sharedChunks.reduce((sum, item) => sum + item.raw, 0);
  const sharedGzip = sharedChunks.reduce((sum, item) => sum + item.gzip, 0);
  lines.push(
    `  shared chunks (${sharedChunks.length} files)`.padEnd(36)
    + formatKiB(sharedRaw).padStart(12)
    + formatKiB(sharedGzip).padStart(12)
    + "-".padStart(14),
  );
  lines.push(
    `  TOTAL JS (${report.sourceTotals.js.count} -> ${report.distTotals.js.count} files)`.padEnd(36)
    + `${formatKiB(report.distTotals.js.raw)}`.padStart(12)
    + `${formatKiB(report.distTotals.js.gzip)}`.padStart(12)
    + formatKiB(budgets.jsTotalGzip).padStart(14),
  );
  lines.push(
    `  (source frontend/ JS)`.padEnd(36)
    + `${formatKiB(report.sourceTotals.js.raw)}`.padStart(12)
    + `${formatKiB(report.sourceTotals.js.gzip)}`.padStart(12)
    + "-".padStart(14),
  );

  lines.push("");
  lines.push("CSS Bundles:");
  lines.push("  Bundle".padEnd(36) + "Raw".padStart(12) + "Gzip".padStart(12) + "Budget (gz)".padStart(14));
  for (const asset of report.cssAssets) {
    const budget = budgets.cssBundlesGzip[asset.name];
    lines.push(
      `  ${asset.name}.css`.padEnd(36)
      + formatKiB(asset.raw).padStart(12)
      + formatKiB(asset.gzip).padStart(12)
      + (budget ? formatKiB(budget) : "-").padStart(14),
    );
  }

  lines.push("");
  lines.push("Per-Page Stylesheets (before -> after):");
  lines.push("  Page".padEnd(20) + "Links".padStart(10) + "Src Raw -> Dist Raw".padStart(26) + "Src Gz -> Dist Gz".padStart(24));
  for (const page of report.pages) {
    lines.push(
      `  ${page.fileName}`.padEnd(20)
      + `${page.srcLinks} -> ${page.distLinks}`.padStart(10)
      + `${formatKiB(page.srcCssRaw)} -> ${formatKiB(page.distCssRaw)}`.padStart(26)
      + `${formatKiB(page.srcCssGzip)} -> ${formatKiB(page.distCssGzip)}`.padStart(24),
    );
  }

  return lines.join("\n");
}

const isMainModule =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isMainModule) {
  const report = measureBundleReport();
  console.log(formatBundleReport(report));
  const evaluation = evaluateBundleBudgets(report);
  if (!evaluation.ok) {
    console.error("\n[check:bundle-budget] Budget exceeded:");
    for (const failure of evaluation.failures) {
      console.error(`  - ${failure}`);
    }
    process.exit(1);
  }
  console.log("\n[check:bundle-budget] All JS and CSS budgets passed.");
}
