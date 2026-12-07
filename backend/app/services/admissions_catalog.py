"""Read the active, reviewed admissions snapshot."""

import copy
import functools
import hashlib
import json
import re
import threading
from collections import OrderedDict
from pathlib import Path
from typing import Any

from app.core.paths import DATA_DIR
from app.services import admissions_index, admissions_structured
from app.services import search as search_service
from app.services.university_tracks import _canonical_major, _major_tags_from_text, _normalize_major_text

CATALOG_PATH = DATA_DIR / "admissions" / "index.json"
MAX_LOADED_INSTITUTIONS = 6
LEVELS = {"preparation", "undergraduate", "masters", "doctoral", "professional", "residency", "non_degree"}
# Closed values prepared from backend/data/drafts/integration/vocabulary.json.
PUBLICATION_STATES = {"published", "published_with_limits", "partially_published", "not_yet_published", "not_found",
                      "conflicting", "historical", "unknown"}
REVIEW_STATES = {"verified", "verified_with_limits", "partially_verified", "carried_forward", "conflicting", "needs_resolution", "superseded", "not_recorded"}
ENTRY_VALUES = {"external", "external_restricted", "internal", "no_admission", "closed", "unresolved"}
LEVEL_ALIASES = {"bachelor": "undergraduate", "master": "masters", "doctorate": "doctoral", "phd": "doctoral", "foundation": "preparation", "non-degree": "non_degree"}
_SHA256_RE = re.compile(r"[a-f0-9]{64}")
_LOCK = threading.Lock()
_CACHE: dict[str, Any] = {
    "signature": None,
    "revision": None,
    "structured_revision": None,
    "base_dir": None,
    "summaries": {},
    "file_paths": {},
    "loaded": OrderedDict(),
}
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


# Years in a price period label; the rest of a dated label names a format, not an entry year.
_PERIOD_YEARS = re.compile(r"20\d{2}(?:\s*[-/–]\s*(?:20)?\d{2})?")


def _period_format(period):
    """The format a dated period label names beside its year ("12-month format" in "12-month format, 2026-2027"), else ""."""
    text = str(period or "")
    if not _PERIOD_YEARS.search(text):
        return ""
    return _PERIOD_YEARS.sub("", text).strip(" ,;").removesuffix("entry").strip(" ,;")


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


class AdmissionsCatalogError(ValueError):
    """The normalized snapshot is unavailable or invalid."""


class InstitutionNotFoundError(AdmissionsCatalogError):
    """The requested institution is outside the reviewed normalized batch."""


def clear_cache() -> None:
    global _CACHE
    with _LOCK:
        _CACHE = {
            "signature": None,
            "revision": None,
            "structured_revision": None,
            "base_dir": None,
            "summaries": {},
            "file_paths": {},
            "loaded": OrderedDict(),
        }


def loaded_institution_ids() -> list[str]:
    """Return institution IDs currently held in the bounded full-record LRU cache."""
    with _LOCK:
        return list(_CACHE["loaded"].keys())


def _records(rows: object, label: str) -> dict[str, dict[str, Any]]:
    if not isinstance(rows, list):
        raise AdmissionsCatalogError(f"Invalid normalized {label}")
    indexed: dict[str, dict[str, Any]] = {}
    for row in rows:
        if not isinstance(row, dict) or not isinstance(row.get("id"), str) or not row["id"] or row["id"] in indexed:
            raise AdmissionsCatalogError(f"Invalid or duplicate normalized {label} ID")
        indexed[row["id"]] = row
    return indexed


def _validate_and_index_institution(
    institution_id: str,
    file_path: Path,
    expected_sha256: str,
) -> tuple[dict[str, Any], dict[str, Any]]:
    try:
        raw = file_path.read_bytes()
        if admissions_index.content_sha256(raw) != expected_sha256:
            raise AdmissionsCatalogError("Admissions institution file checksum mismatch")
        institution = json.loads(raw.decode("utf-8"))
    except AdmissionsCatalogError:
        raise
    except (OSError, UnicodeError, json.JSONDecodeError) as error:
        raise AdmissionsCatalogError("Normalized admissions institution is unavailable") from error
    if not isinstance(institution, dict):
        raise AdmissionsCatalogError("Invalid normalized admissions entity structure")
    try:
        declared_id = institution["institution"]["id"]
        if declared_id != institution_id:
            raise AdmissionsCatalogError("Invalid normalized institution membership")
        entities: dict[str, Any] = {
            key: _records(institution[key], key)
            for key in ("study_options", "application_routes", "facts", "unknowns", "sources")
        }
        for option in entities["study_options"].values():
            if not isinstance(option["levels"], list) or not set(option["levels"]).issubset(LEVELS):
                raise AdmissionsCatalogError("Invalid normalized study levels")
            if option["entry"] not in ENTRY_VALUES:
                raise AdmissionsCatalogError("Invalid normalized study option entry")
            _references(option["route_ids"], entities["application_routes"])
            _references(option["fact_ids"], entities["facts"])
            _references(option["source_ids"], entities["sources"])
            if option["parent_option_id"]:
                _references([option["parent_option_id"]], entities["study_options"])
        for route in entities["application_routes"].values():
            if route["entry"] not in ENTRY_VALUES:
                raise AdmissionsCatalogError("Invalid normalized application route entry")
            _references(route["option_ids"], entities["study_options"])
            _references(route["fact_ids"], entities["facts"])
            _references(route["source_ids"], entities["sources"])
            _references(route["shared_policy_context_ids"], entities["application_routes"])
            _references(_route_metadata(route).get("policy_for_route_ids", []), entities["application_routes"])
        for key in ("facts", "unknowns"):
            for fact in entities[key].values():
                status = fact["normalized_status"]
                if status["publication"] not in PUBLICATION_STATES or status["review"] not in REVIEW_STATES:
                    raise AdmissionsCatalogError("Invalid normalized publication or review status")
                _references(fact["scope"]["option_ids"], entities["study_options"])
                _references(fact["scope"]["route_ids"], entities["application_routes"])
                _references(fact["source_ids"], entities["sources"])
                if key == "facts":
                    _references(fact["related_fact_ids"], entities["facts"])
        entities["search"] = {
            option["id"]: search_service.prepare_search_meta({
                "name": option["title"],
                "program_names": [option["title"], *option["awards"]],
                "study_levels": option["levels"],
                "search_aliases": option.get("attributes", {}).get("search_aliases", []),
            })
            for option in entities["study_options"].values()
        }
    except (KeyError, TypeError) as error:
        raise AdmissionsCatalogError("Invalid normalized admissions entity structure") from error
    return institution, entities


def _validate_index_entry(entry: object, base_dir: Path) -> tuple[str, dict[str, Any], Path]:
    if not isinstance(entry, dict):
        raise AdmissionsCatalogError("Invalid normalized admissions index entry")
    institution_id = entry.get("id")
    if not isinstance(institution_id, str) or not institution_id:
        raise AdmissionsCatalogError("Invalid normalized institution membership")
    relpath = entry.get("file")
    sha256 = entry.get("sha256")
    if not isinstance(relpath, str) or not relpath or not isinstance(sha256, str) or not _SHA256_RE.fullmatch(sha256):
        raise AdmissionsCatalogError("Invalid normalized admissions index reference")
    file_path = (base_dir / relpath).resolve()
    if not file_path.is_relative_to(base_dir) or not file_path.is_file():
        raise AdmissionsCatalogError("Normalized admissions institution file is unavailable")
    levels = entry.get("study_levels")
    options = entry.get("study_options")
    routes = entry.get("routes")
    quotes = entry.get("cost_quotes")
    living = entry.get("living_estimates")
    structured_relpath = entry.get("structured_file")
    structured_sha256 = entry.get("structured_sha256")
    source_urls = entry.get("source_urls")
    formats = entry.get("formats")
    if (
        not isinstance(levels, list)
        or not set(levels).issubset(LEVELS)
        or not isinstance(options, list)
        or not isinstance(routes, list)
        or not isinstance(quotes, list)
        or not isinstance(living, list)
        or structured_relpath != f"{admissions_structured.STRUCTURED_DIR_NAME}/{institution_id}.json"
        or not isinstance(structured_sha256, str)
        or not _SHA256_RE.fullmatch(structured_sha256)
        or not isinstance(source_urls, dict)
        or not isinstance(formats, list)
    ):
        raise AdmissionsCatalogError("Invalid normalized admissions index structure")
    for option in options:
        if (
            not isinstance(option, dict)
            or not isinstance(option.get("id"), str)
            or not isinstance(option.get("title"), str)
            or not isinstance(option.get("levels"), list)
            or not set(option["levels"]).issubset(LEVELS)
            or not isinstance(option.get("awards"), list)
        ):
            raise AdmissionsCatalogError("Invalid normalized study levels")
    return institution_id, entry, file_path


def _load_index_unlocked() -> dict[str, Any]:
    global _CACHE
    path = Path(CATALOG_PATH)
    try:
        stat = path.stat()
        resolved_path = path.resolve()
        signature = (str(resolved_path), stat.st_mtime_ns, stat.st_ctime_ns, stat.st_size)
        if _CACHE["signature"] == signature:
            return _CACHE
        raw = path.read_bytes()
        data = json.loads(raw.decode("utf-8"))
    except (OSError, UnicodeError, json.JSONDecodeError) as error:
        raise AdmissionsCatalogError("Normalized admissions catalog is unavailable") from error
    if not isinstance(data, dict) or data.get("schema_version") != "admissions-storage-1.0" or data.get("runtime_active") is not True:
        raise AdmissionsCatalogError("Unsupported normalized admissions catalog contract")
    raw_institutions = data.get("institutions")
    if not isinstance(raw_institutions, list) or not raw_institutions:
        raise AdmissionsCatalogError("Invalid normalized admissions entity structure")
    base_dir = resolved_path.parent
    summaries: dict[str, dict[str, Any]] = {}
    file_paths: dict[str, Path] = {}
    for entry in raw_institutions:
        institution_id, summary, file_path = _validate_index_entry(entry, base_dir)
        if institution_id in summaries:
            raise AdmissionsCatalogError("Invalid normalized institution membership")
        summaries[institution_id] = summary
        file_paths[institution_id] = file_path
    structured_revision = hashlib.sha256(
        json.dumps(
            [[institution_id, summaries[institution_id]["structured_sha256"]] for institution_id in summaries],
            ensure_ascii=True,
            separators=(",", ":"),
        ).encode("utf-8")
    ).hexdigest()
    _CACHE = {
        "signature": signature,
        "revision": admissions_index.content_sha256(raw),
        "structured_revision": structured_revision,
        "base_dir": base_dir,
        "institution_ids": frozenset(summaries),
        "summaries": summaries,
        "file_paths": file_paths,
        "loaded": OrderedDict(),
    }
    return _CACHE


def _load_index() -> dict[str, Any]:
    with _LOCK:
        return _load_index_unlocked()


def _load_institution(institution_id: str) -> tuple[str, dict[str, Any], dict[str, Any]]:
    with _LOCK:
        cached = _load_index_unlocked()
        summary = cached["summaries"].get(institution_id)
        if summary is None:
            raise InstitutionNotFoundError("Reviewed admissions institution not found")
        file_path = cached["file_paths"][institution_id]
        structured_path = cached["base_dir"] / summary["structured_file"]
        try:
            stat = file_path.stat()
            structured_stat = structured_path.stat()
        except OSError as error:
            raise AdmissionsCatalogError("Normalized admissions institution is unavailable") from error
        file_sig = (str(file_path), stat.st_mtime_ns, stat.st_ctime_ns, stat.st_size,
                    structured_stat.st_mtime_ns, structured_stat.st_ctime_ns, structured_stat.st_size)
        loaded: OrderedDict[str, tuple[tuple[str | int, ...], dict[str, Any], dict[str, Any]]] = cached["loaded"]
        existing = loaded.get(institution_id)
        if existing is not None and existing[0] == file_sig:
            loaded.move_to_end(institution_id)
            return cached["revision"], existing[1], existing[2]
        institution, entities = _validate_and_index_institution(institution_id, file_path, summary["sha256"])
        try:
            # The reviewed price, date, and minimum records travel with the full institution data and share its cache entry.
            structured_records = admissions_structured.read_runtime_records(
                structured_path, summary["structured_sha256"], institution_id)
            entities["structured_records"] = structured_records
            entities["minimum_records"] = {
                row["fact_id"]: row for row in structured_records if row.get("kind") == "minimum"
            }
        except admissions_structured.RuntimeRecordsError as error:
            raise AdmissionsCatalogError("Reviewed admissions records are unavailable") from error
        loaded[institution_id] = (file_sig, institution, entities)
        loaded.move_to_end(institution_id)
        cap = max(1, int(MAX_LOADED_INSTITUTIONS))
        while len(loaded) > cap:
            loaded.popitem(last=False)
        return cached["revision"], institution, entities


def validate_all_institutions() -> dict[str, dict[str, Any]]:
    """Validate every split institution file and its price and date records, and confirm index.json matches the rebuild.

    Audit-only: this is the one place outside preparation and the index rebuild that runs the strict record models on
    `structured/*.json`. Request handling reads those files too, but only with an institution's full data, checked by
    the SHA-256 in index.json and without the models (`read_runtime_records`).
    """
    cached = _load_index()
    indexes: dict[str, dict[str, Any]] = {}
    entries = []
    for institution_id, summary in cached["summaries"].items():
        file_path = cached["file_paths"][institution_id]
        institution, entities = _validate_and_index_institution(institution_id, file_path, summary["sha256"])
        entries.append((summary["file"], file_path.read_bytes(), institution))
        indexes[institution_id] = entities
        try:
            admissions_structured.read_runtime_records(cached["base_dir"] / summary["structured_file"], summary["structured_sha256"], institution_id)
        except admissions_structured.RuntimeRecordsError as error:
            raise AdmissionsCatalogError(f"Admissions records file is not the one index.json names: {error}") from error
    try:
        records = admissions_structured.load_structured_records(
            cached["base_dir"] / admissions_structured.STRUCTURED_DIR_NAME, cached["summaries"])
        expected = admissions_index.build_index_payload(entries, records, schema_version="admissions-storage-1.0", runtime_active=True)
    except admissions_structured.StructuredRecordsError as error:
        raise AdmissionsCatalogError(f"Admissions price or date records are invalid: {error}") from error
    for summary in expected["institutions"]:
        stored = cached["summaries"][summary["id"]]
        if stored != summary:
            stale = sorted(key for key in summary.keys() | stored.keys() if summary.get(key) != stored.get(key))
            raise AdmissionsCatalogError(f"Admissions index entry out of sync for {summary['id']}: {', '.join(stale)}")
    return indexes


def _references(values, index):
    if not isinstance(values, list) or any(not isinstance(value, str) or value not in index for value in values):
        raise AdmissionsCatalogError("Broken normalized admissions reference")


def institution_ids() -> frozenset[str]:
    """Return membership from the active index without loading full institution records."""
    return _load_index()["institution_ids"]


def get_revision() -> str:
    return _load_index()["revision"]


def get_structured_revision() -> str:
    return _load_index()["structured_revision"]


def get_minimum_records(institution_id: str) -> dict[str, dict[str, Any]]:
    """Return cached minimum records indexed by fact_id for one reviewed institution."""
    cached = _load_index()
    if institution_id not in cached["summaries"]:
        raise InstitutionNotFoundError("Reviewed admissions institution not found")
    _, _institution, entities = _load_institution(institution_id)
    return entities["minimum_records"]


def get_institution_summary(institution_id: str) -> dict[str, Any] | None:
    """Return the lightweight index entry for an accepted institution without loading its full file."""
    return _load_index()["summaries"].get(institution_id)


def get_institution(institution_id: str) -> dict[str, Any] | None:
    cached = _load_index()
    if institution_id not in cached["summaries"]:
        return None
    _, institution, _ = _load_institution(institution_id)
    return institution


@functools.lru_cache(maxsize=2048)
def _title_major_tags(title):
    # Tag matching normalises every phrase of the subject taxonomy; option titles are static, so do it once each.
    return _major_tags_from_text(title)


def _filter_study_options(options, major=None, study_level=None):
    level = _normalized_level(study_level)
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


def _route_options(routes, route_ids):
    """Options of the routes a route-scoped price names; such a price never reaches an option outside them."""
    wanted = set(route_ids)
    return {option_id for route in routes if route["id"] in wanted for option_id in route["option_ids"]}


def catalog_costs(institution_id, study_level=None, study_mode="any", profile=None, *, major=None,
                  fee_status_context=None, intended_entry_cycle=None, study_option_id=None,
                  application_route_id=None):
    """Return published reference prices without claiming personal affordability."""
    inst_summary = get_institution_summary(institution_id)
    summary = {"annual_total": None, "tuition": None, "reference": True}
    if inst_summary is None:
        return summary
    profile = profile if isinstance(profile, dict) else None
    choice = (profile or {}).get("selectedAdmissionChoices", {}).get(institution_id, {}) if profile is not None else {}
    level_value = study_level or choice.get("studyLevel", (profile or {}).get("study_level"))
    level = LEVEL_ALIASES.get(str(level_value or "").lower(), str(level_value or "").lower())
    if level == "any":
        level = ""
    options = {option["id"]: option for option in inst_summary["study_options"]}
    selected_option = study_option_id or choice.get("studyOptionId")
    selected_route = application_route_id or choice.get("applicationRouteId")
    selected = options.get(selected_option)
    level_cleared = study_level in (None, "", "any") and "studyLevel" in choice and not choice["studyLevel"]
    if selected and not level and not level_cleared and len(selected["levels"]) == 1:
        level = selected["levels"][0]
    major = str(major if major is not None else (profile or {}).get("major") or "").strip()
    candidate_ids = {option_id for option_id, option in options.items()
                     if not level or level in option["levels"]}
    if selected_option:
        candidate_ids.intersection_update([selected_option])
    elif major:
        candidate_ids.intersection_update(
            option["id"] for option in _filter_study_options(inst_summary["study_options"], major, level)
        )
    if selected_route:
        route = next((route for route in inst_summary["routes"] if route["id"] == selected_route), None)
        candidate_ids.intersection_update(route["option_ids"] if route else [])
    application_route_id = selected_route
    fee_context = (fee_status_context if fee_status_context is not None else choice.get("feeStatusContext", (profile or {}).get("fee_status_context"))) or None
    fee_status_context = fee_context
    intended_entry_cycle = intended_entry_cycle if intended_entry_cycle is not None else choice.get("intendedEntryCycle", (profile or {}).get("intended_entry_cycle"))
    # Only a price coded Home or Overseas depends on the self-reported fee status; other categories (such as
    # "company payer" or "resident") stay visible because their meaning is not guessed.
    selected_fee_code = {"self_reported_home_domestic": "home",
                         "self_reported_international_overseas": "overseas"}.get(fee_context)
    quotes = []
    summary["scope"] = {"study_level": level, "major": major,
                        "option_ids": sorted(candidate_ids),
                        "fee_status_context": fee_context or "unknown",
                        "intended_entry_cycle": intended_entry_cycle}

    candidate_levels = {value for option_id in candidate_ids for value in options[option_id]["levels"]}
    for raw_quote in inst_summary["cost_quotes"]:
        study_modes = raw_quote["study_modes"]
        if study_mode == "online" and (not study_modes or "online" not in study_modes):
            continue
        if study_mode not in (None, "any", "online") and study_modes and study_mode not in study_modes:
            continue
        scoped_options = set(raw_quote["option_ids"]) or _route_options(inst_summary["routes"], raw_quote["route_ids"])
        if raw_quote["route_ids"] and not scoped_options:
            continue
        if not candidate_ids or (scoped_options and not candidate_ids.intersection(scoped_options)):
            continue
        if application_route_id and raw_quote["route_ids"] and application_route_id not in raw_quote["route_ids"]:
            continue
        levels = raw_quote["levels"]
        if level and level not in levels:
            continue
        if not set(levels).intersection(candidate_levels):
            continue
        fee_status = raw_quote["fee_status"]
        fee_code = raw_quote.get("fee_code")
        if fee_code and fee_context not in (None, "unknown") and fee_code != selected_fee_code:
            continue
        billing_period = raw_quote["billing_period"]
        quotes.append({
            "basis": raw_quote["basis"],
            "amount": raw_quote["amount"],
            "currency": raw_quote["currency"],
            "period": raw_quote["period"],
            "billing_period": billing_period,
            "annual_comparable": billing_period == "academic_year",
            "campus": raw_quote["campus"],
            "source_year": raw_quote["source_year"],
            "levels": levels,
            "fee_status": fee_status,
            "fee_code": fee_code,
            "term_amount": raw_quote.get("term_amount"),
            "terms_per_year": raw_quote.get("terms_per_year"),
            "exclusions": list(raw_quote["exclusions"]),
            "option_ids": sorted(
                option_id for option_id in candidate_ids
                if (not scoped_options or option_id in scoped_options) and set(levels).intersection(options[option_id]["levels"])
            ),
            "fact_id": raw_quote["fact_id"],
            "source_ids": raw_quote["source_ids"],
        })

    def period_matches(quote):
        actual = re.fullmatch(r"(20\d{2})-(?:\d{2}|20\d{2})", quote["period"])
        published = actual[1] if actual else quote["period"]
        target = _cycle(intended_entry_cycle)
        return _cycle_axis(published, str(target[0]) if target and target[1] != "spring" else intended_entry_cycle) == "matched"

    def period_rank(quote):
        return period_matches(quote), (re.findall(r"20\d{2}", quote["period"]) or [""])[0]

    # Every priced variant without a published full budget gains the applicable living-cost range.
    living = inst_summary["living_estimates"]
    published_budgets = [quote for quote in quotes if quote["basis"] == "annual_total"]
    for quote in [quote for quote in quotes if quote["basis"] == "tuition" and quote["billing_period"] == "academic_year"]:
        option_ids = set(quote["option_ids"])
        covered_options = set()
        quote_scope = (quote["currency"], quote["period"], quote["billing_period"], quote["fee_status"], quote["campus"])
        for budget in published_budgets:
            budget_scope = (budget["currency"], budget["period"], budget["billing_period"], budget["fee_status"], budget["campus"])
            if budget_scope != quote_scope:
                continue
            covered_options.update(option_ids.intersection(budget["option_ids"]))
        option_ids.difference_update(covered_options)
        if not option_ids:
            continue
        quote = {**quote, "option_ids": sorted(option_ids)}
        matches = [estimate for estimate in living if estimate["currency"] == quote["currency"]
                   and (not estimate["levels"] or set(estimate["levels"]).intersection(quote["levels"]))
                   and (not estimate["option_ids"] or set(estimate["option_ids"]).intersection(option_ids))]
        if not matches:
            continue
        low, high = min(estimate["min"] for estimate in matches), max(estimate["max"] for estimate in matches)
        living_references = {estimate["reference"] for estimate in matches if estimate["reference"]}
        quotes.append({**quote, "basis": "annual_total", "amount": quote["amount"] + low, "amount_max": quote["amount"] + high,
                       "living": (low, high), "exclusions": sorted({item for estimate in matches for item in estimate["exclusions"]}),
                       "living_fact_ids": sorted({estimate["fact_id"] for estimate in matches}),
                       "living_reference": next(iter(living_references)) if len(living_references) == 1 else "",
                       "source_ids": sorted({*quote["source_ids"], *(value for estimate in matches for value in estimate["source_ids"])})})

    source_urls_map = inst_summary["source_urls"]
    for basis in ("annual_total", "tuition"):
        candidates = [quote for quote in quotes if quote["basis"] == basis]
        if not candidates:
            continue
        if not selected_option and any(quote["annual_comparable"] for quote in candidates):
            candidates = [quote for quote in candidates if quote["annual_comparable"]]
        # Keep one published period per priced variant, so a variant is never counted for two entry years. A period
        # label that also names a format ("12-month format, 2026-2027") is its own variant.
        variants = {}
        for quote in candidates:
            key = (tuple(quote["option_ids"]), quote["fee_status"], quote["campus"], _period_format(quote["period"]))
            if key not in variants or period_rank(quote) > period_rank(variants[key]):
                variants[key] = quote
        latest = max(variants.values(), key=period_rank)
        candidates = [quote for quote in variants.values()
                      if (quote["currency"], quote["billing_period"]) == (latest["currency"], latest["billing_period"])]
        bounds = [min(candidates, key=lambda quote: quote["amount"]),
                  max(candidates, key=lambda quote: quote.get("amount_max", quote["amount"]))]
        evidence = candidates if profile is not None else bounds
        source_ids = {source_id for quote in evidence for source_id in quote["source_ids"]}
        derived = [quote["living"] for quote in candidates if quote.get("living")]
        quote_summary = {"min": min(quote["amount"] for quote in candidates),
                         "max": max(quote.get("amount_max", quote["amount"]) for quote in candidates),
                         "amounts": sorted({quote["amount"] for quote in candidates}),
                         "currency": latest["currency"], "period": latest["period"],
                         "study_level": level or "",
                         "billing_period": latest["billing_period"], "annual_comparable": all(quote["annual_comparable"] for quote in candidates),
                         "campuses": sorted({quote["campus"] for quote in candidates if quote.get("campus")}),
                         "source_year": latest.get("source_year"),
                         "fee_statuses": sorted({quote["fee_status"] for quote in candidates if quote["fee_status"]}),
                         "fee_codes": sorted({quote["fee_code"] for quote in candidates if quote["fee_code"]}),
                         # Tuition this site multiplies from a published per-term price; published prices are not listed.
                         "term_calculations": [
                             {"tuition": per_term * terms, "per_term": per_term, "terms": terms, "currency": currency}
                             for per_term, terms, currency in sorted({(quote["term_amount"], quote["terms_per_year"], quote["currency"])
                                                                      for quote in candidates if quote.get("term_amount") is not None})
                         ],
                         "fee_status_match": ("not_required" if not any(quote["fee_code"] for quote in candidates)
                                              else "unknown" if fee_status_context in (None, "unknown") else "matched"),
                         "cycle_status": "matched" if period_matches(latest) else "dated_reference" if intended_entry_cycle else "unspecified",
                         "levels": sorted({value for quote in candidates for value in quote["levels"]}),
                         "option_ids": sorted({value for quote in candidates for value in quote["option_ids"]}),
                         "candidate_option_count": len(candidate_ids),
                         "priced_option_count": len({value for quote in candidates for value in quote["option_ids"]}),
                         "exclusions": sorted({item for quote in candidates for item in quote["exclusions"]}),
                         "fact_ids": sorted({quote["fact_id"] for quote in evidence} |
                                            {fact_id for quote in evidence for fact_id in quote.get("living_fact_ids", [])}),
                         "source_urls": [url for sid, url in source_urls_map.items() if sid in source_ids]}
        if basis == "annual_total":
            published_quotes = [quote for quote in candidates if not quote.get("living")]
            quote_summary["published_intervals"] = [
                {"min": quote["amount"], "max": quote.get("amount_max", quote["amount"])}
                for quote in published_quotes
            ]
        if derived:
            quote_summary.pop("amounts")
            quote_summary.update(
                intervals=sorted({(quote["amount"], quote.get("amount_max", quote["amount"])) for quote in candidates}),
                calculation="tuition_plus_living_range", living_period="9 months",
                living_min=min(low for low, _high in derived), living_max=max(high for _low, high in derived))
            quote_summary["intervals"] = [{"min": low, "max": high} for low, high in quote_summary["intervals"]]
            living_references = {quote["living_reference"] for quote in candidates if quote.get("living_reference")}
            if len(living_references) == 1:
                quote_summary["living_reference"] = next(iter(living_references))
        summary[basis] = quote_summary
    return summary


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
    _revision, _institution, entities = _load_institution(institution_id)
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


def _usd_range(quote):
    """Convert an annual quote for budget comparison; other billing periods stay unconverted."""
    if not quote.get("annual_comparable"):
        return None
    if quote["currency"] == "USD":
        return {"min": quote["min"], "max": quote["max"]}
    from app.services.currency import convert
    try:
        return {"min": round(convert(quote["min"], quote["currency"], "USD")), "max": round(convert(quote["max"], quote["currency"], "USD"))}
    except ValueError:
        return None


def selected_costs(institution_id, context):
    """Published reference costs for one resolved selection, with a USD range when the quote is annual."""
    costs = catalog_costs(institution_id, context.get("study_level"), fee_status_context=context.get("fee_status_context"),
                          intended_entry_cycle=context.get("intended_entry_cycle"),
                          study_option_id=context.get("study_option_id"), application_route_id=context.get("application_route_id"))
    for basis in ("annual_total", "tuition"):
        if isinstance(costs.get(basis), dict):
            costs[basis]["usd"] = _usd_range(costs[basis])
    return costs


def get_public_contract(institution_id):
    cached = _load_index()
    summary = cached["summaries"].get(institution_id)
    if summary is None:
        return {"availability": "legacy_unreviewed", "schema_version": "admissions-storage-1.0", "revision": None,
                "study_option_count": None, "study_levels": []}
    return {"availability": "reviewed", "schema_version": "admissions-storage-1.0", "revision": cached["revision"],
            "study_option_count": summary["study_option_count"],
            "study_levels": list(summary["study_levels"])}


def _institution(institution_id):
    revision, institution, indexed = _load_institution(institution_id)
    return {"revision": revision}, institution, indexed


def _option_summary(option):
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


def _route_metadata(route):
    return {**route.get("attributes", {}), **route.get("index_attributes", {})}


def _route_summary(route):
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
            "shared_routes": [{**_route_summary(route), "levels": ["undergraduate"]}
                              for route in shared if study_level in (None, "undergraduate")],
            # A preparatory year applied for through the shared undergraduate application, e.g. NU's Foundation Year.
            "preparation_entries": [_option_summary(option) for option in institution["study_options"]
                                    if option["levels"] == ["preparation"] and shared_ids.intersection(option["route_ids"])
                                    and study_level in (None, "undergraduate", "preparation")],
            "items": [_option_summary(option) for _, option in items[start:start + limit]]}


def _normalized_level(value):
    text = str(value or "").strip().casefold()
    return LEVEL_ALIASES.get(text, text) or None


def _axis(values, selected):
    if not values or not selected:
        return "unknown"
    return "matched" if selected in values else "mismatched"


def _history(row):
    status = row["normalized_status"]
    return status["review"] == "superseded" or status["publication"] == "historical"


def _cycle(value):
    label = str(value or "").strip().casefold()
    localized = re.fullmatch(r"(осенний|весенний) набор (20\d{2})(?: года)?", label)
    if localized:
        return int(localized[2]), "fall" if localized[1] == "осенний" else "spring"
    localized = re.fullmatch(r"(20\d{2}) жылғы (күзгі|көктемгі) қабылдау", label)
    if localized:
        return int(localized[1]), "fall" if localized[2] == "күзгі" else "spring"
    # Plain applicant wording such as "осень 2027" or "2027 күз" names the same intake.
    season = r"(осень|осенью|осенний набор|весна|весной|весенний набор|күз|күзгі|күзі|көктем|көктемгі|көктемі)"
    localized = (re.fullmatch(season + r" (20\d{2})(?: года| г\.?| жыл| жылы)?", label)
                 or re.fullmatch(r"(20\d{2})(?: года| г\.?| жылғы| жыл| жылы)? " + season + r"(?: қабылдау| набор)?", label))
    if localized:
        term, year = (localized[1], localized[2]) if localized[1][0].isalpha() else (localized[2], localized[1])
        return int(year), "fall" if term.startswith(("осен", "күз")) else "spring"
    cycle_parts = label.rsplit(None, 1)
    if len(cycle_parts) == 2 and cycle_parts[1] == "entry":
        label = cycle_parts[0]
    match = re.fullmatch(r"(20\d{2})", label)
    if match:
        return int(match[1]), None
    match = re.fullmatch(r"(fall|autumn|spring)\s+(20\d{2})|(20\d{2})\s+(fall|autumn|spring)", label)
    if match:
        term = match[1] or match[4]
        return int(match[2] or match[3]), "fall" if term == "autumn" else term
    match = re.fullmatch(r"(20\d{2})-(\d{2}|20\d{2})\s+entry", str(value or "").strip().casefold())
    if match:
        first_year = int(match[1])
        last_year = int(match[2]) if len(match[2]) == 4 else 2000 + int(match[2])
        if last_year == first_year + 1:
            return first_year, None
    return None


def _cycle_axis(published, selected):
    if not published or not selected:
        return "unknown"
    if str(published).strip().casefold() == str(selected).strip().casefold():
        return "matched"
    actual, expected = _cycle(published), _cycle(selected)
    if actual is None or expected is None:
        return "unknown"
    if actual[0] != expected[0]:
        return "mismatched"
    if expected[1] and not actual[1]:
        return "unknown"
    if actual[1] and expected[1] and actual[1] != expected[1]:
        return "mismatched"
    return "matched"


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
    return _route_summary(route) if route else None


def route_levels(institution_id: str, route_id: str) -> list[str]:
    """The study levels a route declares, normalized; empty when it declares none."""
    _, _, indexed = _institution(institution_id)
    route = indexed["application_routes"].get(route_id)
    metadata = _route_metadata(route) if route else {}
    values = metadata.get("levels") or metadata.get("study_levels") or []
    values = values if isinstance(values, list) else [values]
    return [level for value in values if (level := _normalized_level(value))]


def single_published_entry_cycle(resolved: dict[str, Any]) -> str:
    """The only entry cycle the resolved path's requirements publish; "" when there are several or none.

    Fee and date records name their own academic years and do not choose the intake.
    """
    requirement_ids = set(resolved.get("fact_groups", {}).get("requirements", []))
    cycles: dict[str, str] = {}
    for row in resolved.get("facts", []):
        value = row.get("scope", {}).get("cycle") if row.get("id") in requirement_ids else None
        key = _entry_cycle_key(value) if isinstance(value, str) else ""
        if key:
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
        "study_level": _normalized_level(profile.get("study_level") or profile.get("studyLevel")),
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
    effective["study_level"] = _normalized_level(effective["study_level"])
    return effective


def resolve_unselected_context(institution_id: str, profile: dict[str, Any] | None = None) -> dict[str, Any]:
    """Return an unresolved context from index.json without loading the institution's full file."""
    cached = _load_index()
    if institution_id not in cached["summaries"]:
        raise InstitutionNotFoundError("Reviewed admissions institution not found")
    effective = _effective_context(institution_id, profile=profile)
    statuses = {
        "option": "unknown",
        "route": "unknown",
        "level": "matched" if effective["study_level"] and effective["study_level"] in LEVELS else "unknown",
    }
    return {
        "institution_id": institution_id,
        "revision": cached["revision"],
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
    available_routes = [_route_summary(indexed["application_routes"][route_id]) for route_id in option["route_ids"]
                        if route_id == effective["application_route_id"] or not set(_route_metadata(indexed["application_routes"][route_id]).get("policy_for_route_ids", [])).intersection(option["route_ids"])] if option else []
    if shared_reading:
        # Without a program, the university's other shared paths (such as a post-offer funding application) stay reachable.
        available_routes = [_route_summary(row) for row in institution["application_routes"]
                            if _route_metadata(row).get("admission_scope") == "institution_wide_undergraduate"]
    selected_option = _option_summary(option) if option else None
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
            "selected_route": _route_summary(route) if route else None, "available_routes": available_routes,
            "facts": facts, "unknowns": unknowns, "fact_groups": groups,
            "sources": [copy.deepcopy(source) for source in institution["sources"] if source["id"] in source_ids],
            "reference_labels": _reference_labels(indexed),
            "history": history, "excluded": excluded}
