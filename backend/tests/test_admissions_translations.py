"""Tests for ID-indexed admissions translations, SHA-256 staleness rejection, and legacy preservation."""

from __future__ import annotations

import json
import shutil
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from app.core.paths import DATA_DIR, UNIVERSITIES_TRANSLATIONS_PATH
from app.services import admissions_catalog, admissions_translations, universities as uni_service


class AdmissionsTranslationsTests(unittest.TestCase):
    def tearDown(self) -> None:
        admissions_translations._collect_current_sources_cached.cache_clear()
        admissions_translations._load_pack_cached.cache_clear()
        admissions_translations._build_runtime_pack_cached.cache_clear()

    def test_runtime_pack_is_compact_and_resolves_by_id(self) -> None:
        sources = admissions_translations.collect_current_sources()
        for lang in ("eng", "rus", "kaz"):
            bundle = uni_service.get_university_translation_bundle(lang)["data"]
            self.assertNotIn("admission_summaries", bundle)
            self.assertNotIn("source_sha256", json.dumps(bundle, ensure_ascii=False))
            self.assertIn("admissions_summaries", bundle)
            if lang == "eng":
                self.assertEqual({}, bundle["admissions_entries"])
                self.assertEqual({}, bundle["admissions_fields"])
                continue
            self.assertGreater(len(bundle["admissions_entries"]), 40000)
            self.assertGreater(len(bundle["admissions_fields"]), 900)
            # Spot check a reviewed fact address and shared field key.
            addr = "nu-a-fact-soe-masters-application#/conditions/0"
            self.assertIn(addr, sources.entries)
            self.assertIn(addr, bundle["admissions_entries"])

    def test_stale_source_sha256_is_omitted_from_runtime_pack(self) -> None:
        sources = admissions_translations.collect_current_sources()
        raw_rus = admissions_translations.load_raw_translations("rus")
        target_addr = next(addr for addr in raw_rus["entries"] if addr in sources.entries)
        summary_addr = next(addr for addr in raw_rus["summaries"] if addr in sources.summaries)

        mutated = json.loads(json.dumps(raw_rus, ensure_ascii=False))
        mutated["entries"][target_addr] = {
            "text": "Устаревший перевод",
            "source_sha256": "0" * 64,
        }
        mutated["summaries"][summary_addr] = {
            "sections": {"requirements": "Устаревшая сводка"},
            "source_sha256": "f" * 64,
        }
        mutated["shared"]["field:qualification_label"]["source_sha256"] = "a" * 64

        with tempfile.TemporaryDirectory() as tmp:
            tmp_dir = Path(tmp)
            (tmp_dir / "rus.json").write_text(json.dumps(mutated, ensure_ascii=False), encoding="utf-8")
            with patch.object(admissions_translations, "ADMISSIONS_TRANSLATIONS_DIR", tmp_dir):
                admissions_translations._build_runtime_pack_cached.cache_clear()
                pack = admissions_translations.build_runtime_pack("rus")

        self.assertNotIn(target_addr, pack["admissions_entries"])
        self.assertNotIn(summary_addr, pack["admissions_summaries"])
        self.assertNotIn("qualification_label", pack["admissions_fields"])

    def test_validate_translations_fails_on_stale_hash_and_broken_address(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            tmp_dir = Path(tmp)
            for lang in admissions_translations.TRANSLATION_LANGS:
                shutil.copy2(
                    DATA_DIR / "admissions" / "translations" / f"{lang}.json",
                    tmp_dir / f"{lang}.json",
                )
            rus_data = json.loads((tmp_dir / "rus.json").read_text(encoding="utf-8"))
            first_addr = next(iter(rus_data["entries"]))
            rus_data["entries"][first_addr] = {
                "text": "Stale test text",
                "source_sha256": "1" * 64,
            }
            rus_data["entries"]["nonexistent-fact-id#/value"] = {
                "text": "Broken address test",
                "source_sha256": admissions_translations.text_sha256("Broken address test"),
            }
            (tmp_dir / "rus.json").write_text(json.dumps(rus_data, ensure_ascii=False), encoding="utf-8")

            with patch.object(admissions_translations, "ADMISSIONS_TRANSLATIONS_DIR", tmp_dir):
                result = admissions_translations.validate_translations()

        errors_text = "\n".join(result["errors"])
        self.assertIn("stale source_sha256", errors_text)
        self.assertIn("broken address", errors_text)

    def test_legacy_universities_keep_all_required_exact_translations(self) -> None:
        all_unis = json.loads((DATA_DIR / "universities.json").read_text(encoding="utf-8"))
        packs = json.loads(Path(UNIVERSITIES_TRANSLATIONS_PATH).read_text(encoding="utf-8"))["languages"]
        legacy_strings: set[str] = set()

        def walk(node: object) -> None:
            if isinstance(node, str):
                s = node.strip()
                if s:
                    legacy_strings.add(s)
            elif isinstance(node, list):
                for item in node:
                    walk(item)
            elif isinstance(node, dict):
                for item in node.values():
                    walk(item)

        for uni in all_unis:
            if uni.get("id") not in admissions_catalog.INSTITUTION_IDS:
                walk(uni)

        for lang in ("rus", "kaz"):
            exact = packs[lang]["admission_exact"]
            self.assertGreater(len(exact), 800)
            for key in ("Regular Decision", "Early Action"):
                if key in legacy_strings:
                    self.assertIn(key, exact, lang)


if __name__ == "__main__":
    unittest.main()
