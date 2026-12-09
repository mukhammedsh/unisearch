"""Read the active, reviewed admissions snapshot: study options, context resolution, and HTTP projections."""

import copy
import functools
import re
from collections.abc import Mapping
from typing import Any

from app.services import admissions_costs, admissions_store
from app.services import search as search_service
from app.services.admissions_store import (
    ENTRY_VALUES,
    LEVELS,
    PUBLICATION_STATES,
    REVIEW_STATES,
    AdmissionsCatalogError,
    InstitutionNotFoundError,
    _route_metadata,
    default_store,
)
from app.services.entry_cycle import catalog_cycle as _cycle
from app.services.entry_cycle import cycle_axis as _cycle_axis
from app.services.study_levels import catalog_level
from app.services.university_tracks import _canonical_major, _major_tags_from_text, _normalize_major_text

CATALOG_PATH = admissions_store.DEFAULT_CATALOG_PATH
MAX_LOADED_INSTITUTIONS = admissions_store.MAX_LOADED_INSTITUTIONS
default_store.bind_resolvers(
    catalog_path=lambda: CATALOG_PATH,
    max_loaded=lambda: MAX_LOADED_INSTITUTIONS,
)

__all__ = [
    "ASSESSMENT_DUPLICATE_KEYS",
    "CATALOG_PATH",
    "DOMAINS",
    "DOMAIN_TOKENS",
    "ENTRY_VALUES",
    "LEVELS",
    "MAX_LOADED_INSTITUTIONS",
    "PUBLICATION_STATES",
    "PUBLIC_RECORD_ATTRIBUTES",
    "RECORD_INTERNAL_KEYS",
    "RESPONSE_SHAPE",
    "REVIEW_STATES",
    "AdmissionsCatalogError",
    "InstitutionNotFoundError",
    "catalog_costs",
    "clear_cache",
    "context_date_records",
    "context_price_records",
    "context_requirement_records",
    "default_shared_route",
    "get_institution",
    "get_institution_summary",
    "get_minimum_records",
    "get_public_contract",
    "get_revision",
    "get_structured_records",
    "get_structured_revision",
    "institution_ids",
    "legacy_public_contract",
    "list_study_options",
    "loaded_institution_ids",
    "matching_study_options",
    "option_summary",
    "public_context",
    "public_study_options",
    "resolve_context",
    "resolve_unselected_context",
    "route_levels",
    "route_summary",
    "selected_costs",
    "single_published_entry_cycle",
    "validate_all_institutions",
]

DOMAINS = {
    "program_details": ("reference",), "admission_requirement": ("requirements",),
    "admission_requirement_and_cost": ("requirements", "costs"), "preparatory_program_status": ("study", "application"),
    "program_specific_entry_profile": ("requirements",), "internal_progression": ("requirements", "degree_completion"),
    "admission_category_policy": ("requirements",), "financial_support_eligibility": ("requirements", "funding"),
    "institution": ("institution",), "study_content": ("study",), "curriculum_structure": ("study",),
    "study_structure": ("study",), "study_learning_outcomes": ("study",),
    "degree_completion": ("degree_completion",), "degree_completion_policy": ("degree_completion",),
    "degree_completion_grading": ("degree_completion",), "degree_completion_gpa": ("degree_completion",),
    "degree_external_credit_policy": ("degree_completion",),
    "eligibility": ("requirements",), "subject_preparation": ("requirements",),
    "academic_tests": ("requirements",), "language_tests": ("requirements",),
    "course_specific_academic_requirements_and_selection": ("requirements",),
    "course_specific_qualification_alternatives": ("requirements",),
    "documents": ("application",), "portfolio_interview": ("application",),
    "application_process": ("application",), "application_directory": ("application",),
    "application_windows": ("deadlines",), "application_deadline": ("deadlines",), "deadlines": ("deadlines",),
    "costs": ("costs",), "tuition": ("costs",), "application_fee": ("costs",),
    "funding": ("funding",), "offer_enrollment": ("offer_enrollment",), "career": ("career",),
    "study_option_curriculum_and_course_page_costs": ("study", "costs"),
    "study_structure_and_degree_completion": ("study", "degree_completion"),
    "course_specific_application_dates_documents_and_conditions": ("deadlines", "application", "requirements"),
    "course_specific_admission_dates_fees_funding_awards": ("deadlines", "costs", "funding"),
    "cost_and_funding": ("costs", "funding"), "study_structure_and_funding": ("study", "funding"),
    "housing": ("student_support",), "student_support": ("student_support",),
    "institutional_student_support": ("student_support",), "institution_location": ("institution",),
    "career_guidance": ("career",), "study_option_and_published_minimum": ("study", "requirements"),
    "admitted_profile": ("reference",),
}
# Topic labels index evidence for presentation; they never establish a minimum or applicability.
DOMAIN_TOKENS = {
    "requirements": {"academic", "eligibility", "prerequisite", "prerequisites", "qualification", "qualifications",
                     "credential", "credentials", "english", "test", "tests", "gre", "requirements", "minima"},
    "deadlines": {"deadline", "deadlines", "window", "windows", "dates", "timeline", "timing"},
    "costs": {"cost", "costs", "tuition", "fee", "fees", "billing", "payment", "charges"},
    "funding": {"funding", "scholarship", "scholarships", "aid", "stipend", "fellowship", "fellowships"},
    "application": {"application", "admission", "admissions", "documents", "materials", "interview", "selection", "recruitment"},
    "study": {"study", "curriculum", "structure", "duration", "format", "tracks", "learning", "content"},
    "degree_completion": {"completion", "grading", "graduation", "declaration"},
    "offer_enrollment": {"offer", "enrollment", "decision", "decisions", "deferral", "verification"},
}


def _topic_domains(topic):
    if topic in DOMAINS:
        return DOMAINS[topic]
    tokens = set(re.split(r"[_\s-]+", str(topic).casefold()))
    domains = [domain for domain, words in DOMAIN_TOKENS.items() if tokens.intersection(words)]
    # Degree completion and major declaration are not admissions prerequisites.
    if "completion" in tokens or "declaration" in tokens or topic in {"degree_external_credit_policy", "degree_completion_gpa"}:
        domains = [domain for domain in domains if domain != "requirements"]
    if topic in {"language_exemptions", "language_preparation", "language_prerequisite", "language_tests"}:
        domains.append("requirements")
    return tuple(dict.fromkeys(domains)) or ("other",)


def clear_cache() -> None:
    default_store.clear_cache()


def loaded_institution_ids() -> list[str]:
    """Return institution IDs currently held in the bounded full-record LRU cache."""
    return default_store.loaded_institution_ids()


def validate_all_institutions() -> dict[str, dict[str, Any]]:
    return default_store.validate_all_institutions()


def institution_ids() -> frozenset[str]:
    """Return membership from the active index without loading full institution records."""
    return default_store.institution_ids()


def get_revision() -> str:
    return default_store.get_revision()


def get_structured_revision() -> str:
    return default_store.get_structured_revision()


def get_minimum_records(institution_id: str) -> dict[str, dict[str, Any]]:
    """Return cached minimum records indexed by fact_id for one reviewed institution."""
    return default_store.get_minimum_records(institution_id)


def get_structured_records(institution_id: str) -> list[dict[str, Any]]:
    """Return cached structured records for one reviewed institution. Treat them as read-only."""
    return default_store.get_structured_records(institution_id)


def get_institution_summary(institution_id: str) -> dict[str, Any] | None:
    """Return the lightweight index entry for an accepted institution without loading its full file."""
    return default_store.get_institution_summary(institution_id)


def get_institution(institution_id: str) -> dict[str, Any] | None:
    return default_store.get_institution(institution_id)


@functools.lru_cache(maxsize=2048)
def _title_major_tags(title):
    # Tag matching normalises every phrase of the subject taxonomy; option titles are static, so do it once each.
    return _major_tags_from_text(title)


def _filter_study_options(options, major=None, study_level=None):
    level = catalog_level(study_level)
    subject = _canonical_major(major) if major else None
    return [
        option for option in options
        if (not level or level == "any" or level in option["levels"])
        and (
            not major
            or (
                subject in _title_major_tags(option["title"])
                if subject
                else _normalize_major_text(major) == _normalize_major_text(option["title"])
            )
        )
    ]


def matching_study_options(institution_id, major=None, study_level=None):
    """Use the catalog subject taxonomy without choosing an application target."""
    summary = get_institution_summary(institution_id)
    if summary is None:
        return []
    return _filter_study_options(summary["study_options"], major=major, study_level=study_level)


def catalog_costs(
    institution_id: str,
    study_level: str | None = None,
    study_mode: str = "any",
    profile: dict[str, Any] | None = None,
    *,
    major: str | None = None,
    fee_status_context: str | None = None,
    intended_entry_cycle: str | None = None,
    study_option_id: str | None = None,
    application_route_id: str | None = None,
) -> dict[str, Any]:
    """Return published reference prices without claiming personal affordability."""
    return admissions_costs.catalog_costs(
        institution_id,
        study_level,
        study_mode,
        profile,
        major=major,
        fee_status_context=fee_status_context,
        intended_entry_cycle=intended_entry_cycle,
        study_option_id=study_option_id,
        application_route_id=application_route_id,
        summary_getter=get_institution_summary,
        option_filter=_filter_study_options,
    )


def selected_costs(institution_id: str, context: Mapping[str, Any]) -> dict[str, Any]:
    """Published reference costs for one resolved selection, with a USD range when the quote is annual."""
    return admissions_costs.selected_costs(
        institution_id,
        context,
        summary_getter=get_institution_summary,
        option_filter=_filter_study_options,
    )


# Record fields the pages never read: the review hashes and the reference to the evidence for a term count.
_PAGE_EXCLUDED_FIELDS = {
    "price": frozenset({"kind", "fact_sha256", "terms_evidence"}),
    "date": frozenset({"kind", "fact_sha256"}),
    "requirement": frozenset({"kind", "fact_sha256"}),
}


def _context_records(institution_id, resolved, kind):
    """Reviewed records of one kind for the facts in one resolved context, copied from the institution's cache entry.

    A record with its own option list applies only when the selected option is on it; a record that excludes options
    does not apply to them. The cached rows are never changed.
    """
    _revision, _institution, entities = default_store.load_institution(institution_id)
    fact_ids = {row["id"] for row in resolved.get("facts") or []}
    option_id = (resolved.get("selected_option") or {}).get("id")
    excluded = _PAGE_EXCLUDED_FIELDS[kind]
    records = []
    for record in entities["structured_records"]:
        if record["kind"] != kind or record["fact_id"] not in fact_ids:
            continue
        if ("option_ids" in record and option_id not in record["option_ids"]) or option_id in record.get("exclude_option_ids", ()):
            continue
        row = {key: copy.deepcopy(value) for key, value in record.items() if key not in excluded}
        if isinstance(row.get("time_source"), dict):
            row["time_source"] = {"fact_id": row["time_source"]["fact_id"]}
        records.append(row)
    return records


def context_price_records(institution_id, resolved):
    """Reviewed price records of the facts in one resolved context, for the page to show."""
    return _context_records(institution_id, resolved, "price")


def context_date_records(institution_id, resolved):
    """Reviewed date records of the facts in one resolved context, for the page's dates, calendar and countdown."""
    return _context_records(institution_id, resolved, "date")


def context_requirement_records(institution_id, resolved):
    """Reviewed non-assessed requirement and language guidance records of the facts in one resolved context."""
    return _context_records(institution_id, resolved, "requirement")


def legacy_public_contract() -> dict[str, Any]:
    return {"availability": "legacy_unreviewed", "schema_version": "admissions-storage-1.0", "revision": None,
            "study_option_count": None, "study_levels": []}


def get_public_contract(institution_id: str) -> dict[str, Any]:
    revision, summary = default_store.get_institution_summary_with_revision(institution_id)
    if summary is None:
        return legacy_public_contract()
    return {"availability": "reviewed", "schema_version": "admissions-storage-1.0", "revision": revision,
            "study_option_count": summary["study_option_count"],
            "study_levels": list(summary["study_levels"])}


def _institution(institution_id: str) -> tuple[dict[str, Any], dict[str, Any], dict[str, Any]]:
    revision, institution, indexed = default_store.load_institution(institution_id)
    return {"revision": revision}, institution, indexed


def option_summary(option: Mapping[str, Any]) -> dict[str, Any]:
    """Project a study option to its applicant-facing summary."""
    summary = {key: option[key] for key in ("id", "title", "levels", "awards", "route_ids", "parent_option_id", "source_ids", "fact_ids", "entry")}
    metadata = option.get("attributes", {})
    for key in ("application", "application_classification", "application_classifications", "catalog_classification",
                "new_applicant_availability", "inventory_status", "application_relationship", "reconciled_application_relationship",
                "independent_application_status", "ucas_course_codes", "course_url", "catalog_code", "format", "description"):
        if key in metadata:
            summary[key] = metadata[key]
    if not summary.get("course_url") and metadata.get("official_program_url"):
        summary["course_url"] = metadata["official_program_url"]
    return copy.deepcopy(summary)


def route_summary(route: Mapping[str, Any]) -> dict[str, Any]:
    """Project an application route to its applicant-facing summary."""
    summary = {key: route[key] for key in ("id", "title", "classification", "entry", "target", "destination", "shared_form_family",
                                         "option_ids", "source_ids", "fact_ids", "shared_policy_context_ids")}
    metadata = _route_metadata(route)
    for key in ("application_url", "admission_scope", "policy_for_route_ids"):
        if key in metadata:
            summary[key] = metadata[key]
    if route.get("applicant_route"):
        summary["applicant_route"] = route["applicant_route"]
    return copy.deepcopy(summary)


def _reference_labels(indexed):
    labels = {}
    for collection in ("study_options", "application_routes"):
        for row in indexed[collection].values():
            for alias in [row["id"], *(entry.get("original_id") for entry in row.get("evidence_profiles", []))]:
                if alias and row.get("title"):
                    labels.setdefault(alias, set()).add(row["title"])
    return {alias: next(iter(titles)) for alias, titles in labels.items() if len(titles) == 1}


# HTTP projections. Backend logic (scoring, assessment hashes, tests) reads the complete in-memory records; the
# applicant pages never read the fields below, so the responses omit them. Project only after the assessment has
# hashed the full facts, and never mutate the cached catalog records (the callers pass copies).
RECORD_INTERNAL_KEYS = frozenset({"provenance", "index_attributes", "related_fact_ids", "content_reviewed_at"})
PUBLIC_RECORD_ATTRIBUTES: tuple[str, ...] = ()
ASSESSMENT_DUPLICATE_KEYS = frozenset({"choices", "selectedContext", "unknowns", "sources"})
RESPONSE_SHAPE = "public-2"


def _public_record(row):
    """A fact or unknown without research-only fields; expose only the resolution copy needed for conflicts."""
    public = {key: value for key, value in row.items() if key not in RECORD_INTERNAL_KEYS and key != "attributes"}
    attributes = {key: row["attributes"][key] for key in PUBLIC_RECORD_ATTRIBUTES if key in row.get("attributes", {})}
    if attributes:
        public["attributes"] = attributes
    status = row.get("normalized_status") if isinstance(row.get("normalized_status"), dict) else {}
    if status.get("publication") == "conflicting" or status.get("review") in {"conflicting", "needs_resolution"}:
        resolution = row.get("attributes", {}).get("resolution")
        if isinstance(resolution, dict):
            reason = resolution.get("reason")
            next_step = resolution.get("next_official_step")
            value = row.get("value") if isinstance(row.get("value"), dict) else {}
            next_step = next_step or value.get("next_official_step")
            if isinstance(reason, str) and reason.strip() and not (isinstance(public.get("reason"), str) and public["reason"].strip()):
                public["reason"] = reason
            if isinstance(next_step, str) and next_step.strip() and not (isinstance(public.get("official_next_step"), str) and public["official_next_step"].strip()):
                public["official_next_step"] = next_step
    return public


def _public_summary(summary):
    """An option or route summary without the fact references used only to validate the catalog."""
    return {key: value for key, value in summary.items() if key != "fact_ids"}


def public_study_options(result):
    """The study-options page as sent over HTTP."""
    public = {**result, "items": [_public_summary(row) for row in result["items"]]}
    for key in ("shared_routes", "preparation_entries"):
        if key in result:
            public[key] = [_public_summary(row) for row in result[key]]
    return public


def public_context(resolved):
    """The admissions-context response as sent over HTTP: the resolved context plus its assessment and prices."""
    public = {key: value for key, value in resolved.items() if key != "excluded"}
    for key in ("facts", "unknowns"):
        if key in public:
            public[key] = [_public_record(row) for row in public[key]]
    for key in ("selected_option", "selected_route"):
        if public.get(key):
            public[key] = _public_summary(public[key])
    if "available_routes" in public:
        public["available_routes"] = [_public_summary(row) for row in public["available_routes"]]
    if "sources" in public:
        public["sources"] = [{key: value for key, value in source.items() if key != "attributes"} for source in public["sources"]]
    if isinstance(public.get("history"), dict):
        public["history"] = {key: [_public_record(row) for row in value] if key in ("facts", "unknowns") else value
                             for key, value in public["history"].items()}
    if isinstance(public.get("assessment"), dict):
        # `choices` repeats `activeChoice`; the other keys repeat the top-level context, unknowns and sources.
        public["assessment"] = {key: value for key, value in public["assessment"].items() if key not in ASSESSMENT_DUPLICATE_KEYS}
    return public


def list_study_options(institution_id, search_candidates=(), study_level=None, page=1, limit=30, *, major=None):
    cached, institution, indexed = _institution(institution_id)
    queries = [query for candidate in search_candidates
               if (query := search_service.prepare_query(candidate))]
    items = []
    for option in _filter_study_options(institution["study_options"], major=major, study_level=study_level):
        scores = [search_service.score_prepared(indexed["search"][option["id"]], query, require_all_terms=True) for query in queries]
        score = max((score for score in scores if score is not None), default=None) if queries else 0
        if score is not None:
            items.append((score, option))
    if queries:
        items.sort(key=lambda row: (-row[0], row[1]["title"].casefold(), row[1]["id"]))
    start = (page - 1) * limit
    # The path serving the most programs (the regular application) comes first; one-off intakes follow.
    shared = sorted((route for route in institution["application_routes"]
                     if _route_metadata(route).get("admission_scope") == "institution_wide_undergraduate"),
                    key=lambda route: -len(route["option_ids"]))
    shared_ids = {route["id"] for route in shared}
    return {"institution_id": institution_id, "revision": cached["revision"], "total": len(items), "page": page, "limit": limit,
            "shared_routes": [{**route_summary(route), "levels": ["undergraduate"]}
                              for route in shared if study_level in (None, "undergraduate")],
            # A preparatory year applied for through the shared undergraduate application, e.g. NU's Foundation Year.
            "preparation_entries": [option_summary(option) for option in institution["study_options"]
                                    if option["levels"] == ["preparation"] and shared_ids.intersection(option["route_ids"])
                                    and study_level in (None, "undergraduate", "preparation")],
            "items": [option_summary(option) for _, option in items[start:start + limit]]}


def _axis(values, selected):
    if not values or not selected:
        return "unknown"
    return "matched" if selected in values else "mismatched"


def _history(row):
    status = row["normalized_status"]
    return status["review"] == "superseded" or status["publication"] == "historical"


def default_shared_route(institution_id: str) -> dict[str, Any] | None:
    """The first-year undergraduate application shared by the university's majors, or None when it has none.

    A route without programs (such as a mid-year intake) cannot describe all majors, and a post-offer funding application
    shares the programs but is not how one applies.
    """
    _, institution, _ = _institution(institution_id)
    shared = sorted((route for route in institution["application_routes"]
                     if _route_metadata(route).get("admission_scope") == "institution_wide_undergraduate"),
                    key=lambda route: -len(route["option_ids"]))
    route = next((route for route in shared if route.get("applicant_route") == "first_year"
                  and route["classification"] != "financial_support_application" and route["option_ids"]), None)
    return route_summary(route) if route else None


def route_levels(institution_id: str, route_id: str) -> list[str]:
    """The study levels a route declares, normalized; empty when it declares none."""
    _, _, indexed = _institution(institution_id)
    route = indexed["application_routes"].get(route_id)
    metadata = _route_metadata(route) if route else {}
    values = metadata.get("levels") or metadata.get("study_levels") or []
    values = values if isinstance(values, list) else [values]
    return [level for value in values if (level := catalog_level(value))]


def single_published_entry_cycle(resolved: dict[str, Any]) -> str:
    """The only entry cycle the resolved path's requirements publish; "" when there are several or none.

    Fee and date records name their own academic years and do not choose the intake.
    """
    requirement_ids = set(resolved.get("fact_groups", {}).get("requirements", []))
    cycles: dict[str, str] = {}
    for row in resolved.get("facts", []):
        value = row.get("scope", {}).get("cycle") if row.get("id") in requirement_ids else None
        if isinstance(value, str) and (key := _entry_cycle_key(value)):
            cycles.setdefault(key, value)
    return next(iter(cycles.values())) if len(cycles) == 1 else ""


_ENTRY_CYCLE_FORM = re.compile(
    r"20\d{2}(?:[/-](?:\d{2}|20\d{2}))?(?: entry)?|(?:fall|autumn|spring) 20\d{2}(?: entry)?|20\d{2} (?:fall|autumn|spring)",
    re.IGNORECASE,
)


def _entry_cycle_key(value: str) -> str:
    """The published cycle as one comparable key, or "" when the text names no intake (the page accepts the same forms)."""
    text = " ".join(value.split())
    if _ENTRY_CYCLE_FORM.fullmatch(text):
        return text.casefold()
    parsed = _cycle(text)
    return f"{parsed[1] or ''} {parsed[0]}".strip() if parsed else ""


def _published_cycle(row):
    if row["scope"]["cycle"]:
        return row["scope"]["cycle"]
    period = row.get("period")
    if isinstance(period, dict) and period.get("kind") == "named":
        label = period.get("label")
        parsed = _cycle(label)
        if parsed and (parsed[1] or str(label or "").strip().casefold().endswith(" entry")):
            return label
    return None


def _fact_applicability(row, context, context_status, shared_route_ids):
    declared = row["scope"]
    axes = {
        "option": _axis(declared["option_ids"], context["study_option_id"]),
        "route": _axis(declared["route_ids"], context["application_route_id"]),
        "level": _axis(declared["levels"], context["study_level"]),
        "applicant": "unknown", "cycle": "unknown", "fee_status": "unknown", "conditions": "unknown",
    }
    if axes["route"] == "mismatched" and shared_route_ids.intersection(declared["route_ids"]):
        axes["route"] = "unknown"
    if context_status["option"] == "not_required" and not declared["option_ids"]:
        axes["option"] = "matched"
    for fact_axis, selected_axis in (("option", "option"), ("route", "route"), ("level", "level")):
        if context_status[selected_axis] == "unknown":
            axes[fact_axis] = "unknown"
        elif context_status[selected_axis] == "mismatched":
            axes[fact_axis] = "mismatched"
    applicant_values = declared["applicant_categories"]
    if applicant_values and set(applicant_values).issubset({"first_year", "transfer", "graduate"}):
        axes["applicant"] = _axis(applicant_values, context["applicant_route"])
    elif context["applicant_route"] in applicant_values:
        axes["applicant"] = "matched"
    aliases = row.get("attributes", {}).get("entry_cycle_aliases", [])
    selected_cycle = row.get("attributes", {}).get("entry_cycle_context_aliases", {}).get(context["intended_entry_cycle"], context["intended_entry_cycle"])
    axes["cycle"] = "matched" if context["intended_entry_cycle"] in aliases else _cycle_axis(_published_cycle(row), selected_cycle)
    fee_values = declared["fee_status"]
    fee_context = context["fee_status_context"]
    if fee_values and fee_context and fee_context != "unknown":
        if fee_context in fee_values:
            axes["fee_status"] = "matched"
        elif set(fee_values).issubset({"self_reported_home_domestic", "self_reported_international_overseas"}):
            axes["fee_status"] = "mismatched"
    conditions = any(row.get(key) for key in ("conditions", "conditions_and_exceptions", "exceptions"))
    if not conditions and not declared["additional_dimensions"]:
        axes["conditions"] = "matched"
    status = "mismatched" if "mismatched" in axes.values() else "conditional" if "unknown" in axes.values() else "matched"
    return {**axes, "status": status}


def _effective_context(
    institution_id: str,
    profile: dict[str, Any] | None = None,
    context: dict[str, Any] | None = None,
) -> dict[str, Any]:
    profile = profile or {}
    context = context or {}
    selection = profile.get("selectedAdmissionChoices", {}).get(institution_id, {})
    effective = {
        "study_option_id": selection.get("studyOptionId"),
        "application_route_id": selection.get("applicationRouteId"),
        "study_level": catalog_level(profile.get("study_level") or profile.get("studyLevel")),
        "applicant_route": profile.get("applicant_route"),
        "intended_entry_cycle": profile.get("intended_entry_cycle"),
        "fee_status_context": profile.get("fee_status_context", "unknown"),
    }
    for selected_key, context_key in (
        ("studyLevel", "study_level"),
        ("applicantRoute", "applicant_route"),
        ("intendedEntryCycle", "intended_entry_cycle"),
        ("feeStatusContext", "fee_status_context"),
    ):
        if selected_key in selection:
            effective[context_key] = selection[selected_key]
    for key in effective:
        if key in context:
            effective[key] = context[key]
    effective["study_level"] = catalog_level(effective["study_level"])
    return effective


def resolve_unselected_context(institution_id: str, profile: dict[str, Any] | None = None) -> dict[str, Any]:
    """Return an unresolved context from index.json without loading the institution's full file."""
    revision, summary = default_store.get_institution_summary_with_revision(institution_id)
    if summary is None:
        raise InstitutionNotFoundError("Reviewed admissions institution not found")
    effective = _effective_context(institution_id, profile=profile)
    statuses = {
        "option": "unknown",
        "route": "unknown",
        "level": "matched" if effective["study_level"] and effective["study_level"] in LEVELS else "unknown",
    }
    return {
        "institution_id": institution_id,
        "revision": revision,
        "context": effective,
        "reading_scope": "study_option",
        "context_applicability": statuses,
        "selected_option": None,
        "selected_route": None,
        "available_routes": [],
        "facts": [],
        "unknowns": [],
        "fact_groups": {},
        "sources": [],
        "reference_labels": {},
        "history": {"fact_ids": [], "unknown_ids": [], "facts": [], "unknowns": []},
        "excluded": {"facts": [], "unknowns": []},
    }


def resolve_context(institution_id, profile=None, context=None):
    cached, institution, indexed = _institution(institution_id)
    context = context or {}
    effective = _effective_context(institution_id, profile=profile, context=context)
    option = indexed["study_options"].get(effective["study_option_id"])
    if effective["study_level"] == "mba" and option and len(option["levels"]) == 1:
        effective["study_level"] = option["levels"][0]
    route = indexed["application_routes"].get(effective["application_route_id"])
    shared_reading = (option is None and not effective["study_option_id"] and route is not None
                      and _route_metadata(route).get("admission_scope") == "institution_wide_undergraduate")
    if shared_reading:
        effective["study_level"] = effective["study_level"] or "undergraduate"
    statuses = {"option": "matched" if option else "unknown", "route": "matched" if route else "unknown", "level": "unknown"}
    # A route that implies an applicant category governs. Only a category named in this request can contradict it; a
    # profile or saved-selection value is a default and is replaced silently.
    implied = route.get("applicant_route") if route else None
    if implied:
        statuses["applicant"] = "mismatched" if context.get("applicant_route") not in (None, "", implied) else "matched"
        effective["applicant_route"] = implied
    if shared_reading:
        statuses["option"] = "not_required"
    if effective["study_level"]:
        statuses["level"] = ("matched" if effective["study_level"] in LEVELS else "unknown")
        if option and effective["study_level"] not in option["levels"]:
            statuses["level"] = "mismatched"
    if option and route and (route["id"] not in option["route_ids"] or option["id"] not in route["option_ids"]):
        statuses["route"] = "mismatched"
    invalid_selection = ((effective["study_option_id"] and option is None)
                         or (effective["application_route_id"] and route is None)
                         or statuses["route"] == "mismatched"
                         or statuses.get("applicant") == "mismatched"
                         or (option is None and not shared_reading)
                         or (shared_reading and effective["study_level"] != "undergraduate")
                         or (option is None and route is None))
    shared_route_ids = set()
    pending = list(route["shared_policy_context_ids"]) if route else []
    while pending:
        policy_id = pending.pop()
        if policy_id not in shared_route_ids:
            shared_route_ids.add(policy_id)
            pending.extend(indexed["application_routes"][policy_id]["shared_policy_context_ids"])
    facts = []
    unknowns = []
    history = {"fact_ids": [], "unknown_ids": [], "facts": [], "unknowns": []}
    excluded = {"facts": [], "unknowns": []}
    source_ids = set(option["source_ids"] if option else []) | set(route["source_ids"] if route else [])
    groups = {}
    for key, result in (("facts", facts), ("unknowns", unknowns)):
        for row in institution[key]:
            applicability = _fact_applicability(row, effective, statuses, shared_route_ids)
            # This inventory gap is editorial. Other professional gaps still describe applicant-facing uncertainty.
            # The accepted scope dimension is the only marker for this distinction.
            editorial_inventory = (key == "unknowns" and "professional_apprenticeship_inventory" in
                                   row["scope"]["additional_dimensions"].get("level_context", []))
            if editorial_inventory:
                excluded[key].append({"id": row["id"], "applicability": applicability})
                continue
            outside_shared_scope = shared_reading and bool(row["scope"]["option_ids"])
            if outside_shared_scope:
                excluded[key].append({"id": row["id"], "applicability": applicability})
                continue
            dated_reference = (row.get("attributes", {}).get("retain_as_dated_history") and applicability["cycle"] == "mismatched"
                               and all(value != "mismatched" for axis, value in applicability.items() if axis not in {"cycle", "status"}))
            # Superseded unknowns are internal review records; their applicant facts live in current records.
            if key == "unknowns" and row["normalized_status"]["review"] == "superseded":
                excluded[key].append({"id": row["id"], "applicability": applicability})
                continue
            if _history(row) or dated_reference:
                history["fact_ids" if key == "facts" else "unknown_ids"].append(row["id"])
                historical_context = {**effective, "intended_entry_cycle": None}
                historical_applicability = _fact_applicability(row, historical_context, statuses, shared_route_ids)
                if not invalid_selection and historical_applicability["status"] != "mismatched":
                    history[key].append({**copy.deepcopy(row), "applicability": historical_applicability})
                    source_ids.update(row["source_ids"])
                continue
            if invalid_selection or applicability["status"] == "mismatched":
                excluded[key].append({"id": row["id"], "applicability": applicability})
                continue
            result.append({**copy.deepcopy(row), "applicability": applicability})
            source_ids.update(row["source_ids"])
            if key == "facts":
                topics = list(dict.fromkeys([row["topic"], *row.get("topics", [])]))
                domains = ["reference"] if row.get("attributes", {}).get("presentation_reference") else list(dict.fromkeys(domain for topic in topics for domain in _topic_domains(topic)))
                for domain in domains:
                    groups.setdefault(domain, []).append(row["id"])
    available_routes = [route_summary(indexed["application_routes"][route_id]) for route_id in option["route_ids"]
                        if route_id == effective["application_route_id"] or not set(_route_metadata(indexed["application_routes"][route_id]).get("policy_for_route_ids", [])).intersection(option["route_ids"])] if option else []
    if shared_reading:
        # Without a program, the university's other shared paths (such as a post-offer funding application) stay reachable.
        available_routes = [route_summary(row) for row in institution["application_routes"]
                            if _route_metadata(row).get("admission_scope") == "institution_wide_undergraduate"]
    selected_option = option_summary(option) if option else None
    if selected_option is not None:
        selected_option["overviews"] = []
        for evidence_profile in option.get("evidence_profiles", []):
            description = evidence_profile.get("attributes", {}).get("description")
            text = description.get("text") if isinstance(description, dict) else description
            if isinstance(text, str) and text.strip():
                selected_option["overviews"].append({"text": text, "source_ids": copy.deepcopy(evidence_profile.get("source_ids", []))})
        if not selected_option["overviews"]:
            text = option.get("attributes", {}).get("study_detail") or option.get("attributes", {}).get("study_content")
            if isinstance(text, str) and text.strip():
                selected_option["overviews"].append({"text": text, "source_ids": copy.deepcopy(option["source_ids"])})
    return {"institution_id": institution_id, "revision": cached["revision"], "context": effective,
            "reading_scope": "institution_route" if shared_reading else "study_option",
            "context_applicability": statuses, "selected_option": selected_option,
            "selected_route": route_summary(route) if route else None, "available_routes": available_routes,
            "facts": facts, "unknowns": unknowns, "fact_groups": groups,
            "sources": [copy.deepcopy(source) for source in institution["sources"] if source["id"] in source_ids],
            "reference_labels": _reference_labels(indexed),
            "history": history, "excluded": excluded}
