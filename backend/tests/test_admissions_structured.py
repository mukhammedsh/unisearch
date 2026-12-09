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
from app.schemas.admissions_structured import DateRecord, MinimumRecord, PriceRecord, RequirementRecord, StructuredFile
from app.services import admissions_assessment, admissions_catalog, admissions_index, admissions_structured as structured
from app.services import admissions_structured_dates as structured_dates

import importlib.util

REPO = Path(__file__).resolve().parents[2]
DATA = REPO / "backend/data/admissions"
NU = "nazarbayev-university-kaz-astana"
STANFORD = "stanford-university-usa-ca"
NUS = "national-university-of-singapore-sg-singapore"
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
            StructuredFile.model_validate({"schema_version": "admissions-structured-1.3", "institution_id": "example",
                                           "records": [record, record]})
        for older in ("admissions-structured-1.0", "admissions-structured-1.1", "admissions-structured-1.2"):
            with self.assertRaises(ValidationError, msg=f"the previous schema version {older} is not read"):
                StructuredFile.model_validate({"schema_version": older, "institution_id": "example", "records": []})
        raw = json.dumps({"schema_version": "admissions-structured-1.3", "institution_id": "other", "records": []}).encode()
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

    def test_a_program_with_its_own_tuition_never_receives_the_general_price(self):
        general = fact("standard", {"amount": 60000, "total": 90000, "currency": "USD", "period": "per academic year"},
                       scope={"option_ids": [], "route_ids": [], "levels": ["masters"]})
        own = fact("own", {"amount": 91000, "currency": "USD", "period": "per academic year"})
        data = synthetic(general, own)
        data["study_options"].append({"id": "standard-program", "title": "Standard", "levels": ["masters"]})
        self.assert_rejected(r"program: its own tuition \['own--91000'\] is shadowed by the general price \['standard--60000'\]",
                             data, [price(general, 60000), price(own, 91000)])
        budget = price(general, 90000, basis="annual_total").model_copy(update={"id": "budget"})
        self.assert_rejected("shadowed by the general price", data, [price(general, 60000, option_ids=["standard-program"]), budget, price(own, 91000)])
        # The general tuition and budget limited to programs on the standard rate leave the own price alone.
        structured.validate_records(data, [price(general, 60000, option_ids=["standard-program"]),
                                           budget.model_copy(update={"option_ids": ["standard-program"]}), price(own, 91000)])

    def test_monthly_living_estimate_stays_monthly_and_out_of_yearly_estimates(self):
        row = fact("living", {"amount": 400, "currency": "USD", "period": "month"})
        living = PriceRecord.model_validate({"id": "living", "kind": "price", "fact_id": "living",
                                             "fact_sha256": structured.fact_content_sha256(row), "basis": "living",
                                             "amount": 400, "currency": "USD", "billing_period": "month"})
        data = synthetic(row)
        structured.validate_records(data, [living])
        self.assertEqual([], admissions_index.index_living_estimates(data, [living]))
        self.assertEqual([], admissions_index.index_cost_quotes(data, [living]))


class SharedFactHashTests(unittest.TestCase):
    def test_minimum_hashes_are_unchanged_and_only_derived_fields_are_ignored(self):
        self.assertFalse((DATA / "assessments.json").exists())
        facts = {}
        for entry in read(DATA / "index.json")["institutions"]:
            for row in read(DATA / entry["file"])["facts"]:
                facts[(entry["id"], row["id"])] = row
            for record in records(entry["id"]):
                if isinstance(record, MinimumRecord):
                    self.assertEqual(record.fact_sha256, structured.fact_content_sha256(facts[(entry["id"], record.fact_id)]))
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

    def test_reference_prices_stay_out_of_quotes_and_the_index_names_the_records_file(self):
        nu = structured.price_records(records(NU))
        data = institution(NU)
        reference = next(record for record in nu if record.reference_only)
        self.assertNotIn(reference.fact_id, {quote["fact_id"] for quote in admissions_index.index_cost_quotes(data, nu)})
        joint = [record for record in nu if record.fact_id == reference.fact_id]
        self.assertEqual([[1, 2], [3, 4], [1, 2, 3, 4], [1, 2]], [record.study_years for record in joint])
        self.assertTrue(all(record.reference_only for record in joint))
        for entry in read(DATA / "index.json")["institutions"]:
            self.assertNotIn("price_records", entry)
            self.assertEqual(f"structured/{entry['id']}.json", entry["structured_file"])
            self.assertEqual(admissions_index.content_sha256((DATA / entry["structured_file"]).read_bytes()), entry["structured_sha256"])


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

    def test_context_records_are_copies_of_the_cached_records(self):
        first = self.context(STANFORD, application_route_id="undergraduate-shared-evidence:stanford-first-year")
        budget = next(row for row in first["price_records"] if row["basis"] == "annual_total")
        self.assertEqual(97545, budget["amount"])
        self.assertTrue(all("fact_sha256" not in row and "kind" not in row and "terms_evidence" not in row for row in first["price_records"]))
        _revision, _institution, entities = admissions_catalog._load_institution(STANFORD)
        before = copy.deepcopy(entities["structured_records"])
        resolved = {"facts": [{"id": budget["fact_id"]}], "selected_option": None}
        admissions_catalog.context_price_records(STANFORD, resolved)[0]["amount"] = 0
        self.assertEqual(before, admissions_catalog._load_institution(STANFORD)[2]["structured_records"])

    def test_nu_biomedical_phd_uses_live_sources_and_keeps_earlier_tuition_as_reference(self):
        option = "nu-b-study-ph-d-in-biomedical-sciences"
        body = self.context(NU, study_option_id=option)
        fee_id = "nu-b-phd-in-biomedical-sciences-dates-cost-funding"
        price_quote = next(row for row in body["price_records"] if row["fact_id"] == fee_id)
        self.assertEqual((23500, "2025-2026", True),
                         (price_quote["amount"], price_quote["source_year"], price_quote["reference_only"]))
        quotes = admissions_index.index_cost_quotes(institution(NU), structured.price_records(records(NU)))
        self.assertNotIn(fee_id, {row["fact_id"] for row in quotes})
        sources = {row["url"] for row in body["sources"]}
        self.assertIn("https://prev.nu.edu.kz/en/academics/program/phd-of-biomedical-sciences", sources)
        self.assertIn("https://nu.edu.kz/admissions/how-to-apply/doctoral_programs/regular-admissions-phd/", sources)
        self.assertNotIn("https://nusom.nu.edu.kz/phd-in-biomedical-sciences", sources)
        minimum = next(record for record in records(NU) if record.fact_id == "nu-b-phd-in-biomedical-sciences-entry")
        gpa = minimum.checks[0]
        self.assertEqual(("manual_minimum", 2.75, 4), (gpa.kind, gpa.minimum, gpa.scale))
        self.assertIn("The GPA minimum applies to a master’s degree.", minimum.remaining_conditions)

    def test_executive_mba_price_is_one_whole_programme_fee_for_every_fee_status(self):
        for fee in ("unknown", "self_reported_home_domestic", "self_reported_international_overseas"):
            body = self.context("imperial-college-london-uk", study_option_id="imperial-option-executive-mba",
                                application_route_id="procedure-executive-mba", fee_status_context=fee)
            tuition = body["selected_costs"]["tuition"]
            self.assertEqual((84500, 84500, "GBP", "whole_program", False, "not_required"),
                             (tuition["min"], tuition["max"], tuition["currency"], tuition["billing_period"], tuition["annual_comparable"],
                              tuition["fee_status_match"]), fee)
            self.assertEqual(["living"], tuition["exclusions"])

    def test_context_returns_the_date_records_of_its_facts_and_option(self):
        medicine = self.context("imperial-college-london-uk", study_option_id="imperial-option-medicine")
        other = self.context("imperial-college-london-uk", study_option_id="imperial-option-aeronautical-engineering")
        ucas = lambda body: [(row["event"], row.get("date")) for row in body["date_records"] if row.get("group") == "ucas"] if "date_records" in body else None
        self.assertEqual([("application", "2026-10-15"), ("opens", "2026-09-01")], ucas(medicine))
        self.assertEqual([("application", "2027-01-13"), ("opens", "2026-09-01")], ucas(other))
        self.assertTrue(all("fact_sha256" not in row and "kind" not in row for row in medicine["date_records"]))
        coterm = self.context(STANFORD, study_option_id="stanford-option-cs-ms", application_route_id="engineering-doerr-evidence:engineering-coterm")
        timed = [row for row in coterm["date_records"] if "time_source" in row]
        self.assertTrue(timed)
        self.assertEqual({"fact_id": "coterm-central-evidence:stanford-coterm-central-deadline"}, timed[0]["time_source"])
        self.assertIn(timed[0]["time_source"]["fact_id"], {row["id"] for row in coterm["facts"]})
        self.assertTrue(all("deadline_events" not in row.get("attributes", {}) for row in coterm["facts"]))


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
        self.assertEqual(([], []), (entry["cost_quotes"], entry["living_estimates"]))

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
            records_path = self.data / "structured" / f"{NU}.json"
            records_path.write_bytes(records_path.read_bytes().replace(b'"amount":15000', b'"amount":15001', 1))
            with self.assertRaisesRegex(admissions_catalog.AdmissionsCatalogError, "checksum mismatch"):
                admissions_catalog.validate_all_institutions()
            records_path.unlink()
            with self.assertRaisesRegex(admissions_catalog.AdmissionsCatalogError, "records file is unavailable"):
                admissions_catalog.validate_all_institutions()


class RequestPathTests(unittest.TestCase):
    """Records load only with an institution's full data, are checked by SHA-256 and are never parsed by the models."""

    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory()
        self.data = Path(self.temporary.name) / "admissions"
        shutil.copytree(DATA, self.data, ignore=shutil.ignore_patterns("research.json"))
        self.client = TestClient(app)

    def tearDown(self):
        admissions_catalog.clear_cache()
        self.temporary.cleanup()

    def requests(self, read_runtime):
        def forbidden(*_args, **_kwargs):
            raise AssertionError("request handling ran the strict record models")

        return (patch.object(admissions_catalog, "CATALOG_PATH", self.data / "index.json"),
                patch.object(structured, "load_structured_records", side_effect=forbidden),
                patch.object(structured, "parse_structured_file", side_effect=forbidden),
                patch.object(StructuredFile, "model_validate", side_effect=forbidden),
                patch.object(DateRecord, "model_validate", side_effect=forbidden),
                patch.object(MinimumRecord, "model_validate", side_effect=forbidden),
                patch.object(structured, "read_runtime_records", side_effect=read_runtime))

    def test_catalog_and_map_never_read_records_and_the_context_reads_them_once(self):
        opened = []

        def counted(path, *args):
            opened.append(Path(path).name)
            return original(path, *args)

        original = structured.read_runtime_records
        patches = self.requests(counted)
        with patches[0], patches[1], patches[2], patches[3], patches[4], patches[5], patches[6]:
            admissions_catalog.clear_cache()
            first_rev = admissions_assessment.get_assessment_revision()
            self.assertEqual(200, self.client.get("/universities", params={"fields": "card", "sort": "tuition_asc"}).status_code)
            self.assertEqual(200, self.client.get(f"/universities/{NU}").status_code)
            self.assertEqual(200, self.client.post("/universities/ai-sort", json={"profile": {"budget": 30000}}).status_code)
            self.assertEqual(first_rev, admissions_assessment.get_assessment_revision())
            self.assertEqual([], opened, "the catalog, the detail card, the map, and unselected ai-sort read only index.json")
            for _ in range(3):
                response = self.client.post(f"/universities/{NU}/admissions-context", json={"context": {
                    "study_option_id": "nu-a-study-bachelor-of-science-in-computer-science"}})
                self.assertEqual(200, response.status_code)
            # Subsequent ai-sort with an explicit NU selection also reuses the cached institution without disk reads.
            ai_selected = self.client.post("/universities/ai-sort", json={"profile": {
                "selectedAdmissionChoices": {NU: {"studyOptionId": "nu-a-study-bachelor-of-science-in-computer-science",
                                                  "applicationRouteId": "nu-a-route-regular-foundation-undergraduate",
                                                  "studyLevel": "undergraduate"}}}})
            self.assertEqual(200, ai_selected.status_code)
            body = response.json()
            self.assertEqual(15000, body["selected_costs"]["tuition"]["min"])
            self.assertTrue(body["price_records"] and body["date_records"])
            self.assertEqual(first_rev, body["assessment"]["assessmentRevision"])
            self.assertEqual([f"{NU}.json"], opened, "records load once with the institution and share its cache entry")

    def test_missing_or_changed_records_file_is_an_error_not_empty_dates(self):
        records_path = self.data / "structured" / f"{NU}.json"
        context = {"context": {"study_option_id": "nu-a-study-bachelor-of-science-in-computer-science"}}
        patches = self.requests(structured.read_runtime_records)
        with patches[0], patches[1], patches[2], patches[3], patches[4], patches[5], patches[6]:
            for change in (lambda: records_path.write_bytes(records_path.read_bytes().replace(b'"2026-11-28"', b'"2026-11-29"', 1)),
                           records_path.unlink):
                change()
                admissions_catalog.clear_cache()
                self.assertEqual(503, self.client.post(f"/universities/{NU}/admissions-context", json=context).status_code)
                self.assertEqual(200, self.client.get("/universities", params={"fields": "card"}).status_code)


class DateRecordTests(unittest.TestCase):
    def setUp(self):
        self.row = fact("dates", {"windows": [{"name": "Round 1", "application_due": "2026-10-15", "time": "18:00", "timezone": "UK time"},
                                              {"name": "Early Action", "application_due": "November 1"}],
                                  "note": "Opens 1 September 2026; dates recur each year"}, scope={"option_ids": ["program"], "route_ids": [], "levels": ["masters"]})
        self.data = synthetic(self.row)

    def record(self, **fields):
        return DateRecord.model_validate({"id": f"dates--{len(fields)}", "kind": "date", "fact_id": "dates",
                                          "fact_sha256": structured.fact_content_sha256(self.row), "event": "application", **fields})

    def problems(self, record):
        try:
            structured.validate_records(self.data, [record])
        except structured.StructuredRecordsError as error:
            return error.problems
        return []

    def test_published_dates_times_zones_and_names_pass(self):
        for record in (self.record(name="Round 1", date="2026-10-15", time="18:00", timezone="Europe/London", timezone_label="UK time"),
                       self.record(name="Early Action", month_day="11-01", annual=True, group="rounds"),
                       self.record(event="opens", date="2026-09-01")):
            self.assertEqual([], self.problems(record), record)

    def test_dates_times_zones_names_and_recurrence_must_be_published(self):
        cases = {
            "date 2026-10-16 is not published": self.record(date="2026-10-16"),
            "yearless date 11-02 is not published": self.record(month_day="11-02"),
            "time 18:30 is not published": self.record(date="2026-10-15", time="18:30", timezone="Europe/London", timezone_label="UK time"),
            "does not match its label": self.record(date="2026-10-15", time="18:00", timezone="America/New_York", timezone_label="UK time"),
            "time zone 'ET' is not published": self.record(date="2026-10-15", time="18:00", timezone="America/New_York", timezone_label="ET"),
            "name 'Round 2' is not published": self.record(name="Round 2", date="2026-10-15"),
            "wording 'mid-October' is not published": self.record(text="mid-October"),
            "does not label this cycle as an earlier one": self.record(date="2026-10-15", past_cycle=True, cycle="2026"),
            "unknown option_ids": self.record(date="2026-10-15", option_ids=["missing"]),
            "exclude_option_ids outside the fact scope": self.record(date="2026-10-15", exclude_option_ids=["other"]),
        }
        for expected, record in cases.items():
            self.assertTrue(any(expected in problem for problem in self.problems(record)), (expected, self.problems(record)))
        row = fact("plain", {"date": "November 1"}, scope={"option_ids": ["program"], "route_ids": [], "levels": ["masters"]})
        annual = DateRecord.model_validate({"id": "plain--1", "kind": "date", "fact_id": "plain", "fact_sha256": structured.fact_content_sha256(row),
                                            "event": "application", "month_day": "11-01", "annual": True})
        with self.assertRaisesRegex(structured.StructuredRecordsError, "does not describe the yearless date as recurring"):
            structured.validate_records(synthetic(row), [annual])

    def test_a_changed_fact_or_time_source_invalidates_the_record(self):
        record = self.record(date="2026-10-15")
        changed = {**self.row, "value": {**self.row["value"], "note": "changed"}}
        with self.assertRaisesRegex(structured.StructuredRecordsError, "hash mismatch"):
            structured.validate_records(synthetic(changed), [record])
        policy = fact("policy", {"time": "23:59", "timezone": "America/Los_Angeles"})
        timed = self.record(date="2026-10-15", time="23:59", timezone="America/Los_Angeles", timezone_label="America/Los_Angeles",
                            time_source={"fact_id": "policy", "fact_sha256": structured.fact_content_sha256(policy)})
        structured.validate_records(synthetic(self.row, policy), [timed])
        with self.assertRaisesRegex(structured.StructuredRecordsError, "time source changed"):
            structured.validate_records(synthetic(self.row, {**policy, "value": {"time": "23:59", "timezone": "America/Los_Angeles", "x": 1}}), [timed])
        with self.assertRaisesRegex(structured.StructuredRecordsError, "time 23:59 is not published"):
            structured.validate_records(self.data, [timed.model_copy(update={"time_source": None})])

    def test_the_model_keeps_dates_exact_or_published_as_wording(self):
        base = {"id": "x", "kind": "date", "fact_id": "dates", "fact_sha256": "0" * 64, "event": "application"}
        for broken in ({}, {"date": "2026-10-15", "month_day": "10-15"}, {"text": "mid-October", "annual": True},
                       {"month_day": "10-15", "time": "18:00"}, {"date": "2026-10-15", "time": "18:00", "timezone": "Europe/London"},
                       {"date": "2026-10-15", "timezone": "Europe/London", "timezone_label": "UK time"}, {"date": "2026-02-30x"},
                       {"text": "TBA", "calendar": False}, {"date": "2026-10-15", "rolling": True}, {"date": "2026-10-15", "exam_id": "TMUA"},
                       {"date": "2026-10-15", "option_ids": ["a"], "exclude_option_ids": ["b"]}, {"date": "2026-10-15", "time": "6pm"}):
            with self.assertRaises(ValidationError, msg=broken):
                DateRecord.model_validate({**base, **broken})

    def test_every_reviewed_date_is_a_record_and_no_fact_keeps_a_derived_event_list(self):
        counts = {}
        for entry in read(DATA / "index.json")["institutions"]:
            dates = [record for record in records(entry["id"]) if isinstance(record, DateRecord)]
            counts[entry["id"]] = len(dates)
            facts = read(DATA / entry["file"])["facts"]
            self.assertEqual([], [row["id"] for row in facts if "deadline_events" in (row.get("attributes") or {})])
        self.assertEqual({"mit-usa-cambridge": 48, "imperial-college-london-uk": 1340, STANFORD: 73, NU: 45, NUS: 18}, counts)
        nu = [record for record in records(NU) if isinstance(record, DateRecord)]
        past = [record for record in nu if record.past_cycle and record.fact_id in {
            "nu-b-msbm-dates", "nu-b-mph-dates", "nu-b-msn-process-dates", "nu-b-md-process-dates"}]
        self.assertEqual(26, len(past), "earlier-cycle NU dates are kept as records; their facts are only partly published")
        # The central 2026-2027 announcements confirm 12 of them; the other 14 stay off the calendar.
        self.assertEqual((12, 14), (sum(record.calendar for record in past), sum(not record.calendar for record in past)))
        msn = next(record for record in past if record.fact_id == "nu-b-msn-process-dates")
        self.assertEqual(("2026-06-19", "23:59", None), (msn.date, msn.time, msn.text), "the MSN date is shown formatted, not as raw wording")

    def test_mit_ses_deadline_keeps_the_published_cutoff_without_assuming_a_year(self):
        cutoff = next(record for record in records("mit-usa-cambridge")
                      if record.id == "ses-application-and-funding-details--date-1")
        self.assertIsInstance(cutoff, DateRecord)
        self.assertEqual(("12-15", "December 15 23:59 ET", None), (cutoff.month_day, cutoff.text, cutoff.date))

    def test_imperial_business_school_round_four_keeps_submission_and_decision_dates(self):
        fact_id = "fact_imperial_ai_economics_and_policy_course_admission_dates_fees_awards"
        dates = {record.event: record.date for record in records("imperial-college-london-uk")
                 if isinstance(record, DateRecord) and record.fact_id == fact_id and record.name == "Round 4"
                 and record.date is not None}
        self.assertEqual({"application": "2027-04-28", "decision": "2027-06-16"}, dates)

    def test_nu_soas_keeps_the_fee_without_reusing_a_withdrawn_deadline(self):
        fact_id = "nu-b-joint-soas-dates-cost-support"
        published = [record for record in records(NU) if record.fact_id == fact_id]
        self.assertEqual(1, len(published))
        self.assertIsInstance(published[0], PriceRecord)
        self.assertEqual(15000, published[0].amount)

    def test_ordinal_days_whole_hours_and_pst_are_published_forms(self):
        row = fact("forms", {"deadline": "The application deadline is December 15th for the following September.",
                             "results": "June 1, 2027 (until 2 p.m Astana time)", "cee": "11:59pm, December 1, 2026, PST"},
                   scope={"option_ids": ["program"], "route_ids": [], "levels": ["masters"]})

        def record(**fields):
            return DateRecord.model_validate({"id": f"forms--{len(fields)}", "kind": "date", "fact_id": "forms",
                                              "fact_sha256": structured.fact_content_sha256(row), "event": "application", **fields})
        for passing in (record(month_day="12-15"), record(date="2027-06-01", time="14:00", timezone="Asia/Almaty", timezone_label="Asia/Almaty"),
                        record(date="2026-12-01", time="23:59", timezone="America/Los_Angeles", timezone_label="PST")):
            structured.validate_records(synthetic(row), [passing])
        for failing in (record(month_day="12-02"), record(date="2027-06-01", time="02:00", timezone="Asia/Almaty", timezone_label="Asia/Almaty"),
                        record(date="2026-12-01", time="23:59", timezone="Etc/GMT+8", timezone_label="PST")):
            with self.assertRaises(structured.StructuredRecordsError, msg=failing):
                structured.validate_records(synthetic(row), [failing])

    def test_local_zone_labels_follow_daylight_saving(self):
        self.assertEqual({"EST": "America/New_York", "PST": "America/Los_Angeles", "GMT": "Europe/London", "BST": "Europe/London"},
                         {label: structured_dates.ZONE_LABELS[label] for label in ("EST", "PST", "GMT", "BST")})
        row = fact("zones", {"due": "April 15, 2027 (5 p.m. EST)"}, scope={"option_ids": ["program"], "route_ids": [], "levels": ["masters"]})
        local = DateRecord.model_validate({"id": "zones--1", "kind": "date", "fact_id": "zones", "fact_sha256": structured.fact_content_sha256(row),
                                           "event": "reply", "date": "2027-04-15", "time": "17:00", "timezone": "America/New_York", "timezone_label": "EST"})
        structured.validate_records(synthetic(row), [local])
        with self.assertRaisesRegex(structured.StructuredRecordsError, "does not match its label"):
            structured.validate_records(synthetic(row), [local.model_copy(update={"timezone": "Etc/GMT+5"})])

    def test_stage_3b_dates_follow_their_official_pages(self):
        by_fact = {}
        for institution in ("mit-usa-cambridge", "imperial-college-london-uk", STANFORD, NU):
            for record in records(institution):
                if isinstance(record, DateRecord):
                    by_fact.setdefault(record.fact_id, []).append(record)
        # The course-page fact feeds the EMBA calendar (the application fact is not a deadline fact) and lists all seven rounds.
        emba = by_fact["fact_imperial_executive_mba_course_admission_dates_fees_awards"]
        self.assertEqual([f"Round {number}" for number in range(1, 8)], [record.name for record in emba if record.event == "application"])
        self.assertTrue(all(record.time == "23:59" and record.timezone == "Europe/London" for record in emba if record.event == "application"))
        self.assertNotIn("fact_executive_mba_application_2027", by_fact, "no second, never-shown copy of the rounds")
        # Full-Time MBA: the course-page records take 23:59 UK time from the application fact (central PGT page), decisions stay
        # without a time, and the application fact keeps no hidden copy of the rounds.
        ft = by_fact["fact_imperial_full_time_mba_course_admission_dates_fees_awards"]
        self.assertTrue(all(record.time == "23:59" and record.timezone == "Europe/London" and record.time_source
                            and record.time_source.fact_id == "fact_full_time_mba_application_2027" for record in ft if record.event == "application"))
        self.assertTrue(all(record.time is None for record in ft if record.event == "decision"))
        self.assertNotIn("fact_full_time_mba_application_2027", by_fact)
        # Unconfirmed NU dates stay hidden: MPA March 3 and 5, MPP February 24, MSN June 19; the rest of MPA and MPP stays.
        hidden = {record.date for fact_id in ("nu-b-mpa-dates", "nu-b-mpp-dates", "nu-b-msn-process-dates") for record in by_fact[fact_id] if not record.calendar}
        self.assertEqual({"2026-03-03", "2026-03-05", "2026-02-24", "2026-06-19"}, hidden)
        self.assertEqual(5, sum(record.calendar for record in by_fact["nu-b-mpa-dates"] + by_fact["nu-b-mpp-dates"]))
        # Labels a university writes for its local time follow that zone all year.
        zones = {(record.timezone_label, record.timezone) for records_ in by_fact.values() for record in records_ if record.timezone_label in ("EST", "PST", "GMT", "BST")}
        self.assertEqual({("EST", "America/New_York"), ("PST", "America/Los_Angeles"), ("GMT", "Europe/London")}, zones)
        mfc = by_fact["imperial-mfc-current-application-process"]
        self.assertTrue(all(record.month_day and not record.annual and record.date is None for record in mfc), "MFC publishes no year")
        hst, linguistics = by_fact["hst-bioastronautics-preparation"][0], by_fact["linguistics-shared-application-window-and-fee"][0]
        self.assertEqual(("12-01", True), (hst.month_day, hst.annual))
        self.assertEqual(("12-15", False), (linguistics.month_day, linguistics.annual), "no recurrence wording on the Linguistics page")
        self.assertTrue(all(record.time == "15:00" and record.time_source and record.time_source.fact_id == "evening-mba-documents-fee-and-windows"
                            for record in by_fact["mit_sloan_evening_mba_admissions-deadlines"]))
        self.assertEqual({"stanford-option-cee-ms", "stanford-option-cee-phd"},
                         set(next(record for record in by_fact["engineering-doerr-evidence:cee-2027-deadline-offer"] if record.time).option_ids))
        self.assertEqual("2027-06-01", next(record.date for record in by_fact["nu-a-fact-regular-window"] if record.group == "events"))
        # The UCAS dates of Medicine, Graduate Entry Medicine and EFDS stay in the shared UCAS record, never a second copy.
        for fact_id in ("fact_medicine_ucas_ucat_2027", "fact_pcms_gamsat_ucat_2027", "fact_efds_tmua_ucas_2027"):
            self.assertNotIn(fact_id, by_fact)


class MinimumRecordTests(unittest.TestCase):
    def setUp(self):
        self.row = fact("req", {"exam": "SAT", "minimum": 1240, "ielts": 6.5},
                        scope={"option_ids": ["program"], "route_ids": [], "levels": ["masters"]})
        self.other = fact("other-req", {"ielts": 7.0},
                          scope={"option_ids": ["program"], "route_ids": [], "levels": ["masters"]})
        self.data = synthetic(self.row, self.other)

    def minimum(self, row=None, *, checks=None, **fields):
        target = row or self.row
        return MinimumRecord.model_validate({
            "id": f"{target['id']}--min",
            "kind": "minimum",
            "fact_id": target["id"],
            "fact_sha256": structured.fact_content_sha256(target),
            "scope": {"option_ids": ["program"], "route_ids": [], "levels": ["masters"], "applicant_routes": [], "cycles": []},
            "checks": [{"id": "sat-check", "kind": "academic_requirement",
                        "alternatives": [{"exam_id": "SAT", "minimum": 1240}]}] if checks is None else checks,
            **fields,
        })

    def test_minimum_model_enforces_strict_fields_gpa_scales_windows_and_record_order(self):
        base_check = {"id": "sat", "kind": "academic_requirement", "alternatives": [{"exam_id": "SAT", "minimum": 1240}]}
        # Invalid shapes rejected by Pydantic
        for broken_checks in (
            [],
            [{"id": "a", "kind": "academic_requirement", "alternatives": []}],
            [{"id": "a", "kind": "academic_requirement", "alternatives": [{"exam_id": "SAT"}]}],
            [{"id": "a", "kind": "academic_requirement", "alternatives": [{"profile_field": "gpa", "minimum": 4.2, "scale": 4}]}],
            [{"id": "a", "kind": "academic_requirement", "alternatives": [{"profile_field": "gpa", "minimum": 3.0, "scale": 6}]}],
            [{"id": "a", "kind": "scoped_gpa", "university_id": "example", "metric": "overall", "scale": 10, "minimum": 4}],
            [{"id": "a", "kind": "scoped_gpa", "university_id": "example", "metric": "overall", "scale": 4, "minimum": 4.5}],
            [{"id": "a", "kind": "manual_minimum", "scale": 4}],
            [{"id": "a", "kind": "manual_minimum", "minimum": 4.5, "scale": 4}],
            [{"id": "a", "kind": "exam_alternatives", "alternatives": [{"exam_id": "LSAT", "windows": [["2027-01-01", "2026-01-01"]]}]}],
            [{"id": "a", "kind": "exam_alternatives", "alternatives": [{"exam_id": "LSAT", "windows": [["2026-02-30", "2026-03-01"]]}]}],
            [{"id": "a", "kind": "language_requirement", "alternatives": [{"exam_id": "IELTS"}]}],
            [base_check, {**base_check}],
            [{"id": "u", "kind": "unassessed_minimum"}, base_check],
        ):
            with self.assertRaises(ValidationError, msg=broken_checks):
                self.minimum(checks=broken_checks)
        with self.assertRaises(ValidationError):
            self.minimum(extra_field=1)
        with self.assertRaises(ValidationError):
            self.minimum(checks=[{"id": "u", "kind": "unassessed_minimum"}], remaining_conditions=["note"])

        # Order: price, date, minimum, requirement; and one minimum record per fact_id
        p = price(fact("fee", {"amount": 16000, "currency": "USD", "period": "per academic year"}), 16000).model_dump(mode="json")
        m = self.minimum().model_dump(mode="json")
        with self.assertRaises(ValidationError):
            StructuredFile.model_validate({"schema_version": "admissions-structured-1.3", "institution_id": "example", "records": [m, p]})
        m2 = self.minimum().model_copy(update={"id": "req--min-2"}).model_dump(mode="json")
        with self.assertRaises(ValidationError):
            StructuredFile.model_validate({"schema_version": "admissions-structured-1.3", "institution_id": "example", "records": [m, m2]})

    def test_negative_audit_checks_for_minimum_records(self):
        # 1. Stale fact hash
        stale = self.minimum().model_copy(update={"fact_sha256": "0" * 64})
        with self.assertRaisesRegex(structured.StructuredRecordsError, "hash mismatch"):
            structured.validate_records(self.data, [stale])

        # 2. Unknown exam_id, component, language, language exam, and credential
        bad_exam = self.minimum(checks=[{"id": "x", "kind": "exam_alternatives", "alternatives": [{"exam_id": "NO_SUCH_EXAM"}]}])
        with self.assertRaisesRegex(structured.StructuredRecordsError, "unknown exam_id"):
            structured.validate_records(self.data, [bad_exam])

        bad_comp = self.minimum(checks=[{"id": "x", "kind": "academic_requirement",
                                         "alternatives": [{"exam_id": "UNT", "minimum": 85, "component_minimums": {"NO_COMP": 8}}]}])
        with self.assertRaisesRegex(structured.StructuredRecordsError, "unknown component exam_id"):
            structured.validate_records(self.data, [bad_comp])

        bad_lang = self.minimum(checks=[{"id": "x", "kind": "language_requirement", "language": "xx",
                                         "alternatives": [{"exam_id": "IELTS", "minimum": 6.5}]}])
        with self.assertRaisesRegex(structured.StructuredRecordsError, "unknown language"):
            structured.validate_records(self.data, [bad_lang])

        bad_lang_exam = self.minimum(checks=[{"id": "x", "kind": "language_requirement",
                                              "alternatives": [{"exam_id": "NO_LANG_EXAM", "minimum": 6.5}]}])
        with self.assertRaisesRegex(structured.StructuredRecordsError, "unknown language exam_id"):
            structured.validate_records(self.data, [bad_lang_exam])

        bad_cred = self.minimum(checks=[{"id": "x", "kind": "credential", "university_id": "example",
                                         "credential_id": "unknown-cred", "status": "completed"}])
        with self.assertRaisesRegex(structured.StructuredRecordsError, "unknown credential_id"):
            structured.validate_records(self.data, [bad_cred])

        # 3. Broken covered_minima (missing target, self-reference, wrong check ID, superseded target)
        target_rec = self.minimum(self.other, checks=[{"id": "lang", "kind": "language_requirement",
                                                       "alternatives": [{"exam_id": "IELTS", "minimum": 7.0}]}])
        missing_target = self.minimum(checks=[{"id": "cov", "kind": "covered_minima",
                                               "covered_by_fact_id": "nonexistent", "covered_check_ids": ["lang"]}])
        with self.assertRaisesRegex(structured.StructuredRecordsError, "missing covered_by_fact_id"):
            structured.validate_records(self.data, [missing_target])

        self_ref = self.minimum(checks=[{"id": "cov", "kind": "covered_minima",
                                         "covered_by_fact_id": "req", "covered_check_ids": ["cov"]}])
        with self.assertRaisesRegex(structured.StructuredRecordsError, "cannot cover its own fact"):
            structured.validate_records(self.data, [self_ref])

        wrong_check_id = self.minimum(checks=[{"id": "cov", "kind": "covered_minima",
                                               "covered_by_fact_id": "other-req", "covered_check_ids": ["missing-check"]}])
        with self.assertRaisesRegex(structured.StructuredRecordsError, "unresolved covered_check_ids"):
            structured.validate_records(self.data, [target_rec, wrong_check_id])

        # 4. Disallowed fact statuses and unsupported no_numeric_cutoff
        not_pub = fact("np", {"exam": "SAT"}, publication="not_yet_published", review="verified")
        with self.assertRaisesRegex(structured.StructuredRecordsError, "cannot carry a minimum"):
            structured.validate_records(synthetic(not_pub), [self.minimum(not_pub)])
        sup_non_covered = fact("sup", {"exam": "SAT"}, publication="published", review="superseded")
        with self.assertRaisesRegex(structured.StructuredRecordsError, "cannot carry a minimum"):
            structured.validate_records(synthetic(sup_non_covered), [self.minimum(sup_non_covered)])
        bad_cutoff = self.minimum(checks=[{"id": "p", "kind": "exam_alternatives", "no_numeric_cutoff": True, "alternatives": [{"exam_id": "SAT"}]}])
        with self.assertRaisesRegex(structured.StructuredRecordsError, "no_numeric_cutoff"):
            structured.validate_records(self.data, [bad_cutoff])

    def test_every_reviewed_minimum_is_migrated_and_legacy_assessments_absent(self):
        self.assertFalse((DATA / "assessments.json").exists())
        counts = {}
        req_counts = {}
        for entry in read(DATA / "index.json")["institutions"]:
            recs = records(entry["id"])
            minimums = [record for record in recs if isinstance(record, MinimumRecord)]
            reqs = [record for record in recs if isinstance(record, RequirementRecord)]
            counts[entry["id"]] = len(minimums)
            req_counts[entry["id"]] = len(reqs)
            self.assertFalse(any("source_publication_status" in record.model_dump(mode="json") for record in minimums))
        self.assertEqual(
            {"mit-usa-cambridge": 59, "imperial-college-london-uk": 8, STANFORD: 4, NU: 49, NUS: 1},
            counts,
        )
        self.assertEqual(
            {"mit-usa-cambridge": 3, "imperial-college-london-uk": 172, STANFORD: 1, NU: 0, NUS: 0},
            req_counts,
        )


class RequirementRecordTests(unittest.TestCase):
    def _req(self, row, **fields):
        return RequirementRecord.model_validate({
            "id": f"{row['id']}--req",
            "kind": "requirement",
            "fact_id": row["id"],
            "fact_sha256": structured.fact_content_sha256(row),
            **fields,
        })

    def test_requirement_record_model_and_audit_validation(self):
        rec_fact = fact("eng-rec", {
            "presence": "strongly_recommended",
            "minima_and_recommendations": [{"exam": "IELTS Academic", "minimum": 7, "recommended": 7.5}],
        })
        rec_fact["conditions"] = [{"when": "Non-native English speaker"}]
        valid_rec = self._req(
            rec_fact,
            category="language_recommendation",
            presence="strongly_recommended",
            non_native_english_only=True,
            exams=[{"exam_id": "IELTS", "label": "IELTS Academic", "minimum": 7, "recommended": 7.5}],
        )
        structured.validate_records(synthetic(rec_fact), [valid_rec])

        for broken in (
            {"category": "language_recommendation", "presence": "strongly_recommended", "exams": []},
            {"category": "language_recommendation", "presence": "strongly_recommended",
             "exams": [{"exam_id": "IELTS", "label": "IELTS Academic", "minimum": 7, "recommended": 6.5}]},
            {"category": "language_recommendation", "presence": "strongly_recommended",
             "exams": [{"exam_id": "IELTS", "label": "IELTS Academic", "minimum": 7, "test_date_before": "2026-01-21", "test_date_from": "2026-01-21"}]},
            {"category": "ielts_levels", "standard": {"overall": 6.5}},
            {"category": "course_english_level"},
            {"category": "english_not_required", "level": "standard"},
            {"category": "exam_presence", "presence": "required", "presence_kind": "required", "alternatives": []},
        ):
            with self.assertRaises(ValidationError, msg=broken):
                self._req(rec_fact, **broken)

        bad_exam = self._req(
            rec_fact,
            category="language_recommendation",
            presence="strongly_recommended",
            non_native_english_only=True,
            exams=[{"exam_id": "UNKNOWN_EXAM", "label": "IELTS Academic", "minimum": 7, "recommended": 7.5}],
        )
        with self.assertRaisesRegex(structured.StructuredRecordsError, "unknown English exam_id"):
            structured.validate_records(synthetic(rec_fact), [bad_exam])

        cond_not_req = fact("not-req", "English-proficiency exams are not required for applicants who studied in English.")
        with self.assertRaisesRegex(structured.StructuredRecordsError, "unconditionally"):
            structured.validate_records(synthetic(cond_not_req), [self._req(cond_not_req, category="english_not_required")])

        course = fact("course", {"course_english_language_requirement_level": "Standard university requirement"})
        with self.assertRaisesRegex(structured.StructuredRecordsError, "course English level"):
            structured.validate_records(synthetic(course), [self._req(course, category="course_english_level", level="higher")])

    def test_admissions_context_exposes_requirement_records_without_running_models(self):
        client = TestClient(app)
        admissions_catalog.clear_cache()
        with patch.object(RequirementRecord, "model_validate", side_effect=AssertionError("models must not run on request")):
            mit = client.post("/universities/mit-usa-cambridge/admissions-context", json={"context": {
                "application_route_id": "mit-first-year", "study_level": "undergraduate",
            }}).json()
            imp = client.post("/universities/imperial-college-london-uk/admissions-context", json={"context": {
                "study_option_id": "imperial-option-advanced-computing",
                "application_route_id": "procedure-advanced-computing",
                "study_level": "masters",
            }}).json()
            stan = client.post(f"/universities/{STANFORD}/admissions-context", json={"context": {
                "application_route_id": "undergraduate-shared-evidence:stanford-first-year",
                "study_level": "undergraduate",
            }}).json()
        self.assertEqual({"ug-english-recommendation", "ug-sat-act-presence"}, {r["fact_id"] for r in mit["requirement_records"]})
        self.assertTrue(all("kind" not in r and "fact_sha256" not in r for r in mit["requirement_records"]))
        self.assertEqual({"imperial-english-ielts-academic", "imperial-advanced-computing-admission"},
                         {r["fact_id"] for r in imp["requirement_records"]})
        self.assertEqual([{"id": "stanford-ug-international-review-guidance", "category": "english_not_required",
                           "fact_id": "undergraduate-shared-evidence:stanford-ug-international-review"}],
                         stan["requirement_records"])

    def test_admissions_services_have_no_cyclic_imports(self):
        import ast
        from app.services import admissions_structured_common as common

        self.assertIs(structured.fact_content_sha256, common.fact_content_sha256)
        self.assertIs(structured.scope_options, common.scope_options)
        self.assertIs(admissions_index.content_sha256, common.content_sha256)
        self.assertIs(admissions_index.dump_records, common.dump_records)

        services_dir = Path(__file__).resolve().parents[1] / "app" / "services"
        modules = {f"app.services.{path.stem}": path for path in services_dir.glob("admissions_*.py")}
        graph: dict[str, set[str]] = {}
        for module, path in modules.items():
            tree = ast.parse(path.read_text(encoding="utf-8"))
            deps: set[str] = set()
            for node in ast.walk(tree):
                if isinstance(node, ast.Import):
                    for alias in node.names:
                        if alias.name in modules:
                            deps.add(alias.name)
                elif isinstance(node, ast.ImportFrom) and node.module:
                    if node.module in modules:
                        deps.add(node.module)
                    for alias in node.names:
                        candidate = f"{node.module}.{alias.name}"
                        if candidate in modules:
                            deps.add(candidate)
            graph[module] = deps - {module}

        visited: set[str] = set()
        active: set[str] = set()
        cycles: list[str] = []

        def dfs(node: str, trail: list[str]) -> None:
            visited.add(node)
            active.add(node)
            for dep in sorted(graph[node]):
                if dep in active:
                    cycles.append(" -> ".join([*trail[trail.index(dep):], dep]))
                elif dep not in visited:
                    dfs(dep, [*trail, dep])
            active.remove(node)

        for module in sorted(modules):
            if module not in visited:
                dfs(module, [module])
        self.assertEqual([], cycles)


if __name__ == "__main__":
    unittest.main()
