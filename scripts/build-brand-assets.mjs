import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const imagesDir = path.join(rootDir, "frontend", "images");
const outDir = path.join(rootDir, "docs", "brand");

fs.mkdirSync(outDir, { recursive: true });

const miniSvg = fs.readFileSync(path.join(imagesDir, "minilogo.svg"), "utf8");
const lightLogoSvg = fs.readFileSync(path.join(imagesDir, "whitelogo.svg"), "utf8");
const darkLogoSvg = fs.readFileSync(path.join(imagesDir, "darklogo.svg"), "utf8");

/** @type {Array<{ name: string, svg: string, colorScheme: "light" | "dark", bg: string, width: number, height: number, innerW: number, innerH: number }>} */
const jobs = [
  { name: "minilogo-light.png", svg: miniSvg, colorScheme: "light", bg: "transparent", width: 1024, height: 1024, innerW: 840, innerH: 840 },
  { name: "minilogo-dark.png", svg: miniSvg, colorScheme: "dark", bg: "transparent", width: 1024, height: 1024, innerW: 840, innerH: 840 },
  { name: "minilogo-light-bg.png", svg: miniSvg, colorScheme: "light", bg: "#F6F5F2", width: 1024, height: 1024, innerW: 840, innerH: 840 },
  { name: "minilogo-dark-bg.png", svg: miniSvg, colorScheme: "dark", bg: "#0D1013", width: 1024, height: 1024, innerW: 840, innerH: 840 },
  { name: "logo-light.png", svg: lightLogoSvg, colorScheme: "light", bg: "transparent", width: 1932, height: 506, innerW: 1932, innerH: 506 },
  { name: "logo-dark.png", svg: darkLogoSvg, colorScheme: "dark", bg: "transparent", width: 1932, height: 506, innerW: 1932, innerH: 506 },
  { name: "logo-light-preview.png", svg: lightLogoSvg, colorScheme: "light", bg: "#F6F5F2", width: 1200, height: 630, innerW: 966, innerH: 253 },
  { name: "logo-dark-preview.png", svg: darkLogoSvg, colorScheme: "dark", bg: "#0D1013", width: 1200, height: 630, innerW: 966, innerH: 253 },
];

const browser = await chromium.launch();
try {
  for (const job of jobs) {
    const context = await browser.newContext({
      viewport: { width: job.width, height: job.height },
      deviceScaleFactor: 1,
      colorScheme: job.colorScheme,
    });
    const page = await context.newPage();
    await page.setContent(`
      <!DOCTYPE html>
      <html>
        <head>
          <style>
            * { margin: 0; padding: 0; box-sizing: border-box; }
            html, body {
              width: ${job.width}px;
              height: ${job.height}px;
              background: ${job.bg};
              display: flex;
              align-items: center;
              justify-content: center;
              overflow: hidden;
            }
            .wrap {
              width: ${job.innerW}px;
              height: ${job.innerH}px;
              display: flex;
              align-items: center;
              justify-content: center;
            }
          </style>
        </head>
        <body>
          <div class="wrap">${job.svg}</div>
        </body>
      </html>
    `);
    await page.screenshot({
      path: path.join(outDir, job.name),
      omitBackground: job.bg === "transparent",
    });
    await context.close();
    console.log(`Generated docs/brand/${job.name}`);
  }
} finally {
  await browser.close();
}
