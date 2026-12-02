"""Unit tests for university_assets/videos.json validation."""

from __future__ import annotations

import json
import sys
import tempfile
import unittest
from pathlib import Path

SCRIPTS_DIR = Path(__file__).resolve().parents[1] / "scripts"
if str(SCRIPTS_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPTS_DIR))

from audit_university_videos import audit_videos_file


class AuditUniversityVideosTests(unittest.TestCase):
    def _write_pair(self, tmp: Path, universities: list[dict[str, str]], videos_payload: object) -> tuple[Path, Path]:
        data_path = tmp / "universities.json"
        videos_path = tmp / "university_assets" / "videos.json"
        videos_path.parent.mkdir(parents=True, exist_ok=True)
        data_path.write_text(json.dumps(universities), encoding="utf-8")
        videos_path.write_text(json.dumps(videos_payload), encoding="utf-8")
        return data_path, videos_path

    def test_valid_videos_file_passes(self) -> None:
        with tempfile.TemporaryDirectory() as raw_dir:
            data_path, videos_path = self._write_pair(
                Path(raw_dir),
                [{"id": "mit-usa-cambridge"}],
                {
                    "schema_version": "university-videos-1.0",
                    "videos": {
                        "mit-usa-cambridge": [
                            {
                                "id": "dQw4w9WgXcQ",
                                "title": "MIT Campus Tour",
                                "languages": ["en", "ru"],
                                "channel": "MIT",
                            }
                        ]
                    },
                },
            )
            errors, warnings = audit_videos_file(data_path=data_path, videos_path=videos_path)
            self.assertEqual(errors, [])
            self.assertEqual(warnings, [])

    def test_invalid_entries_report_errors(self) -> None:
        with tempfile.TemporaryDirectory() as raw_dir:
            data_path, videos_path = self._write_pair(
                Path(raw_dir),
                [{"id": "mit-usa-cambridge"}],
                {
                    "schema_version": "university-videos-1.0",
                    "videos": {
                        "unknown-uni": [{"id": "bad", "languages": ["INVALID"], "category": "Bad Slug"}],
                        "mit-usa-cambridge": [
                            {"id": "dQw4w9WgXcQ", "languages": ["en"]},
                            {"id": "dQw4w9WgXcQ", "languages": ["ru"]},
                        ],
                    },
                },
            )
            errors, _ = audit_videos_file(data_path=data_path, videos_path=videos_path)
            self.assertTrue(any("unknown university id" in err for err in errors))
            self.assertTrue(any("11-character YouTube video id" in err for err in errors))
            self.assertTrue(any("invalid language code" in err for err in errors))
            self.assertTrue(any("lowercase slug" in err for err in errors))
            self.assertTrue(any("duplicates YouTube video id" in err for err in errors))


if __name__ == "__main__":
    unittest.main()
