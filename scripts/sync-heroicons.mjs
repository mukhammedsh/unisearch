import { promises as fs } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const require = createRequire(import.meta.url);
const rootDir = path.resolve(__dirname, "..");
const frontendDir = path.join(rootDir, "frontend");
const iconsFile = path.join(frontendDir, "javascript", "icons.js");
const heroiconsDir = path.join(rootDir, "node_modules", "@heroicons", "react", "24", "outline");

const SOURCE_ICON_PATTERNS = [
  /heroIcon\(\s*"([^"]+)"/g,
  /renderInlineIcon\(\s*"([^"]+)"/g,
  /renderScholarshipLine\(\s*"([^"]+)"/g,
  /data-heroicon="([^"]+)"/g,
];

// Icons passed dynamically through objects, ternaries, or helper wrappers that SOURCE_ICON_PATTERNS cannot see.
const MANUAL_ICON_NAMES = [
  "academic-cap",            // cover-video-view.js (CATEGORY_ICON_MAP.lectures)
  "book-open",               // compare-specs.js (theme.icon)
  "building-library",        // cover-video-view.js (CATEGORY_ICON_MAP.overview)
  "building-office-2",       // cover-video-view.js (CATEGORY_ICON_MAP.campus)
  "chart-bar",               // compare-specs.js (theme.icon), render-content.js (fact.icon)
  "clipboard-document-list", // cover-video-view.js (CATEGORY_ICON_MAP.admissions)
  "exclamation-circle",      // components.js (error state), admissions-key-facts.js (MARK_ICONS.partial)
  "heart",                   // card-renderer.js (addStatusIndicator)
  "minus",                   // gallery.js (galleryButton zoom-out)
  "pencil-square",           // compare-reviewed.js (ternary heroIcon)
  "plus",                    // gallery.js (galleryButton zoom-in)
  "server-stack",            // components.js (error state)
  "signal-slash",            // network-status.js (offline banner), components.js (error state)
  "squares-2x2",             // cover-video-view.js (CATEGORY_ICON_MAP.all)
  "trophy",                  // render-content.js (fact.icon)
  "users",                   // overview-summary.js (people card), render-content.js (fact.icon), cover-video-view.js (student_life)
  "video-camera",            // cover-video-view.js (CATEGORY_ICON_MAP fallback)
];
const ICON_NAME_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

function kebabToPascalCase(value) {
  return String(value || "")
    .split("-")
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join("");
}

function heroiconComponentPath(iconName) {
  if (!ICON_NAME_PATTERN.test(iconName)) {
    throw new Error(`Invalid Heroicon name: ${iconName}`);
  }

  const componentName = `${kebabToPascalCase(iconName)}Icon.js`;
  const componentPath = path.resolve(heroiconsDir, componentName);
  const relativePath = path.relative(heroiconsDir, componentPath);
  if (!relativePath || relativePath.startsWith("..") || path.isAbsolute(relativePath)) {
    throw new Error(`Heroicon path escapes the package directory: ${iconName}`);
  }

  return { componentName, componentPath };
}

function attrNameFromProp(prop) {
  if (prop === "className") return "class";
  if (prop === "viewBox") return "viewBox";
  if (prop === "xmlnsXlink") return "xmlns:xlink";
  if (prop === "xmlSpace") return "xml:space";
  if (prop.includes("-")) return prop;
  return prop.replace(/[A-Z]/g, (match) => `-${match.toLowerCase()}`);
}

function attrString(attributes = {}) {
  return Object.entries(attributes)
    .filter(([, value]) => value !== null && value !== undefined && value !== false)
    .map(([key, value]) => `${key}="${String(value).replace(/"/g, "&quot;")}"`)
    .join(" ");
}

function serializeNode(node) {
  if (node === null || node === undefined || node === false) return "";
  if (typeof node === "string" || typeof node === "number") return String(node);

  const attrs = attrString(
    Object.fromEntries(
      Object.entries(node.props || {})
        .filter(([key, value]) => key !== "ref" && key !== "children" && value !== null && value !== undefined && value !== false)
        .map(([key, value]) => [attrNameFromProp(key), value]),
    ),
  );
  const children = (node.props?.children ? [node.props.children] : []).flat(Infinity).map(serializeNode).join("");
  if (!children) {
    return `<${node.type}${attrs ? ` ${attrs}` : ""} />`;
  }
  return `<${node.type}${attrs ? ` ${attrs}` : ""}>${children}</${node.type}>`;
}

async function evaluateHeroicon(filePath) {
  const component = require(filePath);
  const render = typeof component === "function" ? component : component?.render;
  if (typeof render !== "function") {
    throw new Error(`Expected a component function from ${filePath}`);
  }

  const tree = render({}, null);
  if (!tree || tree.type !== "svg") {
    throw new Error(`Expected ${filePath} to render an SVG root`);
  }

  const attrs = Object.fromEntries(
    Object.entries(tree.props || {})
      .filter(([key, value]) => key !== "ref" && key !== "children" && value !== null && value !== undefined && value !== false)
      .map(([key, value]) => [attrNameFromProp(key), value]),
  );
  const body = (tree.props?.children ? [tree.props.children] : []).flat(Infinity).map(serializeNode).join("");

  return { attrs, body };
}

async function walkFiles(dirPath) {
  const dirents = await fs.readdir(dirPath, { withFileTypes: true });
  const files = [];
  for (const dirent of dirents) {
    const fullPath = path.join(dirPath, dirent.name);
    if (dirent.isDirectory()) {
      files.push(...await walkFiles(fullPath));
      continue;
    }
    if (/\.(html|js)$/i.test(dirent.name)) {
      files.push(fullPath);
    }
  }
  return files;
}

async function collectIconNames() {
  const names = new Set(MANUAL_ICON_NAMES);
  const files = await walkFiles(frontendDir);

  for (const filePath of files) {
    if (filePath === iconsFile) continue;
    const content = await fs.readFile(filePath, "utf8").catch(() => "");
    if (!content) continue;
    for (const pattern of SOURCE_ICON_PATTERNS) {
      let match;
      while ((match = pattern.exec(content)) !== null) {
        const iconName = String(match[1] || "").trim();
        if (iconName) names.add(iconName);
      }
      pattern.lastIndex = 0;
    }
  }

  return [...names].sort((left, right) => left.localeCompare(right));
}

function generatedFile(icons) {
  return `/*! Heroicons (https://heroicons.com) | Copyright (c) Tailwind Labs, Inc. | MIT License */
// Auto-generated from @heroicons/react 24/outline by scripts/sync-heroicons.mjs.
// Do not edit by hand; run \`npm run sync:heroicons\`.

const ICONS = ${JSON.stringify(icons, null, 2)};

function attrString(attributes = {}) {
  return Object.entries(attributes)
    .filter(([, value]) => value !== null && value !== undefined && value !== false)
    .map(([key, value]) => \`\${key}="\${String(value).replace(/"/g, "&quot;")}"\`)
    .join(" ");
}

export function heroIcon(name, className = "", attributes = {}) {
  const entry = ICONS[name];
  if (!entry) return "";

  const attrs = attrString({
    ...entry.attrs,
    class: className || null,
    ...attributes,
  });

  return \`<svg \${attrs}>\${entry.body}</svg>\`;
}

export function hydrateHeroIcons(root = document) {
  if (!root || typeof root.querySelectorAll !== "function") return;
  root.querySelectorAll("[data-heroicon]").forEach((node) => {
    const name = String(node.getAttribute("data-heroicon") || "").trim();
    const size = String(node.getAttribute("data-icon-size") || "").trim();
    const extraClass = String(node.getAttribute("data-icon-class") || "").trim();
    const classes = ["ui-icon"];
    if (size) classes.push(\`ui-icon--\${size}\`);
    if (extraClass) classes.push(extraClass);
    node.innerHTML = heroIcon(name, classes.join(" "));
  });
}

export function stripLeadingDecorations(text) {
  return String(text || "")
    .replace(/^[^\\p{L}\\p{N}]+/u, "")
    .trim();
}
`;
}

async function main() {
  const checkOnly = process.argv.includes("--check");
  const iconNames = await collectIconNames();
  const icons = {};

  for (const iconName of iconNames) {
    const { componentName, componentPath } = heroiconComponentPath(iconName);
    try {
      await fs.access(componentPath);
    } catch {
      throw new Error(`Missing Heroicon component for "${iconName}": ${componentName}`);
    }

    icons[iconName] = await evaluateHeroicon(componentPath);
  }

  const nextContent = generatedFile(icons);
  if (checkOnly) {
    const currentContent = await fs.readFile(iconsFile, "utf8").catch(() => "");
    if (currentContent.replace(/\r\n/g, "\n") !== nextContent.replace(/\r\n/g, "\n")) {
      const currentNames = new Set([...currentContent.matchAll(/^\s{2}"([^"]+)":/gm)].map((m) => m[1]));
      const expectedNames = new Set(iconNames);
      const extra = [...currentNames].filter((name) => !expectedNames.has(name));
      const missing = [...expectedNames].filter((name) => !currentNames.has(name));
      const details = [
        extra.length ? `unused: ${extra.join(", ")}` : "",
        missing.length ? `missing: ${missing.join(", ")}` : "",
      ].filter(Boolean).join("; ");
      process.stderr.write(
        `${path.relative(rootDir, iconsFile)} is out of sync${details ? ` (${details})` : ""}. Run \`npm run sync:heroicons\`.\n`,
      );
      process.exitCode = 1;
      return;
    }
    process.stdout.write(`Heroicons check passed (${iconNames.length} icons).\n`);
    return;
  }

  await fs.writeFile(iconsFile, nextContent, "utf8");
  process.stdout.write(`Synced ${iconNames.length} Heroicons to ${path.relative(rootDir, iconsFile)}\n`);
}

main().catch((error) => {
  process.stderr.write(`${error instanceof Error ? error.stack || error.message : String(error)}\n`);
  process.exitCode = 1;
});
