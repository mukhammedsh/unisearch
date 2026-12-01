"""Load and check reviewed price, date, and minimum records against the facts they name.

Offline preparation, the index rebuild command, and the data audit parse and check the records with the strict models.
Request handling reads a records file only together with its institution, checks it against the SHA-256 in
`index.json`, and keeps its plain JSON rows (`read_runtime_records`); it never runs the models.
"""

from __future__ import annotations

import hashlib
import json
import re
from collections import defaultdict
from collections.abc import Iterable, Mapping
from pathlib import Path
from typing import Any

from app.schemas.admissions_structured import (
    STRUCTURED_SCHEMA_VERSION,
    DateRecord,
    MinimumRecord,
    PriceRecord,
    RequirementRecord,
    StructuredFile,
)
from pydantic import ValidationError

STRUCTURED_DIR_NAME = "structured"
STRUCTURED_REVIEW_STATES = frozenset({"verified", "verified_with_limits", "carried_forward"})
# Limited or partial publication is usable only for values captured by explicit structured records.
STRUCTURED_PUBLICATION_STATES = frozenset({"published", "published_with_limits", "partially_published"})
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
# Fields derived after review: excluded so a remapped status or resolved applicability keeps reviewed hashes.
_DERIVED_FACT_KEYS = ("applicability", "normalized_status")


Record = PriceRecord | DateRecord | MinimumRecord | RequirementRecord


class StructuredRecordsError(ValueError):
    """Reviewed price or date records are missing, malformed, or disagree with the facts they name."""

    def __init__(self, institution_id: str, problems: list[str]):
        self.problems = problems
        shown = "; ".join(problems[:20]) + (f"; ... {len(problems) - 20} more" if len(problems) > 20 else "")
        super().__init__(f"{institution_id}: {shown}")


def reviewed_fact_content(fact: Mapping[str, Any]) -> dict[str, Any]:
    """The reviewed source content of a fact, without its derived status and applicability."""
    return {key: value for key, value in fact.items() if key not in _DERIVED_FACT_KEYS}


def fact_content_sha256(fact: Mapping[str, Any]) -> str:
    """Hash shared by price records and reviewed assessment mappings."""
    encoded = json.dumps(reviewed_fact_content(fact), ensure_ascii=False, sort_keys=True, separators=(",", ":"))
    return hashlib.sha256(encoded.encode("utf-8")).hexdigest()


def structured_path(directory: Path, institution_id: str) -> Path:
    return Path(directory) / f"{institution_id}.json"


def price_records(records: Iterable[Record]) -> list[PriceRecord]:
    return [record for record in records if isinstance(record, PriceRecord)]


def parse_structured_file(raw: bytes, institution_id: str) -> list[Record]:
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


def load_structured_records(directory: Path, institution_ids: Iterable[str]) -> dict[str, list[Record]]:
    """Read one records file per institution; a missing file is an error, an empty record list is not."""
    records: dict[str, list[Record]] = {}
    for institution_id in institution_ids:
        path = structured_path(directory, institution_id)
        try:
            raw = path.read_bytes()
        except FileNotFoundError as error:
            raise StructuredRecordsError(institution_id, [f"missing records file {path.name}"]) from error
        records[institution_id] = parse_structured_file(raw, institution_id)
    return records


def serialize_structured_file(institution_id: str, records: Iterable[Record]) -> str:
    """The one canonical text of a records file; the index stores the SHA-256 of exactly this text."""
    from app.services.admissions_index import dump_records

    payload = StructuredFile(schema_version=STRUCTURED_SCHEMA_VERSION, institution_id=institution_id, records=list(records))
    rows = [record.model_dump(mode="json", exclude_defaults=True) for record in payload.records]
    body = {"schema_version": payload.schema_version, "institution_id": institution_id, "records": rows}
    return dump_records(body, depth=2) + "\n"


class RuntimeRecordsError(ValueError):
    """A records file read for a request is missing, changed since the index was built, or not a records file."""


def read_runtime_records(path: Path, expected_sha256: str, institution_id: str) -> list[dict[str, Any]]:
    """The plain rows of a records file, after checking its SHA-256 against the index; the strict models are not run.

    Preparation, the rebuild command and the audit already checked every row with the models; a request only needs to
    know that the file is the one the index was built from.
    """
    from app.services.admissions_index import content_sha256

    try:
        raw = path.read_bytes()
    except OSError as error:
        raise RuntimeRecordsError(f"{institution_id}: records file is unavailable") from error
    if content_sha256(raw) != expected_sha256:
        raise RuntimeRecordsError(f"{institution_id}: records file checksum mismatch")
    try:
        payload = json.loads(raw.decode("utf-8"))
    except (UnicodeError, json.JSONDecodeError) as error:
        raise RuntimeRecordsError(f"{institution_id}: records file is not JSON") from error
    rows = payload.get("records") if isinstance(payload, dict) else None
    if (not isinstance(payload, dict) or payload.get("schema_version") != STRUCTURED_SCHEMA_VERSION
            or payload.get("institution_id") != institution_id or not isinstance(rows, list)
            or not all(isinstance(row, dict) and row.get("kind") in ("price", "date", "minimum", "requirement") and isinstance(row.get("fact_id"), str) for row in rows)):
        raise RuntimeRecordsError(f"{institution_id}: records file has an unsupported structure")
    return rows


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


def scope_options(fact: Mapping[str, Any], options: Mapping[str, Mapping[str, Any]], routes: Mapping[str, Mapping[str, Any]]) -> set[str]:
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
    if status.get("review") not in STRUCTURED_REVIEW_STATES:
        problems.append(f"{role} {fact.get('id')} review status {status.get('review')!r} cannot carry a price")
    if status.get("publication") not in STRUCTURED_PUBLICATION_STATES:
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
    # Only the published value counts: an ID, source, provenance, hash or scope number is not a price.
    numbers = _numbers(fact.get("value"))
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
        outside = sorted(set(record.option_ids) - scope_options(fact, options, routes) - set(unknown))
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
        return (
            "living", record.currency, record.billing_period, None, record.period_label, None,
            None, None, (), (), False,
            tuple(scope.get("option_ids") or []), tuple(scope.get("levels") or []), (),
        )
    return (
        record.basis, record.currency, record.billing_period, record.terms_per_year, record.period_label, record.source_year,
        record.fee_category.label if record.fee_category else None, record.campus, tuple(record.study_modes),
        tuple(record.study_years), record.reference_only, tuple(option_ids), tuple(levels), tuple(scope.get("route_ids") or []),
    )


def _general_price_overlaps(records: list[PriceRecord], facts: Mapping[str, Mapping[str, Any]], options: Mapping[str, Mapping[str, Any]],
                            routes: Mapping[str, Mapping[str, Any]]) -> list[str]:
    """Options that have their own tuition record and still receive a general price.

    A general price comes from a fact scoped only by institution, level or applicant category (no options, listed
    options or routes); every other price is a program's own. A program with its own tuition takes neither the general
    tuition nor the general budget, which would quote the standard rate in its place.
    """
    general: dict[str, set[str]] = defaultdict(set)
    own: dict[str, set[str]] = defaultdict(set)
    for record in records:
        fact = facts.get(record.fact_id)
        if fact is None or record.basis == "living" or record.reference_only:
            continue
        scope = fact.get("scope") or {}
        attributes = fact.get("attributes") or {}
        covered = set(record.option_ids) if record.option_ids is not None else scope_options(fact, options, routes)
        is_general = not (scope.get("option_ids") or attributes.get("listed_option_ids") or scope.get("route_ids"))
        if is_general:
            for option_id in covered:
                general[option_id].add(record.id)
        elif record.basis == "tuition":
            for option_id in covered:
                own[option_id].add(record.id)
    return [f"{option_id}: its own tuition {sorted(own[option_id])} is shadowed by the general price {sorted(general[option_id])}"
            for option_id in sorted(set(general) & set(own))]


def validate_records(institution: Mapping[str, Any], records: list[Record]) -> None:
    """Check every price, date, minimum, and requirement record against its fact; raise one error listing every problem found."""
    from app.services.admissions_structured_dates import date_record_problems
    from app.services.admissions_structured_minimums import minimum_record_problems
    from app.services.admissions_structured_requirements import requirement_record_problems

    institution_id = str((institution.get("institution") or {}).get("id") or "")
    own_name = str((institution.get("institution") or {}).get("official_name") or "")
    facts = {row["id"]: row for row in institution.get("facts") or [] if isinstance(row, dict) and isinstance(row.get("id"), str)}
    options = {row["id"]: row for row in institution.get("study_options") or [] if isinstance(row, dict) and isinstance(row.get("id"), str)}
    routes = {row["id"]: row for row in institution.get("application_routes") or [] if isinstance(row, dict) and isinstance(row.get("id"), str)}
    minimum_by_fact: dict[str, MinimumRecord] = {}
    requirement_facts: set[str] = set()
    problems: list[str] = []
    kind_order = {"price": 0, "date": 1, "minimum": 2, "requirement": 3}
    last_order = -1
    for record in records:
        order = kind_order[record.kind]
        if order < last_order:
            problems.append(f"{record.id}: records must appear in order: price, date, minimum, requirement")
            break
        last_order = order
    for record in records:
        if isinstance(record, MinimumRecord):
            if record.fact_id in minimum_by_fact:
                problems.append(f"{record.id}: duplicates minimum record for fact {record.fact_id}")
            else:
                minimum_by_fact[record.fact_id] = record
        elif isinstance(record, RequirementRecord):
            if record.fact_id in requirement_facts:
                problems.append(f"{record.id}: duplicates requirement record for fact {record.fact_id}")
            else:
                requirement_facts.add(record.fact_id)
    seen_content: dict[str, str] = {}
    amounts_by_variant: dict[tuple, dict[tuple, list[str]]] = defaultdict(lambda: defaultdict(list))
    for record in records:
        fact = facts.get(record.fact_id)
        if fact is None:
            problems.append(f"{record.id}: fact {record.fact_id} does not exist")
            continue
        content = json.dumps(record.model_dump(mode="json", exclude={"id"}), sort_keys=True)
        if content in seen_content:
            problems.append(f"{record.id}: repeats {seen_content[content]}")
        seen_content.setdefault(content, record.id)
        if isinstance(record, DateRecord):
            problems += [f"{record.id}: {problem}" for problem in date_record_problems(record, fact, facts, options, routes)]
            continue
        if isinstance(record, MinimumRecord):
            problems += [
                f"{record.id}: {problem}"
                for problem in minimum_record_problems(record, fact, facts, options, routes, minimum_by_fact, institution_id)
            ]
            continue
        if isinstance(record, RequirementRecord):
            problems += [f"{record.id}: {problem}" for problem in requirement_record_problems(record, fact)]
            continue
        problems += [f"{record.id}: {problem}" for problem in _record_problems(record, fact, facts, options, routes, own_name)]
        amounts_by_variant[_variant_key(record, fact, options)][(record.amount, record.amount_max)].append(record.id)
    for amounts in amounts_by_variant.values():
        if len(amounts) > 1:
            problems.append(f"contradicting prices for one variant: {sorted(ids for ids in amounts.values())}")
    problems += _general_price_overlaps(price_records(records), facts, options, routes)
    if problems:
        raise StructuredRecordsError(institution_id, problems)
