import copy
import unittest
from unittest.mock import patch

from fastapi.testclient import TestClient

from app.main import app
from app.schemas.admissions_structured import PriceRecord
from app.services import admissions_catalog, admissions_index, admissions_store, admissions_structured, price_quote, universities


MIT = "mit-usa-cambridge"
IMPERIAL = "imperial-college-london-uk"
STANFORD = "stanford-university-usa-ca"


def _record(fact, basis, amount, **fields):
    """A strict price record for a synthetic fact, hashed like the reviewed records."""
    return PriceRecord.model_validate({"id": f"{fact['id']}--{basis}", "kind": "price", "fact_id": fact["id"],
                                       "fact_sha256": admissions_structured.fact_content_sha256(fact),
                                       "basis": basis, "amount": amount, "currency": "USD", **fields})


class CatalogCostTests(unittest.TestCase):
    def test_program_budget_does_not_suppress_another_programs_living_reference(self):
        def fact(fact_id, option_id, value, topic="tuition"):
            return {
                "id": fact_id, "publication_status": "published", "review_status": "verified",
                "normalized_status": {"publication": "published", "review": "verified"},
                "source_ids": ["official"], "scope": {"option_ids": [option_id], "route_ids": [], "levels": ["undergraduate"]},
                "topic": topic, "value": {"currency": "USD", "period": "2027 entry academic year", **value}, "attributes": {},
            }

        facts = [
            fact("program-a-budget", "program-a", {"total": 30000}),
            fact("program-a-tuition", "program-a", {"tuition": 20000}),
            fact("program-b-tuition", "program-b", {"tuition": 22000}),
            fact("program-b-living", "program-b", {"living": 36000, "living_label": "2026"}, topic="living"),
        ]
        annual = {"billing_period": "academic_year", "period_label": "2027 entry"}
        records = [
            _record(facts[0], "annual_total", 30000, **annual),
            _record(facts[1], "tuition", 20000, **annual),
            _record(facts[2], "tuition", 22000, **annual),
            _record(facts[3], "living", 36000, billing_period="academic_year", period_label="2026"),
        ]
        institution = {
            "institution": {"id": "test-university", "official_name": "Test University"},
            "study_options": [
                {"id": "program-a", "title": "Program A", "levels": ["undergraduate"]},
                {"id": "program-b", "title": "Program B", "levels": ["undergraduate"]},
            ],
            "application_routes": [],
            "sources": [{"id": "official", "url": "https://example.edu/"}],
            "facts": facts,
        }
        summary = admissions_index.build_institution_summary(institution, records, file_relpath="", file_sha256="")
        with patch.object(admissions_catalog, "get_institution_summary", return_value=summary):
            costs = admissions_catalog.catalog_costs("test-university", "undergraduate")

        self.assertEqual([{"min": 30000, "max": 30000}, {"min": 58000, "max": 58000}], costs["annual_total"]["intervals"])
        self.assertEqual([{"min": 30000, "max": 30000}], costs["annual_total"]["published_intervals"])
        self.assertIn("program-b-living", costs["annual_total"]["fact_ids"])

    def test_program_price_is_visible_without_becoming_an_annual_budget(self):
        fact = {"id": "finance-fee", "publication_status": "published", "review_status": "verified",
                "normalized_status": {"publication": "published", "review": "verified"},
                "source_ids": ["official"], "scope": {"option_ids": ["finance"], "route_ids": [], "levels": ["masters"]},
                "value": {"tuition_usd": 14000, "billing": "whole program, paid by academic year"}, "attributes": {}}
        institution = {"institution": {"id": "nu", "official_name": "Example University"},
                       "study_options": [{"id": "finance", "title": "Master of Science in Finance", "levels": ["masters"]}],
                       "application_routes": [], "facts": [fact], "sources": [{"id": "official", "url": "https://nu.edu.kz/"}]}
        fields = {"billing_period": "whole_program", "period_label": "Whole program"}

        def mock_summary(_institution_id):
            record = _record(fact, "tuition", 14000, **fields)
            return admissions_index.build_institution_summary(institution, [record], file_relpath="", file_sha256="")

        with patch.object(admissions_catalog, "get_institution_summary", side_effect=mock_summary):
            costs = admissions_catalog.catalog_costs("nu", "masters", study_option_id="finance")
        self.assertEqual(14000, costs["tuition"]["min"])
        self.assertFalse(costs["tuition"]["annual_comparable"])
        self.assertEqual("whole_program", costs["tuition"]["billing_period"])
        self.assertIsNone(costs["annual_total"])
        self.assertIsNone(universities._catalog_cost_range_usd({"catalog_costs": costs}, "tuition"))
        fields.update(billing_period="academic_year", period_label="Academic year")
        with patch.object(admissions_catalog, "get_institution_summary", side_effect=mock_summary):
            self.assertIsNone(admissions_catalog.catalog_costs("nu", "masters", study_mode="online")["tuition"])
            fields["study_modes"] = ["online"]
            online = admissions_catalog.catalog_costs("nu", "masters", study_mode="online")
        self.assertTrue(online["tuition"]["annual_comparable"])

    def test_reviewed_prices_keep_scope_period_and_excluded_costs(self):
        mit = admissions_catalog.catalog_costs(MIT)
        self.assertEqual(92760, mit["annual_total"]["min"])
        self.assertEqual(66720, mit["tuition"]["min"])
        self.assertEqual("2026-2027", mit["annual_total"]["period"])
        self.assertEqual("", mit["annual_total"]["study_level"])
        self.assertIn("undergraduate", mit["annual_total"]["levels"])
        self.assertIn("insurance", mit["annual_total"]["exclusions"])
        stanford = admissions_catalog.catalog_costs(STANFORD)
        self.assertEqual(97545, stanford["annual_total"]["min"])
        self.assertEqual(67731, admissions_catalog.catalog_costs(STANFORD, "undergraduate")["tuition"]["min"])
        # Across all levels the lowest tuition is now the Doerr School graduate rate (21,815 x 3 quarters).
        self.assertEqual(65445, stanford["tuition"]["min"])
        self.assertIn("one_time_fees", stanford["annual_total"]["exclusions"])

    def test_selected_costs_convert_only_annual_quotes_for_budget_comparison(self):
        nu = admissions_catalog.selected_costs("nazarbayev-university-kaz-astana", {
            "study_option_id": "nu-a-study-bachelor-of-science-in-computer-science", "study_level": "undergraduate",
            "application_route_id": "nu-a-route-regular-foundation-undergraduate"})
        # NU publishes living costs per month only; no yearly total is calculated from them.
        self.assertIsNone(nu["annual_total"])
        self.assertEqual({"min": 15000, "max": 15000}, nu["tuition"]["usd"])
        self.assertIn("living", nu["tuition"]["exclusions"])
        with patch("app.services.currency.convert", side_effect=lambda amount, source, target: amount * 2):
            imperial = admissions_catalog.selected_costs(IMPERIAL, {"study_level": "undergraduate"})
        self.assertEqual({"min": 20100, "max": round(imperial["tuition"]["max"] * 2)}, imperial["tuition"]["usd"])
        whole_program = {"min": 14000, "max": 14000, "currency": "USD", "annual_comparable": False}
        self.assertIsNone(price_quote.usd_range(whole_program))
        with patch("app.services.currency.convert", side_effect=ValueError("unsupported")):
            self.assertIsNone(price_quote.usd_range({**whole_program, "currency": "XYZ", "annual_comparable": True}))

    def test_imperial_does_not_sum_different_years_or_use_placement_year_fees(self):
        costs = admissions_catalog.catalog_costs(IMPERIAL)
        # The lowest calculated reference is the Digital Chemistry PG Cert (8,200 + the 2026 living estimate).
        self.assertEqual(24592, costs["annual_total"]["min"])
        self.assertEqual(78592, costs["annual_total"]["max"])
        self.assertEqual("2026 estimate", costs["annual_total"]["living_reference"])
        self.assertIn("imperial-london-living-2026", costs["annual_total"]["fact_ids"])
        self.assertEqual(8200, costs["tuition"]["min"])
        self.assertGreaterEqual(costs["tuition"]["max"], 47800)
        self.assertEqual("2027 entry", costs["tuition"]["period"])
        self.assertEqual(["Home and overseas", "Home fee", "Overseas fee"], costs["tuition"]["fee_statuses"])

    def test_level_and_mode_do_not_borrow_undergraduate_or_campus_budgets(self):
        self.assertEqual(109017, admissions_catalog.catalog_costs(MIT, "masters")["annual_total"]["min"])
        self.assertEqual(114561, admissions_catalog.catalog_costs(STANFORD, "doctoral")["annual_total"]["min"])
        self.assertIsNone(admissions_catalog.catalog_costs(MIT, study_mode="online")["annual_total"])

    def test_price_basis_drives_card_filters_and_sort_without_restoring_legacy_finance(self):
        client = TestClient(app)
        tuition = client.get("/universities", params={"q": "MIT", "max_tuition": 70000, "cost_basis": "tuition"})
        total = client.get("/universities", params={"q": "MIT", "max_tuition": 70000, "cost_basis": "annual_total"})
        self.assertEqual(200, tuition.status_code)
        self.assertIn(MIT, [row["id"] for row in tuition.json()["items"]])
        self.assertNotIn(MIT, [row["id"] for row in total.json()["items"]])
        card = next(row for row in tuition.json()["items"] if row["id"] == MIT)
        self.assertNotIn("finance", card)
        self.assertEqual(66720, card["catalog_costs"]["tuition"]["min"])
        self.assertEqual(422, client.get("/universities?cost_basis=net_after_aid").status_code)

    def test_discrete_tariffs_do_not_fill_gaps_and_unknown_costs_do_not_pass(self):
        with patch("app.services.currency.convert", side_effect=lambda amount, _source, _target: amount * 1.25):
            rows = universities.list_universities(q="Imperial", max_tuition=20000, cost_basis="tuition")["items"]
            gap = universities.list_universities(q="Imperial", study_level="undergraduate", min_tuition=20000, max_tuition=30000, cost_basis="tuition")["items"]
        self.assertIn(IMPERIAL, [row["id"] for row in rows])
        self.assertNotIn(IMPERIAL, [row["id"] for row in gap])
        # A derived tuition-plus-living range stays marked as a partial reference for the total filter.
        tuition_only = universities.list_universities(q="Imperial", max_tuition=1000000)["items"]
        card = next(row for row in tuition_only if row["id"] == IMPERIAL)
        self.assertEqual("tuition_plus_living_range", card["catalog_costs"]["annual_total"]["calculation"])
        self.assertEqual("partial", card["catalog_costs"]["annual_total"]["filter_match"])
        with patch("app.services.currency.convert", side_effect=lambda amount, _source, _target: amount * 1.25):
            below = universities.list_universities(q="Imperial", max_tuition=5000)["items"]
        self.assertNotIn(IMPERIAL, [row["id"] for row in below])
        too_low = universities.list_universities(q="Imperial", max_tuition=10000, cost_basis="annual_total")["items"]
        self.assertNotIn(IMPERIAL, [row["id"] for row in too_low])

    def test_profiled_ranges_filter_individual_prices_and_living_intervals(self):
        costs = admissions_catalog.catalog_costs(IMPERIAL, "undergraduate", profile={})
        self.assertEqual([10050, 44800, 44850, 47800, 61550], costs["tuition"]["amounts"])
        self.assertEqual((26442, 78592), (costs["annual_total"]["min"], costs["annual_total"]["max"]))
        self.assertEqual(5, len(costs["annual_total"]["intervals"]))
        home = admissions_catalog.catalog_costs(IMPERIAL, "undergraduate", profile={"fee_status_context": "self_reported_home_domestic"})
        self.assertEqual([10050], home["tuition"]["amounts"])

        with patch("app.services.currency.convert", side_effect=lambda amount, _source, _target: amount * 1.25):
            affordable = universities.list_universities(
                q="Imperial", study_level="undergraduate", profile={}, max_tuition=40000, cost_basis="annual_total")["items"]
            gap = universities.list_universities(
                q="Imperial", study_level="undergraduate", profile={}, min_tuition=40000, max_tuition=60000, cost_basis="annual_total")["items"]
        self.assertIn(IMPERIAL, [row["id"] for row in affordable])
        self.assertNotIn(IMPERIAL, [row["id"] for row in gap])

        points = TestClient(app).post("/universities/profiled", json={
            "q": "Imperial", "study_level": "undergraduate", "fields": "map", "profile": {}, "limit": 10,
        })
        self.assertEqual(200, points.status_code)
        imperial = next(row for row in points.json()["items"] if row["id"] == IMPERIAL)
        self.assertEqual(26442, imperial["catalog_costs"]["annual_total"]["min"])

    def test_published_living_estimates_stay_yearly_and_nu_monthly_costs_add_no_total(self):
        nu = admissions_store.get_institution_summary("nazarbayev-university-kaz-astana")
        imperial_summary = admissions_store.get_institution_summary(IMPERIAL)
        stanford_summary = admissions_store.get_institution_summary(STANFORD)
        self.assertIsNotNone(nu)
        self.assertIsNotNone(imperial_summary)
        self.assertIsNotNone(stanford_summary)
        self.assertEqual([], nu["living_estimates"])
        monthly = admissions_structured.load_structured_records(
            admissions_store.default_store.get_base_dir() / "structured", [nu["id"]]
        )[nu["id"]]
        self.assertEqual({("nu-a-fact-living", 400), ("nu-c-monthly-living-reference", 400)},
                         {(row.fact_id, row.amount) for row in admissions_structured.price_records(monthly) if row.billing_period == "month"})
        self.assertEqual([(16392, 17042)], [(row["min"], row["max"]) for row in imperial_summary["living_estimates"]])
        self.assertEqual([(49116, 49116)], [(row["min"], row["max"]) for row in stanford_summary["living_estimates"]])
        for level in ("undergraduate", "masters", "doctoral"):
            self.assertIsNone(admissions_catalog.catalog_costs("nazarbayev-university-kaz-astana", level)["annual_total"])
        self.assertIsNotNone(admissions_catalog.catalog_costs("nazarbayev-university-kaz-astana", "undergraduate")["tuition"])

    def test_stanford_term_tuition_is_marked_as_a_calculation_inside_the_total(self):
        costs = admissions_catalog.catalog_costs(STANFORD, "masters", study_option_id="stanford-option-me-ms")
        self.assertEqual("tuition_plus_living_range", costs["annual_total"]["calculation"])
        self.assertEqual("2026-27", costs["annual_total"]["living_reference"])
        expected = [{"tuition": 69717, "per_term": 23239, "terms": 3, "currency": "USD"}]
        self.assertEqual(expected, costs["annual_total"]["term_calculations"])
        self.assertEqual(expected, costs["tuition"]["term_calculations"])
        undergraduate = admissions_catalog.catalog_costs(STANFORD, "undergraduate")
        self.assertEqual([], undergraduate["tuition"]["term_calculations"], "a published price is not called a calculation")

    def test_nu_payment_categories_stay_visible_for_every_fee_status(self):
        nu = "nazarbayev-university-kaz-astana"
        cases = {
            "nu-b-study-master-of-business-administration": ({13000, 16000}, ["company payer", "individual payer"]),
            "nu-b-study-master-of-science-in-finance": ({14000, 35000}, ["full tuition", "self-paying candidate"]),
            "nu-b-study-doctor-of-medicine": ({25000, 30000}, ["non-resident", "resident"]),
        }
        for option_id, (amounts, categories) in cases.items():
            for fee in (None, "unknown", "self_reported_home_domestic", "self_reported_international_overseas", "other"):
                with self.subTest(option=option_id, fee=fee):
                    tuition = admissions_catalog.catalog_costs(nu, study_option_id=option_id, fee_status_context=fee)["tuition"]
                    self.assertEqual(amounts, {tuition["min"], tuition["max"]})
                    self.assertEqual(categories, tuition["fee_statuses"])
                    self.assertEqual([], tuition["fee_codes"])
                    self.assertEqual("not_required", tuition["fee_status_match"], "a payment category is not a Home/Overseas status")

    def test_home_and_overseas_codes_still_choose_imperial_panels(self):
        unknown = admissions_catalog.catalog_costs(IMPERIAL, "undergraduate")["tuition"]
        self.assertEqual((["Home fee", "Overseas fee"], ["home", "overseas"], "unknown"),
                         (unknown["fee_statuses"], unknown["fee_codes"], unknown["fee_status_match"]))
        for fee, code, label in (("self_reported_home_domestic", "home", "Home fee"), ("self_reported_international_overseas", "overseas", "Overseas fee")):
            tuition = admissions_catalog.catalog_costs(IMPERIAL, "undergraduate", fee_status_context=fee)["tuition"]
            self.assertEqual(([label], [code], "matched"), (tuition["fee_statuses"], tuition["fee_codes"], tuition["fee_status_match"]))
        self.assertIsNone(admissions_catalog.catalog_costs(IMPERIAL, "undergraduate", fee_status_context="other")["tuition"])

    def test_explicit_overseas_status_cannot_pass_through_home_tariff(self):
        client = TestClient(app)
        params = {"q": "Imperial", "study_level": "undergraduate", "max_tuition": 20000,
                  "cost_basis": "tuition", "fee_status_context": "self_reported_international_overseas"}
        with patch("app.services.currency.convert", side_effect=lambda amount, _source, _target: amount * 1.25):
            for path in ("/universities", "/universities/map-points"):
                query = {**params, **({"west": -180, "east": 180, "south": -90, "north": 90} if "map" in path else {})}
                response = client.get(path, params=query)
                self.assertEqual(200, response.status_code)
                self.assertNotIn(IMPERIAL, [row["id"] for row in response.json()["items"]])
            response = client.post("/universities/ai-sort", json={
                "q": "Imperial", "max_tuition": 20000, "cost_basis": "tuition",
                "profile": {"study_level": "undergraduate", "major": "computer science", "fee_status_context": params["fee_status_context"]},
            })
            self.assertEqual(200, response.status_code)
            self.assertNotIn(IMPERIAL, [row["id"] for row in response.json()["items"]])
        self.assertEqual(422, client.get("/universities?fee_status_context=Overseas").status_code)

    def test_subject_level_fee_and_cycle_narrow_one_projection_without_program_selection(self):
        costs = admissions_catalog.catalog_costs(IMPERIAL, "masters", major="computer science",
            fee_status_context="self_reported_international_overseas", intended_entry_cycle="Fall 2027")
        self.assertEqual(64692, costs["annual_total"]["min"])
        self.assertEqual(66692, costs["annual_total"]["max"])
        self.assertEqual(48300, costs["tuition"]["min"])
        self.assertEqual(["Overseas fee"], costs["tuition"]["fee_statuses"])
        self.assertEqual("matched", costs["tuition"]["cycle_status"])
        self.assertTrue(costs["scope"]["option_ids"])
        self.assertIsNone(admissions_catalog.catalog_costs(IMPERIAL, "undergraduate", major="law")["tuition"])
        self.assertEqual("dated_reference", admissions_catalog.catalog_costs(MIT, "undergraduate", intended_entry_cycle="Fall 2028")["annual_total"]["cycle_status"])
        self.assertEqual("matched", admissions_catalog.catalog_costs(MIT, "undergraduate", intended_entry_cycle="Fall 2026")["annual_total"]["cycle_status"])

    def test_all_levels_do_not_silently_choose_undergraduate_and_band_match_is_partial(self):
        costs = admissions_catalog.catalog_costs(IMPERIAL)
        self.assertEqual("", costs["tuition"]["study_level"])
        self.assertIn("masters", costs["tuition"]["levels"])
        self.assertIn("undergraduate", costs["tuition"]["levels"])
        profiled = admissions_catalog.catalog_costs(IMPERIAL, profile={})
        self.assertIn("masters", profiled["tuition"]["levels"])
        self.assertEqual(24592, profiled["annual_total"]["min"])
        with patch("app.services.currency.convert", side_effect=lambda amount, _source, _target: amount):
            result = universities.list_universities(q="Imperial", study_level="undergraduate", max_tuition=20000, cost_basis="tuition")
        quote = next(row for row in result["items"] if row["id"] == IMPERIAL)["catalog_costs"]["tuition"]
        self.assertEqual("partial", quote["filter_match"])
        self.assertEqual("unknown", quote["fee_status_match"])

    def test_invalid_saved_selection_and_unmatched_subject_do_not_borrow_general_prices(self):
        for selection in ({"studyOptionId": "retired-option"}, {"applicationRouteId": "retired-route"},
                          {"studyOptionId": "mit-course-6-3-bachelor", "applicationRouteId": "mit_grad_physics_admissions"}):
            costs = admissions_catalog.catalog_costs(MIT, profile={"study_level": "undergraduate", "selectedAdmissionChoices": {MIT: selection}})
            self.assertIsNone(costs["annual_total"])
            self.assertIsNone(costs["tuition"])
        scoped = admissions_catalog.catalog_costs(MIT, profile={"study_level": "masters", "selectedAdmissionChoices": {MIT: {"studyOptionId": "mit-course-6-3-bachelor"}}})
        self.assertIsNone(scoped["annual_total"])

    def test_saved_empty_context_does_not_inherit_general_level_cycle_or_fee_status(self):
        selection = {"studyOptionId": "mit-course-6-3-bachelor", "studyLevel": "",
                     "intendedEntryCycle": "", "feeStatusContext": ""}
        profile = {"study_level": "undergraduate", "intended_entry_cycle": "Fall 2026",
                   "fee_status_context": "self_reported_home_domestic", "selectedAdmissionChoices": {MIT: selection}}
        costs = admissions_catalog.catalog_costs(MIT, profile=profile)
        self.assertEqual("", costs["scope"]["study_level"])
        self.assertEqual("", costs["scope"]["intended_entry_cycle"])
        self.assertEqual("unknown", costs["scope"]["fee_status_context"])
        self.assertEqual("unspecified", costs["annual_total"]["cycle_status"])

        del selection["studyLevel"], selection["intendedEntryCycle"], selection["feeStatusContext"]
        costs = admissions_catalog.catalog_costs(MIT, profile=profile)
        self.assertEqual("undergraduate", costs["scope"]["study_level"])
        self.assertEqual("Fall 2026", costs["scope"]["intended_entry_cycle"])
        self.assertEqual("self_reported_home_domestic", costs["scope"]["fee_status_context"])

    def test_legacy_zero_and_native_currency_are_preserved(self):
        free = {"id": "free", "finance": {"currency": "USD", "total_cost_year_usd": 0, "costs_breakdown_year_usd": {"Tuition": 0}}}
        self.assertEqual((0, 0), universities._catalog_cost_range_usd(free, "tuition"))
        gbp = {"id": "gbp", "finance": {"currency": "GBP", "total_cost_year_usd": 200, "costs_breakdown_year_usd": {"Tuition": 100}}}
        before = copy.deepcopy(gbp)
        with patch("app.services.currency.convert", side_effect=lambda amount, _source, _target: amount * 2):
            self.assertEqual((200, 200), universities._catalog_cost_range_usd(gbp, "tuition"))
        self.assertEqual(before, gbp)
        self.assertIsNone(universities._catalog_cost_range_usd({"id": "invalid", "finance": {"total_cost_year_usd": -10}}))
        self.assertIsNone(universities._catalog_cost_range_usd({"id": "unknown-currency", "finance": {"total_cost_year_min": 1000, "total_cost_year_max": 2000}}))

    def test_map_and_ai_sort_keep_the_same_filtered_reference_without_personal_scoring(self):
        client = TestClient(app)
        points = client.get("/universities/map-points", params={
            "west": -180, "east": 180, "south": -90, "north": 90, "q": "MIT", "max_tuition": 70000, "cost_basis": "tuition",
        })
        self.assertEqual(200, points.status_code)
        point = next(row for row in points.json()["items"] if row["id"] == MIT)
        self.assertEqual(66720, point["catalog_costs"]["tuition"]["min"])
        response = client.post("/universities/ai-sort", json={"q": "MIT", "max_tuition": 70000, "cost_basis": "tuition", "profile": {}})
        self.assertEqual(200, response.status_code)
        card = next(row for row in response.json()["items"] if row["id"] == MIT)
        self.assertEqual(92760, card["catalog_costs"]["annual_total"]["min"])
        self.assertIsNone(card["matchData"]["affordabilityGap"])

    def test_sort_uses_selected_basis_with_unknown_last_and_zero_first(self):
        total_first = {"id": "a", "finance": {"currency": "USD", "total_cost_year_usd": 100, "costs_breakdown_year_usd": {"Tuition": 90}}}
        tuition_first = {"id": "b", "finance": {"currency": "USD", "total_cost_year_usd": 200, "costs_breakdown_year_usd": {"Tuition": 50}}}
        unknown = {"id": "unknown"}
        free = {"id": "free", "finance": {"currency": "USD", "total_cost_year_usd": 0, "costs_breakdown_year_usd": {"Tuition": 0}}}
        self.assertEqual(["free", "a", "b", "unknown"], [row["id"] for row in universities._apply_sort([unknown, total_first, free, tuition_first], "tuition_asc")])
        self.assertEqual(["free", "b", "a", "unknown"], [row["id"] for row in universities._apply_sort([unknown, total_first, free, tuition_first], "tuition_asc", cost_basis="tuition")])


class ProgramPriceScopeTests(unittest.TestCase):
    """A program with its own published tuition never shows the institution's general price."""

    @staticmethod
    def _institution(facts, routes):
        options = [{"id": option_id, "title": option_id, "levels": ["masters"]} for option_id in ("finance", "analytics", "physics")]
        return {"institution": {"id": "test-university", "official_name": "Test University"}, "study_options": options,
                "application_routes": routes, "sources": [{"id": "official", "url": "https://example.edu/"}], "facts": facts}

    @staticmethod
    def _fact(fact_id, scope, value):
        return {"id": fact_id, "publication_status": "published", "review_status": "verified",
                "normalized_status": {"publication": "published", "review": "verified"}, "source_ids": ["official"],
                "scope": {"option_ids": [], "route_ids": [], "levels": ["masters"], **scope}, "value": value, "attributes": {}}

    def test_route_scoped_price_stays_on_its_route_and_formats_stay_separate(self):
        finance = self._fact("finance-tuition", {"route_ids": ["finance-route"]},
                             {"currency": "USD", "formats": "12-month format 2026-2027 total 96884; 18-month format 133007; whole program totals"})
        records = [
            _record(finance, "tuition", 96884, billing_period="whole_program", period_label="12-month format, 2026-2027"),
            _record(finance, "tuition", 133007, billing_period="whole_program", period_label="18-month format, 2026-2027").model_copy(update={"id": "finance-18"}),
        ]
        routes = [{"id": "finance-route", "option_ids": ["finance"]}, {"id": "analytics-route", "option_ids": ["analytics"]}]
        summary = admissions_index.build_institution_summary(self._institution([finance], routes), records, file_relpath="", file_sha256="")
        routes_summary = [{**route, "title": route["id"]} for route in routes]
        with patch.object(admissions_catalog, "get_institution_summary", return_value={**summary, "routes": routes_summary}):
            own = admissions_catalog.catalog_costs("test-university", "masters", study_option_id="finance")
            other = admissions_catalog.catalog_costs("test-university", "masters", study_option_id="analytics")
        self.assertEqual([96884, 133007], own["tuition"]["amounts"])
        self.assertEqual("whole_program", own["tuition"]["billing_period"])
        self.assertIsNone(other["tuition"])

    def test_mit_standard_graduate_price_skips_programs_with_their_own_tuition(self):
        def tuition(option_id):
            costs = admissions_catalog.selected_costs(MIT, {"study_option_id": option_id, "fee_status_context": "unknown", "intended_entry_cycle": "2027"})
            quote = costs["tuition"]
            return quote and (quote["amounts"], quote["billing_period"], quote["period"])

        self.assertEqual(([66720], "academic_year", "2026-2027"), tuition("mit-aero-sm"))
        self.assertEqual(([91892], "academic_year", "2026-2027"), tuition("mit-sloan-mba-full-time"))
        self.assertEqual(([91892], "academic_year", "2026-2027"), tuition("mit-sloan-msms"))
        self.assertEqual(([96884], "academic_year", "2026-2027"), tuition("mit-sloan-mban"))
        self.assertEqual(([96884, 133007], "whole_program", "12-month format, 2026-2027"), tuition("mit-sloan-mfin"))
        self.assertEqual(([161663], "academic_year", "2026-2027"), tuition("mit-mit-sloan-fellows-mba-program-mba-mit-grad-mit-sloan-fellows-mba-program"))
        self.assertEqual(([91892], "academic_year", "2026-2027"), tuition("mit-leaders-for-global-operations-mba-sm-mit-grad-leaders-for-global-operations"))
        self.assertEqual(([89692], "academic_year", "2026-2027"), tuition("mit-supply-chain-management-meng-mit-grad-supply-chain-management-residential"))
        self.assertEqual(([98662], "academic_year", "2026-2027"), tuition("mit-real-estate-development-sm-mit-grad-center-for-real-estate"))
        # Own tuition that is not confirmed for a new entry (or depends on load) shows no price instead of the general one.
        for option_id in ("mit-mit-sloan-executive-mba-program-mba-mit-grad-mit-sloan-executive-mba-program",
                          "mit-mit-sloan-evening-mba-program-mba-mit-grad-mit-sloan-evening-mba-program",
                          "mit-engineering-and-management-sm-mit-grad-system-design-and-management", "mit-scm-blended-meng",
                          "mit-data-economics-and-design-of-policy-masc-mit-grad-data-economics-and-design-of-policy", "mit-sloan-management-phd"):
            with self.subTest(option_id=option_id):
                self.assertIsNone(tuition(option_id))
                self.assertIsNone(admissions_catalog.selected_costs(MIT, {"study_option_id": option_id})["annual_total"])

    def test_confirmed_course_and_school_prices_reach_their_programs(self):
        def tuition(institution_id, option_id, fee="unknown"):
            costs = admissions_catalog.selected_costs(institution_id, {"study_option_id": option_id, "fee_status_context": fee, "intended_entry_cycle": "2027"})
            quote = costs["tuition"]
            return quote and (quote["amounts"], quote["billing_period"], quote["period"], [row["tuition"] for row in quote["term_calculations"]])

        self.assertEqual(([49900], "academic_year", "2027 entry", []), tuition(IMPERIAL, "imperial-option-mathematics-finance"))
        self.assertEqual(([10050, 61550], "academic_year", "2027 entry", []), tuition(IMPERIAL, "imperial-option-medicine"))
        self.assertEqual(([61550], "academic_year", "2027 entry", []), tuition(IMPERIAL, "imperial-option-medicine", "self_reported_international_overseas"))
        self.assertEqual(([15900, 44800], "whole_program", "2027 entry, full-time", []), tuition(IMPERIAL, "imperial-option-applied-mathematics"))
        self.assertEqual(([81000], "whole_program", "Whole program", []), tuition(IMPERIAL, "imperial-option-full-time-mba"))
        self.assertEqual(([68500], "whole_program", "Whole program", []), tuition(IMPERIAL, "imperial-option-weekend-mba"))
        self.assertEqual(([54000], "academic_year", "2027 entry", []), tuition(IMPERIAL, "imperial-option-finance", "self_reported_international_overseas"))
        self.assertEqual(([17100, 49650], "academic_year", "2027 entry", []), tuition(IMPERIAL, "imperial-option-epidemiology"))
        self.assertEqual(([89187], "academic_year", "2026-27", []), tuition(STANFORD, "stanford-option-gsb-mba"))
        self.assertEqual(([79779], "academic_year", "2026-27", []), tuition(STANFORD, "stanford-option-law-jd"))
        # Quarterly prices become a yearly figure only with a published number of quarters, and say it is our calculation.
        self.assertEqual(([79779], "academic_year", "2026-27", [79779]), tuition(STANFORD, "stanford-option-law-llm"))
        self.assertEqual(([96136], "academic_year", "2026-27", [96136]), tuition(STANFORD, "stanford-option-med-md"))
        self.assertEqual(([65445], "academic_year", "2026-27", [65445]), tuition(STANFORD, "stanford-option-energy-ms"))
        # No quarter count, an earlier class, or a rate the source leaves open: no price rather than a guess.
        for institution_id, option_id in ((STANFORD, "stanford-option-law-jsd"), (STANFORD, "stanford-option-gsb-msx"),
                                          ("nazarbayev-university-kaz-astana", "nu-a-study-master-of-engineering-management")):
            with self.subTest(option_id=option_id):
                self.assertIsNone(tuition(institution_id, option_id))

    def test_imperial_course_fee_without_a_period_records_the_published_yearly_rule(self):
        institution = admissions_store.get_institution(IMPERIAL)
        self.assertIsNotNone(institution)
        fact = next(row for row in institution["facts"] if row["id"] == "imperial-mathematics-finance-course-profile")
        self.assertIn("We charge tuition fees for every year that your course lasts", fact["value"]["fee_period_rule"])
        self.assertIn("imperial-pgt-tuition-fees-page", fact["source_ids"])

    def test_stanford_general_graduate_and_nu_nursing_prices_and_exclusions(self):
        def tuition(institution_id, option_id):
            costs = admissions_catalog.selected_costs(
                institution_id,
                {"study_option_id": option_id, "fee_status_context": "unknown", "intended_entry_cycle": "2027"},
            )
            quote = costs["tuition"]
            return quote and (quote["amounts"], quote["billing_period"], quote["period"], [row["tuition"] for row in quote["term_calculations"]])

        stanford_general_options = (
            "stanford-option-aplph-ms", "stanford-option-artp-mfa", "stanford-option-commu-ma",
            "stanford-option-easst-ma", "stanford-option-ed-ma-pols", "stanford-option-engl-ma",
            "stanford-option-film-mfa", "stanford-option-frenc-ma", "stanford-option-gerst-ma",
            "stanford-option-hstry-ma", "stanford-option-ilac-ma", "stanford-option-inpol-ma",
            "stanford-option-lamer-ma", "stanford-option-philo-ma", "stanford-option-pubpo-ma",
            "stanford-option-pubpo-mpp", "stanford-option-rees-ma", "stanford-option-slav-ma",
        )
        for option_id in stanford_general_options:
            with self.subTest(option_id=option_id):
                self.assertEqual(([65445], "academic_year", "2026-27", [65445]), tuition(STANFORD, option_id))

        for excluded_id in (
            "stanford-option-ed-ms-eds",
            "stanford-option-ed-ma-gce",
            "stanford-option-ed-ms-ldt",
            "stanford-option-epidm-ms",
            "stanford-option-mla-mla",
            "stanford-option-stats-ms",
            "stanford-option-anthr-phd",
        ):
            with self.subTest(excluded_id=excluded_id):
                self.assertIsNone(tuition(STANFORD, excluded_id))

        nu_id = "nazarbayev-university-kaz-astana"
        self.assertEqual(([6000], "academic_year", "Academic year", []), tuition(nu_id, "nu-a-study-bachelor-in-nursing"))
        self.assertEqual(([15000], "academic_year", "2026-2027", []), tuition(nu_id, "nu-a-study-bachelor-of-science-in-computer-science"))
