"""Compact catalog index built from reviewed facts and strict records, and per-institution split storage.

The index carries catalog prices projected from the price records and, for each institution, the path and SHA-256 of
its records file. The records themselves are loaded only with the institution's full data.
"""

from __future__ import annotations

import hashlib
import json
from collections.abc import Mapping, Sequence
from pathlib import Path
from typing import Any

from app.schemas.admissions_structured import PriceRecord
from app.services import admissions_structured
from app.services.admissions_structured import Record


def content_sha256(raw: bytes) -> str:
    """Hash UTF-8 JSON bytes after normalizing CRLF so checkouts match across OSes."""
    return hashlib.sha256(raw.replace(b"\r\n", b"\n")).hexdigest()


def dump_records(value: object, depth: int = 4, level: int = 0) -> str:
    """Serialize JSON with one line per record and compact content inside each record."""
    if level >= depth or not isinstance(value, (dict, list)) or not value:
        return json.dumps(value, ensure_ascii=False, separators=(",", ":"))
    pad = " " * (level + 1)
    if isinstance(value, dict):
        rows = [
            f"{pad}{json.dumps(key, ensure_ascii=False)}:{dump_records(item, depth, level + 1)}"
            for key, item in value.items()
        ]
        return "{\n" + ",\n".join(rows) + "\n" + " " * level + "}"
    return "[\n" + ",\n".join(pad + dump_records(item, depth, level + 1) for item in value) + "\n" + " " * level + "]"


def _as_dict(value: object) -> dict[str, Any]:
    return value if isinstance(value, dict) else {}


def _uniq_non_empty(values: list[str]) -> list[str]:
    out: list[str] = []
    seen: set[str] = set()
    for raw in values:
        text = str(raw or "").strip()
        if text and text not in seen:
            seen.add(text)
            out.append(text)
    return out


def _options(institution: Mapping[str, Any]) -> dict[str, dict[str, Any]]:
    return {
        option["id"]: option
        for option in (institution.get("study_options") or [])
        if isinstance(option, dict) and isinstance(option.get("id"), str)
    }


def _facts(institution: Mapping[str, Any]) -> dict[str, dict[str, Any]]:
    return {row["id"]: row for row in (institution.get("facts") or []) if isinstance(row, dict) and isinstance(row.get("id"), str)}


def index_living_estimates(institution: Mapping[str, Any], records: Sequence[PriceRecord]) -> list[dict[str, Any]]:
    """Living estimates the source publishes for one academic year, from reviewed living records in file order.

    A monthly estimate is never multiplied into a year: it stays a monthly price record for the page to show.
    """
    facts = _facts(institution)
    estimates: list[dict[str, Any]] = []
    for record in records:
        if record.basis != "living" or record.billing_period != "academic_year":
            continue
        fact = facts[record.fact_id]
        scope = _as_dict(fact.get("scope"))
        estimates.append({
            "min": record.amount,
            "max": record.amount_max if record.amount_max is not None else record.amount,
            "currency": record.currency,
            "exclusions": list(record.exclusions),
            "levels": list(scope.get("levels") or []),
            "option_ids": list(scope.get("option_ids") or []),
            "fact_id": record.fact_id,
            "source_ids": list(fact.get("source_ids") or []),
            "reference": record.period_label or "",
        })
    return estimates


def index_cost_quotes(institution: Mapping[str, Any], records: Sequence[PriceRecord]) -> list[dict[str, Any]]:
    """Catalog price quotes from reviewed price records in file order; reference-only prices stay out."""
    facts = _facts(institution)
    options = _options(institution)
    quotes: list[dict[str, Any]] = []
    for record in records:
        if record.basis == "living" or record.reference_only:
            continue
        fact = facts[record.fact_id]
        option_ids, levels = admissions_structured.resolve_record_scope(record, fact, options)
        term = record.billing_period == "term"
        quotes.append({
            "basis": record.basis,
            "amount": record.amount * record.terms_per_year if term and record.terms_per_year else record.amount,
            "currency": record.currency,
            "period": record.period_label,
            "billing_period": "academic_year" if term else record.billing_period,
            "fee_status": record.fee_category.label if record.fee_category else "",
            "fee_code": record.fee_category.code if record.fee_category else None,
            # A per-term price keeps its published amount and term count beside our yearly calculation.
            **({"term_amount": record.amount, "terms_per_year": record.terms_per_year} if term else {}),
            "exclusions": list(record.exclusions),
            "study_modes": list(record.study_modes),
            "campus": record.campus,
            "source_year": record.source_year,
            "option_ids": option_ids,
            "route_ids": list(_as_dict(fact.get("scope")).get("route_ids") or []),
            "levels": levels,
            "fact_id": record.fact_id,
            "source_ids": list(fact.get("source_ids") or []),
        })
    return quotes


def build_institution_summary(
    institution: dict[str, Any],
    records: Sequence[Record],
    *,
    file_relpath: str,
    file_sha256: str,
) -> dict[str, Any]:
    """Build the lightweight index entry read for catalog browsing, pricing, and search.

    Prices come only from the institution's reviewed price records; every price and date record must agree with the
    fact it names. The entry names the records file by the SHA-256 of its canonical text.
    """
    admissions_structured.validate_records(institution, list(records))
    institution_id = str(_as_dict(institution.get("institution")).get("id") or "")
    structured_text = admissions_structured.serialize_structured_file(institution_id, records)
    prices = admissions_structured.price_records(records)
    inst_meta = _as_dict(institution.get("institution"))
    raw_options = [row for row in (institution.get("study_options") or []) if isinstance(row, dict)]
    raw_routes = [row for row in (institution.get("application_routes") or []) if isinstance(row, dict)]
    formats: list[str] = []
    compact_options: list[dict[str, Any]] = []
    levels_set: set[str] = set()
    for option in raw_options:
        option_levels = [str(level) for level in (option.get("levels") or []) if isinstance(level, str)]
        levels_set.update(option_levels)
        compact_options.append({
            "id": option.get("id", ""),
            "title": option.get("title", ""),
            "levels": option_levels,
            "awards": [str(award) for award in (option.get("awards") or []) if isinstance(award, str)],
        })
        attributes = _as_dict(option.get("attributes"))
        declared = attributes.get("format")
        if isinstance(declared, dict):
            declared = declared.get("mode")
        if isinstance(declared, str):
            formats.append(declared)
        elif isinstance(declared, list):
            formats.extend(value for value in declared if isinstance(value, str))
    cost_quotes = index_cost_quotes(institution, prices)
    living_estimates = index_living_estimates(institution, prices)
    referenced_sources = {
        source_id for quote in cost_quotes for source_id in quote["source_ids"]
    } | {
        source_id for estimate in living_estimates for source_id in estimate["source_ids"]
    }
    source_urls = {
        source["id"]: source.get("url", "")
        for source in (institution.get("sources") or [])
        if isinstance(source, dict) and isinstance(source.get("id"), str) and source["id"] in referenced_sources
    }
    return {
        "id": inst_meta.get("id", ""),
        "official_name": inst_meta.get("official_name", ""),
        "file": file_relpath,
        "sha256": file_sha256,
        "study_option_count": len(compact_options),
        "study_levels": sorted(levels_set),
        "formats": _uniq_non_empty(formats),
        "study_options": compact_options,
        "routes": [
            {"id": route.get("id", ""), "option_ids": list(route.get("option_ids") or [])}
            for route in raw_routes
            if route.get("option_ids")
        ],
        "cost_quotes": cost_quotes,
        "living_estimates": living_estimates,
        "structured_file": f"{admissions_structured.STRUCTURED_DIR_NAME}/{institution_id}.json",
        "structured_sha256": content_sha256(structured_text.encode("utf-8")),
        "source_urls": source_urls,
    }


def build_index_payload(
    entries: Sequence[tuple[str, bytes, dict[str, Any]]],
    structured_records: Mapping[str, Sequence[Record]],
    *,
    schema_version: str,
    runtime_active: bool,
) -> dict[str, Any]:
    """The one index builder used by preparation, the rebuild command, and the data audit.

    `entries` holds each institution file's relative path, exact bytes, and parsed record, in index order. Every
    institution needs its records list (possibly empty); a missing one is an error, never an index without prices.
    The records file of each institution must be stored in its canonical text, which the index hash names.
    """
    institutions = []
    for relpath, raw, institution in entries:
        institution_id = str(_as_dict(institution.get("institution")).get("id") or "")
        if institution_id not in structured_records:
            raise admissions_structured.StructuredRecordsError(institution_id, ["missing records file"])
        institutions.append(build_institution_summary(
            institution,
            structured_records[institution_id],
            file_relpath=relpath,
            file_sha256=content_sha256(raw),
        ))
    return {"schema_version": schema_version, "runtime_active": runtime_active, "institutions": institutions}


def serialize_index(payload: Mapping[str, Any]) -> str:
    return dump_records(payload, depth=3) + "\n"


def write_split_catalog(
    directory: Path,
    institutions: list[dict[str, Any]],
    *,
    structured_records: Mapping[str, Sequence[Record]],
    schema_version: str = "admissions-storage-1.0",
    runtime_active: bool = False,
    overwrite: bool = False,
) -> Path:
    """Write institutions/<id>.json, their price and date records under structured/, and the compact index.json manifest.

    Everything is built and checked in memory first, so a failing record leaves no partial output.
    """
    target_dir = Path(directory)
    files: dict[str, str] = {}
    entries: list[tuple[str, bytes, dict[str, Any]]] = []
    for institution in institutions:
        institution_id = str(institution["institution"]["id"])
        relpath = f"institutions/{institution_id}.json"
        serialized = dump_records(institution, depth=3) + "\n"
        files[relpath] = serialized
        entries.append((relpath, serialized.encode("utf-8"), institution))
        if institution_id in structured_records:
            files[f"{admissions_structured.STRUCTURED_DIR_NAME}/{institution_id}.json"] = (
                admissions_structured.serialize_structured_file(institution_id, structured_records[institution_id])
            )
    payload = build_index_payload(entries, structured_records, schema_version=schema_version, runtime_active=runtime_active)
    files["index.json"] = serialize_index(payload)
    mode = "w" if overwrite else "x"
    for relpath, serialized in files.items():
        file_path = target_dir / relpath
        file_path.parent.mkdir(parents=True, exist_ok=True)
        with file_path.open(mode, encoding="utf-8", newline="\n") as stream:
            stream.write(serialized)
    return target_dir / "index.json"
