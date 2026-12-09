"""Normalize earlier-format admissions data and retain supported evidence."""

import copy
from collections.abc import MutableMapping
from datetime import date
from typing import Any
from urllib.parse import urlsplit

from app.services import preference_factors
from app.services.university_localization import uniq_non_empty
from app.services.university_tracks import (
    _derive_track_applicable_majors,
    _derive_track_score_profile,
    _filter_academics_for_product_scope,
    _iter_programs,
    _should_keep_track_for_product_scope,
)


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


def _filter_legacy_choice_evidence(choice: dict[str, Any]) -> None:
    retain_dated_tuition(choice)
    if isinstance(choice.get("finance_override"), dict):
        retain_scoped_finance(choice["finance_override"])
    for funding in choice.get("funding_options") or []:
        if isinstance(funding, dict):
            retain_scoped_requirements(funding)
            if isinstance(funding.get("finance_override"), dict):
                retain_scoped_finance(funding["finance_override"])


def normalize_legacy_public_fields(u: dict[str, Any]) -> None:
    """Normalize legacy academics and retain only supported admissions facts."""
    academics = u.get("academics")
    if not isinstance(academics, dict):
        academics = {}
        u["academics"] = academics

    programs = _iter_programs(u)

    majors = academics.get("majors")
    if not isinstance(majors, list) or len(majors) == 0:
        academics["majors"] = uniq_non_empty([p.get("name") for p in programs])

    study_levels = academics.get("study_levels")
    if not isinstance(study_levels, list) or len(study_levels) == 0:
        levels: list[Any] = []
        for p in programs:
            lv = p.get("study_levels")
            if isinstance(lv, list):
                levels.extend(lv)
            elif lv is not None:
                levels.append(lv)
        academics["study_levels"] = uniq_non_empty(levels)

    existing_formats = academics.get("formats")
    if not isinstance(existing_formats, list) or len(existing_formats) == 0:
        fmts: list[Any] = []
        for p in programs:
            mode = p.get("study_mode")
            if isinstance(mode, list):
                fmts.extend(mode)
            elif mode is not None:
                fmts.append(mode)
        academics["formats"] = uniq_non_empty(fmts)

    acceptance_supported = retain_supported_acceptance(academics)
    for program in programs:
        program.pop("acceptance_rate_percent", None)
        retain_dated_tuition(program)
    if not acceptance_supported:
        provenance = u.get("fact_provenance")
        if isinstance(provenance, dict) and isinstance(provenance.get("facts"), dict):
            provenance["facts"].pop("acceptance_rate_percent", None)
    finance = u.get("finance")
    if isinstance(finance, dict):
        retain_scoped_finance(finance)
    factors = u.get("factors")
    if isinstance(factors, dict):
        if not acceptance_supported:
            factors["social_vs_hardcore"] = None
        # Recompute from the filtered record instead of using the old price.
        factors["budget_vs_prestige"] = preference_factors.cost_vs_prestige(u)

    categories = u.get("admission_categories")
    if isinstance(categories, list):
        kept_categories: list[dict[str, Any]] = []
        for raw_category in categories:
            if not isinstance(raw_category, dict):
                continue

            category = copy.deepcopy(raw_category)
            category_supported = retain_scoped_requirements(category)
            _filter_legacy_choice_evidence(category)
            derived_majors = _derive_track_applicable_majors(u, category)
            has_explicit_program_mapping = any(
                isinstance(category.get(key), (list, str))
                for key in ("program_ids", "program_names")
            )
            if derived_majors or has_explicit_program_mapping or isinstance(category.get("applicable_majors"), list):
                category["applicable_majors"] = derived_majors

            raw_profiles = category.get("requirement_profiles")
            profiles = [row for row in raw_profiles if isinstance(row, dict)] if isinstance(raw_profiles, list) else []
            normalized_profiles: list[dict[str, Any]] = []
            for raw_profile in profiles:
                profile = copy.deepcopy(raw_profile)
                profile_supported = retain_scoped_requirements(
                    profile, cycle=category.get("cycle"), verified_at=category.get("verified_at"),
                )
                if not category_supported or not profile_supported:
                    profile["requirements_review_status"] = "not_reviewed"
                _filter_legacy_choice_evidence(profile)
                context = copy.deepcopy(category)
                context.update(profile)
                profile_majors = profile.get("applicable_majors") or category.get("applicable_majors")
                if profile_majors:
                    profile["applicable_majors"] = copy.deepcopy(profile_majors)
                    context["applicable_majors"] = copy.deepcopy(profile_majors)
                score_profile = _derive_track_score_profile(u, context)
                if score_profile:
                    profile["score_profile"] = score_profile
                if _should_keep_track_for_product_scope(u, profile):
                    normalized_profiles.append(profile)
            category["requirement_profiles"] = normalized_profiles

            if _should_keep_track_for_product_scope(u, category) and normalized_profiles:
                kept_categories.append(category)
        u["admission_categories"] = kept_categories

    _filter_academics_for_product_scope(academics)
