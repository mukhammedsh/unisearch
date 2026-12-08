"""Light dossier expansion, dynamic institution discovery and the activated NUS record."""

import copy
import json
import os
import sys
import tempfile
import unittest
from pathlib import Path

os.environ.setdefault("RATE_LIMIT_ENABLED", "0")

from fastapi.testclient import TestClient

from app.main import app
from app.services import admissions_assessment, admissions_catalog

BACKEND_DIR = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(BACKEND_DIR / "scripts"))

import expand_light_dossier as expander  # noqa: E402

NUS = "national-university-of-singapore-sg-singapore"
REVIEWED_BEFORE_NUS = {
    "mit-usa-cambridge",
    "imperial-college-london-uk",
    "stanford-university-usa-ca",
    "nazarbayev-university-kaz-astana",
}
DOSSIER_PATH = BACKEND_DIR / "data" / "drafts" / NUS / "dossier.json"
IELTS_PROFILE = {"languages": [{"code": "en", "kind": "exam", "exam": "IELTS", "score": 6.0, "taken_on": "2026-10-01"}]}
INTERNATIONAL_CONTEXT = {
    "study_option_id": "nus-ug-common-computer-science",
    "application_route_id": "nus-route-ug-international",
    "study_level": "undergraduate",
}


def _checks(profile: dict) -> dict[str, str]:
    resolved = admissions_catalog.resolve_context(NUS, profile=profile, context=INTERNATIONAL_CONTEXT)
    assessment = admissions_assessment.assess_resolved_context(resolved, profile)
    return {row["checkId"]: row["status"] for row in assessment["activeChoice"]["details"]["checks"] if row.get("checkId")}


class DynamicDiscoveryTests(unittest.TestCase):
    def test_catalog_discovers_institutions_from_the_index(self) -> None:
        ids = admissions_catalog.institution_ids()
        self.assertLessEqual(REVIEWED_BEFORE_NUS, ids)
        self.assertIn(NUS, ids)

    def test_reviewed_ids_endpoint_lists_every_catalog_institution(self) -> None:
        body = TestClient(app).get("/universities/admissions/reviewed-ids").json()
        self.assertEqual(sorted(admissions_catalog.institution_ids()), body["reviewed_ids"])

    def test_integration_schema_has_no_fixed_institution_list(self) -> None:
        schema = json.loads((BACKEND_DIR / "data" / "drafts" / "integration" / "schema.json").read_text(encoding="utf-8"))
        self.assertNotIn("maxItems", schema["properties"]["institutions"])
        self.assertNotIn("enum", json.dumps(schema["$defs"]["institution"]["properties"]["institution"]["properties"]["id"]))


class ExpanderValidationTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.dossier = json.loads(DOSSIER_PATH.read_text(encoding="utf-8"))

    def _errors(self, dossier: dict) -> list[str]:
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "dossier.json"
            path.write_text(json.dumps(dossier, ensure_ascii=False), encoding="utf-8")
            with self.assertRaises(expander.DossierExpansionError) as raised:
                expander.expand_dossier(dossier_path=path, admissions_dir=Path(tmp) / "admissions")
            return raised.exception.errors

    def test_nus_dossier_validates(self) -> None:
        self.assertEqual(0, expander.main([NUS, "--check"]))

    def test_unknown_source_reference_is_rejected(self) -> None:
        dossier = copy.deepcopy(self.dossier)
        dossier["facts"][0]["source_ids"] = ["no-such-source"]
        self.assertTrue(self._errors(dossier))

    def test_research_process_wording_is_rejected(self) -> None:
        dossier = copy.deepcopy(self.dossier)
        dossier["facts"][0]["summary"]["eng"] = "The reviewed dossier does not establish this."
        self.assertTrue(any("dossier" in line.lower() or "voice" in line.lower() or "reviewed" in line.lower() for line in self._errors(dossier)))

    def test_missing_translation_is_rejected(self) -> None:
        dossier = copy.deepcopy(self.dossier)
        del dossier["facts"][0]["summary"]["kaz"]
        self.assertTrue(self._errors(dossier))


class ExpanderExpansionTests(unittest.TestCase):
    def test_expansion_writes_storage_structured_translations_and_index(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp) / "admissions"
            summary = expander.expand_dossier(dossier_path=DOSSIER_PATH, admissions_dir=out, write=True, activate=True)
            self.assertEqual(NUS, summary["institution_id"])
            self.assertTrue((out / "institutions" / f"{NUS}.json").is_file())
            self.assertTrue((out / "structured" / f"{NUS}.json").is_file())
            for lang in ("eng", "rus", "kaz"):
                self.assertTrue((out / "translations" / NUS / f"{lang}.json").is_file())
            index = json.loads((out / "index.json").read_text(encoding="utf-8"))
            self.assertTrue(index["runtime_active"])
            self.assertEqual([NUS], [row["id"] for row in index["institutions"]])
            self.assertFalse((out / f"{NUS}.json").exists())
        admissions_catalog.clear_cache()

    def test_check_mode_writes_nothing(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp) / "admissions"
            expander.expand_dossier(dossier_path=DOSSIER_PATH, admissions_dir=out)
            self.assertFalse(out.exists())

    def test_cutover_requires_write_mode_and_leaves_sources_unchanged(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            folder = Path(tmp)
            universities = folder / "universities.json"
            translations = folder / "universities_translations.json"
            universities.write_text(json.dumps([{"id": NUS, "academics": {"legacy": True}}]), encoding="utf-8")
            translations.write_text(json.dumps({"languages": {"rus": {}, "kaz": {}}}), encoding="utf-8")
            before_universities = universities.read_bytes()
            before_translations = translations.read_bytes()
            with self.assertRaisesRegex(expander.DossierExpansionError, "cutover requires write mode"):
                expander.expand_dossier(
                    dossier_path=DOSSIER_PATH,
                    admissions_dir=folder / "admissions",
                    write=False,
                    cutover=True,
                    universities_path=universities,
                    universities_translations_path=translations,
                )
            self.assertEqual(before_universities, universities.read_bytes())
            self.assertEqual(before_translations, translations.read_bytes())


class ActivatedNusTests(unittest.TestCase):
    def test_structured_minimums_and_sgd_quotes_are_published(self) -> None:
        records = admissions_catalog.get_minimum_records(NUS)
        self.assertTrue(any(check["id"] == "standardised-tests" for record in records.values() for check in record["checks"]))
        dossier = json.loads(DOSSIER_PATH.read_text(encoding="utf-8"))
        english = next(row for row in dossier["facts"] if row["id"] == "nus-fact-intl-language-tests")
        self.assertIn("IELTS Academic 6.5", english["summary"]["eng"])
        self.assertNotIn("minimums", english)
        resolved = admissions_catalog.resolve_context(NUS, context=INTERNATIONAL_CONTEXT)
        prices = admissions_catalog.context_price_records(NUS, resolved)
        self.assertTrue(prices)
        self.assertEqual({"SGD"}, {price["currency"] for price in prices})
        self.assertTrue(admissions_catalog.get_institution(NUS)["application_routes"])

    def test_qualification_conditional_english_test_is_not_auto_scored(self) -> None:
        self.assertNotIn("english", _checks({**IELTS_PROFILE}))

    def test_standardised_tests_are_never_met_by_a_single_score(self) -> None:
        profile = {"exams": [{"exam": "SAT", "score": 1600}], "exam_scores": {"SAT": 1600}}
        self.assertEqual("unassessed", _checks(profile)["standardised-tests"])

    def test_translation_packs_carry_dossier_summaries(self) -> None:
        client = TestClient(app)
        for lang in ("rus", "kaz"):
            body = client.get(f"/universities/{NUS}/admissions-translations", params={"lang": lang}).json()
            self.assertTrue(body["data"]["admissions_summaries"])

    def test_other_reviewed_institutions_stay_in_the_catalog(self) -> None:
        for institution_id in REVIEWED_BEFORE_NUS:
            self.assertIsNotNone(admissions_catalog.get_institution(institution_id))

    def test_nus_options_match_published_application_choices(self) -> None:
        institution = admissions_catalog.get_institution(NUS)
        options = {row["id"]: row for row in institution["study_options"]}
        undergraduate = {key: row for key, row in options.items() if "undergraduate" in row["levels"]}
        postgraduate = {key: row for key, row in options.items() if key.startswith("nus-pg-")}
        certificates = {key: row for key, row in options.items() if key.startswith("nus-gcert-")}
        self.assertEqual(324, len(options))
        self.assertEqual(33, len(undergraduate))
        self.assertEqual(246, len(postgraduate))
        self.assertEqual(45, len(certificates))
        self.assertIn("Computer Science", options["nus-ug-common-computer-science"]["attributes"]["search_aliases"])
        self.assertIn("Finance", options["nus-ug-business-administration"]["attributes"]["search_aliases"])
        self.assertIn("Economics", options["nus-ug-humanities-and-sciences"]["attributes"]["search_aliases"])
        self.assertNotIn("nus-ug-software-engineering", options)
        self.assertTrue(all(row["attributes"].get("course_url", "").startswith("https://") for row in postgraduate.values()))
        self.assertTrue(all(row["attributes"].get("course_url", "").startswith("https://") for row in certificates.values()))
        self.assertTrue(all(row["attributes"].get("course_url", "").startswith("https://") for row in undergraduate.values()))

    def test_nus_postgraduate_and_certificate_routes_match_the_official_portals(self) -> None:
        institution = admissions_catalog.get_institution(NUS)
        routes = {row["id"]: row for row in institution["application_routes"]}
        self.assertEqual(18, len(routes))
        self.assertEqual(235, len(routes["nus-route-pg-gda3"]["option_ids"]))
        self.assertEqual(45, len(routes["nus-route-graduate-certificates"]["option_ids"]))
        self.assertIn("TypeOfCourse=Graduate%20Certificate", routes["nus-route-graduate-certificates"]["attributes"]["application_url"])
        self.assertEqual("graduate", routes["nus-route-pg-gda3"]["applicant_route"])
        self.assertEqual(7, len(routes["nus-route-ug-scale-cet"]["option_ids"]))
        self.assertEqual(4, len(routes["nus-route-ug-advance-nus"]["option_ids"]))
        self.assertIn("nus-ug-engineering-medicine-track", routes["nus-route-ug-engineering-medicine"]["option_ids"])
        self.assertIn("nus-ug-nus-college", routes["nus-route-ug-nus-college"]["option_ids"])
        self.assertEqual(["nus-ug-nursing-practice-part-time"], routes["nus-route-ug-nursing-practice"]["option_ids"])
        self.assertIn("nus-ug-nursing", routes["nus-route-ug-nursing-ccp"]["option_ids"])
        self.assertEqual("internal", routes["nus-route-ug-nursing-concurrent"]["entry"])

    def test_university_record_has_left_the_earlier_format(self) -> None:
        universities = json.loads((BACKEND_DIR / "data" / "universities.json").read_text(encoding="utf-8"))
        rows = universities if isinstance(universities, list) else universities["universities"]
        record = next(row for row in rows if row["id"] == NUS)
        self.assertEqual(NUS, record["admissions_catalog_id"])
        for retired in ("academics", "admission_categories", "finance", "requirements"):
            self.assertNotIn(retired, record)

    def test_closed_transfer_window_is_kept_as_a_past_cycle_reference(self) -> None:
        structured = json.loads((BACKEND_DIR / "data" / "admissions" / "structured" / f"{NUS}.json").read_text(encoding="utf-8"))
        transfer_dates = [row for row in structured["records"] if row.get("fact_id") == "nus-fact-transfer-windows"]
        past = [row for row in transfer_dates if row.get("cycle") == "AY2026/2027 Semester 2"]
        future = [row for row in transfer_dates if row.get("cycle") == "AY2027/2028 Semester 1"]
        self.assertEqual(2, len(past))
        self.assertTrue(all(row["past_cycle"] for row in past))
        self.assertTrue(future)
        self.assertTrue(all(not row.get("past_cycle", False) for row in future))

    def test_application_fee_is_recorded_in_the_dossier(self) -> None:
        dossier = json.loads(DOSSIER_PATH.read_text(encoding="utf-8"))
        fact = next(row for row in dossier["facts"] if row["id"] == "nus-fact-undergraduate-application-fee")
        self.assertIn("nus-src-undergraduate-admissions", fact["source_ids"])
        self.assertIn("S$20", fact["summary"]["eng"])

    def test_international_aid_summary_does_not_apply_foreign_rules_to_everyone(self) -> None:
        dossier = json.loads(DOSSIER_PATH.read_text(encoding="utf-8"))
        fact = next(row for row in dossier["facts"] if row["id"] == "nus-fact-ug-funding")
        self.assertIn("HESL Base Provision", fact["international_need"])
        self.assertIn("cannot receive NUS financial aid", fact["international_need"])
        self.assertNotIn("ineligible for all aid", fact["international_need"])
        self.assertIn("Иностранные студенты без Tuition Grant", fact["international_need_translations"]["rus"])
        self.assertIn("Tuition Grant ұсынылмаған", fact["international_need_translations"]["kaz"])


if __name__ == "__main__":
    unittest.main()
