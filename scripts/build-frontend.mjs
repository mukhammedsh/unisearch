import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import * as esbuild from "esbuild";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const defaultRootDir = path.resolve(scriptDir, "..");

const STATIC_DIRS = ["images", "fonts", "embed", "offline"];
const OPTIONAL_STATIC_DIRS = ["snapshot"];
const STATIC_FILES = ["robots.txt", "sitemap.xml", ".htaccess"];

const LINK_STYLESHEET_LINE_RE = /^([ \t]*)<link\b([^>]*?)\/?>[ \t]*$/gm;
const INLINE_SCRIPT_RE = /<script\b([^>]*)>([\s\S]*?)<\/script\b[^>]*>/gi;

function toPosixPath(filePath) {
  return String(filePath || "").replaceAll("\\", "/");
}

function sha256Hex(buffer, length = 8) {
  return crypto.createHash("sha256").update(buffer).digest("hex").slice(0, length);
}

export function sha256CspHash(text) {
  const digest = crypto.createHash("sha256").update(text, "utf8").digest("base64");
  return `sha256-${digest}`;
}

function parseAttr(attrText, name) {
  const re = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, "i");
  const match = String(attrText || "").match(re);
  return match ? (match[1] ?? match[2] ?? "") : "";
}

function isLocalAssetHref(href) {
  const value = String(href || "").trim();
  if (!value) return false;
  return !/^(?:https?:|\/\/|data:|mailto:|tel:|#)/i.test(value);
}

/**
 * Extracts local stylesheet `<link>` entries in exact source order.
 * @param {string} html
 * @returns {Array<{ href: string, fullMatch: string, indent: string, index: number }>}
 */
export function extractLocalStylesheetLinks(html) {
  const links = [];
  for (const match of html.matchAll(LINK_STYLESHEET_LINE_RE)) {
    const [fullMatch, indent, attrs] = match;
    const rel = parseAttr(attrs, "rel")
      .toLowerCase()
      .split(/\s+/)
      .filter(Boolean);
    if (!rel.includes("stylesheet")) continue;
    const href = parseAttr(attrs, "href").trim();
    if (!isLocalAssetHref(href)) continue;
    links.push({
      href,
      fullMatch,
      indent,
      index: match.index ?? 0,
    });
  }
  return links;
}

/**
 * Extracts inline `<script>` elements (without a `src` attribute) preserving exact inner text.
 * @param {string} html
 * @returns {Array<{ attrs: string, content: string, cspHash: string }>}
 */
export function extractInlineScripts(html) {
  const scripts = [];
  for (const match of html.matchAll(INLINE_SCRIPT_RE)) {
    const [, attrs, content] = match;
    if (/\bsrc\s*=/i.test(attrs)) continue;
    if (!content) continue;
    scripts.push({
      attrs,
      content,
      cspHash: sha256CspHash(content),
    });
  }
  return scripts;
}

/**
 * Reads all `'sha256-...'` hashes declared in `firebase.json` CSP `script-src`.
 * @param {string} rootDir
 * @returns {Set<string>}
 */
export function readFirebaseScriptCspHashes(rootDir = defaultRootDir) {
  const firebasePath = path.resolve(rootDir, "firebase.json");
  const config = JSON.parse(fs.readFileSync(firebasePath, "utf8"));
  const hashes = new Set();
  const headerRules = config?.hosting?.headers || [];
  for (const rule of headerRules) {
    for (const header of rule?.headers || []) {
      if (String(header?.key || "").toLowerCase() !== "content-security-policy") continue;
      const value = String(header?.value || "");
      const scriptSrcMatch = value.match(/\bscript-src\s+([^;]+)/i);
      if (!scriptSrcMatch) continue;
      for (const hashMatch of scriptSrcMatch[1].matchAll(/'(sha256-[A-Za-z0-9+/=]+)'/g)) {
        hashes.add(hashMatch[1]);
      }
    }
  }
  return hashes;
}

function longestCommonPrefix(lists) {
  if (!lists.length) return [];
  const prefix = [];
  const first = lists[0];
  for (let i = 0; i < first.length; i += 1) {
    const candidate = first[i];
    if (lists.every((list) => list[i] === candidate)) {
      prefix.push(candidate);
    } else {
      break;
    }
  }
  return prefix;
}

function createCssBundlePlugins({ entryKey, cssFiles, frontendDir, cssOutSubdir }) {
  const virtualNamespace = "unisearch-virtual-css";
  return [
    {
      name: "virtual-css-entry",
      setup(build) {
        build.onResolve({ filter: /^virtual-css:/ }, (args) => ({
          path: args.path,
          namespace: virtualNamespace,
        }));
        build.onLoad({ filter: /.*/, namespace: virtualNamespace }, () => {
          const imports = cssFiles
            .map((href) => `@import ${JSON.stringify(`./${href.replace(/^\/+/, "")}`)};`)
            .join("\n");
          return {
            contents: imports,
            loader: "css",
            resolveDir: frontendDir,
          };
        });
      },
    },
    {
      name: "rewrite-css-urls",
      setup(build) {
        build.onResolve({ filter: /.*/ }, (args) => {
          if (args.kind !== "url-token") return null;
          const raw = String(args.path || "").trim();
          if (!raw || /^(?:data:|https?:|\/\/|#|\/)/i.test(raw)) {
            return { path: raw, external: true };
          }
          const suffixIdx = raw.search(/[?#]/);
          const assetPart = suffixIdx >= 0 ? raw.slice(0, suffixIdx) : raw;
          const suffix = suffixIdx >= 0 ? raw.slice(suffixIdx) : "";
          const resolvedAbs = path.resolve(args.resolveDir, assetPart);
          const relFromFrontend = toPosixPath(path.relative(frontendDir, resolvedAbs));
          if (relFromFrontend.startsWith("..") || !fs.existsSync(resolvedAbs)) {
            throw new Error(
              `[build-frontend] CSS url("${raw}") in ${entryKey} resolved outside frontend or to a missing file: ${resolvedAbs}`,
            );
          }
          const rewritten = `${path.posix.relative(cssOutSubdir, relFromFrontend)}${suffix}`;
          return { path: rewritten, external: true };
        });
      },
    },
  ];
}

async function bundleCssFiles({ name, cssFiles, frontendDir, outDir }) {
  const cssOutSubdir = "assets/css";
  const result = await esbuild.build({
    entryPoints: [`virtual-css:${name}`],
    bundle: true,
    minify: true,
    write: false,
    logLevel: "silent",
    plugins: createCssBundlePlugins({
      entryKey: name,
      cssFiles,
      frontendDir,
      cssOutSubdir,
    }),
  });

  if (result.warnings.length > 0) {
    const formatted = await esbuild.formatMessages(result.warnings, { kind: "warning" });
    throw new Error(`[build-frontend] CSS warnings while bundling ${name}:\n${formatted.join("\n")}`);
  }

  assert.equal(result.outputFiles.length, 1, `Expected 1 CSS output for ${name}`);
  const contents = result.outputFiles[0].contents;
  const hash = sha256Hex(contents);
  const relPath = `${cssOutSubdir}/${name}-${hash}.css`;
  const targetPath = path.join(outDir, relPath);
  fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  fs.writeFileSync(targetPath, contents);

  return {
    name,
    relPath,
    bytes: contents.byteLength,
    sources: [...cssFiles],
  };
}

async function minifyClassicScript({ sourcePath, outDir, assetName, hash = true, fixedRelPath = "" }) {
  const sourceCode = fs.readFileSync(sourcePath, "utf8");
  const result = await esbuild.transform(sourceCode, {
    loader: "js",
    minify: true,
    target: "es2022",
    sourcefile: path.basename(sourcePath),
  });
  const buffer = Buffer.from(result.code, "utf8");
  const relPath = hash
    ? `assets/js/${assetName}-${sha256Hex(buffer)}.js`
    : fixedRelPath;
  const targetPath = path.join(outDir, relPath);
  fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  fs.writeFileSync(targetPath, buffer);
  return {
    relPath,
    bytes: buffer.byteLength,
  };
}

function replaceScriptSrc(html, oldSrc, newSrc, { moduleOnly = false } = {}) {
  const escapedOld = oldSrc.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const re = moduleOnly
    ? new RegExp(`(<script\\b[^>]*\\btype=["']module["'][^>]*\\bsrc=["'])${escapedOld}(["'][^>]*><\\/script>)`, "g")
    : new RegExp(`(<script\\b[^>]*\\bsrc=["'])${escapedOld}(["'][^>]*><\\/script>)`, "g");
  let count = 0;
  const updated = html.replace(re, (_match, prefix, suffix) => {
    count += 1;
    return `${prefix}${newSrc}${suffix}`;
  });
  return { html: updated, count };
}

function replaceStylesheetLinks(html, sourceLinks, bundleHrefs) {
  assert.ok(sourceLinks.length > 0, "Expected at least one local stylesheet link to replace");
  const first = sourceLinks[0];
  const last = sourceLinks[sourceLinks.length - 1];
  const eol = html.includes("\r\n") ? "\r\n" : "\n";

  // Verify there are no non-whitespace characters between the matched local stylesheet links
  // so replacing the contiguous block preserves every other <head> element intact.
  const blockEnd = last.index + last.fullMatch.length;
  const originalBlock = html.slice(first.index, blockEnd);
  let cursor = 0;
  for (const link of sourceLinks) {
    const relStart = link.index - first.index;
    const gap = originalBlock.slice(cursor, relStart);
    assert.equal(
      gap.trim(),
      "",
      `Unexpected non-stylesheet content inside stylesheet block: ${JSON.stringify(gap)}`,
    );
    cursor = relStart + link.fullMatch.length;
  }

  const replacement = bundleHrefs
    .map((href) => `${first.indent}<link rel="stylesheet" href="${href}" />`)
    .join(eol);

  return `${html.slice(0, first.index)}${replacement}${html.slice(blockEnd)}`;
}

function choosePageCssBundleName(pageStems, remainingFiles) {
  if (pageStems.length === 1) return pageStems[0];
  if (remainingFiles.length === 1) {
    return path.basename(remainingFiles[0], path.extname(remainingFiles[0]));
  }
  return pageStems.join("-");
}

function copyStaticDirectory(srcDir, dstDir) {
  fs.cpSync(srcDir, dstDir, { recursive: true, force: true });
}

function buildLocalizationDirectory(srcDir, dstDir) {
  assert.ok(fs.existsSync(srcDir), `Missing static directory: ${srcDir}`);
  const outputs = [];
  for (const langEntry of fs.readdirSync(srcDir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    if (!langEntry.isDirectory()) continue;
    const langSrc = path.join(srcDir, langEntry.name);
    const langDst = path.join(dstDir, langEntry.name);
    fs.mkdirSync(langDst, { recursive: true });
    for (const fileEntry of fs.readdirSync(langSrc, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      if (!fileEntry.isFile() || !fileEntry.name.endsWith(".json")) continue;
      const srcFile = path.join(langSrc, fileEntry.name);
      const parsed = JSON.parse(fs.readFileSync(srcFile, "utf8"));
      const minified = Buffer.from(JSON.stringify(parsed), "utf8");
      const dstFile = path.join(langDst, fileEntry.name);
      fs.writeFileSync(dstFile, minified);
      outputs.push({
        relPath: `Localization/${langEntry.name}/${fileEntry.name}`,
        bytes: minified.byteLength,
      });
    }
  }
  assert.ok(outputs.length > 0, `No localization JSON namespaces found in ${srcDir}`);
  return outputs;
}

/**
 * Builds the production Firebase Hosting frontend artifact into `outDir`.
 * @param {{ rootDir?: string, frontendDir?: string, outDir?: string, silent?: boolean }} [options]
 */
export async function buildFrontend(options = {}) {
  const rootDir = path.resolve(options.rootDir || defaultRootDir);
  const frontendDir = path.resolve(options.frontendDir || path.join(rootDir, "frontend"));
  const outDir = path.resolve(options.outDir || path.join(rootDir, "dist", "frontend"));
  const silent = Boolean(options.silent);

  fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(outDir, { recursive: true });

  // 1. Discover and parse all top-level HTML pages.
  const htmlFiles = fs
    .readdirSync(frontendDir)
    .filter((name) => name.endsWith(".html"))
    .sort();
  assert.ok(htmlFiles.length > 0, `No HTML files found in ${frontendDir}`);

  const pages = htmlFiles.map((fileName) => {
    const absPath = path.join(frontendDir, fileName);
    const html = fs.readFileSync(absPath, "utf8");
    const links = extractLocalStylesheetLinks(html);
    assert.ok(links.length > 0, `No local stylesheet links found in ${fileName}`);
    for (const link of links) {
      const cssAbs = path.resolve(frontendDir, link.href);
      assert.ok(fs.existsSync(cssAbs), `Missing stylesheet referenced by ${fileName}: ${link.href}`);
    }
    const inlineScripts = extractInlineScripts(html);
    return {
      fileName,
      stem: path.basename(fileName, ".html"),
      html,
      links,
      hrefs: links.map((link) => link.href),
      inlineScripts,
    };
  });

  // 2. Bundle ESM entry (main.js) with code-splitting for lazy route modules.
  const jsOutDir = path.join(outDir, "assets", "js");
  const jsResult = await esbuild.build({
    entryPoints: { main: path.join(frontendDir, "javascript", "main.js") },
    bundle: true,
    splitting: true,
    format: "esm",
    minify: true,
    target: "es2022",
    outdir: jsOutDir,
    entryNames: "[name]-[hash]",
    chunkNames: "chunks/[name]-[hash]",
    metafile: true,
    logLevel: "silent",
  });

  if (jsResult.warnings.length > 0) {
    const formatted = await esbuild.formatMessages(jsResult.warnings, { kind: "warning" });
    throw new Error(`[build-frontend] JS warnings:\n${formatted.join("\n")}`);
  }

  let mainEntryRelPath = "";
  const jsOutputs = [];
  for (const [outputRelFromCwd, info] of Object.entries(jsResult.metafile.outputs)) {
    const absOut = path.resolve(outputRelFromCwd);
    const relFromDist = toPosixPath(path.relative(outDir, absOut));
    jsOutputs.push({
      relPath: relFromDist,
      bytes: info.bytes,
      entryPoint: info.entryPoint ? toPosixPath(info.entryPoint) : "",
    });
    if (info.entryPoint && toPosixPath(path.resolve(info.entryPoint)) === toPosixPath(path.join(frontendDir, "javascript", "main.js"))) {
      mainEntryRelPath = relFromDist;
    }
  }
  assert.ok(mainEntryRelPath, "Failed to locate built ESM main entry output");

  // 3. Minify / copy classic scripts (non-ESM).
  const themeInit = await minifyClassicScript({
    sourcePath: path.join(frontendDir, "javascript", "theme-init.js"),
    outDir,
    assetName: "theme-init",
    hash: true,
  });
  const configScript = await minifyClassicScript({
    sourcePath: path.join(frontendDir, "config.js"),
    outDir,
    assetName: "config",
    hash: true,
  });
  await minifyClassicScript({
    sourcePath: path.join(frontendDir, "javascript", "sw-worker.js"),
    outDir,
    assetName: "sw-worker",
    hash: false,
    fixedRelPath: "javascript/sw-worker.js",
  });

  const envSrc = path.join(frontendDir, "env.js");
  assert.ok(fs.existsSync(envSrc), "Missing frontend/env.js; run build:firebase-env or build:frontend-env first");
  fs.copyFileSync(envSrc, path.join(outDir, "env.js"));

  const swSrc = path.join(frontendDir, "sw.js");
  assert.ok(fs.existsSync(swSrc), "Missing frontend/sw.js");
  fs.copyFileSync(swSrc, path.join(outDir, "sw.js"));

  // 4. Bundle CSS into shared prefix + page-specific bundle while preserving exact cascade order.
  const sharedCssFiles = longestCommonPrefix(pages.map((page) => page.hrefs));
  assert.ok(sharedCssFiles.length > 0, "Expected a non-empty shared CSS prefix across HTML pages");

  const sharedCssBundle = await bundleCssFiles({
    name: "shared",
    cssFiles: sharedCssFiles,
    frontendDir,
    outDir,
  });

  const pageCssGroups = new Map();
  for (const page of pages) {
    const remaining = page.hrefs.slice(sharedCssFiles.length);
    const key = remaining.join("|");
    if (!pageCssGroups.has(key)) {
      pageCssGroups.set(key, { remaining, pageStems: [] });
    }
    pageCssGroups.get(key).pageStems.push(page.stem);
  }

  const pageCssBundlesByKey = new Map();
  const cssOutputs = [sharedCssBundle];
  for (const [key, group] of pageCssGroups.entries()) {
    if (group.remaining.length === 0) {
      pageCssBundlesByKey.set(key, null);
      continue;
    }
    const bundleName = choosePageCssBundleName(group.pageStems, group.remaining);
    const bundle = await bundleCssFiles({
      name: bundleName,
      cssFiles: group.remaining,
      frontendDir,
      outDir,
    });
    pageCssBundlesByKey.set(key, bundle);
    cssOutputs.push(bundle);
  }

  // 5. Rewrite HTML files and verify CSP inline script hashes remain intact.
  const allowedCspHashes = readFirebaseScriptCspHashes(rootDir);
  const rewrittenPages = [];
  for (const page of pages) {
    const key = page.hrefs.slice(sharedCssFiles.length).join("|");
    const pageCssBundle = pageCssBundlesByKey.get(key);
    const bundleHrefs = pageCssBundle
      ? [sharedCssBundle.relPath, pageCssBundle.relPath]
      : [sharedCssBundle.relPath];

    let nextHtml = replaceStylesheetLinks(page.html, page.links, bundleHrefs);

    // Production builds are deployed at the site root (`/` on Firebase Hosting).
    // Pinning `<base href="/" />` prevents the browser preload scanner from firing
    // speculative 404s under `/universities/*` before the inline `<base>` script runs,
    // without modifying the inline script or its CSP sha256 hash.
    nextHtml = nextHtml.replace(/<base\s+href="\.\/"\s*\/>/i, '<base href="/" />');

    const themeReplacement = replaceScriptSrc(nextHtml, "javascript/theme-init.js", themeInit.relPath);
    assert.equal(themeReplacement.count, 1, `Expected 1 theme-init.js script tag in ${page.fileName}`);
    nextHtml = themeReplacement.html;

    const configReplacement = replaceScriptSrc(nextHtml, "config.js", configScript.relPath);
    assert.equal(configReplacement.count, 1, `Expected 1 config.js script tag in ${page.fileName}`);
    nextHtml = configReplacement.html;

    const mainReplacement = replaceScriptSrc(nextHtml, "javascript/main.js", mainEntryRelPath, { moduleOnly: true });
    assert.equal(mainReplacement.count, 1, `Expected 1 module main.js script tag in ${page.fileName}`);
    nextHtml = mainReplacement.html;

    const outInlineScripts = extractInlineScripts(nextHtml);
    assert.equal(
      outInlineScripts.length,
      page.inlineScripts.length,
      `Inline script count changed in ${page.fileName}`,
    );
    for (let i = 0; i < outInlineScripts.length; i += 1) {
      assert.equal(
        outInlineScripts[i].content,
        page.inlineScripts[i].content,
        `Inline script #${i + 1} in ${page.fileName} was modified; CSP hash would break`,
      );
      assert.ok(
        allowedCspHashes.has(outInlineScripts[i].cspHash),
        `Inline script in ${page.fileName} has hash '${outInlineScripts[i].cspHash}' which is missing from firebase.json CSP`,
      );
    }

    fs.writeFileSync(path.join(outDir, page.fileName), nextHtml, "utf8");
    rewrittenPages.push({
      fileName: page.fileName,
      sourceStylesheetCount: page.links.length,
      builtStylesheetCount: bundleHrefs.length,
      stylesheets: bundleHrefs,
      inlineScriptHashes: outInlineScripts.map((script) => script.cspHash),
    });
  }

  // 6. Copy static directories, build minified localization JSON namespaces, and copy root files.
  const localizationOutputs = buildLocalizationDirectory(
    path.join(frontendDir, "Localization"),
    path.join(outDir, "Localization"),
  );
  for (const dirName of STATIC_DIRS) {
    const srcDir = path.join(frontendDir, dirName);
    assert.ok(fs.existsSync(srcDir), `Missing static directory: frontend/${dirName}`);
    copyStaticDirectory(srcDir, path.join(outDir, dirName));
  }
  let copiedSnapshot = false;
  for (const dirName of OPTIONAL_STATIC_DIRS) {
    const srcDir = path.join(frontendDir, dirName);
    if (fs.existsSync(srcDir)) {
      copyStaticDirectory(srcDir, path.join(outDir, dirName));
      if (dirName === "snapshot") copiedSnapshot = true;
    }
  }
  for (const fileName of STATIC_FILES) {
    const srcFile = path.join(frontendDir, fileName);
    if (fs.existsSync(srcFile)) {
      fs.copyFileSync(srcFile, path.join(outDir, fileName));
    }
  }

  const summary = {
    outDir,
    mainEntryRelPath,
    themeInitRelPath: themeInit.relPath,
    configRelPath: configScript.relPath,
    jsOutputs,
    cssOutputs,
    localizationOutputs,
    pages: rewrittenPages,
    copiedSnapshot,
  };

  if (!silent) {
    const chunkCount = jsOutputs.filter((item) => item.relPath !== mainEntryRelPath).length;
    console.log(
      `[build-frontend] built ${rewrittenPages.length} HTML pages, 1 JS entry + ${chunkCount} chunks, ${cssOutputs.length} CSS bundles -> ${toPosixPath(path.relative(rootDir, outDir))}`
      + (copiedSnapshot ? " (with snapshot/)" : ""),
    );
  }

  return summary;
}

const isMainModule =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isMainModule) {
  await buildFrontend();
}
