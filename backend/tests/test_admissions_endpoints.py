import copy
import unittest
from unittest.mock import patch

from fastapi.testclient import TestClient

from app.main import app
from app.services import admissions_catalog, universities as university_service


class AdmissionsEndpointsTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.client = TestClient(app)

    @patch("app.routers.admissions.admissions_catalog.list_study_options")
    @patch("app.routers.admissions.admissions_catalog.get_revision", return_value="revision-1")
    @patch("app.routers.admissions.admissions_catalog.get_institution", return_value={"institution": {"id": "stanford-university-usa-ca"}})
    def test_study_options_passes_valid_filters_and_supports_revision_etag(self, _institution, _revision, list_options):
        expected = {
            "institution_id": "stanford-university-usa-ca",
            "revision": "revision-1",
            "items": [{"id": "stanford-option-cs-bs", "title": "Computer Science (BS)"}],
            "total": 1,
            "page": 2,
            "limit": 10,
        }
        list_options.return_value = expected
        response = self.client.get(
            "/universities/stanford-university-usa-ca/study-options",
            params={"search": "  computer science  ", "study_level": "undergraduate", "page": 2, "limit": 10},
        )

        self.assertEqual(200, response.status_code)
        self.assertEqual(expected, response.json())
        self.assertEqual("public, max-age=300, stale-while-revalidate=60", response.headers["Cache-Control"])
        self.assertTrue(response.headers.get("ETag"))
        list_options.assert_called_once_with(
            "stanford-university-usa-ca",
            search_candidates=university_service._search_query_candidates("computer science", search_lang="eng"),
            study_level="undergraduate", page=2, limit=10, major=None,
        )

        unchanged = self.client.get(
            "/universities/stanford-university-usa-ca/study-options",
            params={"search": "  computer science  ", "study_level": "undergraduate", "page": 2, "limit": 10},
            headers={"If-None-Match": response.headers["ETag"]},
        )
        self.assertEqual(304, unchanged.status_code)
        self.assertEqual(response.headers["ETag"], unchanged.headers["ETag"])

    def test_study_options_rejects_invalid_query_values(self):
        for params in (
            {"search": "x" * 201},
            {"study_level": "MBA"},
            {"limit": 101},
            {"page": 0},
        ):
            with self.subTest(params=params):
                response = self.client.get("/universities/stanford-university-usa-ca/study-options", params=params)
                self.assertEqual(422, response.status_code)

    def test_profile_subject_finds_related_course_names_and_has_its_own_etag(self):
        endpoint = "/universities/imperial-college-london-uk/study-options"
        params = {"major": "Computer Science", "study_level": "undergraduate", "limit": 100}
        response = self.client.get(endpoint, params=params)
        self.assertEqual(200, response.status_code)
        ids = {row["id"] for row in response.json()["items"]}
        self.assertIn("imperial-option-computing-meng", ids)
        self.assertIn("imperial-option-computing-beng", ids)
        self.assertFalse(any(row["title"] == "Medicine" for row in response.json()["items"]))
        medicine = self.client.get(endpoint, params={**params, "major": "Medicine"},
                                   headers={"If-None-Match": response.headers["ETag"]})
        self.assertEqual(200, medicine.status_code)
        self.assertGreater(medicine.json()["total"], 0)
        self.assertNotIn("imperial-option-computing-meng", {row["id"] for row in medicine.json()["items"]})
        self.assertNotEqual(response.headers["ETag"], medicine.headers["ETag"])
        empty = self.client.get(endpoint, params={**params, "major": "Unlisted subject"})
        self.assertEqual(0, empty.json()["total"])
        narrowed = self.client.get(endpoint, params={**params, "search": "Security and Reliability"})
        narrowed_ids = {row["id"] for row in narrowed.json()["items"]}
        self.assertIn("imperial-option-computing-security-reliability-meng", narrowed_ids)
        self.assertNotIn("imperial-option-computing-beng", narrowed_ids)
        self.assertTrue(narrowed_ids.issubset(ids))
        invalid = self.client.get(endpoint, params={"major": "x" * 121})
        self.assertEqual(422, invalid.status_code)

    def test_study_options_searches_kazakh_aliases_without_changing_source_titles(self):
        endpoint = "/universities/stanford-university-usa-ca/study-options"
        canonical = self.client.get(endpoint, params={"search": "Computer Science", "study_level": "undergraduate"})
        localized = self.client.get(endpoint, params={"search": "Информатика", "study_level": "undergraduate", "lang": "kk-KZ"})

        self.assertEqual(200, localized.status_code)
        self.assertGreater(canonical.json()["total"], 0)
        self.assertEqual(canonical.json()["items"], localized.json()["items"])
        self.assertEqual(canonical.json()["total"], localized.json()["total"])
        for search in ("компьютерлік ғылым", "компьютерлік ғылымдар"):
            with self.subTest(search=search):
                synonym = self.client.get(endpoint, params={"search": search, "study_level": "undergraduate", "lang": "kaz"})
                self.assertEqual(canonical.json()["items"], synonym.json()["items"])

        normalized = self.client.get(endpoint, params={"search": "Информатика", "study_level": "undergraduate", "lang": "kaz"})
        hinted = self.client.get(endpoint, params={"search": "Информатика", "study_level": "undergraduate"}, headers={"Accept-Language": "kk-KZ, en;q=0.8"})
        english = self.client.get(endpoint, params={"search": "Информатика", "study_level": "undergraduate", "lang": "eng"})
        self.assertEqual(localized.headers["ETag"], normalized.headers["ETag"])
        self.assertEqual(localized.headers["ETag"], hinted.headers["ETag"])
        self.assertEqual(localized.json(), hinted.json())
        self.assertIn("Accept-Language", hinted.headers["Vary"])
        unchanged = self.client.get(endpoint, params={"search": "Информатика", "study_level": "undergraduate"},
                                    headers={"Accept-Language": "kk-KZ", "If-None-Match": hinted.headers["ETag"]})
        self.assertEqual(304, unchanged.status_code)
        self.assertIn("Accept-Language", unchanged.headers["Vary"])
        self.assertNotEqual(localized.headers["ETag"], english.headers["ETag"])
        self.assertEqual([], english.json()["items"])

    def test_study_options_find_displayed_translations_with_awards_and_keep_official_titles(self):
        cases = (
            ("mit-usa-cambridge", "mit-course-6-3-bachelor", "rus", "Компьютерные науки и инженерия", "Computer Science and Engineering (Course 6-3)"),
            ("mit-usa-cambridge", "mit-course-6-3-bachelor", "kaz", "Информатика және инженерия", "Computer Science and Engineering (Course 6-3)"),
            ("imperial-college-london-uk", "imperial-option-computing-meng", "rus", "Вычислительные системы", "Computing"),
            ("stanford-university-usa-ca", "stanford-option-cs-bs", "rus", "Компьютерные науки (BS)", "Computer Science (BS)"),
            ("stanford-university-usa-ca", "stanford-option-cs-bs", "kaz", "Информатика (BS)", "Computer Science (BS)"),
        )
        for institution, option_id, language, search, official_title in cases:
            with self.subTest(institution=institution, language=language):
                response = self.client.get(f"/universities/{institution}/study-options", params={
                    "search": search, "study_level": "undergraduate", "lang": language,
                })
                self.assertEqual(200, response.status_code)
                option = next((item for item in response.json()["items"] if item["id"] == option_id), None)
                self.assertIsNotNone(option)
                self.assertEqual(official_title, option["title"])

    def test_study_options_rejects_oversized_language_input(self):
        response = self.client.get("/universities/stanford-university-usa-ca/study-options", params={"lang": "k" * 17})
        self.assertEqual(422, response.status_code)

    def test_study_options_treats_punctuation_only_search_as_empty(self):
        endpoint = "/universities/stanford-university-usa-ca/study-options"
        empty = self.client.get(endpoint, params={"lang": "kaz"})
        punctuation = self.client.get(endpoint, params={"lang": "kaz", "search": "!!!"})
        self.assertEqual(200, punctuation.status_code)
        self.assertEqual(empty.json(), punctuation.json())

    @patch("app.routers.admissions.admissions_catalog.list_study_options", side_effect=admissions_catalog.InstitutionNotFoundError("unaccepted"))
    def test_study_options_returns_404_for_unaccepted_institution(self, _get_institution):
        response = self.client.get("/universities/not-accepted/study-options")
        self.assertEqual(404, response.status_code)

    @patch("app.routers.admissions.admissions_catalog.list_study_options", side_effect=admissions_catalog.AdmissionsCatalogError("bad snapshot"))
    def test_study_options_returns_503_for_unavailable_snapshot(self, _get_institution):
        response = self.client.get("/universities/stanford-university-usa-ca/study-options")
        self.assertEqual(503, response.status_code)
        self.assertEqual("Admissions catalog is unavailable", response.json()["detail"])

    @patch("app.routers.admissions.admissions_catalog.resolve_context")
    def test_context_passes_selected_context_and_profile_without_cache_headers(self, resolve_context):
        resolved = {
            "institution_id": "stanford-university-usa-ca",
            "context": {"study_option_id": "stanford-option-cs-ms", "application_route_id": "directory-evidence:stanford-graduate-cs-ms"},
            "context_applicability": {"status": "matched"},
            "selected_option": {"id": "stanford-option-cs-ms"},
            "selected_route": {"id": "directory-evidence:stanford-graduate-cs-ms"},
            "available_routes": [],
            "facts": [],
            "unknowns": [],
            "sources": [],
            "fact_groups": {},
            "history": {"fact_ids": [], "unknown_ids": []},
            "excluded": {"facts": [], "unknowns": []},
        }
        resolve_context.return_value = resolved
        response = self.client.post(
            "/universities/stanford-university-usa-ca/admissions-context",
            json={
                "profile": {"gpa": 3.8, "applicant_route": "graduate", "intended_entry_cycle": "Autumn 2027"},
                "context": {
                    "study_option_id": "stanford-option-cs-ms",
                    "application_route_id": "directory-evidence:stanford-graduate-cs-ms",
                    "study_level": "Master",
                    "applicant_route": "graduate",
                    "intended_entry_cycle": "Autumn 2027",
                    "fee_status_context": "self_reported_international_overseas",
                },
            },
        )

        self.assertEqual(200, response.status_code)
        # `excluded` is a service-level audit list; no page reads it, so the response omits it.
        self.assertNotIn("excluded", response.json())
        expected = {key: value for key, value in resolved.items() if key != "excluded"}
        expected["assessment"] = {key: value for key, value in resolved["assessment"].items()
                                  if key not in admissions_catalog.ASSESSMENT_DUPLICATE_KEYS}
        self.assertEqual(expected, response.json())
        self.assertEqual(resolved["assessment"]["choices"][0], response.json()["assessment"]["activeChoice"])
        self.assertEqual("private, no-store", response.headers["Cache-Control"])
        self.assertNotIn("ETag", response.headers)
        args = resolve_context.call_args.kwargs
        self.assertEqual(3.8, args["profile"]["gpa"])
        self.assertEqual("masters", args["context"]["study_level"])
        self.assertEqual("directory-evidence:stanford-graduate-cs-ms", args["context"]["application_route_id"])

    @patch("app.routers.admissions.admissions_catalog.resolve_context")
    def test_context_keeps_valid_incompatible_selection_explicit(self, resolve_context):
        resolve_context.return_value = {
            "context": {"study_option_id": "stanford-option-cs-ms", "application_route_id": "directory-evidence:stanford-coterm-cs-ms"},
            "context_applicability": {"option": "matched", "route": "mismatched", "status": "mismatched"},
            "facts": [],
            "unknowns": [],
            "excluded": {"facts": [], "unknowns": []},
        }
        response = self.client.post(
            "/universities/stanford-university-usa-ca/admissions-context",
            json={"context": {"study_option_id": "stanford-option-cs-ms", "application_route_id": "directory-evidence:stanford-coterm-cs-ms", "applicant_route": "graduate"}},
        )
        self.assertEqual(200, response.status_code)
        self.assertEqual("mismatched", response.json()["context_applicability"]["status"])
        self.assertEqual([], response.json()["facts"])

    def test_context_rejects_extra_or_malformed_context_fields(self):
        bad_payloads = (
            {"context": {"study_option_id": "stanford-option-cs-ms", "surprise": "value"}},
            {"context": {"study_option_id": "x" * 129}},
            {"context": {"application_route_id": "x" * 257}},
            {"context": {"study_level": "unrecognized"}},
            {"context": {"applicant_route": "coterm"}},
            {"context": {"fee_status_context": "confirmed_home"}},
            {"unexpected": True},
        )
        for payload in bad_payloads:
            with self.subTest(payload=payload):
                response = self.client.post("/universities/stanford-university-usa-ca/admissions-context", json=payload)
                self.assertEqual(422, response.status_code)

    @patch("app.routers.admissions.admissions_catalog.resolve_context", side_effect=admissions_catalog.InstitutionNotFoundError("not accepted"))
    def test_context_returns_404_for_unaccepted_institution(self, _resolve):
        response = self.client.post("/universities/not-accepted/admissions-context", json={})
        self.assertEqual(404, response.status_code)

    @patch("app.routers.admissions.admissions_catalog.resolve_context", side_effect=admissions_catalog.AdmissionsCatalogError("bad snapshot"))
    def test_context_returns_503_for_unavailable_snapshot(self, _resolve):
        response = self.client.post("/universities/stanford-university-usa-ca/admissions-context", json={})
        self.assertEqual(503, response.status_code)
        self.assertEqual("Admissions catalog is unavailable", response.json()["detail"])

    @staticmethod
    def _keys_at_any_depth(node, found=None):
        found = set() if found is None else found
        if isinstance(node, dict):
            for key, value in node.items():
                found.add(key)
                AdmissionsEndpointsTests._keys_at_any_depth(value, found)
        elif isinstance(node, list):
            for item in node:
                AdmissionsEndpointsTests._keys_at_any_depth(item, found)
        return found

    def test_responses_omit_fields_no_page_reads_but_keep_rule_content(self):
        institution = "stanford-university-usa-ca"
        option_id, route_id = "stanford-option-cs-bs", "undergraduate-shared-evidence:stanford-first-year"
        removed = {"excluded", "provenance", "index_attributes", "related_fact_ids", "content_reviewed_at"}

        listing = self.client.get(f"/universities/{institution}/study-options", params={"limit": 100}).json()
        self.assertTrue(listing["items"] and listing["shared_routes"])
        self.assertFalse(removed & self._keys_at_any_depth(listing))
        self.assertFalse(any("fact_ids" in row for row in [*listing["items"], *listing["shared_routes"]]))

        request = {"context": {"study_option_id": option_id, "application_route_id": route_id, "study_level": "undergraduate",
                               "applicant_route": "first_year", "intended_entry_cycle": "Fall 2027"}}
        response = self.client.post(f"/universities/{institution}/admissions-context", json=request)
        self.assertEqual(200, response.status_code)
        result = response.json()
        self.assertFalse(removed & self._keys_at_any_depth(result))
        for row in [result["selected_option"], result["selected_route"], *result["available_routes"]]:
            self.assertNotIn("fact_ids", row)
        for source in result["sources"]:
            self.assertNotIn("attributes", source)
        for row in [*result["facts"], *result["unknowns"], *result["history"]["facts"], *result["history"]["unknowns"]]:
            self.assertEqual({}, row.get("attributes", {}), "dates reach the page as date_records, not fact attributes")
        for key in ("choices", "selectedContext", "unknowns", "sources"):
            self.assertNotIn(key, result["assessment"])
        # Evidence the pages read stays: rule content, the active choice's checks, and the historical reference IDs.
        checks = result["assessment"]["activeChoice"]["details"]["checks"]
        self.assertTrue(checks and all("sourceRule" in check for check in checks))
        self.assertNotIn("stale_annotation", {check["kind"] for check in checks})
        self.assertTrue(result["facts"] and all(row["value"] is not None for row in result["facts"] if "value" in row))
        self.assertIn("fact_ids", result["history"])
        self.assertIn("unknown_ids", result["history"])

    def test_projection_leaves_complete_service_records_and_input_unchanged(self):
        institution, ids = "stanford-university-usa-ca", ("stanford-option-cs-bs", "undergraduate-shared-evidence:stanford-first-year")
        resolved = admissions_catalog.resolve_context(institution, context={
            "study_option_id": ids[0], "application_route_id": ids[1], "study_level": "undergraduate", "applicant_route": "first_year"})
        self.assertTrue(resolved["excluded"]["facts"])
        self.assertIn("provenance", resolved["facts"][0])
        before = copy.deepcopy(resolved)
        public = admissions_catalog.public_context(resolved)
        self.assertEqual(before, resolved)
        self.assertNotIn("excluded", public)
        self.assertEqual([row["value"] for row in resolved["facts"]], [row["value"] for row in public["facts"]])
        self.assertEqual([row["id"] for row in resolved["facts"]], [row["id"] for row in public["facts"]])
        self.assertIn("provenance", admissions_catalog.get_institution(institution)["facts"][0])


if __name__ == "__main__":
    unittest.main()
