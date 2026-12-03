"""Filter earlier-format data before it reaches applicant-facing calculations."""

from collections.abc import MutableMapping
from datetime import date
from urllib.parse import urlsplit


def _has_source(value: object) -> bool:
    if not isinstance(value, str):
        return False
    try:
        source = urlsplit(value)
    except ValueError:
        return False
    return source.scheme == "https" and bool(source.hostname and source.path.strip("/"))


def _has_checked_date(value: object) -> bool:
    if not isinstance(value, str):
        return False
    try:
        date.fromisoformat(value)
    except ValueError:
        return False
    return True


def retain_supported_acceptance(academics: MutableMapping[str, object]) -> bool:
    meta = academics.get("acceptance_rate_percent_meta")
    supported = (
        isinstance(meta, dict)
        and meta.get("status") in ("official", "official_derived", "official_external")
        and _has_checked_date(meta.get("verified_at"))
        and _has_source(meta.get("source_url"))
    )
    if not supported:
        academics.pop("acceptance_rate_percent", None)
        academics.pop("acceptance_rate_percent_meta", None)
    return supported


def retain_scoped_finance(finance: MutableMapping[str, object]) -> None:
    has_scope = all(finance.get(key) for key in ("currency", "academic_year", "scope"))
    sourced = _has_source(finance.get("source_url"))
    if not (has_scope and sourced and _has_checked_date(finance.get("verified_at"))):
        for key in (
            "total_cost_year_usd", "total_cost_year_min", "total_cost_year_max",
            "total_cost_year_usd_by_mode", "costs_breakdown_year_usd", "costs_breakdown_year_usd_by_mode",
        ):
            finance.pop(key, None)


def retain_dated_tuition(row: MutableMapping[str, object]) -> None:
    if not (
        (row.get("tuition_academic_year") or row.get("tuition_cycle"))
        and _has_source(row.get("tuition_source_url"))
    ):
        for key in ("tuition_year_usd", "home_annual_fee_gbp", "overseas_annual_fee_gbp"):
            row.pop(key, None)


def retain_scoped_requirements(
    row: MutableMapping[str, object], *, cycle: object = None, verified_at: object = None,
) -> bool:
    if (
        row.get("requirements_review_status") != "not_reviewed"
        and _has_source(row.get("requirements_source_url"))
        and (row.get("application_cycle") or row.get("cycle") or cycle)
        and _has_checked_date(row.get("verified_at") or verified_at)
    ):
        return True
    removed = False
    for key in ("requirements", "language_requirements", "required_exam_alternatives"):
        removed = bool(row.pop(key, None)) or removed
    return not removed and row.get("requirements_review_status") != "not_reviewed"
