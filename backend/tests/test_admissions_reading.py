"""Filling in an admission context that leaves nothing to choose (docs/adr/0002)."""

import unittest
from unittest.mock import patch

from fastapi.testclient import TestClient

from app.main import app
from app.services import admissions_catalog, admissions_reading, scoring_requirements

MIT = "mit-usa-cambridge"
NU = "nazarbayev-university-kaz-astana"
STANFORD = "stanford-university-usa-ca"
IMPERIAL = "imperial-college-london-uk"


def blank(**values):
    return {"study_option_id": "", "application_route_id": "", "study_level": "", "intended_entry_cycle": "", **values}


class AdmissionsReadingTests(unittest.TestCase):
    def test_nothing_selected_reads_the_default_shared_route(self):
        resolved = admissions_reading.read_context(MIT, {}, blank())
        self.assertEqual(resolved["auto_filled"], {"application_route_id": "mit-first-year", "study_level": "undergraduate"})
        self.assertEqual(resolved["reading_scope"], "institution_route")
        self.assertEqual(resolved["selected_route"]["id"], "mit-first-year")

    def test_university_without_a_shared_route_stays_unselected(self):
        resolved = admissions_reading.read_context(IMPERIAL, {}, blank())
        self.assertEqual(resolved["auto_filled"], {})
        self.assertIsNone(resolved["selected_route"])

    def test_funding_application_is_not_a_way_in(self):
        # NU's Foundation Year lists the regular application and a funding application.
        resolved = admissions_reading.read_context(NU, {}, blank(study_option_id="nu-a-study-nu-foundation-year-program", study_level="preparation"))
        self.assertEqual(
            sorted(route["classification"] for route in resolved["available_routes"]),
            ["external_admission_application", "financial_support_application"],
        )
        self.assertEqual(resolved["auto_filled"], {"application_route_id": "nu-a-route-regular-foundation-undergraduate"})
        self.assertEqual(resolved["selected_route"]["id"], "nu-a-route-regular-foundation-undergraduate")

    def test_several_ways_in_stay_a_choice(self):
        resolved = admissions_reading.read_context(MIT, {}, blank(study_option_id="mit-course-6-3-bachelor", study_level="undergraduate"))
        self.assertEqual(len(resolved["available_routes"]), 2)
        self.assertEqual(resolved["auto_filled"], {})
        self.assertIsNone(resolved["selected_route"])

    def test_route_declaring_other_levels_is_not_filled_in(self):
        context = blank(study_option_id="mit-sloan-mfin", study_level="masters")
        self.assertIn("application_route_id", admissions_reading.read_context(MIT, {}, context)["auto_filled"])
        with patch.object(admissions_catalog, "route_levels", return_value=["doctoral"]):
            resolved = admissions_reading.read_context(MIT, {}, context)
        self.assertEqual(resolved["auto_filled"], {})

    def test_only_published_entry_cycle_is_filled_in_and_assessed(self):
        resolved = admissions_reading.read_context(STANFORD, {}, blank(study_option_id="stanford-option-law-jd", study_level="professional"))
        self.assertEqual(resolved["auto_filled"], {
            "application_route_id": "professional-evidence:law_jd_admission", "intended_entry_cycle": "Fall 2027 entry",
        })
        self.assertEqual(resolved["context"]["intended_entry_cycle"], "Fall 2027 entry")
        self.assertNotEqual(resolved["assessment"].get("reason"), "entry_cycle_required")

    def test_single_entry_cycle_counts_requirements_only(self):
        def resolved(facts, requirements):
            return {"facts": [{"id": key, "scope": {"cycle": cycle}} for key, cycle in facts], "fact_groups": {"requirements": requirements}}

        single = admissions_catalog.single_published_entry_cycle
        self.assertEqual(single(resolved([("english", "Fall 2027"), ("academic", "2027/28"), ("fees", "2026/27")], ["english", "academic"])), "")
        self.assertEqual(single(resolved([("english", "Fall 2027"), ("academic", "Fall 2027"), ("fees", "2026/27"),
                                          ("policy", "current yearless policy")], ["english", "academic", "policy"])), "Fall 2027")
        self.assertEqual(single(resolved([("english", "Fall 2027"), ("russian", "осенний набор 2027")], ["english", "russian"])), "Fall 2027")
        self.assertEqual(single(resolved([("english", "Fall 2027"), ("spring", "Spring 2028")], ["english", "spring"])), "")
        self.assertEqual(single(resolved([("english", None)], ["english"])), "")

    def test_reader_values_are_never_replaced(self):
        context = blank(study_option_id="stanford-option-law-jd", study_level="professional", intended_entry_cycle="Fall 2028")
        resolved = admissions_reading.read_context(STANFORD, {}, context)
        self.assertNotIn("intended_entry_cycle", resolved["auto_filled"])
        self.assertEqual(resolved["context"]["intended_entry_cycle"], "Fall 2028")
        chosen = admissions_reading.read_context(MIT, {}, blank(application_route_id="mit-transfer"))
        self.assertNotIn("application_route_id", chosen["auto_filled"])

    def test_endpoint_reports_auto_filled_values(self):
        response = TestClient(app).post(f"/universities/{NU}/admissions-context", json={
            "profile": {}, "context": blank(study_option_id="nu-a-study-nu-foundation-year-program", study_level="preparation"),
        })
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["auto_filled"], {"application_route_id": "nu-a-route-regular-foundation-undergraduate"})

    def test_unifit_completes_a_saved_choice_like_the_page(self):
        profile = {"selectedAdmissionChoices": {STANFORD: {"studyOptionId": "stanford-option-law-jd"}}}
        result = scoring_requirements._assess_admissions_selection(STANFORD, profile)
        self.assertEqual(result["choices"][0]["routeId"], "professional-evidence:law_jd_admission")


if __name__ == "__main__":
    unittest.main()
