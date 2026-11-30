import copy
import json
from pathlib import Path
import shutil
import tempfile
import unittest
from unittest.mock import patch

from fastapi.testclient import TestClient
from pydantic import ValidationError

from app.main import app
from app.schemas.admissions_structured import PriceRecord, StructuredFile
from app.services import admissions_catalog, admissions_index, admissions_structured as structured

import importlib.util

REPO = Path(__file__).resolve().parents[2]
DATA = REPO / "backend/data/admissions"
NU = "nazarbayev-university-kaz-astana"
STANFORD = "stanford-university-usa-ca"
SPEC = importlib.util.spec_from_file_location("build_admissions_index", REPO / "backend/scripts/build_admissions_index.py")
build_command = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(build_command)


def read(path):
    return json.loads(Path(path).read_text(encoding="utf-8"))


def institution(institution_id):
    entry = next(row for row in read(DATA / "index.json")["institutions"] if row["id"] == institution_id)
    return read(DATA / entry["file"])


def records(institution_id):
    return structured.load_structured_records(DATA / "structured", [institution_id])[institution_id]


def fact(fact_id, value, *, publication="published", review="verified", scope=None):
    return {"id": fact_id, "topic": "tuition", "value": value, "source_ids": ["official"], "attributes": {},
            "normalized_status": {"publication": publication, "review": review},
            "scope": scope or {"option_ids": ["program"], "route_ids": [], "levels": ["masters"]}}


def synthetic(*facts):
    return {"institution": {"id": "example", "official_name": "Example University"},
            "study_options": [{"id": "program", "title": "Program", "levels": ["masters"]},
                              {"id": "other", "title": "Other", "levels": ["undergraduate"]}],
            "application_routes": [], "sources": [{"id": "official", "url": "https://example.edu/"}], "facts": list(facts)}


def price(row, amount, **fields):
    return PriceRecord.model_validate({"id": f"{row['id']}--{amount}", "kind": "price", "fact_id": row["id"],
                                       "fact_sha256": structured.fact_content_sha256(row), "basis": "tuition",
                                       "amount": amount, "currency": "USD", "billing_period": "academic_year",
                                       "period_label": "Academic year", **fields})


def with_evidence(record, evidence):
    dumped = record.model_dump(mode="json")
    dumped["terms_evidence"] = {"fact_id": evidence["id"], "fact_sha256": structured.fact_content_sha256(evidence)}
    return PriceRecord.model_validate(dumped)


class StrictRecordModelTests(unittest.TestCase):
    def test_unknown_fields_wrong_types_and_inconsistent_shapes_are_rejected(self):
        row = fact("fee", {"amount": 16000, "currency": "USD", "period": "per academic year"})
        valid = price(row, 16000).model_dump(mode="json")
        self.assertIsInstance(PriceRecord.model_validate(valid).amount, int)
        self.assertIsInstance(PriceRecord.model_validate({**valid, "amount": 16000.5}).amount, float)
        for broken in ({**valid, "fees": []}, {**valid, "amount": "16000"}, {**valid, "amount": -1},
                       {**valid, "amount": float("inf")}, {**valid, "currency": "usd"}, {**valid, "billing_period": "month"},
                       {**valid, "billing_period": "term"}, {**valid, "amount_max": 17000},
                       {**valid, "fee_category": {"code": "home", "label": "Overseas fee"}},
                       {**valid, "exclusions": ["travel", "travel"]}, {**valid, "period_label": None},
                       {**valid, "basis": "living", "option_ids": ["program"]}):
            with self.assertRaises(ValidationError, msg=broken):
                PriceRecord.model_validate(broken)

    def test_zero_needs_an_explicit_published_zero(self):
        row = fact("fee", {"amount": 0, "currency": "USD", "period": "per academic year"})
        valid = price(row, 0, published_zero=True).model_dump(mode="json")
        self.assertTrue(PriceRecord.model_validate(valid).published_zero)
        for broken in ({**valid, "published_zero": False}, {**valid, "amount": 16000}):
            with self.assertRaises(ValidationError, msg=broken):
                PriceRecord.model_validate(broken)

    def test_records_file_needs_unique_ids_and_its_own_institution(self):
        row = fact("fee", {"amount": 16000, "currency": "USD", "period": "per academic year"})
        record = price(row, 16000).model_dump(mode="json")
        with self.assertRaises(ValidationError):
            StructuredFile.model_validate({"schema_version": "admissions-structured-1.0", "institution_id": "example",
                                           "records": [record, record]})
        raw = json.dumps({"schema_version": "admissions-structured-1.0", "institution_id": "other", "records": []}).encode()
        with self.assertRaisesRegex(structured.StructuredRecordsError, "names 'other'"):
            structured.parse_structured_file(raw, "example")

    def test_absent_and_empty_option_lists_differ(self):
        row = fact("fee", {"amount": 16000, "currency": "USD", "period": "per academic year"})
        options = {row["id"]: row for row in synthetic()["study_options"]}
        self.assertEqual((["program"], ["masters"]), structured.resolve_record_scope(price(row, 16000), row, options))
        self.assertEqual(([], []), structured.resolve_record_scope(price(row, 16000, option_ids=[]), row, options))


class RecordValidationTests(unittest.TestCase):
    def assert_rejected(self, pattern, data, items):
        with self.assertRaisesRegex(structured.StructuredRecordsError, pattern):
            structured.validate_records(data, items)

    def test_record_must_match_its_reviewed_fact(self):
        row = fact("fee", {"amount": 16000, "currency": "USD", "period": "per academic year"})
        data = synthetic(row)
        structured.validate_records(data, [price(row, 16000)])
        structured.validate_records(data, [])
        self.assert_rejected("does not exist", data, [price(fact("missing", {}), 16000)])
        self.assert_rejected("not published in the fact", data, [price(row, 17000)])
        self.assert_rejected("currency GBP", data, [price(row, 16000, currency="GBP")])
        self.assert_rejected("fee category 'Home fee'", data, [price(row, 16000, fee_category={"code": "home", "label": "Home fee"})])
        self.assert_rejected("period label '2025-2026'", data, [price(row, 16000, period_label="2025-2026")])
        self.assert_rejected("names no year", data, [price(row, 16000, source_year="Academic year")])
        self.assert_rejected("billing period whole_program", data,
                             [price(row, 16000, billing_period="whole_program", period_label="Whole program")])
        # A number that appears only in an ID, a source, provenance or scope is not a published price.
        elsewhere = fact("fee-17000", {"amount": 16000, "currency": "USD", "period": "per academic year"},
                         scope={"option_ids": ["program"], "route_ids": [], "levels": ["masters"], "cycle": "17000"})
        elsewhere.update(source_ids=["source-17000"], provenance={"original_id": "17000"})
        self.assert_rejected("amount 17000 is not published", synthetic(elsewhere), [price(elsewhere, 17000)])
        changed = copy.deepcopy(row)
        changed["value"]["note"] = "revised"
        self.assert_rejected("hash mismatch", synthetic(changed), [price(row, 16000)])

    def test_status_scope_repeats_and_contradictions_are_rejected(self):
        row = fact("fee", {"amount": 16000, "other": 18000, "currency": "USD", "period": "per academic year or whole program"})
        for publication, review in (("conflicting", "verified"), ("published", "superseded"), ("not_yet_published", "verified")):
            stale = fact("fee", row["value"], publication=publication, review=review)
            self.assert_rejected("cannot carry a price", synthetic(stale), [price(stale, 16000)])
        for publication in ("published_with_limits", "partially_published"):
            limited = fact("fee", row["value"], publication=publication, review="verified_with_limits")
            structured.validate_records(synthetic(limited), [price(limited, 16000)])
        data = synthetic(row)
        self.assert_rejected("outside the fact scope", data, [price(row, 16000, option_ids=["other"])])
        self.assert_rejected("unknown option IDs", data, [price(row, 16000, option_ids=["missing"])])
        first = price(row, 16000)
        self.assert_rejected("repeats", data, [first, first.model_copy(update={"id": "copy"})])
        self.assert_rejected("contradicting prices", data, [first, price(row, 18000)])
        # A different period or fee category is a legitimate variant, not a contradiction.
        structured.validate_records(data, [first, price(row, 18000, billing_period="whole_program", period_label="Whole program",
                                                        fee_category={"code": None, "label": "other"})])

    def test_listed_options_confirm_an_explicit_option_list(self):
        row = fact("fee", {"amount": 16000, "currency": "USD", "period": "per academic year"},
                   scope={"option_ids": [], "route_ids": [], "levels": ["undergraduate"]})
        data = synthetic(row)
        structured.validate_records(data, [price(row, 16000, option_ids=["other"])])
        self.assert_rejected("outside the fact scope", data, [price(row, 16000, option_ids=["program"])])
        row["attributes"]["listed_option_ids"] = ["other"]
        structured.validate_records(synthetic(row), [price(row, 16000, option_ids=["other"])])

    def test_term_price_needs_a_reviewed_terms_fact_for_its_year_and_levels(self):
        term = fact("term", {"quarterly": 23239, "currency": "USD", "academic_year": "2026-27"})
        evidence = fact("budget", {"three_quarter_total": 49116, "year": "2026-27"})
        reference = {"fact_id": "budget", "fact_sha256": structured.fact_content_sha256(evidence)}
        record = price(term, 23239, billing_period="term", terms_per_year=3, terms_evidence=reference, period_label="2026-27")
        data = synthetic(term, evidence)
        structured.validate_records(data, [record])
        self.assertEqual(69717, admissions_index.index_cost_quotes(data, [record])[0]["amount"])
        self.assertEqual("academic_year", admissions_index.index_cost_quotes(data, [record])[0]["billing_period"])
        other_year = fact("budget", {"three_quarter_total": 49116, "year": "2025-26"})
        self.assert_rejected("another year", synthetic(term, other_year), [with_evidence(record, other_year)])
        other_level = fact("budget", evidence["value"], scope={"option_ids": [], "route_ids": [], "levels": ["doctoral"]})
        self.assert_rejected("does not cover levels", synthetic(term, other_level), [with_evidence(record, other_level)])

    def test_monthly_living_estimate_stays_monthly_and_out_of_yearly_estimates(self):
        row = fact("living", {"amount": 400, "currency": "USD", "period": "month"})
        living = PriceRecord.model_validate({"id": "living", "kind": "price", "fact_id": "living",
                                             "fact_sha256": structured.fact_content_sha256(row), "basis": "living",
                                             "amount": 400, "currency": "USD", "billing_period": "month"})
        data = synthetic(row)
        structured.validate_records(data, [living])
        self.assertEqual([], admissions_index.index_living_estimates(data, [living]))
        self.assertEqual([], admissions_index.index_cost_quotes(data, [living]))
        self.assertEqual([("living", 400, "month")], [(row["basis"], row["amount"], row["billing_period"])
                                                       for row in admissions_index.index_price_records([living])])


class SharedFactHashTests(unittest.TestCase):
    def test_assessment_hashes_are_unchanged_and_only_derived_fields_are_ignored(self):
        facts = {}
        for entry in read(DATA / "index.json")["institutions"]:
            for row in read(DATA / entry["file"])["facts"]:
                facts[(entry["id"], row["id"])] = row
        for record in read(DATA / "assessments.json")["records"]:
            self.assertEqual(record["fact_sha256"], structured.fact_content_sha256(facts[(record["institution_id"], record["fact_id"])]))
        self.assertFalse(any("catalog_costs" in row.get("attributes", {}) for row in facts.values()))
        row = copy.deepcopy(facts[(NU, "nu-b-mba-tuition")])
        digest = structured.fact_content_sha256(row)
        row["normalized_status"] = {"publication": "historical", "review": "superseded"}
        row["applicability"] = {"status": "matched"}
        self.assertEqual(digest, structured.fact_content_sha256(row))
        for key, change in (("value", "changed"), ("scope", {"option_ids": []}), ("source_ids", ["other"])):
            self.assertNotEqual(digest, structured.fact_content_sha256({**row, key: change}))
        for attribute in ("catalog_costs", "deadline_events"):
            self.assertNotEqual(digest, structured.fact_content_sha256({**row, "attributes": {**row["attributes"], attribute: []}}))


class ReviewedRecordTests(unittest.TestCase):
    def test_every_accepted_institution_has_valid_records_matching_the_index(self):
        ids = [row["id"] for row in read(DATA / "index.json")["institutions"]]
        loaded = structured.load_structured_records(DATA / "structured", ids)
        self.assertEqual(set(ids), set(loaded))
        rebuilt, current = build_command.rebuild_index(DATA)
        self.assertEqual(current, rebuilt)

    def test_stanford_term_price_keeps_its_evidence(self):
        term = next(record for record in records(STANFORD) if record.billing_period == "term")
        self.assertEqual((23239, 3, "undergraduate-shared-evidence:stanford-grad-budget-2026-27-reference"),
                         (term.amount, term.terms_per_year, term.terms_evidence.fact_id))

    def test_index_price_records_are_compact_and_reference_prices_stay_out_of_quotes(self):
        nu = records(NU)
        data = institution(NU)
        compact = admissions_index.index_price_records(nu)
        self.assertEqual(len(nu), len(compact))
        self.assertTrue(all("fact_sha256" not in row and "kind" not in row and "terms_evidence" not in row for row in compact))
        reference = next(record for record in nu if record.reference_only)
        self.assertNotIn(reference.fact_id, {quote["fact_id"] for quote in admissions_index.index_cost_quotes(data, nu)})
        joint = [row for row in compact if row["fact_id"] == reference.fact_id]
        self.assertEqual([[1, 2], [3, 4], [1, 2, 3, 4], [1, 2]], [row["study_years"] for row in joint])
        self.assertTrue(all(row["reference_only"] for row in joint))


class PriceRecordContextTests(unittest.TestCase):
    def setUp(self):
        admissions_catalog.clear_cache()
        self.client = TestClient(app)

    def context(self, institution_id, **context):
        response = self.client.post(f"/universities/{institution_id}/admissions-context", json={"context": context})
        self.assertEqual(200, response.status_code)
        return response.json()

    def test_context_returns_records_of_its_own_facts_and_selected_option(self):
        body = self.context(NU, study_option_id="nu-b-study-master-of-science-in-finance")
        fact_ids = {row["id"] for row in body["facts"]}
        self.assertTrue(body["price_records"])
        self.assertTrue(all(row["fact_id"] in fact_ids for row in body["price_records"]))
        finance = [row for row in body["price_records"] if row["fact_id"] == "nu-b-finance-tuition"]
        self.assertEqual({("full tuition", 35000), ("self-paying candidate", 14000)},
                         {(row["fee_category"]["label"], row["amount"]) for row in finance})
        self.assertTrue(all(row["fee_category"]["code"] is None for row in finance))
        undergraduate = self.context(NU, study_option_id="nu-a-study-bachelor-of-science-in-computer-science")
        fees = [row["amount"] for row in undergraduate["price_records"] if row["fact_id"] == "nu-a-fact-admission-fees"]
        self.assertEqual([15000], fees, "the foundation price names its own option and stays out of this context")
        self.assertIn(("living", 400, "month"), {(row["basis"], row["amount"], row["billing_period"]) for row in undergraduate["price_records"]})

    def test_context_records_are_copies_of_the_cached_index(self):
        first = self.context(STANFORD, application_route_id="undergraduate-shared-evidence:stanford-first-year")
        budget = next(row for row in first["price_records"] if row["basis"] == "annual_total")
        self.assertEqual(97545, budget["amount"])
        before = copy.deepcopy(admissions_catalog.get_institution_summary(STANFORD)["price_records"])
        resolved = {"facts": [{"id": budget["fact_id"]}], "selected_option": None}
        admissions_catalog.context_price_records(STANFORD, resolved)[0]["amount"] = 0
        self.assertEqual(before, admissions_catalog.get_institution_summary(STANFORD)["price_records"])


class IndexCommandTests(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory()
        self.data = Path(self.temporary.name) / "admissions"
        shutil.copytree(DATA, self.data, ignore=shutil.ignore_patterns("research.json"))

    def tearDown(self):
        admissions_catalog.clear_cache()
        self.temporary.cleanup()

    def run_command(self, *args):
        with patch("builtins.print"):
            return build_command.main(["--data-dir", str(self.data), *args])

    def test_check_write_and_failure_keep_the_previous_index(self):
        index_path = self.data / "index.json"
        self.assertEqual(0, self.run_command())
        stale = read(index_path)
        stale["institutions"][0]["cost_quotes"][0]["amount"] += 1
        index_path.write_text(admissions_index.serialize_index(stale), encoding="utf-8", newline="\n")
        self.assertEqual(1, self.run_command())
        self.assertEqual(0, self.run_command("--write"))
        self.assertEqual((DATA / "index.json").read_bytes(), index_path.read_bytes())
        before = index_path.read_bytes()
        (self.data / "structured" / f"{NU}.json").unlink()
        self.assertEqual(1, self.run_command("--write"))
        self.assertEqual(before, index_path.read_bytes())

    def test_empty_record_list_builds_an_index_without_prices(self):
        payload = read(self.data / "structured" / f"{STANFORD}.json")
        payload["records"] = []
        (self.data / "structured" / f"{STANFORD}.json").write_text(json.dumps(payload), encoding="utf-8")
        self.assertEqual(0, self.run_command("--write"))
        entry = next(row for row in read(self.data / "index.json")["institutions"] if row["id"] == STANFORD)
        self.assertEqual(([], [], []), (entry["cost_quotes"], entry["living_estimates"], entry["price_records"]))

    def test_audit_detects_stale_living_estimates_and_missing_records(self):
        index_path = self.data / "index.json"
        stale = read(index_path)
        stale["institutions"][1]["living_estimates"][0]["max"] += 1
        index_path.write_text(admissions_index.serialize_index(stale), encoding="utf-8", newline="\n")
        with patch.object(admissions_catalog, "CATALOG_PATH", index_path):
            admissions_catalog.clear_cache()
            with self.assertRaisesRegex(admissions_catalog.AdmissionsCatalogError, "out of sync .*living_estimates"):
                admissions_catalog.validate_all_institutions()
            self.assertEqual(0, self.run_command("--write"))
            admissions_catalog.clear_cache()
            admissions_catalog.validate_all_institutions()
            (self.data / "structured" / f"{NU}.json").unlink()
            with self.assertRaisesRegex(admissions_catalog.AdmissionsCatalogError, "missing records file"):
                admissions_catalog.validate_all_institutions()


class RequestPathTests(unittest.TestCase):
    def test_requests_never_read_price_records(self):
        with tempfile.TemporaryDirectory() as temporary:
            data = Path(temporary) / "admissions"
            shutil.copytree(DATA, data, ignore=shutil.ignore_patterns("structured", "research.json"))
            client = TestClient(app)

            def forbidden(*_args, **_kwargs):
                raise AssertionError("request handling read structured price records")

            with patch.object(admissions_catalog, "CATALOG_PATH", data / "index.json"), \
                 patch("app.services.admissions_assessment.ASSESSMENTS_PATH", data / "assessments.json"), \
                 patch.object(structured, "load_structured_records", side_effect=forbidden), \
                 patch.object(structured, "parse_structured_file", side_effect=forbidden):
                admissions_catalog.clear_cache()
                try:
                    self.assertEqual(200, client.get("/universities", params={"fields": "card", "sort": "tuition_asc"}).status_code)
                    self.assertEqual(200, client.get(f"/universities/{NU}").status_code)
                    response = client.post(f"/universities/{NU}/admissions-context", json={"context": {
                        "study_option_id": "nu-a-study-bachelor-of-science-in-computer-science"}})
                    self.assertEqual(200, response.status_code)
                    self.assertEqual(15000, response.json()["selected_costs"]["tuition"]["min"])
                    self.assertEqual(200, client.post("/universities/ai-sort", json={"profile": {"budget": 30000}}).status_code)
                finally:
                    admissions_catalog.clear_cache()


if __name__ == "__main__":
    unittest.main()
