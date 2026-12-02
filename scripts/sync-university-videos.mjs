#!/usr/bin/env node
/**
 * Normalize and optionally enrich backend/data/university_assets/videos.json
 * using YouTube's public oEmbed endpoint (no API key required).
 *
 * Usage:
 *   node scripts/sync-university-videos.mjs
 *   node scripts/sync-university-videos.mjs --fetch-metadata
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(scriptDir, "..");
const videosPath = path.resolve(rootDir, "backend", "data", "university_assets", "videos.json");
const YOUTUBE_ID_RE = /^[A-Za-z0-9_-]{11}$/;

export function extractYouTubeId(input) {
  const raw = String(input || "").trim();
  if (!raw) return "";
  if (YOUTUBE_ID_RE.test(raw)) return raw;
  try {
    const parsed = new URL(raw);
    const host = parsed.hostname.replace(/^www\./, "").toLowerCase();
    if (host === "youtu.be") {
      const candidate = parsed.pathname.split("/").find(Boolean) || "";
      return YOUTUBE_ID_RE.test(candidate) ? candidate : "";
    }
    if (host === "youtube.com" || host === "m.youtube.com" || host === "youtube-nocookie.com") {
      const v = parsed.searchParams.get("v");
      if (v && YOUTUBE_ID_RE.test(v)) return v;
      const parts = parsed.pathname.split("/").filter(Boolean);
      if (["embed", "shorts", "live"].includes(parts[0]) && YOUTUBE_ID_RE.test(parts[1] || "")) {
        return parts[1];
      }
    }
  } catch {
    return "";
  }
  return "";
}

async function fetchOembed(videoId) {
  const watchUrl = `https://www.youtube.com/watch?v=${videoId}`;
  const oembedUrl = `https://www.youtube.com/oembed?url=${encodeURIComponent(watchUrl)}&format=json`;
  const response = await fetch(oembedUrl, {
    headers: { Accept: "application/json" },
  });
  if (!response.ok) {
    throw new Error(`oEmbed HTTP ${response.status} for ${videoId}`);
  }
  return response.json();
}

async function main() {
  const fetchMetadata = process.argv.includes("--fetch-metadata");
  const data = JSON.parse(fs.readFileSync(videosPath, "utf8"));
  const videosMap = data?.videos && typeof data.videos === "object" ? data.videos : {};

  let checked = 0;
  let updated = 0;
  const failures = [];

  for (const [uid, items] of Object.entries(videosMap)) {
    if (!Array.isArray(items)) continue;
    for (const item of items) {
      if (!item || typeof item !== "object") continue;
      const normalizedId = extractYouTubeId(item.id);
      if (normalizedId && normalizedId !== item.id) {
        item.id = normalizedId;
        updated += 1;
      }
      if (!fetchMetadata || !normalizedId) continue;
      checked += 1;
      try {
        const meta = await fetchOembed(normalizedId);
        if (!item.title && typeof meta.title === "string" && meta.title.trim()) {
          item.title = meta.title.trim();
          updated += 1;
        }
        if (!item.channel && typeof meta.author_name === "string" && meta.author_name.trim()) {
          item.channel = meta.author_name.trim();
          updated += 1;
        }
      } catch (error) {
        failures.push(`${uid}/${normalizedId}: ${error.message}`);
      }
    }
  }

  if (updated > 0) {
    fs.writeFileSync(videosPath, `${JSON.stringify(data, null, 2)}\n`, "utf8");
  }

  console.log(`[sync-university-videos] checked=${checked} updated=${updated} failures=${failures.length}`);
  if (failures.length) {
    for (const line of failures) console.error(`- ${line}`);
    process.exit(1);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(`[sync-university-videos] failed: ${error.message}`);
    process.exit(1);
  });
}
