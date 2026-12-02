#!/usr/bin/env python3
"""Validate backend/data/university_assets/videos.json against universities.json."""

from __future__ import annotations

import json
import re
from pathlib import Path

SCHEMA_VERSION = "university-videos-1.0"
YOUTUBE_ID_RE = re.compile(r"^[A-Za-z0-9_-]{11}$")
LANGUAGE_CODE_RE = re.compile(r"^[a-z]{2,3}(?:-[A-Z]{2})?$")
CATEGORY_SLUG_RE = re.compile(r"^[a-z][a-z0-9_]{0,39}$")


def _load_university_ids(data_path: Path) -> set[str]:
    raw = json.loads(data_path.read_text(encoding="utf-8"))
    if not isinstance(raw, list):
        return set()
    return {
        str(row.get("id") or "").strip()
        for row in raw
        if isinstance(row, dict) and str(row.get("id") or "").strip()
    }


def audit_videos_file(
    *,
    data_path: Path,
    videos_path: Path | None = None,
) -> tuple[list[str], list[str]]:
    """Validate university_assets/videos.json schema and university ID references."""
    errors: list[str] = []
    warnings: list[str] = []

    target = videos_path or (data_path.parent / "university_assets" / "videos.json")
    if not target.is_file():
        errors.append(f"videos.json is missing: {target}")
        return errors, warnings

    try:
        payload = json.loads(target.read_text(encoding="utf-8"))
    except json.JSONDecodeError as exc:
        errors.append(f"videos.json is not valid JSON: {exc}")
        return errors, warnings

    if not isinstance(payload, dict):
        errors.append("videos.json root must be a JSON object")
        return errors, warnings

    if payload.get("schema_version") != SCHEMA_VERSION:
        errors.append(f"videos.json schema_version must be '{SCHEMA_VERSION}'")

    videos_map = payload.get("videos")
    if not isinstance(videos_map, dict):
        errors.append("videos.json 'videos' field must be an object keyed by university id")
        return errors, warnings

    known_ids = _load_university_ids(data_path)

    for uid, items in videos_map.items():
        if uid not in known_ids:
            errors.append(f"videos.json unknown university id: {uid}")
        if not isinstance(items, list):
            errors.append(f"videos.json[{uid}] must be a list of video entries")
            continue

        seen_ids: set[str] = set()
        for idx, item in enumerate(items):
            prefix = f"videos.json[{uid}][{idx}]"
            if not isinstance(item, dict):
                errors.append(f"{prefix} must be an object")
                continue

            vid = str(item.get("id") or "").strip()
            if not YOUTUBE_ID_RE.fullmatch(vid):
                errors.append(f"{prefix}.id must be an 11-character YouTube video id, got {vid!r}")
            elif vid in seen_ids:
                errors.append(f"{prefix}.id duplicates YouTube video id {vid!r} for {uid}")
            else:
                seen_ids.add(vid)

            languages = item.get("languages")
            if not isinstance(languages, list) or not languages:
                errors.append(f"{prefix}.languages must be a non-empty list of ISO language codes")
            else:
                seen_langs: set[str] = set()
                for lang in languages:
                    code = str(lang or "").strip()
                    if not LANGUAGE_CODE_RE.fullmatch(code):
                        errors.append(f"{prefix}.languages contains invalid language code {code!r}")
                    elif code in seen_langs:
                        warnings.append(f"{prefix}.languages duplicates code {code!r}")
                    else:
                        seen_langs.add(code)

            title = item.get("title")
            if title is not None:
                if isinstance(title, str):
                    if not title.strip():
                        warnings.append(f"{prefix}.title is empty")
                elif isinstance(title, dict):
                    if not any(isinstance(v, str) and v.strip() for v in title.values()):
                        warnings.append(f"{prefix}.title object has no non-empty strings")
                else:
                    errors.append(f"{prefix}.title must be a string or localized string map")

            category = item.get("category")
            if category is not None:
                slug = str(category).strip()
                if slug and not CATEGORY_SLUG_RE.fullmatch(slug):
                    errors.append(f"{prefix}.category must be a lowercase slug, got {slug!r}")

            channel = item.get("channel")
            if channel is not None and not isinstance(channel, str):
                errors.append(f"{prefix}.channel must be a string")

    return errors, warnings
