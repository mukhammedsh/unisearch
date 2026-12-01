"""Check reviewed minimum records against the facts and exam/language registries they name."""

from __future__ import annotations

from collections.abc import Mapping
from typing import Any

from app.schemas.admissions_structured import (
    AcademicExamAlternative,
    AcademicRequirementCheck,
    CheckScope,
    CoveredMinimaCheck,
    CredentialAlternative,
    CredentialCheck,
    EnrollmentCheck,
    EnrollmentUnitsCheck,
    ExamAlternativesCheck,
    LanguageRequirementCheck,
    MinimumRecord,
    MinimumScope,
    ScopedGpaCheck,
    UnassessedMinimumCheck,
)
from app.services import exams as exams_service
from app.services import languages as languages_service
from app.services.admissions_structured import fact_content_sha256, scope_options

MINIMUM_REVIEW_STATES = frozenset({"verified", "verified_with_limits", "carried_forward", "conflicting"})
MINIMUM_PUBLICATION_STATES = frozenset({"published", "published_with_limits", "partially_published", "conflicting"})
COVERED_TARGET_KINDS = frozenset({"scoped_gpa", "enrollment_units", "language_requirement"})
KNOWN_CREDENTIALS: dict[str, frozenset[str]] = {
    "mit-usa-cambridge": frozenset({"mitx-dedp-micromasters", "sc0x-course-credential"}),
}


def _exam_component_ids(cfg: Mapping[str, Any]) -> set[str]:
    scheme = cfg.get("breakdown_scheme")
    if not isinstance(scheme, Mapping):
        return set()
    ids: set[str] = set()
    for group in ("fixed_components", "selectable_components"):
        for item in scheme.get(group) or ():
            if isinstance(item, Mapping):
                ident = item.get("exam") or item.get("id")
                if isinstance(ident, str) and ident:
                    ids.add(ident)
    return ids


def _language_component_ids(cfg: Mapping[str, Any]) -> set[str]:
    scheme = cfg.get("breakdown_scheme")
    if not isinstance(scheme, Mapping):
        return set()
    ids: set[str] = set()
    for item in scheme.get("fixed_components") or ():
        if isinstance(item, Mapping):
            ident = item.get("exam") or item.get("id")
            if isinstance(ident, str) and ident:
                ids.add(ident)
    return ids


def _status_problems(record: MinimumRecord, fact: Mapping[str, Any]) -> list[str]:
    status = fact.get("normalized_status") or {}
    review = status.get("review")
    publication = status.get("publication")
    covered_only = all(isinstance(check, CoveredMinimaCheck) for check in record.checks)
    problems: list[str] = []
    if covered_only:
        if review not in (MINIMUM_REVIEW_STATES | {"superseded"}):
            problems.append(f"fact {fact.get('id')} review status {review!r} cannot carry a covered minimum")
        if publication not in {"published", "published_with_limits", "partially_published"}:
            problems.append(f"fact {fact.get('id')} publication status {publication!r} cannot carry a covered minimum")
    else:
        if review not in MINIMUM_REVIEW_STATES:
            problems.append(f"fact {fact.get('id')} review status {review!r} cannot carry a minimum")
        if publication not in MINIMUM_PUBLICATION_STATES:
            problems.append(f"fact {fact.get('id')} publication status {publication!r} cannot carry a minimum")
    return problems


def _scope_problems(
    scope: MinimumScope | CheckScope,
    fact: Mapping[str, Any],
    options: Mapping[str, Mapping[str, Any]],
    routes: Mapping[str, Mapping[str, Any]],
    *,
    label: str,
) -> list[str]:
    problems: list[str] = []
    unknown_options = sorted(set(scope.option_ids) - set(options))
    if unknown_options:
        problems.append(f"{label} names unknown option_ids {unknown_options}")
    if scope.option_ids:
        covered = scope_options(fact, options, routes)
        outside = sorted(set(scope.option_ids) - covered - set(unknown_options))
        if outside:
            problems.append(f"{label} option_ids outside the fact scope {outside}")
    unknown_routes = sorted(set(scope.route_ids) - set(routes))
    if unknown_routes:
        problems.append(f"{label} names unknown route_ids {unknown_routes}")
    fact_routes = set((fact.get("scope") or {}).get("route_ids") or [])
    if fact_routes and scope.route_ids:
        outside_routes = sorted(set(scope.route_ids) - fact_routes - set(unknown_routes))
        if outside_routes:
            problems.append(f"{label} route_ids outside the fact scope {outside_routes}")
    return problems


def _academic_component_problems(
    exam_label: str,
    component_ids: set[str],
    allowed_components: set[str],
    exams_cfg: Mapping[str, Any],
) -> list[str]:
    problems: list[str] = []
    for comp_id in sorted(component_ids):
        if comp_id not in exams_cfg:
            problems.append(f"unknown component exam_id {comp_id!r} for {exam_label}")
        elif allowed_components and comp_id not in allowed_components:
            problems.append(f"component {comp_id!r} does not belong to {exam_label}")
    return problems


def minimum_record_problems(
    record: MinimumRecord,
    fact: Mapping[str, Any],
    facts: Mapping[str, Mapping[str, Any]],
    options: Mapping[str, Mapping[str, Any]],
    routes: Mapping[str, Mapping[str, Any]],
    minimum_by_fact: Mapping[str, MinimumRecord],
    own_institution_id: str,
) -> list[str]:
    """Every way a minimum record disagrees with its fact, scope, covered minima, or exam/language registries."""
    problems: list[str] = []
    if fact_content_sha256(fact) != record.fact_sha256:
        problems.append("fact content changed since review (hash mismatch)")
    problems += _status_problems(record, fact)
    problems += _scope_problems(record.scope, fact, options, routes, label="scope")

    exams_cfg = exams_service.load_exams_config()
    langs_idx = languages_service.get_languages_index()

    for check in record.checks:
        if check.scope is not None:
            problems += _scope_problems(check.scope, fact, options, routes, label=f"check {check.id} scope")
        if isinstance(check, UnassessedMinimumCheck):
            continue
        if isinstance(check, CoveredMinimaCheck):
            if check.covered_by_fact_id == record.fact_id:
                problems.append(f"check {check.id} cannot cover its own fact")
                continue
            target = minimum_by_fact.get(check.covered_by_fact_id)
            target_fact = facts.get(check.covered_by_fact_id)
            if target is None or target_fact is None:
                problems.append(f"check {check.id} references missing covered_by_fact_id {check.covered_by_fact_id!r}")
                continue
            if (target_fact.get("normalized_status") or {}).get("review") == "superseded":
                problems.append(f"check {check.id} references superseded fact {check.covered_by_fact_id!r}")
            valid_ids = {item.id for item in target.checks if item.kind in COVERED_TARGET_KINDS}
            missing_ids = sorted(set(check.covered_check_ids) - valid_ids)
            if missing_ids:
                problems.append(f"check {check.id} references unresolved covered_check_ids {missing_ids}")
            continue

        if isinstance(check, ExamAlternativesCheck):
            if check.no_numeric_cutoff:
                value = fact.get("value")
                if not isinstance(value, Mapping) or "cutoff" not in value or value["cutoff"] is not None:
                    problems.append(f"check {check.id} no_numeric_cutoff requires fact value.cutoff to be null")
            for presence_alt in check.alternatives:
                if isinstance(presence_alt, CredentialAlternative):
                    if presence_alt.university_id != own_institution_id:
                        problems.append(f"check {check.id} credential names another university {presence_alt.university_id!r}")
                    elif presence_alt.credential_id not in KNOWN_CREDENTIALS.get(presence_alt.university_id, ()):
                        problems.append(f"check {check.id} names unknown credential_id {presence_alt.credential_id!r}")
                else:
                    if presence_alt.exam_id not in exams_cfg:
                        problems.append(f"check {check.id} names unknown exam_id {presence_alt.exam_id!r}")
                    else:
                        allowed = _exam_component_ids(exams_cfg[presence_alt.exam_id])
                        problems += _academic_component_problems(presence_alt.exam_id, set(presence_alt.modules), allowed, exams_cfg)
            continue

        if isinstance(check, LanguageRequirementCheck):
            if check.language not in langs_idx["codes"] or check.language not in langs_idx["exams_by_lang"]:
                problems.append(f"check {check.id} names unknown language {check.language!r}")
                continue
            lang_exams = {row["id"]: row for row in langs_idx["exams_by_lang"][check.language] if isinstance(row, Mapping)}
            for lang_alt in check.alternatives:
                if lang_alt.exam_id not in lang_exams:
                    problems.append(f"check {check.id} names unknown language exam_id {lang_alt.exam_id!r} for {check.language!r}")
                    continue
                allowed = _language_component_ids(lang_exams[lang_alt.exam_id])
                comp_ids = set(lang_alt.component_minimums)
                for rule in ([lang_alt.components_at_least] if lang_alt.components_at_least else []) + lang_alt.additional_component_counts:
                    comp_ids.update(rule.exam_ids)
                for comp_id in sorted(comp_ids):
                    if comp_id not in allowed:
                        problems.append(f"check {check.id} component {comp_id!r} is not supported by {lang_alt.exam_id!r}")
            continue

        if isinstance(check, AcademicRequirementCheck):
            for acad_alt in check.alternatives:
                if isinstance(acad_alt, AcademicExamAlternative):
                    resolved_key = exams_service.resolve_exam_key(acad_alt.exam_id)
                    if resolved_key not in exams_cfg:
                        problems.append(f"check {check.id} names unknown exam_id {acad_alt.exam_id!r}")
                        continue
                    allowed = _exam_component_ids(exams_cfg[resolved_key])
                    comp_ids = set(acad_alt.component_minimums)
                    for rule in ([acad_alt.components_at_least] if acad_alt.components_at_least else []) + acad_alt.additional_component_counts:
                        comp_ids.update(rule.exam_ids)
                    problems += _academic_component_problems(acad_alt.exam_id, comp_ids, allowed, exams_cfg)
            continue

        if isinstance(check, (ScopedGpaCheck, EnrollmentCheck, EnrollmentUnitsCheck, CredentialCheck)):
            if check.university_id != own_institution_id:
                problems.append(f"check {check.id} names another university {check.university_id!r}")
            if isinstance(check, CredentialCheck) and check.credential_id not in KNOWN_CREDENTIALS.get(own_institution_id, ()):
                problems.append(f"check {check.id} names unknown credential_id {check.credential_id!r}")

    return problems
