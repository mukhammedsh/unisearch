"""Isolated unit tests for ReviewedCatalogStore without global CATALOG_PATH monkeypatching."""

from __future__ import annotations

import json
import tempfile
import unittest
from pathlib import Path
from typing import Any

from app.schemas.admissions_structured import MinimumRecord, PriceRecord
from app.services import admissions_costs, admissions_index, admissions_store, admissions_structured
from app.services.admissions_store import (
    AdmissionsCatalogError,
    InstitutionNotFoundError,
    ReviewedCatalogStore,
)


def _make_institution(institution_id: str, title: str, tuition_amount: int) -> tuple[dict[str, Any], list[Any]]:
    option_id = f"{institution_id}-cs"
    route_id = f"{institution_id}-first-year"
    tuition_fact_id = f"{institution_id}-tuition"
    min_fact_id = f"{institution_id}-min"
    source_id = f"{institution_id}-official"

    tuition_fact = {
        "id": tuition_fact_id,
        "topic": "tuition",
        "publication_status": "published",
        "review_status": "verified",
        "normalized_status": {"publication": "published", "review": "verified"},
        "scope": {
            "option_ids": [option_id],
            "route_ids": [route_id],
            "levels": ["undergraduate"],
            "applicant_categories": ["first_year"],
            "cycle": "2027 entry",
            "fee_status": [],
            "additional_dimensions": {},
        },
        "value": {"tuition": tuition_amount, "currency": "USD", "period": "2027 entry academic year"},
        "source_ids": [source_id],
        "related_fact_ids": [],
        "attributes": {},
    }
    min_fact = {
        "id": min_fact_id,
        "topic": "academic_tests",
        "publication_status": "published",
        "review_status": "verified",
        "normalized_status": {"publication": "published", "review": "verified"},
        "scope": {
            "option_ids": [option_id],
            "route_ids": [route_id],
            "levels": ["undergraduate"],
            "applicant_categories": ["first_year"],
            "cycle": "2027 entry",
            "fee_status": [],
            "additional_dimensions": {},
        },
        "value": {"requirements": {"SAT": 1200}},
        "source_ids": [source_id],
        "related_fact_ids": [],
        "attributes": {},
    }
    institution = {
        "institution": {"id": institution_id, "official_name": title},
        "study_options": [
            {
                "id": option_id,
                "title": "Computer Science",
                "levels": ["undergraduate"],
                "awards": ["BS"],
                "route_ids": [route_id],
                "parent_option_id": None,
                "fact_ids": [tuition_fact_id, min_fact_id],
                "source_ids": [source_id],
                "entry": "external",
                "attributes": {},
            }
        ],
        "application_routes": [
            {
                "id": route_id,
                "title": "First-year application",
                "classification": "direct_application",
                "entry": "external",
                "target": "undergraduate",
                "destination": "institution",
                "shared_form_family": "direct",
                "applicant_route": "first_year",
                "option_ids": [option_id],
                "fact_ids": [tuition_fact_id, min_fact_id],
                "source_ids": [source_id],
                "shared_policy_context_ids": [],
                "attributes": {"admission_scope": "institution_wide_undergraduate"},
                "index_attributes": {},
            }
        ],
        "facts": [tuition_fact, min_fact],
        "unknowns": [],
        "sources": [{"id": source_id, "url": f"https://{institution_id}.example.edu/admissions"}],
    }
    price_record = PriceRecord.model_validate({
        "id": f"{tuition_fact_id}--tuition",
        "kind": "price",
        "fact_id": tuition_fact_id,
        "fact_sha256": admissions_structured.fact_content_sha256(tuition_fact),
        "basis": "tuition",
        "amount": tuition_amount,
        "currency": "USD",
        "billing_period": "academic_year",
        "period_label": "2027 entry",
    })
    min_record = MinimumRecord.model_validate({
        "id": f"{min_fact_id}--minimum",
        "kind": "minimum",
        "fact_id": min_fact_id,
        "fact_sha256": admissions_structured.fact_content_sha256(min_fact),
        "checks": [
            {
                "id": f"{min_fact_id}-sat",
                "kind": "academic_requirement",
                "alternatives": [{"exam_id": "SAT", "minimum": 1200}],
            }
        ],
    })
    return institution, [price_record, min_record]


def _write_catalog_fixture(base_dir: Path, specs: list[tuple[str, str, int]]) -> Path:
    institutions_dir = base_dir / "institutions"
    structured_dir = base_dir / admissions_structured.STRUCTURED_DIR_NAME
    institutions_dir.mkdir(parents=True, exist_ok=True)
    structured_dir.mkdir(parents=True, exist_ok=True)

    entries: list[tuple[str, bytes, dict[str, Any]]] = []
    structured_by_id: dict[str, list[Any]] = {}
    for institution_id, title, tuition in specs:
        institution, records = _make_institution(institution_id, title, tuition)
        relpath = f"institutions/{institution_id}.json"
        raw = json.dumps(institution, ensure_ascii=False, indent=2).encode("utf-8")
        (base_dir / relpath).write_bytes(raw)
        entries.append((relpath, raw, institution))

        (structured_dir / f"{institution_id}.json").write_text(
            admissions_structured.serialize_structured_file(institution_id, records),
            encoding="utf-8",
            newline="\n",
        )
        structured_by_id[institution_id] = records

    index_payload = admissions_index.build_index_payload(
        entries,
        structured_by_id,
        schema_version="admissions-storage-1.0",
        runtime_active=True,
    )
    index_path = base_dir / "index.json"
    index_path.write_text(admissions_index.serialize_index(index_payload), encoding="utf-8", newline="\n")
    return index_path


class ReviewedCatalogStoreTests(unittest.TestCase):
    def setUp(self) -> None:
        self.temp_a = tempfile.TemporaryDirectory()
        self.temp_b = tempfile.TemporaryDirectory()
        self.dir_a = Path(self.temp_a.name) / "admissions"
        self.dir_b = Path(self.temp_b.name) / "admissions"
        self.index_a = _write_catalog_fixture(
            self.dir_a,
            [
                ("alpha-u", "Alpha University", 20000),
                ("beta-u", "Beta University", 30000),
                ("gamma-u", "Gamma University", 40000),
            ],
        )
        self.index_b = _write_catalog_fixture(
            self.dir_b,
            [
                ("delta-u", "Delta University", 50000),
            ],
        )

    def tearDown(self) -> None:
        self.temp_a.cleanup()
        self.temp_b.cleanup()

    def test_index_reads_avoid_loading_full_institution_files(self) -> None:
        store = ReviewedCatalogStore(self.index_a)
        self.assertEqual(store.loaded_institution_ids(), [])
        self.assertEqual(store.institution_ids(), frozenset({"alpha-u", "beta-u", "gamma-u"}))
        self.assertTrue(store.get_revision())
        self.assertTrue(store.get_structured_revision())

        summary = store.get_institution_summary("alpha-u")
        self.assertIsNotNone(summary)
        assert summary is not None
        self.assertEqual(summary["id"], "alpha-u")
        self.assertIsNone(store.get_institution_summary("missing-u"))
        self.assertIsNone(store.get_institution("missing-u"))
        self.assertEqual(store.loaded_institution_ids(), [])

    def test_bounded_lru_eviction_and_recency_refresh(self) -> None:
        store = ReviewedCatalogStore(self.index_a, max_loaded=2)
        self.assertIsNotNone(store.get_institution("alpha-u"))
        self.assertIsNotNone(store.get_institution("beta-u"))
        self.assertEqual(store.loaded_institution_ids(), ["alpha-u", "beta-u"])

        # Touch alpha-u so beta-u becomes least recently used.
        revision, institution, entities = store.load_institution("alpha-u")
        self.assertEqual(revision, store.get_revision())
        self.assertEqual(institution["institution"]["id"], "alpha-u")
        self.assertIn("alpha-u-min", entities["minimum_records"])
        self.assertEqual(store.loaded_institution_ids(), ["beta-u", "alpha-u"])

        self.assertIsNotNone(store.get_institution("gamma-u"))
        self.assertEqual(store.loaded_institution_ids(), ["alpha-u", "gamma-u"])

        store.clear_cache()
        self.assertEqual(store.loaded_institution_ids(), [])

    def test_unknown_institution_and_integrity_errors_raise_explicitly(self) -> None:
        store = ReviewedCatalogStore(self.index_a)
        with self.assertRaises(InstitutionNotFoundError):
            store.load_institution("unknown-u")
        with self.assertRaises(InstitutionNotFoundError):
            store.get_minimum_records("unknown-u")
        with self.assertRaises(InstitutionNotFoundError):
            store.get_structured_records("unknown-u")

        # Tampering with an institution file triggers checksum mismatch.
        alpha_file = self.dir_a / "institutions" / "alpha-u.json"
        original_bytes = alpha_file.read_bytes()
        alpha_file.write_bytes(original_bytes + b" ")
        with self.assertRaisesRegex(AdmissionsCatalogError, "checksum"):
            store.load_institution("alpha-u")

        # Removing an institution file fails loudly on index reload.
        alpha_file.unlink()
        store.clear_cache()
        with self.assertRaisesRegex(AdmissionsCatalogError, "unavailable"):
            store.institution_ids()

        # Restoring institution file but removing structured file fails on load_institution.
        alpha_file.write_bytes(original_bytes)
        structured_file = self.dir_a / admissions_structured.STRUCTURED_DIR_NAME / "alpha-u.json"
        structured_file.unlink()
        store.clear_cache()
        with self.assertRaisesRegex(AdmissionsCatalogError, "unavailable"):
            store.load_institution("alpha-u")

    def test_validate_all_institutions_checks_files_and_index_sync(self) -> None:
        store = ReviewedCatalogStore(self.index_a)
        indexes = store.validate_all_institutions()
        self.assertEqual(set(indexes), {"alpha-u", "beta-u", "gamma-u"})

        # Corrupt a structured file checksum without updating index.json.
        structured_file = self.dir_a / admissions_structured.STRUCTURED_DIR_NAME / "beta-u.json"
        structured_file.write_bytes(structured_file.read_bytes().replace(b"30000", b"30001", 1))
        with self.assertRaisesRegex(AdmissionsCatalogError, "checksum"):
            store.validate_all_institutions()

    def test_two_stores_keep_completely_isolated_caches_and_work_with_costs(self) -> None:
        store_a = ReviewedCatalogStore(self.index_a)
        store_b = ReviewedCatalogStore(self.index_b)

        self.assertEqual(store_a.institution_ids(), frozenset({"alpha-u", "beta-u", "gamma-u"}))
        self.assertEqual(store_b.institution_ids(), frozenset({"delta-u"}))
        self.assertNotEqual(store_a.get_revision(), store_b.get_revision())

        store_a.get_institution("alpha-u")
        store_b.get_institution("delta-u")
        self.assertEqual(store_a.loaded_institution_ids(), ["alpha-u"])
        self.assertEqual(store_b.loaded_institution_ids(), ["delta-u"])
        self.assertNotIn("alpha-u", admissions_store.loaded_institution_ids())
        self.assertNotIn("delta-u", admissions_store.loaded_institution_ids())

        # Clearing store_a leaves store_b intact.
        store_a.clear_cache()
        self.assertEqual(store_a.loaded_institution_ids(), [])
        self.assertEqual(store_b.loaded_institution_ids(), ["delta-u"])

        # Costs service can query an isolated store directly without touching global CATALOG_PATH.
        costs_a = admissions_costs.catalog_costs("alpha-u", "undergraduate", store=store_a)
        costs_b = admissions_costs.selected_costs(
            "delta-u",
            {"study_level": "undergraduate", "study_option_id": "delta-u-cs"},
            store=store_b,
        )
        self.assertEqual(costs_a["tuition"]["min"], 20000)
        self.assertEqual(costs_b["tuition"]["min"], 50000)
        self.assertEqual(costs_b["tuition"]["usd"], {"min": 50000, "max": 50000})


if __name__ == "__main__":
    unittest.main()
