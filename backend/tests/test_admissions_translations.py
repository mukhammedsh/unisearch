"""Tests for per-institution ID-indexed admissions translations, strict SHA-256 verification, and legacy preservation."""

from __future__ import annotations

import json
import shutil
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from app.core.paths import DATA_DIR, UNIVERSITIES_TRANSLATIONS_PATH
from app.main import app
from app.services import admissions_catalog, admissions_editorial, admissions_store, admissions_translations, universities as uni_service
from fastapi.testclient import TestClient

NU = "nazarbayev-university-kaz-astana"
MIT = "mit-usa-cambridge"


class AdmissionsTranslationsTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.client = TestClient(app)

    def tearDown(self) -> None:
        admissions_translations.clear_cache()

    def test_collect_sources_from_record_cleans_in_memory_sources(self) -> None:
        institution = {
            "facts": [{"id": "fact", "value": "Submit your transcript. Internal note."}],
            "sources": [{"id": "source", "title": "Application guide"}],
        }
        structured_records = (
            {"kind": "minimum", "fact_id": "fact", "remaining_conditions": ["Internal note.", "Send another copy."]},
        )
        rewrite = admissions_editorial.Rewrite({"phrase": "Send another copy.", "replace": "Include a second copy."})

        sources = admissions_translations.collect_sources_from_record(
            institution,
            structured_records,
            editorial_rules=(frozenset({"Internal note"}), (rewrite,)),
        )

        self.assertEqual(sources.summary_texts["fact"], "Submit your transcript.")
        self.assertEqual(sources.entry_texts["source"], "Application guide")
        address = "fact#/remaining_conditions/0"
        self.assertEqual(sources.entry_texts[address], "Include a second copy.")
        self.assertEqual(sources.entries[address], admissions_translations.text_sha256("Include a second copy."))
        self.assertNotIn("fact#/remaining_conditions/1", sources.entries)

    def test_record_extraction_matches_runtime_for_reviewed_institutions(self) -> None:
        editorial_rules = admissions_editorial.load_language_rules("eng")
        for uid in sorted(admissions_catalog.institution_ids()):
            with self.subTest(institution_id=uid):
                institution = admissions_catalog.get_institution(uid)
                assert institution is not None
                self.assertEqual(
                    admissions_translations.collect_institution_sources(uid),
                    admissions_translations.collect_sources_from_record(
                        institution,
                        admissions_catalog.get_structured_records(uid),
                        editorial_rules=editorial_rules,
                    ),
                )

    def test_sources_cache_key_reads_public_revisions(self) -> None:
        with (
            patch.object(admissions_store, "get_revision", return_value="catalog") as catalog_revision,
            patch.object(admissions_store, "get_structured_revision", return_value="structured") as structured_revision,
            patch.object(admissions_editorial, "revision", return_value="editorial"),
        ):
            self.assertEqual(admissions_translations._sources_cache_key(), "catalog|structured|editorial")
        catalog_revision.assert_called_once_with()
        structured_revision.assert_called_once_with()

    def test_catalog_translation_bundle_excludes_admissions_and_stays_under_1mb(self) -> None:
        for lang in ("eng", "rus", "kaz"):
            bundle = uni_service.get_university_translation_bundle(lang)
            data = bundle["data"]
            self.assertNotIn("admissions_entries", data)
            self.assertNotIn("admissions_fields", data)
            self.assertNotIn("admissions_summaries", data)
            self.assertNotIn("admission_summaries", data)
            raw_bytes = len(json.dumps(bundle, ensure_ascii=False, separators=(",", ":")).encode("utf-8"))
            self.assertLess(raw_bytes, 1_000_000, f"{lang} base catalog bundle exceeded 1 MB: {raw_bytes}")

            resp = self.client.get("/universities/translations", params={"lang": lang})
            self.assertEqual(resp.status_code, 200)
            resp_data = resp.json()["data"]
            self.assertNotIn("admissions_entries", resp_data)
            self.assertNotIn("admissions_fields", resp_data)
            self.assertNotIn("admissions_summaries", resp_data)

    def test_per_institution_endpoint_serves_verified_compact_packs_with_etag(self) -> None:
        sources = admissions_translations.collect_institution_sources(NU)
        for lang in ("eng", "rus", "kaz"):
            resp = self.client.get(f"/universities/{NU}/admissions-translations", params={"lang": lang})
            self.assertEqual(resp.status_code, 200)
            self.assertIn("ETag", resp.headers)
            payload = resp.json()
            self.assertEqual(payload["lang"], lang)
            self.assertEqual(payload["institution_id"], NU)
            self.assertEqual(payload["schema_version"], admissions_translations.SCHEMA_VERSION)
            data = payload["data"]
            self.assertNotIn("source_sha256", json.dumps(data, ensure_ascii=False))
            self.assertIn("admissions_entries", data)
            self.assertIn("admissions_fields", data)
            self.assertIn("admissions_summaries", data)

            not_modified = self.client.get(
                f"/universities/{NU}/admissions-translations",
                params={"lang": lang},
                headers={"If-None-Match": resp.headers["ETag"]},
            )
            self.assertEqual(not_modified.status_code, 304)

            if lang == "eng":
                self.assertEqual({}, data["admissions_entries"])
                self.assertEqual({}, data["admissions_fields"])
                continue
            addr = "nu-a-fact-soe-masters-application#/conditions/0"
            self.assertIn(addr, sources.entries)
            self.assertIn(addr, data["admissions_entries"])

        missing = self.client.get("/universities/university-of-oxford-uk-oxford/admissions-translations", params={"lang": "rus"})
        self.assertEqual(missing.status_code, 404)

    def test_enumerable_codes_are_excluded_from_per_address_entries(self) -> None:
        sources = admissions_translations.collect_current_sources()
        for addr in sources.entries:
            self.assertFalse(addr.endswith("#/publication_status"), addr)
            self.assertNotIn("#/scope/levels/", addr)
            self.assertNotIn("#/levels/", addr)
            self.assertFalse(addr.endswith("#/basis"), addr)
            self.assertFalse(addr.endswith("/panel_status"), addr)

        for uid in sorted(admissions_catalog.institution_ids()):
            raw_rus = admissions_translations.load_raw_translations(uid, "rus")
            for addr in raw_rus["entries"]:
                self.assertFalse(addr.endswith("#/publication_status"), addr)
                self.assertNotIn("#/scope/levels/", addr)
                self.assertNotIn("#/levels/", addr)
                self.assertFalse(addr.endswith("#/basis"), addr)

    def test_stale_and_mismatched_shared_ref_hashes_are_omitted_from_runtime_pack(self) -> None:
        sources = admissions_translations.collect_institution_sources(MIT)
        raw_rus = admissions_translations.load_raw_translations(MIT, "rus")
        target_addr = next(addr for addr in raw_rus["entries"] if addr in sources.entries)
        ref_addr = next(
            addr for addr, item in raw_rus["entries"].items()
            if isinstance(item, dict) and isinstance(item.get("ref"), str) and addr != target_addr
        )
        summary_addr = next(addr for addr in raw_rus["summaries"] if addr in sources.summaries)
        field_key = next(
            k[len(admissions_translations.FIELD_PREFIX) :]
            for k in raw_rus["shared"]
            if k.startswith(admissions_translations.FIELD_PREFIX)
        )

        mutated = json.loads(json.dumps(raw_rus, ensure_ascii=False))
        mutated["entries"][target_addr] = {
            "text": "Устаревший перевод",
            "source_sha256": "0" * 64,
        }
        mutated["shared"][mutated["entries"][ref_addr]["ref"]]["source_sha256"] = "b" * 64
        mutated["summaries"][summary_addr] = {
            "sections": {"requirements": "Устаревшая сводка"},
            "source_sha256": "f" * 64,
        }
        mutated["shared"][f"{admissions_translations.FIELD_PREFIX}{field_key}"]["source_sha256"] = "a" * 64

        with tempfile.TemporaryDirectory() as tmp:
            tmp_dir = Path(tmp)
            (tmp_dir / MIT).mkdir(parents=True, exist_ok=True)
            (tmp_dir / MIT / "rus.json").write_text(json.dumps(mutated, ensure_ascii=False), encoding="utf-8")
            with patch.object(admissions_translations, "ADMISSIONS_TRANSLATIONS_DIR", tmp_dir):
                admissions_translations.clear_cache()
                pack = admissions_translations.build_institution_runtime_pack(MIT, "rus")

        self.assertNotIn(target_addr, pack["admissions_entries"])
        self.assertNotIn(ref_addr, pack["admissions_entries"])
        self.assertNotIn(summary_addr, pack["admissions_summaries"])
        self.assertNotIn(field_key, pack["admissions_fields"])

    def test_validate_translations_fails_on_stale_hash_broken_address_and_mismatched_shared_ref(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            tmp_dir = Path(tmp)
            shutil.copytree(DATA_DIR / "admissions" / "translations", tmp_dir, dirs_exist_ok=True)
            mit_rus_path = tmp_dir / MIT / "rus.json"
            rus_data = json.loads(mit_rus_path.read_text(encoding="utf-8"))

            entry_iter = iter(rus_data["entries"])
            first_addr = next(entry_iter)
            second_addr = next(entry_iter)
            rus_data["entries"][first_addr] = {
                "text": "Stale test text",
                "source_sha256": "1" * 64,
            }
            rus_data["entries"]["nonexistent-fact-id#/value"] = {
                "text": "Broken address test",
                "source_sha256": admissions_translations.text_sha256("Broken address test"),
            }
            # Inject a shared phrase with a different source_sha256 and point both an entry and a summary to it.
            foreign_hash = "9" * 64
            rus_data["shared"]["p_foreign_test"] = {
                "text": "Чужой общий перевод",
                "source_sha256": foreign_hash,
            }
            rus_data["entries"][second_addr] = {
                "ref": "p_foreign_test",
                "source_sha256": rus_data["entries"][second_addr]["source_sha256"],
            }
            first_sum_addr = next(iter(rus_data["summaries"]))
            first_sec = next(iter(rus_data["summaries"][first_sum_addr]["sections"]))
            rus_data["summaries"][first_sum_addr]["sections"][first_sec] = {"ref": "p_foreign_test"}

            mit_rus_path.write_text(json.dumps(rus_data, ensure_ascii=False), encoding="utf-8")

            with patch.object(admissions_translations, "ADMISSIONS_TRANSLATIONS_DIR", tmp_dir):
                admissions_translations.clear_cache()
                result = admissions_translations.validate_translations()

        errors_text = "\n".join(result["errors"])
        self.assertIn("stale source_sha256", errors_text)
        self.assertIn("broken address", errors_text)
        self.assertIn("shared phrase hash does not match entry source_sha256", errors_text)
        self.assertIn("shared phrase hash does not match summary source_sha256", errors_text)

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
            if uni.get("id") not in admissions_catalog.institution_ids():
                walk(uni)

        for lang in ("rus", "kaz"):
            exact = packs[lang]["admission_exact"]
            self.assertGreater(len(exact), 800)
            for key in ("Regular Decision", "Early Action"):
                if key in legacy_strings:
                    self.assertIn(key, exact, lang)


if __name__ == "__main__":
    unittest.main()
