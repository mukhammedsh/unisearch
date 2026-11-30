"""Load and check reviewed price records against the facts they name.

Only offline preparation, the index rebuild command, and the data audit call these functions. Request handling
reads the prices already projected into `index.json` and never opens `structured/*.json`.
"""

from __future__ import annotations

import hashlib
import json
import re
from collections import defaultdict
from collections.abc import Iterable, Mapping
from pathlib import Path
from typing import Any

from app.schemas.admissions_structured import PriceRecord, StructuredFile
from pydantic import ValidationError

STRUCTURED_DIR_NAME = "structured"
PRICE_REVIEW_STATES = frozenset({"verified", "verified_with_limits", "carried_forward"})
# Every price comes from an explicit strict record, which is what a limited or partial publication requires.
PRICE_PUBLICATION_STATES = frozenset({"published", "published_with_limits", "partially_published"})
# Labels that name the billing period itself rather than quote the source.
GENERIC_PERIOD_LABELS = {"Academic year": "academic_year", "Whole program": "whole_program", "Per credit": "per_credit"}
# The index treats one academic year as nine months, so a published nine-month figure states an academic year.
ACADEMIC_YEAR_MONTHS = 9
_BILLING_WORDS = {
    "academic_year": re.compile(rf"year|annual|{ACADEMIC_YEAR_MONTHS}[ _-]?months?", re.I),
    "whole_program": re.compile(r"whole|programme|program|total", re.I),
    "per_credit": re.compile(r"credit", re.I),
    "term": re.compile(r"quarter|term|semester", re.I),
    "month": re.compile(r"month", re.I),
}
_CURRENCY_MARKS = {"GBP": ("GBP", "£"), "USD": ("USD", "$"), "KZT": ("KZT", "₸", "tenge"), "EUR": ("EUR", "€")}
_NUMBER_RE = re.compile(r"\d[\d,]*(?:\.\d+)?")
_YEAR_RE = re.compile(r"(20\d{2})(?:\s*[-/–]\s*(20\d{2}|\d{2})(?!\d))?")
# Fields derived after review: excluded so a remapped status or a regenerated projection keeps reviewed hashes.
_DERIVED_FACT_KEYS = ("applicability", "normalized_status")
_DERIVED_ATTRIBUTE_KEYS = ("catalog_costs",)


class StructuredRecordsError(ValueError):
    """Reviewed price records are missing, malformed, or disagree with the facts they name."""

    def __init__(self, institution_id: str, problems: list[str]):
        self.problems = problems
        shown = "; ".join(problems[:20]) + (f"; ... {len(problems) - 20} more" if len(problems) > 20 else "")
        super().__init__(f"{institution_id}: {shown}")


def reviewed_fact_content(fact: Mapping[str, Any]) -> dict[str, Any]:
    """The reviewed source content of a fact, without derived status, applicability, or projections."""
    content = {key: value for key, value in fact.items() if key not in _DERIVED_FACT_KEYS}
    attributes = content.get("attributes")
    if isinstance(attributes, dict) and any(key in attributes for key in _DERIVED_ATTRIBUTE_KEYS):
        content["attributes"] = {key: value for key, value in attributes.items() if key not in _DERIVED_ATTRIBUTE_KEYS}
    return content


def fact_content_sha256(fact: Mapping[str, Any]) -> str:
    """Hash shared by price records and reviewed assessment mappings."""
    encoded = json.dumps(reviewed_fact_content(fact), ensure_ascii=False, sort_keys=True, separators=(",", ":"))
    return hashlib.sha256(encoded.encode("utf-8")).hexdigest()


def structured_path(directory: Path, institution_id: str) -> Path:
    return Path(directory) / f"{institution_id}.json"


def parse_structured_file(raw: bytes, institution_id: str) -> list[PriceRecord]:
    try:
        parsed = StructuredFile.model_validate(json.loads(raw.decode("utf-8")))
    except (UnicodeError, json.JSONDecodeError) as error:
        raise StructuredRecordsError(institution_id, [f"unreadable records file: {error}"]) from error
    except ValidationError as error:
        problems = [f"{'.'.join(str(part) for part in item['loc'])}: {item['msg']}" for item in error.errors()]
        raise StructuredRecordsError(institution_id, problems) from error
    if parsed.institution_id != institution_id:
        raise StructuredRecordsError(institution_id, [f"records file names {parsed.institution_id!r}"])
    return list(parsed.records)


def load_structured_records(directory: Path, institution_ids: Iterable[str]) -> dict[str, list[PriceRecord]]:
    """Read one records file per institution; a missing file is an error, an empty record list is not."""
    records: dict[str, list[PriceRecord]] = {}
    for institution_id in institution_ids:
        path = structured_path(directory, institution_id)
        try:
            raw = path.read_bytes()
        except FileNotFoundError as error:
            raise StructuredRecordsError(institution_id, [f"missing records file {path.name}"]) from error
        records[institution_id] = parse_structured_file(raw, institution_id)
    return records


def serialize_structured_file(institution_id: str, records: Iterable[PriceRecord]) -> str:
    from app.services.admissions_index import dump_records

    payload = StructuredFile(schema_version="admissions-structured-1.0", institution_id=institution_id, records=list(records))
    rows = [record.model_dump(mode="json", exclude_defaults=True) for record in payload.records]
    body = {"schema_version": payload.schema_version, "institution_id": institution_id, "records": rows}
    return dump_records(body, depth=2) + "\n"


def _years(text: str) -> set[int]:
    years: set[int] = set()
    for start, end in _YEAR_RE.findall(text):
        years.add(int(start))
        if end:
            years.add(int(end) if len(end) == 4 else int(start[:2] + end))
    return years


def _academic_years(text: str) -> set[int]:
    """Start year of each year or year range: "2026-27" and "2026/2027" are 2026; "2025-26" is a different year."""
    return {int(start) for start, _end in _YEAR_RE.findall(text)}


def _numbers(value: object) -> set[float]:
    found: set[float] = set()
    if isinstance(value, bool) or value is None:
        return found
    if isinstance(value, (int, float)):
        found.add(float(value))
    elif isinstance(value, str):
        found.update(float(match.replace(",", "")) for match in _NUMBER_RE.findall(value))
    elif isinstance(value, dict):
        for item in value.values():
            found |= _numbers(item)
    elif isinstance(value, list):
        for item in value:
            found |= _numbers(item)
    return found


def resolve_record_scope(record: PriceRecord, fact: Mapping[str, Any], options: Mapping[str, Mapping[str, Any]]) -> tuple[list[str], list[str]]:
    """Option IDs and browsing levels of a price; an explicit option list sets the levels from those options."""
    raw_scope = fact.get("scope")
    scope: Mapping[str, Any] = raw_scope if isinstance(raw_scope, dict) else {}
    explicit = record.option_ids is not None
    option_ids = sorted(set(record.option_ids if record.option_ids is not None else (scope.get("option_ids") or [])))
    option_levels = sorted({level for option_id in option_ids for level in (options.get(option_id, {}).get("levels") or [])})
    levels = option_levels if explicit else list(scope.get("levels") or [])
    return option_ids, sorted(set(levels or option_levels))


def _scope_options(fact: Mapping[str, Any], options: Mapping[str, Mapping[str, Any]], routes: Mapping[str, Mapping[str, Any]]) -> set[str]:
    """Options the fact itself covers: its options, a reviewed listed set, or its routes, limited to its levels."""
    scope = fact.get("scope") or {}
    attributes = fact.get("attributes") or {}
    if scope.get("option_ids"):
        covered = set(scope["option_ids"])
    elif attributes.get("listed_option_ids"):
        covered = set(attributes["listed_option_ids"])
    elif scope.get("route_ids"):
        covered = {option_id for route_id in scope["route_ids"] for option_id in (routes.get(route_id, {}).get("option_ids") or [])}
    else:
        covered = set(options)
    levels = set(scope.get("levels") or [])
    return {option_id for option_id in covered if not levels or levels.intersection(options.get(option_id, {}).get("levels") or [])}


def _label_supported(label: str, text: str, billing_period: str) -> bool:
    if label in text or GENERIC_PERIOD_LABELS.get(label) == billing_period:
        return True
    label_years = _years(label)
    return bool(label_years) and label_years <= _years(text)


def _status_problems(fact: Mapping[str, Any], role: str) -> list[str]:
    status = fact.get("normalized_status") or {}
    problems = []
    if status.get("review") not in PRICE_REVIEW_STATES:
        problems.append(f"{role} {fact.get('id')} review status {status.get('review')!r} cannot carry a price")
    if status.get("publication") not in PRICE_PUBLICATION_STATES:
        problems.append(f"{role} {fact.get('id')} publication status {status.get('publication')!r} cannot carry a price")
    return problems


def _record_problems(record: PriceRecord, fact: Mapping[str, Any], facts: Mapping[str, Mapping[str, Any]],
                     options: Mapping[str, Mapping[str, Any]], routes: Mapping[str, Mapping[str, Any]], own_name: str) -> list[str]:
    problems = []
    if fact_content_sha256(fact) != record.fact_sha256:
        problems.append("fact content changed since review (hash mismatch)")
    problems += _status_problems(fact, "fact")
    content = reviewed_fact_content(fact)
    text = json.dumps(content, ensure_ascii=False)
    numbers = _numbers(content)
    for name in ("amount", "amount_max"):
        value = getattr(record, name)
        if value is not None and float(value) not in numbers:
            problems.append(f"{name} {value} is not published in the fact")
    lowered = text.lower()
    if not any(mark.lower() in lowered for mark in _CURRENCY_MARKS.get(record.currency, (record.currency,))):
        problems.append(f"currency {record.currency} is not named in the fact")
    # The billing period must be stated with the value itself, not merely appear in an ID or scope label.
    stated = json.dumps([fact.get("value"), fact.get("period")], ensure_ascii=False)
    if not _BILLING_WORDS[record.billing_period].search(stated):
        problems.append(f"billing period {record.billing_period} is not stated in the fact")
    if record.period_label is not None and not _label_supported(record.period_label, text, record.billing_period):
        problems.append(f"period label {record.period_label!r} is not supported by the fact")
    if record.source_year is not None:
        if not _years(record.source_year):
            problems.append(f"source year {record.source_year!r} names no year")
        elif not _label_supported(record.source_year, text, record.billing_period):
            problems.append(f"source year {record.source_year!r} is not supported by the fact")
    if record.fee_category is not None and record.fee_category.label not in text:
        problems.append(f"fee category {record.fee_category.label!r} is not labelled in the fact")
    # The institution's own campus may be abbreviated in its fact ("NU years 1-2"); a partner campus must be named.
    if record.campus is not None and not all(part in text or part == own_name for part in record.campus.split(" and ")):
        problems.append(f"campus {record.campus!r} is not named in the fact")
    if record.option_ids is not None:
        unknown = sorted(set(record.option_ids) - set(options))
        outside = sorted(set(record.option_ids) - _scope_options(fact, options, routes) - set(unknown))
        if unknown:
            problems.append(f"unknown option IDs {unknown}")
        if outside:
            problems.append(f"option IDs outside the fact scope without reviewed confirmation {outside}")
    _option_ids, levels = resolve_record_scope(record, fact, options)
    if record.basis != "living" and not record.reference_only and not levels:
        problems.append("price resolves to no study level")
    if record.terms_evidence is not None:
        evidence = facts.get(record.terms_evidence.fact_id)
        if evidence is None:
            problems.append(f"terms evidence {record.terms_evidence.fact_id} does not exist")
        else:
            if fact_content_sha256(evidence) != record.terms_evidence.fact_sha256:
                problems.append("terms evidence changed since review (hash mismatch)")
            problems += _status_problems(evidence, "terms evidence")
            evidence_scope = evidence.get("scope") or {}
            evidence_text = json.dumps([evidence.get("value"), evidence.get("period"), evidence_scope.get("cycle")], ensure_ascii=False)
            if not _BILLING_WORDS["term"].search(evidence_text):
                problems.append("terms evidence does not describe terms")
            if not _academic_years(record.period_label or "") & _academic_years(evidence_text):
                problems.append("terms evidence covers another year")
            evidence_levels = set((evidence.get("scope") or {}).get("levels") or [])
            if not set(levels) <= evidence_levels:
                problems.append(f"terms evidence does not cover levels {sorted(set(levels) - evidence_levels)}")
    return problems


def _variant_key(record: PriceRecord, fact: Mapping[str, Any], options: Mapping[str, Mapping[str, Any]]) -> tuple:
    option_ids, levels = resolve_record_scope(record, fact, options)
    scope = fact.get("scope") or {}
    if record.basis == "living":
        return ("living", record.currency, record.billing_period, record.period_label,
                tuple(scope.get("levels") or []), tuple(scope.get("option_ids") or []))
    return (record.basis, record.currency, record.billing_period, record.terms_per_year, record.period_label, record.source_year,
            record.fee_category.label if record.fee_category else None, record.campus, tuple(record.study_modes),
            tuple(record.study_years), record.reference_only, tuple(option_ids), tuple(levels), tuple(scope.get("route_ids") or []))


def validate_records(institution: Mapping[str, Any], records: list[PriceRecord]) -> None:
    """Check every record against its fact; raise one error listing every problem found."""
    institution_id = str((institution.get("institution") or {}).get("id") or "")
    own_name = str((institution.get("institution") or {}).get("official_name") or "")
    facts = {row["id"]: row for row in institution.get("facts") or [] if isinstance(row, dict) and isinstance(row.get("id"), str)}
    options = {row["id"]: row for row in institution.get("study_options") or [] if isinstance(row, dict) and isinstance(row.get("id"), str)}
    routes = {row["id"]: row for row in institution.get("application_routes") or [] if isinstance(row, dict) and isinstance(row.get("id"), str)}
    problems: list[str] = []
    seen_content: dict[str, str] = {}
    amounts_by_variant: dict[tuple, dict[tuple, list[str]]] = defaultdict(lambda: defaultdict(list))
    for record in records:
        fact = facts.get(record.fact_id)
        if fact is None:
            problems.append(f"{record.id}: fact {record.fact_id} does not exist")
            continue
        problems += [f"{record.id}: {problem}" for problem in _record_problems(record, fact, facts, options, routes, own_name)]
        content = json.dumps(record.model_dump(mode="json", exclude={"id"}), sort_keys=True)
        if content in seen_content:
            problems.append(f"{record.id}: repeats {seen_content[content]}")
        seen_content.setdefault(content, record.id)
        amounts_by_variant[_variant_key(record, fact, options)][(record.amount, record.amount_max)].append(record.id)
    for amounts in amounts_by_variant.values():
        if len(amounts) > 1:
            problems.append(f"contradicting prices for one variant: {sorted(ids for ids in amounts.values())}")
    if problems:
        raise StructuredRecordsError(institution_id, problems)


def _legacy_quote(quote: Mapping[str, Any]) -> dict[str, Any]:
    return {"basis": quote.get("basis"), "amount": quote.get("amount"), "currency": quote.get("currency"),
            "billing_period": quote.get("billing_period"), "period_label": quote.get("period_label"),
            "source_year": quote.get("source_year"), "fee_status": quote.get("fee_status") or "",
            "exclusions": list(quote.get("exclusions") or []), "study_modes": list(quote.get("study_modes") or []),
            "campus": quote.get("campus"), "study_years": list(quote.get("study_years") or []),
            "reference_only": bool(quote.get("reference_only")), "option_ids": quote.get("option_ids")}


def _record_as_legacy_quote(record: PriceRecord) -> dict[str, Any]:
    return {"basis": record.basis, "amount": record.amount, "currency": record.currency, "billing_period": record.billing_period,
            "period_label": record.period_label, "source_year": record.source_year,
            "fee_status": record.fee_category.label if record.fee_category else "", "exclusions": list(record.exclusions),
            "study_modes": list(record.study_modes), "campus": record.campus, "study_years": list(record.study_years),
            "reference_only": record.reference_only, "option_ids": None if record.option_ids is None else list(record.option_ids)}


def check_catalog_costs_projection(institution: Mapping[str, Any], records: list[PriceRecord]) -> None:
    """Temporary (until the page reads records): `attributes.catalog_costs` must say what the records say."""
    institution_id = str((institution.get("institution") or {}).get("id") or "")
    by_fact: dict[str, list[PriceRecord]] = defaultdict(list)
    for record in records:
        if record.basis != "living":
            by_fact[record.fact_id].append(record)
    problems = []
    for fact in institution.get("facts") or []:
        projection = ((fact.get("attributes") or {}) if isinstance(fact, dict) else {}).get("catalog_costs")
        if not isinstance(projection, dict):
            continue
        fact_records = by_fact.get(fact["id"], [])
        if "quotes" in projection:
            expected = [_legacy_quote(quote) for quote in projection["quotes"]]
        else:
            # Stanford's undergraduate budget projection: one tuition and one total for its academic year.
            common: dict[str, Any] = {"currency": projection.get("currency"), "billing_period": "academic_year",
                      "period_label": projection.get("academic_year"), "source_year": None, "fee_status": "",
                      "study_modes": [], "campus": None, "study_years": [], "reference_only": False, "option_ids": None}
            expected = [{"basis": "tuition", "amount": projection.get("tuition"), "exclusions": [], **common},
                        {"basis": "annual_total", "amount": projection.get("total_before_aid"),
                         "exclusions": list(projection.get("exclusions") or []), **common}]
        actual = [_record_as_legacy_quote(record) for record in fact_records]
        if actual != expected:
            problems.append(f"{fact['id']}: attributes.catalog_costs differs from its price records")
    if problems:
        raise StructuredRecordsError(institution_id, problems)
