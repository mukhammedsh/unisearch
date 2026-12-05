#!/usr/bin/env python3
"""Validate and expand a light admissions dossier (`dossier.json`) into active storage files.

Outputs per institution under `--admissions-dir` (default: `backend/data/admissions`):
- `institutions/<id>.json` (`admissions-storage-1.0`)
- `structured/<id>.json` (`admissions-structured-1.3`)
- `translations/<id>/{eng,rus,kaz}.json` (`schema_version: 2`)
- optional `price_coverage_exceptions.json` and rebuilt `index.json`
- optional `--cutover` update to `backend/data/universities.json` (and `universities_translations.json`)
"""

from __future__ import annotations

import argparse
import copy
import json
import re
import sys
from collections.abc import Mapping, Sequence
from datetime import date
from pathlib import Path
from typing import Any
from urllib.parse import urlparse

from pydantic import ValidationError

REPO = Path(__file__).resolve().parents[2]
BACKEND_DIR = REPO / "backend"
SCRIPTS_DIR = BACKEND_DIR / "scripts"
for _path in (str(BACKEND_DIR), str(SCRIPTS_DIR)):
    if _path not in sys.path:
        sys.path.insert(0, _path)

from app.schemas.admissions_structured import (  # noqa: E402
    STRUCTURED_SCHEMA_VERSION,
    DateRecord,
    MinimumRecord,
    PriceRecord,
    RequirementRecord,
    StructuredFile,
)
from app.services import (  # noqa: E402
    admissions_catalog,
    admissions_editorial,
    admissions_index,
    admissions_structured,
    admissions_structured_common,
    admissions_translations,
)
from atomic_json import write_json_atomic  # noqa: E402
from audit_universities_data import (  # noqa: E402
    DEFAULT_ADMISSIONS_CATALOG_PATH,
    DEFAULT_DATA_PATH,
    DEFAULT_PRICE_COVERAGE_EXCEPTIONS_PATH,
    PRICE_COVERAGE_EXCEPTION_REASONS,
    PRICE_COVERAGE_EXCEPTIONS_SCHEMA,
    PRICE_COVERAGE_OPEN_ENTRIES,
    RETIRED_ADMISSIONS_KEYS,
    _priced_option_ids,
)
from build_admissions_index import rebuild_index, write_atomic  # noqa: E402

LIGHT_DOSSIER_SCHEMA = "admissions-light-dossier-1.0"
DEFAULT_DRAFTS_DIR = REPO / "backend" / "data" / "drafts"
DEFAULT_ADMISSIONS_DIR = DEFAULT_ADMISSIONS_CATALOG_PATH.parent
DEFAULT_VOCABULARY_PATH = DEFAULT_DRAFTS_DIR / "integration" / "vocabulary.json"
DEFAULT_UNIVERSITIES_TRANSLATIONS_PATH = REPO / "backend" / "data" / "universities_translations.json"
DEFAULT_FRONTEND_LOCALIZATION_DIR = REPO / "frontend" / "Localization"

LANGS = ("eng", "rus", "kaz")
LIGHT_TOPICS = frozenset(
    {
        "eligibility",
        "academic_tests",
        "language_tests",
        "documents",
        "application_process",
        "application_windows",
        "tuition",
        "costs",
        "funding",
        "offer_enrollment",
        "admitted_profile",
    }
)
ASSESSED_REQUIREMENT_TOPICS = frozenset({"eligibility", "academic_tests", "language_tests"})
VALID_SUMMARY_SECTIONS = frozenset({"requirements", "application", "deadlines", "costs", "funding"})
VALID_APPLICANT_ROUTES = frozenset({"first_year", "transfer", "graduate"})
VALID_EXCLUSION_OUTCOME_FACTS = ("early_career_salary", "median_earnings_10yr", "salary_by_major")

_INST_ID_RE = re.compile(r"^[a-z0-9][a-z0-9-]*$")
_RECORD_ID_RE = re.compile(r"^[a-z0-9][a-z0-9:._-]*$")
_KIND_ORDER = {"price": 0, "date": 1, "minimum": 2, "requirement": 3}

# Keep in sync with backend/tests/test_admissions_editorial.py so drafts fail before activation.
_DIRECTIVE_RE = re.compile(
    r"^(?:and |but |so )?(?:do not|don't|never |retain|retains|retained as|preserve|preserves|preserved"
    r"|keep |record |mark |label |display |present |show |avoid |reconcile |model |map |seek |show both"
    r"|treat |until resolved|rather than (?:carry|silent|copy))",
    re.I,
)
_RESEARCH_MARKERS_RE = re.compile(
    r"\b(packet [a-c]|dossier|runtime|selectors?|inferred|provenance|snapshot|researched)\b",
    re.I,
)
_RESEARCHER_VOICE_RE = re.compile(
    r"\b(?:[Tt]he|[Tt]his|[Cc]urrent|[Ss]hared) reviewed [A-Za-z0-9]|\bnot establish(?:ed)?\b|\bcannot establish\b|"
    r"\bparent-owned\b|\bexecutable (?:eligibility|immigration)? ?(?:rule|decision)\b|\(see [a-z][a-z0-9]*(?:-[a-z0-9]+){2,}\)"
)
_SKIPPED_EDITORIAL_KEYS = frozenset(
    {
        "provenance",
        "id",
        "source_ids",
        "url",
        "sources",
        "inputs",
        "supporting_records",
        "historical_provenance",
        "dossier_metadata",
    }
)
_BUILTIN_FIELD_LABELS: dict[str, dict[str, str]] = {
    "rus": {
        "availability": "Доступность",
        "cutoff": "Проходной балл",
        "eligibility_note": "Примечание по требованиям",
        "exclusions": "Исключения",
        "food_estimate": "Питание (оценка)",
        "funding_program": "Программа финансирования",
        "funding_type": "Тип финансирования",
        "health_insurance": "Медицинская страховка",
        "housing_estimate": "Проживание (оценка)",
        "international_need": "Политика поддержки иностранных абитуриентов",
        "materials_estimate": "Учебные материалы (оценка)",
        "minima_and_recommendations": "Минимальные и рекомендуемые баллы",
        "note": "Примечание",
        "outcome": "Условия выплаты",
        "personal_estimate": "Личные расходы (оценка)",
        "presence": "Статус требования",
        "required": "Обязательные документы и шаги",
        "student_life_fee": "Студенческий сбор",
        "summary": "Краткое описание",
        "total_before_aid": "Итого до вычета помощи",
        "tuition": "Стоимость обучения",
        "value": "Размер или покрытие",
    },
    "kaz": {
        "availability": "Қолжетімділік",
        "cutoff": "Шекті балл",
        "eligibility_note": "Талаптар бойынша ескерту",
        "exclusions": "Кірмейтін шығындар",
        "food_estimate": "Тамақтану (бағалау)",
        "funding_program": "Қаржыландыру бағдарламасы",
        "funding_type": "Қаржыландыру түрі",
        "health_insurance": "Медициналық сақтандыру",
        "housing_estimate": "Тұру шығыны (бағалау)",
        "international_need": "Шетелдік үміткерлерді қолдау саясаты",
        "materials_estimate": "Оқу материалдары (бағалау)",
        "minima_and_recommendations": "Ең төменгі және ұсынылатын балдар",
        "note": "Ескерту",
        "outcome": "Берілу шарттары",
        "personal_estimate": "Жеке шығындар (бағалау)",
        "presence": "Талап мәртебесі",
        "required": "Міндетті құжаттар мен қадамдар",
        "student_life_fee": "Студенттік алым",
        "summary": "Қысқаша мазмұны",
        "total_before_aid": "Қолдаудан бұрынғы жалпы сома",
        "tuition": "Оқу ақысы",
        "value": "Мөлшері немесе қамтылуы",
    },
}


class DossierExpansionError(ValueError):
    """Raised when a light dossier fails validation or cannot be expanded cleanly."""

    def __init__(self, errors: Sequence[str]):
        self.errors = list(errors)
        preview = "; ".join(self.errors[:15])
        if len(self.errors) > 15:
            preview += f"; ... ({len(self.errors) - 15} more)"
        super().__init__(preview)


def _is_non_empty_str(value: object) -> bool:
    return isinstance(value, str) and bool(value.strip())


def _is_valid_iso_date(value: object) -> bool:
    if not isinstance(value, str) or not re.fullmatch(r"\d{4}-\d{2}-\d{2}", value.strip()):
        return False
    try:
        date.fromisoformat(value.strip())
    except ValueError:
        return False
    return True


def _is_https_url(value: object) -> bool:
    if not isinstance(value, str) or not value.strip():
        return False
    text = value.strip()
    if any(ch.isspace() or ord(ch) > 127 for ch in text):
        return False
    parsed = urlparse(text)
    return parsed.scheme == "https" and bool(parsed.netloc) and parsed.username is None and parsed.password is None


def _unique_ordered(items: Sequence[str]) -> list[str]:
    out: list[str] = []
    seen: set[str] = set()
    for item in items:
        if item not in seen:
            seen.add(item)
            out.append(item)
    return out


def _load_vocabulary(path: Path = DEFAULT_VOCABULARY_PATH) -> tuple[dict[str, str], dict[str, str]]:
    raw = json.loads(path.read_text(encoding="utf-8"))
    pub_map: dict[str, str] = {}
    for canonical, labels in (raw.get("publication") or {}).items():
        pub_map[canonical] = canonical
        for label in labels:
            pub_map[label] = canonical
    rev_map: dict[str, str] = {"not_recorded": "not_recorded"}
    for canonical, labels in (raw.get("review") or {}).items():
        rev_map[canonical] = canonical
        for label in labels:
            rev_map[label] = canonical
    return pub_map, rev_map


def _load_ui_field_labels(localization_dir: Path = DEFAULT_FRONTEND_LOCALIZATION_DIR) -> dict[str, dict[str, str]]:
    out: dict[str, dict[str, str]] = {}
    prefix = "university.admissions.catalog.field."
    for lang in ("rus", "kaz"):
        labels = dict(_BUILTIN_FIELD_LABELS[lang])
        path = localization_dir / lang / "university.json"
        if path.is_file():
            raw = json.loads(path.read_text(encoding="utf-8"))
            if isinstance(raw, dict):
                for key, value in raw.items():
                    if isinstance(key, str) and key.startswith(prefix) and isinstance(value, str) and value.strip():
                        labels.setdefault(key[len(prefix) :], value.strip())
        out[lang] = labels
    return out


def _validate_trilingual_dict(
    node: object,
    label: str,
    errors: list[str],
    *,
    required_langs: tuple[str, ...] = LANGS,
) -> dict[str, str]:
    if not isinstance(node, dict):
        errors.append(f"{label} must be an object with keys {list(required_langs)}")
        return {}
    out: dict[str, str] = {}
    for lang in required_langs:
        val = node.get(lang)
        if not _is_non_empty_str(val):
            errors.append(f"{label}.{lang} must be a non-empty string")
        else:
            out[lang] = str(val).strip()
    return out


def _normalize_scope(
    raw_scope: object,
    label: str,
    option_ids: set[str],
    route_ids: set[str],
    errors: list[str],
) -> dict[str, Any]:
    if not isinstance(raw_scope, dict):
        errors.append(f"{label} must be an object")
        return {
            "option_ids": [],
            "route_ids": [],
            "levels": [],
            "applicant_categories": [],
            "cycle": None,
            "fee_status": [],
            "additional_dimensions": {},
        }
    opt_list = raw_scope.get("option_ids", [])
    rt_list = raw_scope.get("route_ids", [])
    lvl_list = raw_scope.get("levels", [])
    app_cats = raw_scope.get("applicant_categories", [])
    fee_status = raw_scope.get("fee_status", [])
    cycle = raw_scope.get("cycle", None)
    extra_dims = raw_scope.get("additional_dimensions", {})
    if not isinstance(opt_list, list) or not all(isinstance(x, str) and x for x in opt_list):
        errors.append(f"{label}.option_ids must be a list of non-empty strings")
        opt_list = []
    elif unknown := sorted(set(opt_list) - option_ids):
        errors.append(f"{label}.option_ids references unknown study options: {unknown}")
    if not isinstance(rt_list, list) or not all(isinstance(x, str) and x for x in rt_list):
        errors.append(f"{label}.route_ids must be a list of non-empty strings")
        rt_list = []
    elif unknown := sorted(set(rt_list) - route_ids):
        errors.append(f"{label}.route_ids references unknown application routes: {unknown}")
    if not isinstance(lvl_list, list) or not all(isinstance(x, str) and x in admissions_catalog.LEVELS for x in lvl_list):
        errors.append(f"{label}.levels must contain canonical study levels only")
        lvl_list = []
    if not isinstance(app_cats, list) or not all(isinstance(x, str) and x.strip() for x in app_cats):
        errors.append(f"{label}.applicant_categories must be a list of non-empty strings")
        app_cats = []
    if not isinstance(fee_status, list) or not all(isinstance(x, str) and x.strip() for x in fee_status):
        errors.append(f"{label}.fee_status must be a list of non-empty strings")
        fee_status = []
    if cycle is not None and not isinstance(cycle, str):
        errors.append(f"{label}.cycle must be a string or null")
        cycle = None
    if not isinstance(extra_dims, dict):
        errors.append(f"{label}.additional_dimensions must be an object")
        extra_dims = {}
    return {
        "option_ids": _unique_ordered(opt_list),
        "route_ids": _unique_ordered(rt_list),
        "levels": _unique_ordered(lvl_list),
        "applicant_categories": [str(x).strip() for x in app_cats],
        "cycle": cycle.strip() if isinstance(cycle, str) and cycle.strip() else None,
        "fee_status": _unique_ordered(fee_status),
        "additional_dimensions": copy.deepcopy(extra_dims),
    }


def _build_fact_value(raw_fact: Mapping[str, Any], summary_eng: str) -> Any:
    """Derive expanded `fact['value']`, defaulting cleanly to `summary.eng` when structured value is omitted."""
    if "value" in raw_fact and raw_fact["value"] is not None:
        return copy.deepcopy(raw_fact["value"])

    constructed: dict[str, Any] = {}
    if isinstance(raw_fact.get("required_documents"), list):
        constructed["required"] = list(raw_fact["required_documents"])
    if _is_non_empty_str(raw_fact.get("international_need")):
        constructed["international_need"] = str(raw_fact["international_need"]).strip()
    if _is_non_empty_str(raw_fact.get("funding_program")):
        constructed["funding_program"] = str(raw_fact["funding_program"]).strip()
        if _is_non_empty_str(raw_fact.get("funding_type")):
            constructed["funding_type"] = str(raw_fact["funding_type"]).strip()
        if _is_non_empty_str(raw_fact.get("availability")):
            constructed["availability"] = str(raw_fact["availability"]).strip()
        if _is_non_empty_str(raw_fact.get("eligibility_note")):
            constructed["eligibility_note"] = str(raw_fact["eligibility_note"]).strip()
        if _is_non_empty_str(raw_fact.get("funding_value")):
            constructed["value"] = str(raw_fact["funding_value"]).strip()
        if _is_non_empty_str(raw_fact.get("outcome")):
            constructed["outcome"] = str(raw_fact["outcome"]).strip()
    if isinstance(raw_fact.get("budget_breakdown"), dict):
        constructed.update(copy.deepcopy(raw_fact["budget_breakdown"]))
    if constructed:
        if summary_eng and "summary" not in constructed and "required" not in constructed:
            constructed["summary"] = summary_eng
        return constructed
    return summary_eng


def _collect_applicant_strings(value: Any) -> list[str]:
    strings: list[str] = []

    def walk(node: Any) -> None:
        if isinstance(node, dict):
            for key, item in node.items():
                if key not in _SKIPPED_EDITORIAL_KEYS and key not in admissions_editorial.OFFICIAL_TEXT_KEYS:
                    walk(item)
        elif isinstance(node, list):
            for item in node:
                walk(item)
        elif isinstance(node, str) and node.strip():
            strings.append(node)

    walk(value)
    return strings


def _check_editorial_voice(
    institution_payload: Mapping[str, Any],
    structured_dicts: Sequence[Mapping[str, Any]],
    errors: list[str],
) -> None:
    """Reject maintainer directives and researcher voice before expanding runtime data."""
    notes = admissions_editorial._load()
    listed_clauses = set(notes["clauses"]["eng"])
    eng_clauses = notes["clauses"]["eng"]
    eng_rewrites = notes["rewrites"]["eng"]

    candidates = [
        *_collect_applicant_strings(
            [institution_payload[k] for k in ("facts", "unknowns", "study_options", "application_routes")]
        ),
        *[
            cond
            for rec in structured_dicts
            if rec.get("kind") == "minimum"
            for cond in (rec.get("remaining_conditions") or [])
            if isinstance(cond, str)
        ],
    ]
    seen_issues: set[str] = set()
    for text in candidates:
        if text.startswith("https://"):
            continue
        for piece in admissions_editorial.CLAUSE_SPLIT.split(text):
            clause = admissions_editorial.clause_core(piece)
            if clause in listed_clauses:
                issue = f"editorial maintainer clause not allowed in light dossier: {clause!r}"
                if issue not in seen_issues:
                    seen_issues.add(issue)
                    errors.append(issue)
            if " " in clause and (_DIRECTIVE_RE.match(clause) or _RESEARCH_MARKERS_RE.search(clause)):
                issue = f"editorial directive or research marker in light dossier prose: {clause!r}"
                if issue not in seen_issues:
                    seen_issues.add(issue)
                    errors.append(issue)
        cleaned = admissions_editorial.clean_text(text, eng_clauses, eng_rewrites)
        for piece in admissions_editorial.CLAUSE_SPLIT.split(cleaned):
            match = _RESEARCHER_VOICE_RE.search(piece)
            if match:
                issue = f"researcher-voice wording {match.group(0)!r} in light dossier prose: {piece!r}"
                if issue not in seen_issues:
                    seen_issues.add(issue)
                    errors.append(issue)


def _strip_award_suffix(translated_title: str, original_eng_title: str, awards: Sequence[str]) -> str:
    match = re.search(r" \(([^()]+)\)$", original_eng_title.strip())
    if match:
        suffix = match.group(1)
        if any(a.lower() == suffix.lower() for a in awards):
            tr_suffix = f" ({suffix})"
            if translated_title.endswith(tr_suffix):
                return translated_title[: -len(tr_suffix)].strip()
            tr_match = re.search(r" \(([^()]+)\)$", translated_title.strip())
            if tr_match and tr_match.group(1).lower() == suffix.lower():
                return translated_title[: tr_match.start()].strip()
    return translated_title.strip()


def _default_summary_sections(raw_fact: Mapping[str, Any], scope: Mapping[str, Any]) -> list[str]:
    summary_obj = raw_fact.get("summary") or {}
    if isinstance(summary_obj, dict) and isinstance(summary_obj.get("sections"), list) and summary_obj["sections"]:
        return _unique_ordered([str(s).strip() for s in summary_obj["sections"] if str(s).strip()])
    topic = str(raw_fact.get("topic") or "")
    has_link = bool(scope.get("option_ids") or scope.get("route_ids"))
    if topic == "offer_enrollment" and not has_link:
        return ["requirements"]
    mapping = {
        "eligibility": ["requirements"],
        "academic_tests": ["requirements"],
        "language_tests": ["requirements"],
        "admitted_profile": ["requirements"],
        "documents": ["application"],
        "application_process": ["application"],
        "offer_enrollment": ["application"],
        "application_windows": ["deadlines"],
        "tuition": ["costs"],
        "costs": ["costs"],
        "funding": ["funding"],
    }
    return mapping.get(topic, ["requirements"])


def _validate_and_normalize_dossier(
    dossier: object,
    dossier_path: Path,
    pub_vocab: Mapping[str, str],
    rev_vocab: Mapping[str, str],
) -> tuple[dict[str, Any], dict[str, Any], list[Any], dict[str, dict[str, str]], list[str]]:
    """Validate `dossier.json` and return expanded institution, raw summary sections, structured records, price exceptions, errors."""
    errors: list[str] = []
    if not isinstance(dossier, dict):
        return {}, {}, [], {}, ["dossier.json root must be a JSON object"]

    if dossier.get("schema_version") != LIGHT_DOSSIER_SCHEMA:
        errors.append(f"schema_version must be {LIGHT_DOSSIER_SCHEMA!r}")

    inst_raw = dossier.get("institution")
    inst_id = ""
    official_name = ""
    inst_attrs: dict[str, Any] = {}
    if not isinstance(inst_raw, dict):
        errors.append("institution must be an object")
    else:
        raw_id = inst_raw.get("id")
        if not isinstance(raw_id, str) or not _INST_ID_RE.fullmatch(raw_id):
            errors.append("institution.id must match ^[a-z0-9][a-z0-9-]*$")
        else:
            inst_id = raw_id
        if not _is_non_empty_str(inst_raw.get("official_name")):
            errors.append("institution.official_name must be a non-empty string")
        else:
            official_name = str(inst_raw["official_name"]).strip()
        raw_attrs = inst_raw.get("attributes", {})
        if not isinstance(raw_attrs, dict):
            errors.append("institution.attributes must be an object when present")
        else:
            inst_attrs = copy.deepcopy(raw_attrs)

    snap_raw = dossier.get("snapshot")
    snapshot: dict[str, Any] = {}
    if not isinstance(snap_raw, dict):
        errors.append("snapshot must be an object")
    else:
        if not _is_valid_iso_date(snap_raw.get("checked_at")):
            errors.append("snapshot.checked_at must be a valid YYYY-MM-DD date")
        if snap_raw.get("reviewed_at") is not None and not _is_valid_iso_date(snap_raw.get("reviewed_at")):
            errors.append("snapshot.reviewed_at must be a valid YYYY-MM-DD date or null")
        snapshot = copy.deepcopy(snap_raw)
        snapshot.setdefault("standard", LIGHT_DOSSIER_SCHEMA)

    # Validate sources
    raw_sources = dossier.get("sources")
    expanded_sources: list[dict[str, Any]] = []
    source_ids: set[str] = set()
    if not isinstance(raw_sources, list) or not raw_sources:
        errors.append("sources must be a non-empty list")
    else:
        for idx, src in enumerate(raw_sources):
            label = f"sources[{idx}]"
            if not isinstance(src, dict):
                errors.append(f"{label} must be an object")
                continue
            sid = src.get("id")
            if not _is_non_empty_str(sid):
                errors.append(f"{label}.id must be a non-empty string")
                continue
            sid = str(sid).strip()
            if sid in source_ids:
                errors.append(f"duplicate source ID {sid!r}")
                continue
            source_ids.add(sid)
            if not _is_https_url(src.get("url")):
                errors.append(f"{label} ({sid}) url must be a valid ASCII https:// URL")
            if not _is_non_empty_str(src.get("title")):
                errors.append(f"{label} ({sid}) title must be a non-empty string")
            chk = src.get("checked_at")
            if chk is not None and not _is_valid_iso_date(chk):
                errors.append(f"{label} ({sid}) checked_at must be YYYY-MM-DD or null")
            attrs = src.get("attributes", {})
            if not isinstance(attrs, dict):
                errors.append(f"{label} ({sid}) attributes must be an object")
                attrs = {}
            tr = src.get("translations")
            if tr is not None and not isinstance(tr, dict):
                errors.append(f"{label} ({sid}) translations must be an object")
            expanded_sources.append(
                {
                    "id": sid,
                    "url": str(src.get("url") or "").strip(),
                    "title": str(src.get("title") or "").strip(),
                    "checked_at": chk.strip() if isinstance(chk, str) else None,
                    "attributes": copy.deepcopy(attrs),
                }
            )

    # First pass collect study_option IDs and route IDs so cross-refs can validate either ordering.
    raw_options = dossier.get("study_options")
    raw_routes = dossier.get("application_routes")
    option_ids: set[str] = set()
    route_ids: set[str] = set()
    if not isinstance(raw_options, list) or not raw_options:
        errors.append("study_options must be a non-empty list")
        raw_options = []
    else:
        for idx, opt in enumerate(raw_options):
            if isinstance(opt, dict) and _is_non_empty_str(opt.get("id")):
                oid = str(opt["id"]).strip()
                if oid in option_ids:
                    errors.append(f"duplicate study_option ID {oid!r}")
                option_ids.add(oid)
            else:
                errors.append(f"study_options[{idx}].id must be a non-empty string")

    if not isinstance(raw_routes, list):
        errors.append("application_routes must be a list")
        raw_routes = []
    else:
        for idx, rt in enumerate(raw_routes):
            if isinstance(rt, dict) and _is_non_empty_str(rt.get("id")):
                rid = str(rt["id"]).strip()
                if rid in route_ids:
                    errors.append(f"duplicate application_route ID {rid!r}")
                route_ids.add(rid)
            else:
                errors.append(f"application_routes[{idx}].id must be a non-empty string")

    # Gather symmetrical option <-> route links
    opt_links: dict[str, list[str]] = {oid: [] for oid in option_ids}
    route_links: dict[str, list[str]] = {rid: [] for rid in route_ids}

    for idx, opt in enumerate(raw_options):
        if not isinstance(opt, dict) or not _is_non_empty_str(opt.get("id")):
            continue
        oid = str(opt["id"]).strip()
        declared_routes = opt.get("route_ids", [])
        if not isinstance(declared_routes, list) or not all(isinstance(r, str) and r for r in declared_routes):
            errors.append(f"study_options[{idx}] ({oid}) route_ids must be a list of non-empty strings")
            continue
        for rid in declared_routes:
            if rid not in route_ids:
                errors.append(f"study_options[{idx}] ({oid}) references unknown route_id {rid!r}")
            else:
                opt_links[oid].append(rid)
                route_links[rid].append(oid)

    for idx, rt in enumerate(raw_routes):
        if not isinstance(rt, dict) or not _is_non_empty_str(rt.get("id")):
            continue
        rid = str(rt["id"]).strip()
        declared_opts = rt.get("option_ids")
        if not isinstance(declared_opts, list) or not all(isinstance(o, str) and o for o in declared_opts):
            errors.append(f"application_routes[{idx}] ({rid}) option_ids must be a list of non-empty strings")
            continue
        for oid in declared_opts:
            if oid not in option_ids:
                errors.append(f"application_routes[{idx}] ({rid}) references unknown option_id {oid!r}")
            else:
                route_links[rid].append(oid)
                opt_links[oid].append(rid)

    # Expand study_options
    expanded_options: list[dict[str, Any]] = []
    for idx, opt in enumerate(raw_options):
        if not isinstance(opt, dict):
            errors.append(f"study_options[{idx}] must be an object")
            continue
        oid = str(opt.get("id") or "").strip()
        title = str(opt.get("title") or "").strip()
        if not title:
            errors.append(f"study_options[{idx}] ({oid}) title must be non-empty")
        levels = opt.get("levels")
        if not isinstance(levels, list) or not levels or not all(isinstance(lv, str) and lv in admissions_catalog.LEVELS for lv in levels):
            errors.append(f"study_options[{idx}] ({oid}) levels must be non-empty canonical study levels")
            levels = []
        awards = opt.get("awards")
        if not isinstance(awards, list) or not all(isinstance(a, str) and a.strip() for a in awards):
            errors.append(f"study_options[{idx}] ({oid}) awards must be a list of non-empty strings")
            awards = []
        entry = opt.get("entry")
        if entry not in admissions_catalog.ENTRY_VALUES:
            errors.append(f"study_options[{idx}] ({oid}) entry {entry!r} is invalid")
        parent_opt = opt.get("parent_option_id", None)
        if parent_opt is not None and (not isinstance(parent_opt, str) or parent_opt not in option_ids or parent_opt == oid):
            errors.append(f"study_options[{idx}] ({oid}) parent_option_id {parent_opt!r} is invalid")
        opt_srcs = opt.get("source_ids")
        if not isinstance(opt_srcs, list) or not opt_srcs or not all(isinstance(s, str) and s in source_ids for s in opt_srcs):
            errors.append(f"study_options[{idx}] ({oid}) source_ids must be non-empty valid source IDs")
            opt_srcs = []
        linked_routes = _unique_ordered(opt_links.get(oid, []))
        if entry == "no_admission" and linked_routes:
            errors.append(f"study_options[{idx}] ({oid}) has entry='no_admission' and cannot link to routes {linked_routes}")

        attrs = copy.deepcopy(opt.get("attributes") if isinstance(opt.get("attributes"), dict) else {})
        if "course_url" in opt and opt["course_url"] is not None:
            if not _is_https_url(opt["course_url"]):
                errors.append(f"study_options[{idx}] ({oid}) course_url must be https://")
            else:
                attrs["course_url"] = str(opt["course_url"]).strip()
        if "format" in opt and opt["format"] is not None:
            if not isinstance(opt["format"], dict):
                errors.append(f"study_options[{idx}] ({oid}) format must be an object")
            else:
                attrs["format"] = copy.deepcopy(opt["format"])
        if "search_aliases" in opt and opt["search_aliases"] is not None:
            aliases = opt["search_aliases"]
            if not isinstance(aliases, list) or not all(isinstance(a, str) and a.strip() for a in aliases):
                errors.append(f"study_options[{idx}] ({oid}) search_aliases must be a list of non-empty strings")
            else:
                attrs["search_aliases"] = [str(a).strip() for a in aliases]

        evidence_profiles: list[dict[str, Any]] = []
        overview = opt.get("overview")
        if overview is not None:
            ov_texts = _validate_trilingual_dict(overview, f"study_options[{idx}] ({oid}).overview", errors)
            if "eng" in ov_texts:
                evidence_profiles.append(
                    {
                        "evidence_file": "dossier.json",
                        "original_id": oid,
                        "source_ids": _unique_ordered(opt_srcs),
                        "attributes": {"description": {"text": ov_texts["eng"]}},
                    }
                )

        expanded_options.append(
            {
                "id": oid,
                "title": title,
                "levels": _unique_ordered(levels),
                "awards": [str(a).strip() for a in awards],
                "route_ids": linked_routes,
                "parent_option_id": parent_opt,
                "source_ids": _unique_ordered(opt_srcs),
                "fact_ids": [],
                "evidence_profiles": evidence_profiles,
                "attributes": attrs,
                "entry": entry if entry in admissions_catalog.ENTRY_VALUES else "unresolved",
            }
        )

    # Expand application_routes
    expanded_routes: list[dict[str, Any]] = []
    for idx, rt in enumerate(raw_routes):
        if not isinstance(rt, dict):
            errors.append(f"application_routes[{idx}] must be an object")
            continue
        rid = str(rt.get("id") or "").strip()
        title = str(rt.get("title") or "").strip()
        if not title:
            errors.append(f"application_routes[{idx}] ({rid}) title must be non-empty")
        classification = rt.get("classification")
        if not _is_non_empty_str(classification):
            errors.append(f"application_routes[{idx}] ({rid}) classification must be non-empty")
        entry = rt.get("entry")
        if entry not in admissions_catalog.ENTRY_VALUES:
            errors.append(f"application_routes[{idx}] ({rid}) entry {entry!r} is invalid")
        app_route = rt.get("applicant_route", None)
        if app_route is not None and app_route not in VALID_APPLICANT_ROUTES:
            errors.append(f"application_routes[{idx}] ({rid}) applicant_route {app_route!r} must be first_year/transfer/graduate/null")
        rt_srcs = rt.get("source_ids")
        if not isinstance(rt_srcs, list) or not rt_srcs or not all(isinstance(s, str) and s in source_ids for s in rt_srcs):
            errors.append(f"application_routes[{idx}] ({rid}) source_ids must be non-empty valid source IDs")
            rt_srcs = []
        shared_policy_ctx = rt.get("shared_policy_context_ids", [])
        if not isinstance(shared_policy_ctx, list) or not all(isinstance(x, str) and x in route_ids for x in shared_policy_ctx):
            errors.append(f"application_routes[{idx}] ({rid}) shared_policy_context_ids must reference known routes")
            shared_policy_ctx = []
        policy_for = rt.get("policy_for_route_ids", [])
        if not isinstance(policy_for, list) or not all(isinstance(x, str) and x in route_ids for x in policy_for):
            errors.append(f"application_routes[{idx}] ({rid}) policy_for_route_ids must reference known routes")
            policy_for = []

        attrs = copy.deepcopy(rt.get("attributes") if isinstance(rt.get("attributes"), dict) else {})
        if rt.get("application_url") is not None:
            if not _is_https_url(rt["application_url"]):
                errors.append(f"application_routes[{idx}] ({rid}) application_url must be https:// or null")
            else:
                attrs["application_url"] = str(rt["application_url"]).strip()
        if rt.get("admission_scope") is not None:
            if rt["admission_scope"] != "institution_wide_undergraduate":
                errors.append(f"application_routes[{idx}] ({rid}) admission_scope may only be 'institution_wide_undergraduate'")
            else:
                attrs["admission_scope"] = "institution_wide_undergraduate"
        if policy_for:
            attrs["policy_for_route_ids"] = _unique_ordered(policy_for)

        expanded_routes.append(
            {
                "id": rid,
                "title": title,
                "classification": str(classification or "").strip(),
                "target": rt.get("target") if isinstance(rt.get("target"), str) else title,
                "destination": rt.get("destination") if isinstance(rt.get("destination"), str) or rt.get("destination") is None else None,
                "shared_form_family": rt.get("shared_form_family") if isinstance(rt.get("shared_form_family"), str) or rt.get("shared_form_family") is None else None,
                "option_ids": _unique_ordered(route_links.get(rid, [])),
                "fact_ids": [],
                "source_ids": _unique_ordered(rt_srcs),
                "shared_policy_context_ids": _unique_ordered(shared_policy_ctx),
                "provenance": {
                    "evidence_file": "dossier.json",
                    "original_id": rid,
                    "original_scope": None,
                    "original_source_ids": _unique_ordered(rt_srcs),
                },
                "attributes": attrs,
                "index_attributes": {},
                "entry": entry if entry in admissions_catalog.ENTRY_VALUES else "unresolved",
                "applicant_route": app_route,
            }
        )

    # First pass collect fact IDs & build expanded facts (needed before resolving records / cross-fact hashes)
    raw_facts = dossier.get("facts")
    if not isinstance(raw_facts, list):
        errors.append("facts must be a list")
        raw_facts = []

    fact_ids: set[str] = set()
    for idx, rf in enumerate(raw_facts):
        if isinstance(rf, dict) and _is_non_empty_str(rf.get("id")):
            fid = str(rf["id"]).strip()
            if not _RECORD_ID_RE.fullmatch(fid):
                errors.append(f"facts[{idx}].id {fid!r} must match ^[a-z0-9][a-z0-9:._-]*$")
            if fid in fact_ids:
                errors.append(f"duplicate fact ID {fid!r}")
            fact_ids.add(fid)
        else:
            errors.append(f"facts[{idx}].id must be a non-empty string")

    expanded_facts: list[dict[str, Any]] = []
    fact_by_id: dict[str, dict[str, Any]] = {}
    option_fact_ids: dict[str, list[str]] = {oid: [] for oid in option_ids}
    route_fact_ids: dict[str, list[str]] = {rid: [] for rid in route_ids}

    for idx, rf in enumerate(raw_facts):
        if not isinstance(rf, dict):
            errors.append(f"facts[{idx}] must be an object")
            continue
        fid = str(rf.get("id") or "").strip()
        topic = rf.get("topic")
        if topic not in LIGHT_TOPICS:
            errors.append(f"facts[{idx}] ({fid}) invalid topic {topic!r}; expected one of {sorted(LIGHT_TOPICS)}")
        raw_topics = rf.get("topics", [])
        if not isinstance(raw_topics, list) or not all(isinstance(t, str) and t in LIGHT_TOPICS for t in raw_topics):
            errors.append(f"facts[{idx}] ({fid}) topics must be a list of valid closed topics")
            raw_topics = []
        if (topic == "admitted_profile" or "admitted_profile" in raw_topics) and (
            {"minimums", "requirements"} & set(rf)
            or topic in ASSESSED_REQUIREMENT_TOPICS
            or any(t in ASSESSED_REQUIREMENT_TOPICS for t in raw_topics)
        ):
            errors.append(f"facts[{idx}] ({fid}) admitted_profile cannot carry minimums/requirements or mix with assessed topics")

        scope = _normalize_scope(rf.get("scope"), f"facts[{idx}] ({fid}).scope", option_ids, route_ids, errors)
        for oid in scope["option_ids"]:
            option_fact_ids[oid].append(fid)
        for rid in scope["route_ids"]:
            route_fact_ids[rid].append(fid)

        raw_pub = rf.get("publication_status")
        raw_rev = rf.get("review_status")
        if raw_pub not in pub_vocab:
            errors.append(f"facts[{idx}] ({fid}) unrecognized publication_status {raw_pub!r}")
        if raw_rev not in rev_vocab:
            errors.append(f"facts[{idx}] ({fid}) unrecognized review_status {raw_rev!r}")
        norm_pub = pub_vocab.get(str(raw_pub or ""), "unknown")
        norm_rev = rev_vocab.get(str(raw_rev or ""), "not_recorded")

        if not _is_valid_iso_date(rf.get("checked_at")):
            errors.append(f"facts[{idx}] ({fid}) checked_at must be YYYY-MM-DD")

        f_srcs = rf.get("source_ids")
        if not isinstance(f_srcs, list) or not f_srcs or not all(isinstance(s, str) and s in source_ids for s in f_srcs):
            errors.append(f"facts[{idx}] ({fid}) source_ids must be non-empty valid source IDs")
            f_srcs = []

        sum_obj = rf.get("summary")
        summaries = _validate_trilingual_dict(sum_obj, f"facts[{idx}] ({fid}).summary", errors)
        if isinstance(sum_obj, dict) and "sections" in sum_obj:
            secs = sum_obj["sections"]
            if not isinstance(secs, list) or not secs or not all(isinstance(s, str) and s in _VALID_SUMMARY_SECTIONS for s in secs):
                errors.append(f"facts[{idx}] ({fid}).summary.sections must be non-empty subset of {sorted(_VALID_SUMMARY_SECTIONS)}")

        rel_ids = rf.get("related_fact_ids", [])
        if not isinstance(rel_ids, list) or not all(isinstance(x, str) and x in fact_ids for x in rel_ids):
            errors.append(f"facts[{idx}] ({fid}) related_fact_ids must reference existing facts")
            rel_ids = []

        if isinstance(rf.get("required_documents"), list) and "required_documents_translations" in rf:
            rdt = rf["required_documents_translations"]
            for lang in ("rus", "kaz"):
                if not isinstance(rdt, dict) or not isinstance(rdt.get(lang), list) or len(rdt[lang]) != len(rf["required_documents"]):
                    errors.append(f"facts[{idx}] ({fid}).required_documents_translations.{lang} must match length of required_documents")

        period = rf.get("period", None)
        if period is not None and not isinstance(period, (str, dict)):
            errors.append(f"facts[{idx}] ({fid}) period must be a string, object, or null")
        elif isinstance(period, dict) and not _is_non_empty_str(period.get("label")):
            errors.append(f"facts[{idx}] ({fid}) period object must include non-empty 'label'")

        attrs = copy.deepcopy(rf.get("attributes") if isinstance(rf.get("attributes"), dict) else {})
        conflict_res = rf.get("conflict_resolution")
        if isinstance(conflict_res, dict):
            res_reason = str(conflict_res.get("reason") or "").strip()
            res_next = str(conflict_res.get("next_official_step") or "").strip()
            if not res_reason or not res_next:
                errors.append(f"facts[{idx}] ({fid}) conflict_resolution requires non-empty reason and next_official_step")
            else:
                attrs["resolution"] = {"reason": res_reason, "next_official_step": res_next}

        expanded_fact = {
            "id": fid,
            "topic": topic or "eligibility",
            "topics": _unique_ordered([str(t) for t in raw_topics if t != topic]),
            "scope": scope,
            "value": _build_fact_value(rf, summaries.get("eng", "")),
            "conditions": copy.deepcopy(rf.get("conditions", None)),
            "conditions_and_exceptions": copy.deepcopy(rf.get("conditions_and_exceptions", None)),
            "exceptions": copy.deepcopy(rf.get("exceptions", None)),
            "source_ids": _unique_ordered(f_srcs),
            "publication_status": raw_pub,
            "review_status": raw_rev,
            "checked_at": str(rf.get("checked_at") or "").strip(),
            "content_reviewed_at": None,
            "period": copy.deepcopy(period),
            "related_fact_ids": _unique_ordered(rel_ids),
            "provenance": {
                "evidence_file": "dossier.json",
                "original_id": fid,
                "original_scope": None,
                "original_source_ids": _unique_ordered(f_srcs),
            },
            "attributes": attrs,
            "index_attributes": {},
            "normalized_status": {"publication": norm_pub, "review": norm_rev},
        }
        expanded_facts.append(expanded_fact)
        if fid:
            fact_by_id[fid] = expanded_fact

    for opt in expanded_options:
        opt["fact_ids"] = _unique_ordered(option_fact_ids.get(opt["id"], []))
    for rt in expanded_routes:
        rt["fact_ids"] = _unique_ordered(route_fact_ids.get(rt["id"], []))

    # Expand unknowns
    raw_unknowns = dossier.get("unknowns", [])
    if not isinstance(raw_unknowns, list):
        errors.append("unknowns must be a list")
        raw_unknowns = []
    expanded_unknowns: list[dict[str, Any]] = []
    unk_ids: set[str] = set()
    for idx, ru in enumerate(raw_unknowns):
        if not isinstance(ru, dict):
            errors.append(f"unknowns[{idx}] must be an object")
            continue
        uid = str(ru.get("id") or "").strip()
        if not uid:
            errors.append(f"unknowns[{idx}].id must be non-empty")
        elif uid in unk_ids or uid in fact_ids:
            errors.append(f"duplicate unknown/fact ID {uid!r}")
        unk_ids.add(uid)
        reasons = _validate_trilingual_dict(ru.get("reason"), f"unknowns[{idx}] ({uid}).reason", errors)
        steps = _validate_trilingual_dict(ru.get("official_next_step"), f"unknowns[{idx}] ({uid}).official_next_step", errors)
        scope = _normalize_scope(ru.get("scope"), f"unknowns[{idx}] ({uid}).scope", option_ids, route_ids, errors)
        u_srcs = ru.get("source_ids", [])
        if not isinstance(u_srcs, list) or not all(isinstance(s, str) and s in source_ids for s in u_srcs):
            errors.append(f"unknowns[{idx}] ({uid}) source_ids must reference known sources")
            u_srcs = []
        if not _is_valid_iso_date(ru.get("checked_at")):
            errors.append(f"unknowns[{idx}] ({uid}) checked_at must be YYYY-MM-DD")
        raw_pub = ru.get("publication_status", "not_found")
        raw_rev = ru.get("review_status", "verified")
        if raw_pub not in pub_vocab:
            errors.append(f"unknowns[{idx}] ({uid}) unrecognized publication_status {raw_pub!r}")
        if raw_rev not in rev_vocab:
            errors.append(f"unknowns[{idx}] ({uid}) unrecognized review_status {raw_rev!r}")
        expanded_unknowns.append(
            {
                "id": uid,
                "reason": reasons.get("eng", ""),
                "official_next_step": steps.get("eng", ""),
                "scope": scope,
                "source_ids": _unique_ordered(u_srcs),
                "publication_status": raw_pub,
                "review_status": raw_rev,
                "checked_at": str(ru.get("checked_at") or "").strip(),
                "content_reviewed_at": None,
                "provenance": {
                    "evidence_file": "dossier.json",
                    "original_id": uid,
                    "original_scope": None,
                    "original_source_ids": _unique_ordered(u_srcs),
                },
                "attributes": {},
                "index_attributes": {},
                "normalized_status": {
                    "publication": pub_vocab.get(str(raw_pub), "unknown"),
                    "review": rev_vocab.get(str(raw_rev), "not_recorded"),
                },
            }
        )

    # Validate price_coverage_exceptions block in dossier
    raw_exc = dossier.get("price_coverage_exceptions")
    price_exceptions: dict[str, dict[str, str]] = {}
    if raw_exc is not None:
        if not isinstance(raw_exc, dict):
            errors.append("price_coverage_exceptions must be an object")
        else:
            for oid, entry in raw_exc.items():
                if oid not in option_ids:
                    errors.append(f"price_coverage_exceptions references unknown option_id {oid!r}")
                    continue
                if not isinstance(entry, dict) or entry.get("reason") not in PRICE_COVERAGE_EXCEPTION_REASONS or not _is_non_empty_str(entry.get("note")):
                    errors.append(f"price_coverage_exceptions[{oid!r}] requires closed reason and non-empty note")
                    continue
                price_exceptions[oid] = {"reason": str(entry["reason"]), "note": str(entry["note"]).strip()}

    # Validate optional institution_updates
    raw_updates = dossier.get("institution_updates")
    if raw_updates is not None:
        if not isinstance(raw_updates, dict):
            errors.append("institution_updates must be an object")
        else:
            stats = raw_updates.get("admission_statistics")
            if stats is not None:
                if not isinstance(stats, dict):
                    errors.append("institution_updates.admission_statistics must be an object or null")
                else:
                    if stats.get("measure") not in ("admitted", "offers"):
                        errors.append("institution_updates.admission_statistics.measure must be 'admitted' or 'offers'")
                    if not _is_non_empty_str(stats.get("source")) or not _is_https_url(stats.get("source_url")) or not _is_valid_iso_date(stats.get("checked_at")):
                        errors.append("institution_updates.admission_statistics requires source, https source_url, and checked_at date")
            for block_key in ("enrollment_breakdown", "housing"):
                block = raw_updates.get(block_key)
                if block is not None:
                    if not isinstance(block, dict):
                        errors.append(f"institution_updates.{block_key} must be an object or null")
                    elif not _is_non_empty_str(block.get("source")) or not _is_https_url(block.get("source_url")) or not _is_valid_iso_date(block.get("checked_at")):
                        errors.append(f"institution_updates.{block_key} requires source, https source_url, and checked_at date")

    rel_dossier_path = (
        dossier_path.resolve().relative_to(REPO).as_posix()
        if dossier_path.resolve().is_relative_to(REPO / "backend" / "data" / "drafts")
        else f"backend/data/drafts/{inst_id or 'unknown'}/{dossier_path.name}"
    )
    raw_bytes = json.dumps(dossier, ensure_ascii=False, sort_keys=True).encode("utf-8")
    if dossier_path.is_file():
        raw_bytes = dossier_path.read_bytes()

    institution_payload: dict[str, Any] = {
        "institution": {"id": inst_id, "official_name": official_name, "attributes": inst_attrs},
        "snapshot": snapshot,
        "inputs": [{"path": rel_dossier_path, "sha256": admissions_structured_common.content_sha256(raw_bytes)}],
        "sources": expanded_sources,
        "study_options": expanded_options,
        "application_routes": expanded_routes,
        "facts": expanded_facts,
        "unknowns": expanded_unknowns,
    }

    if errors:
        return institution_payload, {}, [], price_exceptions, errors

    # Build strict structured records in order: price, date, minimum, requirement
    fact_hashes = {
        fid: admissions_structured_common.fact_content_sha256(fact)
        for fid, fact in fact_by_id.items()
    }
    raw_structured_by_kind: dict[str, list[tuple[dict[str, Any], Mapping[str, Any]]]] = {
        "price": [],
        "date": [],
        "minimum": [],
        "requirement": [],
    }
    # Keys stripped from raw structured specs before passing into Pydantic `extra="forbid"` models.
    _quote_tr_keys = ("fee_category_translations", "campus_translations", "period_label_translations")
    _win_tr_keys = ("name_translations", "text_translations", "cycle_translations", "applicant_categories_translations")

    for rf in raw_facts:
        if not isinstance(rf, dict):
            continue
        fid = str(rf["id"])
        fhash = fact_hashes[fid]

        for q_idx, quote in enumerate(rf.get("quotes") or []):
            if not isinstance(quote, dict):
                errors.append(f"fact {fid} quotes[{q_idx}] must be an object")
                continue
            item = {k: copy.deepcopy(v) for k, v in quote.items() if k not in (*_quote_tr_keys, "terms_evidence_fact_id")}
            item.setdefault("id", f"{fid}--price-{q_idx + 1}")
            item["kind"] = "price"
            item["fact_id"] = fid
            item["fact_sha256"] = fhash
            if "terms_evidence_fact_id" in quote and quote["terms_evidence_fact_id"] is not None:
                te_id = str(quote["terms_evidence_fact_id"])
                if te_id not in fact_hashes:
                    errors.append(f"fact {fid} quotes[{q_idx}] unknown terms_evidence_fact_id {te_id!r}")
                    continue
                item["terms_evidence"] = {"fact_id": te_id, "fact_sha256": fact_hashes[te_id]}
            raw_structured_by_kind["price"].append((item, quote))

        for w_idx, win in enumerate(rf.get("windows") or []):
            if not isinstance(win, dict):
                errors.append(f"fact {fid} windows[{w_idx}] must be an object")
                continue
            item = {k: copy.deepcopy(v) for k, v in win.items() if k not in (*_win_tr_keys, "time_source_fact_id")}
            item.setdefault("id", f"{fid}--date-{w_idx + 1}")
            item["kind"] = "date"
            item["fact_id"] = fid
            item["fact_sha256"] = fhash
            if "time_source_fact_id" in win and win["time_source_fact_id"] is not None:
                ts_id = str(win["time_source_fact_id"])
                if ts_id not in fact_hashes:
                    errors.append(f"fact {fid} windows[{w_idx}] unknown time_source_fact_id {ts_id!r}")
                    continue
                item["time_source"] = {"fact_id": ts_id, "fact_sha256": fact_hashes[ts_id]}
            raw_structured_by_kind["date"].append((item, win))

        if "minimums" in rf and rf["minimums"] is not None:
            mins = rf["minimums"]
            if not isinstance(mins, dict):
                errors.append(f"fact {fid} minimums must be an object")
            else:
                item = {
                    k: copy.deepcopy(v)
                    for k, v in mins.items()
                    if k != "remaining_conditions_translations"
                }
                item.setdefault("id", f"{fid}--min")
                item["kind"] = "minimum"
                item["fact_id"] = fid
                item["fact_sha256"] = fhash
                raw_structured_by_kind["minimum"].append((item, mins))

        if "requirements" in rf and rf["requirements"] is not None:
            reqs = rf["requirements"]
            if not isinstance(reqs, dict):
                errors.append(f"fact {fid} requirements must be an object")
            else:
                item = copy.deepcopy(reqs)
                item.setdefault("id", f"{fid}--req")
                item["kind"] = "requirement"
                item["fact_id"] = fid
                item["fact_sha256"] = fhash
                raw_structured_by_kind["requirement"].append((item, reqs))

    model_cls_map = {
        "price": PriceRecord,
        "date": DateRecord,
        "minimum": MinimumRecord,
        "requirement": RequirementRecord,
    }
    parsed_records: list[PriceRecord | DateRecord | MinimumRecord | RequirementRecord] = []
    for kind in ("price", "date", "minimum", "requirement"):
        cls = model_cls_map[kind]
        for row_dict, _orig in raw_structured_by_kind[kind]:
            try:
                parsed_records.append(cls.model_validate(row_dict))
            except ValidationError as exc:
                for item_err in exc.errors():
                    loc = ".".join(str(part) for part in item_err["loc"])
                    errors.append(f"{row_dict.get('id', '?')}: {loc}: {item_err['msg']}")

    if errors:
        return institution_payload, {}, parsed_records, price_exceptions, errors

    try:
        StructuredFile(
            schema_version=STRUCTURED_SCHEMA_VERSION,
            institution_id=inst_id,
            records=list(parsed_records),
        )
        admissions_structured.validate_records(institution_payload, list(parsed_records))
    except ValidationError as exc:
        for item_err in exc.errors():
            errors.append(f"structured file: {'.'.join(str(p) for p in item_err['loc'])}: {item_err['msg']}")
    except admissions_structured.StructuredRecordsError as exc:
        errors.extend(exc.problems)

    serialized_dicts = [rec.model_dump(mode="json", exclude_defaults=True) for rec in parsed_records]
    _check_editorial_voice(institution_payload, serialized_dicts, errors)

    summary_sections = {
        str(rf["id"]): _default_summary_sections(rf, fact_by_id[str(rf["id"])]["scope"])
        for rf in raw_facts
        if isinstance(rf, dict) and str(rf.get("id") or "") in fact_by_id
    }
    return institution_payload, summary_sections, parsed_records, price_exceptions, errors


def _collect_sources_in_memory(
    institution_payload: dict[str, Any],
    structured_records: Sequence[PriceRecord | DateRecord | MinimumRecord | RequirementRecord],
) -> admissions_translations.CurrentSources:
    """Compute CurrentSources for an in-memory institution and structured records without disk I/O."""
    notes = admissions_editorial._load()
    eng_clauses = notes["clauses"]["eng"]
    eng_rewrites = notes["rewrites"]["eng"]
    sources = admissions_translations._empty_sources()

    raw_facts = [
        {k: fact[k] for k in admissions_translations._FACT_EXTRACT_KEYS if k in fact}
        for fact in institution_payload.get("facts", [])
    ]
    for fact in admissions_editorial.strip_payload(raw_facts, eng_clauses, eng_rewrites):
        admissions_translations._collect_fact_sources(fact, sources)

    raw_unks = [
        {
            k: v
            for k, v in unk.items()
            if k == "id" or (k not in admissions_translations.SKIP_RECORD_KEYS and k != "publication_status")
        }
        for unk in institution_payload.get("unknowns", [])
    ]
    for unk in admissions_editorial.strip_payload(raw_unks, eng_clauses, eng_rewrites):
        unk_id = str(unk["id"])
        if "scope" in unk:
            admissions_translations._walk_field_keys(unk["scope"], sources)
        for key, value in unk.items():
            key_str = str(key)
            if key_str in admissions_translations.SKIP_RECORD_KEYS or key_str == "publication_status":
                continue
            admissions_translations._walk_scalar_strings(
                value, f"/{admissions_translations.escape_pointer(key_str)}", unk_id, "unknown", sources
            )

    for src in admissions_editorial.strip_payload(
        [{"id": s["id"], "title": s.get("title")} for s in institution_payload.get("sources", [])],
        eng_clauses,
        eng_rewrites,
    ):
        title = str(src.get("title") or "").strip()
        if title:
            admissions_translations._register_entry(sources, str(src["id"]), title, "source")

    stripped_options = admissions_editorial.strip_payload(
        [admissions_catalog._option_summary(o) for o in institution_payload.get("study_options", [])],
        eng_clauses,
        eng_rewrites,
    )
    admissions_translations._collect_study_option_sources(
        institution_payload, stripped_options, sources, eng_clauses, eng_rewrites
    )

    stripped_routes = admissions_editorial.strip_payload(
        [admissions_catalog._route_summary(r) for r in institution_payload.get("application_routes", [])],
        eng_clauses,
        eng_rewrites,
    )
    for route in stripped_routes:
        route_id = str(route["id"])
        for key, value in route.items():
            key_str = str(key)
            if key_str in admissions_translations.SKIP_RECORD_KEYS or key_str in admissions_translations._ROUTE_SKIP_KEYS:
                continue
            admissions_translations._walk_scalar_strings(
                value, f"/{admissions_translations.escape_pointer(key_str)}", route_id, "route", sources
            )

    structured_dicts = [rec.model_dump(mode="json", exclude_defaults=True) for rec in structured_records]
    admissions_translations._collect_structured_record_sources(structured_dicts, sources, eng_clauses, eng_rewrites)
    return sources


def _build_translation_packs(
    dossier: Mapping[str, Any],
    institution_payload: dict[str, Any],
    summary_sections_by_fact: Mapping[str, list[str]],
    structured_records: Sequence[PriceRecord | DateRecord | MinimumRecord | RequirementRecord],
) -> dict[str, dict[str, Any]]:
    """Build verified `schema_version: 2` translation packs for `eng`, `rus`, and `kaz`."""
    institution_id = str(institution_payload["institution"]["id"])
    sources = _collect_sources_in_memory(institution_payload, structured_records)
    ui_field_labels = _load_ui_field_labels()
    dossier_field_tr = dossier.get("field_translations") if isinstance(dossier.get("field_translations"), dict) else {}

    entry_tr: dict[str, dict[str, str]] = {"rus": {}, "kaz": {}}
    summary_tr: dict[str, dict[str, dict[str, str]]] = {"eng": {}, "rus": {}, "kaz": {}}

    # Sources
    for src in dossier.get("sources") or []:
        sid = str(src["id"])
        tr = src.get("translations") or {}
        for lang in ("rus", "kaz"):
            if isinstance(tr, dict) and _is_non_empty_str(tr.get(lang)):
                entry_tr[lang][sid] = str(tr[lang]).strip()

    # Study options
    for opt in dossier.get("study_options") or []:
        oid = str(opt["id"])
        awards = opt.get("awards") or []
        eng_title = str(opt.get("title") or "").strip()
        tr = opt.get("translations") or {}
        if isinstance(tr, dict):
            for lang in ("rus", "kaz"):
                if _is_non_empty_str(tr.get(lang)):
                    tr_title = str(tr[lang]).strip()
                    entry_tr[lang][f"{oid}#/title"] = tr_title
                    entry_tr[lang][f"{oid}#/program_name"] = _strip_award_suffix(tr_title, eng_title, awards)
        fmt_tr = opt.get("format_translations") or {}
        if isinstance(fmt_tr, dict):
            for lang in ("rus", "kaz"):
                lang_fmt = fmt_tr.get(lang)
                if not isinstance(lang_fmt, dict):
                    continue
                for fk, fv in lang_fmt.items():
                    if isinstance(fv, str) and fv.strip():
                        entry_tr[lang][f"{oid}#/format/{admissions_translations.escape_pointer(fk)}"] = fv.strip()
                    elif isinstance(fv, list):
                        for l_idx, l_val in enumerate(fv):
                            if isinstance(l_val, str) and l_val.strip():
                                entry_tr[lang][
                                    f"{oid}#/format/{admissions_translations.escape_pointer(fk)}/{l_idx}"
                                ] = l_val.strip()
        ov = opt.get("overview")
        if isinstance(ov, dict):
            ov_addr = f"{oid}#/overviews/0/text"
            for lang in LANGS:
                if _is_non_empty_str(ov.get(lang)):
                    summary_tr[lang][ov_addr] = {"study": str(ov[lang]).strip()}
                    if lang != "eng":
                        entry_tr[lang][ov_addr] = str(ov[lang]).strip()

    # Application routes
    for rt in dossier.get("application_routes") or []:
        rid = str(rt["id"])
        tr = rt.get("translations") or {}
        for lang in ("rus", "kaz"):
            if isinstance(tr, dict) and _is_non_empty_str(tr.get(lang)):
                val = str(tr[lang]).strip()
                entry_tr[lang][f"{rid}#/title"] = val
                entry_tr[lang][f"{rid}#/target"] = val
            elif isinstance(tr, dict) and isinstance(tr.get(lang), dict):
                sub = tr[lang]
                for rk in ("title", "target", "destination", "classification"):
                    if _is_non_empty_str(sub.get(rk)):
                        entry_tr[lang][f"{rid}#/{rk}"] = str(sub[rk]).strip()

    # Unknowns
    for unk in dossier.get("unknowns") or []:
        uid = str(unk["id"])
        for field in ("reason", "official_next_step"):
            mapping = unk.get(field) or {}
            if isinstance(mapping, dict):
                for lang in ("rus", "kaz"):
                    if _is_non_empty_str(mapping.get(lang)):
                        entry_tr[lang][f"{uid}#/{field}"] = str(mapping[lang]).strip()
        _register_scope_translations(uid, unk.get("scope") or {}, entry_tr, summary_tr)

    # Facts and nested structured translation helpers
    raw_facts = dossier.get("facts") or []
    for rf in raw_facts:
        fid = str(rf["id"])
        sum_obj = rf.get("summary") or {}
        sections = summary_sections_by_fact.get(fid, [])
        for lang in LANGS:
            text = str(sum_obj.get(lang) or "").strip()
            if text and sections:
                summary_tr[lang][fid] = {sec: text for sec in sections}
            if lang != "eng" and text and "value" not in rf and f"{fid}#/value" in sources.entries:
                entry_tr[lang][f"{fid}#/value"] = text

        if isinstance(rf.get("required_documents_translations"), dict):
            for lang in ("rus", "kaz"):
                items = rf["required_documents_translations"].get(lang) or []
                for idx, val in enumerate(items):
                    if _is_non_empty_str(val):
                        entry_tr[lang][f"{fid}#/value/required/{idx}"] = str(val).strip()

        if isinstance(rf.get("international_need_translations"), dict):
            for lang in ("rus", "kaz"):
                val = rf["international_need_translations"].get(lang)
                if _is_non_empty_str(val):
                    entry_tr[lang][f"{fid}#/value/international_need"] = str(val).strip()

        for helper_tr, target_key in (
            ("funding_program_translations", "funding_program"),
            ("eligibility_note_translations", "eligibility_note"),
            ("funding_value_translations", "value"),
            ("outcome_translations", "outcome"),
        ):
            mapping = rf.get(helper_tr)
            if isinstance(mapping, dict):
                for lang in ("rus", "kaz"):
                    if _is_non_empty_str(mapping.get(lang)):
                        entry_tr[lang][f"{fid}#/value/{target_key}"] = str(mapping[lang]).strip()

        if isinstance(rf.get("value_translations"), dict):
            for lang in ("rus", "kaz"):
                _walk_translation_tree(rf["value_translations"].get(lang), f"{fid}#/value", entry_tr[lang])

        for cond_key in ("conditions", "conditions_and_exceptions", "exceptions"):
            cond_tr = rf.get(f"{cond_key}_translations")
            if isinstance(cond_tr, dict):
                for lang in ("rus", "kaz"):
                    _walk_translation_tree(cond_tr.get(lang), f"{fid}#/{cond_key}", entry_tr[lang])

        if isinstance(rf.get("period_translations"), dict):
            per = rf.get("period")
            for lang in ("rus", "kaz"):
                val = rf["period_translations"].get(lang)
                if _is_non_empty_str(val):
                    ptr = f"{fid}#/period/label" if isinstance(per, dict) else f"{fid}#/period"
                    entry_tr[lang][ptr] = str(val).strip()

        if isinstance(rf.get("conflict_resolution"), dict) and isinstance(rf["conflict_resolution"].get("translations"), dict):
            res_tr = rf["conflict_resolution"]["translations"]
            for lang in ("rus", "kaz"):
                sub = res_tr.get(lang)
                if isinstance(sub, dict):
                    for rk in ("reason", "official_next_step"):
                        if _is_non_empty_str(sub.get(rk)):
                            entry_tr[lang][f"{fid}#/{rk}"] = str(sub[rk]).strip()

        _register_scope_translations(fid, rf.get("scope") or {}, entry_tr, summary_tr)

        for q_idx, quote in enumerate(rf.get("quotes") or []):
            qid = str(quote.get("id") or f"{fid}--price-{q_idx + 1}")
            for tr_key, ptr in (
                ("fee_category_translations", "fee_category/label"),
                ("campus_translations", "campus"),
                ("period_label_translations", "period_label"),
            ):
                mapping = quote.get(tr_key)
                if isinstance(mapping, dict):
                    for lang in ("rus", "kaz"):
                        if _is_non_empty_str(mapping.get(lang)):
                            entry_tr[lang][f"{qid}#/{ptr}"] = str(mapping[lang]).strip()

        for w_idx, win in enumerate(rf.get("windows") or []):
            wid = str(win.get("id") or f"{fid}--date-{w_idx + 1}")
            for tr_key, ptr in (
                ("name_translations", "name"),
                ("text_translations", "text"),
                ("cycle_translations", "cycle"),
            ):
                mapping = win.get(tr_key)
                if isinstance(mapping, dict):
                    for lang in ("rus", "kaz"):
                        if _is_non_empty_str(mapping.get(lang)):
                            entry_tr[lang][f"{wid}#/{ptr}"] = str(mapping[lang]).strip()
            cat_tr = win.get("applicant_categories_translations")
            if isinstance(cat_tr, dict):
                for lang in ("rus", "kaz"):
                    cats = cat_tr.get(lang)
                    if isinstance(cats, list) and cats:
                        cleaned_cats = [str(c).strip() for c in cats if _is_non_empty_str(c)]
                        if cleaned_cats:
                            joined = "; ".join(cleaned_cats)
                            entry_tr[lang][f"{wid}#/applicant_categories"] = joined
                            summary_tr[lang][f"{wid}#/applicant_categories"] = {"applicant_scope": joined}
                            for c_idx, c_val in enumerate(cleaned_cats):
                                entry_tr[lang][f"{wid}#/applicant_categories/{c_idx}"] = c_val

        mins = rf.get("minimums")
        if isinstance(mins, dict) and isinstance(mins.get("remaining_conditions_translations"), dict):
            for lang in ("rus", "kaz"):
                rem = mins["remaining_conditions_translations"].get(lang) or []
                for c_idx, val in enumerate(rem):
                    if _is_non_empty_str(val):
                        entry_tr[lang][f"{fid}#/remaining_conditions/{c_idx}"] = str(val).strip()

    # Assemble schema_version 2 files verifying exact hashes & safe shared-phrase deduplication
    packs: dict[str, dict[str, Any]] = {}
    for lang in LANGS:
        shared: dict[str, dict[str, str]] = {}
        entries: dict[str, dict[str, str]] = {}
        summaries: dict[str, dict[str, Any]] = {}

        if lang != "eng":
            lang_field_override = dossier_field_tr.get(lang) if isinstance(dossier_field_tr.get(lang), dict) else {}
            for fkey, expected_hash in sorted(sources.fields.items()):
                localized = lang_field_override.get(fkey) or ui_field_labels[lang].get(fkey)
                if _is_non_empty_str(localized):
                    shared[f"{admissions_translations.FIELD_PREFIX}{fkey}"] = {
                        "text": str(localized).strip(),
                        "source_sha256": expected_hash,
                    }

        # Count occurrences of (text, expected_hash) before deduplicating repeated entries/summary texts
        counts: dict[tuple[str, str], int] = {}
        if lang != "eng":
            for addr, text in entry_tr[lang].items():
                eh = sources.entries.get(addr)
                if eh:
                    counts[(text, eh)] = counts.get((text, eh), 0) + 1
        for addr, sec_map in summary_tr[lang].items():
            eh = sources.summaries.get(addr)
            if eh:
                for text in sec_map.values():
                    counts[(text, eh)] = counts.get((text, eh), 0) + 1

        def ref_or_inline(text: str, expected_hash: str) -> str | None:
            pair = (text, expected_hash)
            if counts.get(pair, 0) < 2:
                return None
            key = f"p_{admissions_translations.text_sha256(f'{expected_hash}:{text}')[:12]}"
            shared[key] = {"text": text, "source_sha256": expected_hash}
            return key

        if lang != "eng":
            for addr in sorted(sources.entries):
                if addr not in entry_tr[lang]:
                    continue
                text = entry_tr[lang][addr]
                eh = sources.entries[addr]
                sref = ref_or_inline(text, eh)
                entries[addr] = {"ref": sref, "source_sha256": eh} if sref else {"text": text, "source_sha256": eh}

        for addr in sorted(sources.summaries):
            if addr not in summary_tr[lang]:
                continue
            eh = sources.summaries[addr]
            sec_out: dict[str, Any] = {}
            for sec, text in sorted(summary_tr[lang][addr].items()):
                sref = ref_or_inline(text, eh)
                sec_out[sec] = {"ref": sref} if sref else text
            if sec_out:
                summaries[addr] = {"source_sha256": eh, "sections": sec_out}

        packs[lang] = {
            "schema_version": admissions_translations.SCHEMA_VERSION,
            "institution_id": institution_id,
            "lang": lang,
            "shared": dict(sorted(shared.items())),
            "entries": entries,
            "summaries": summaries,
        }

    return packs


def _register_scope_translations(
    entity_id: str,
    scope: Mapping[str, Any],
    entry_tr: dict[str, dict[str, str]],
    summary_tr: dict[str, dict[str, dict[str, str]]],
) -> None:
    cat_tr = scope.get("applicant_categories_translations")
    if isinstance(cat_tr, dict):
        for lang in ("rus", "kaz"):
            cats = cat_tr.get(lang)
            if isinstance(cats, list) and cats:
                cleaned = [str(c).strip() for c in cats if _is_non_empty_str(c)]
                if cleaned:
                    joined = "; ".join(cleaned)
                    entry_tr[lang][f"{entity_id}#/scope/applicant_categories"] = joined
                    summary_tr[lang][f"{entity_id}#/scope/applicant_categories"] = {"applicant_scope": joined}
                    for idx, item in enumerate(cleaned):
                        entry_tr[lang][f"{entity_id}#/scope/applicant_categories/{idx}"] = item
    cyc_tr = scope.get("cycle_translations")
    if isinstance(cyc_tr, dict):
        for lang in ("rus", "kaz"):
            if _is_non_empty_str(cyc_tr.get(lang)):
                entry_tr[lang][f"{entity_id}#/scope/cycle"] = str(cyc_tr[lang]).strip()


def _walk_translation_tree(node: object, pointer: str, target: dict[str, str]) -> None:
    if isinstance(node, str) and node.strip():
        target[pointer] = node.strip()
    elif isinstance(node, list):
        for idx, item in enumerate(node):
            _walk_translation_tree(item, f"{pointer}/{idx}", target)
    elif isinstance(node, dict):
        for key, item in node.items():
            _walk_translation_tree(item, f"{pointer}/{admissions_translations.escape_pointer(str(key))}", target)


def _check_price_coverage_for_institution(
    institution_payload: Mapping[str, Any],
    index_summary: Mapping[str, Any],
    price_exceptions: Mapping[str, Mapping[str, str]],
) -> list[str]:
    errors: list[str] = []
    study_options = institution_payload.get("study_options") or []
    routes = institution_payload.get("application_routes") or []
    cost_quotes = index_summary.get("cost_quotes") or []
    priced_ids = _priced_option_ids(study_options, routes, cost_quotes)

    open_option_ids = {
        str(opt["id"])
        for opt in study_options
        if opt.get("entry") in PRICE_COVERAGE_OPEN_ENTRIES
    }
    inst_id = str(institution_payload["institution"]["id"])
    for oid, entry in price_exceptions.items():
        if oid not in open_option_ids:
            errors.append(f"stale price_coverage_exceptions[{oid!r}] on non-open option in {inst_id}")
        elif oid in priced_ids:
            errors.append(f"stale price_coverage_exceptions[{oid!r}] already covered by active quote in {inst_id}")
    for oid in sorted(open_option_ids - priced_ids - set(price_exceptions)):
        errors.append(f"open study option {inst_id}:{oid} lacks both an active price quote and price_coverage_exceptions")
    return errors


def _validate_runtime_translations_in_memory(
    institution_payload: dict[str, Any],
    structured_text: str,
    packs: Mapping[str, dict[str, Any]],
    admissions_dir: Path,
) -> list[str]:
    """Verify the generated institution + translation packs pass runtime contract checks cleanly."""
    import tempfile

    institution_id = str(institution_payload["institution"]["id"])
    inst_text = admissions_structured_common.dump_records(institution_payload, depth=3) + "\n"
    records = admissions_structured.parse_structured_file(structured_text.encode("utf-8"), institution_id)
    inst_sha = admissions_structured_common.content_sha256(inst_text.encode("utf-8"))

    with tempfile.TemporaryDirectory() as tmp:
        tmp_dir = Path(tmp)
        inst_file = tmp_dir / "institutions" / f"{institution_id}.json"
        str_file = tmp_dir / "structured" / f"{institution_id}.json"
        tr_dir = tmp_dir / "translations"
        inst_file.parent.mkdir(parents=True, exist_ok=True)
        str_file.parent.mkdir(parents=True, exist_ok=True)
        inst_file.write_text(inst_text, encoding="utf-8", newline="\n")
        str_file.write_text(structured_text, encoding="utf-8", newline="\n")
        for lang, pack in packs.items():
            lang_path = tr_dir / institution_id / f"{lang}.json"
            lang_path.parent.mkdir(parents=True, exist_ok=True)
            lang_path.write_text(admissions_translations.dump_translation_pack(pack), encoding="utf-8", newline="\n")

        summary = admissions_index.build_institution_summary(
            institution_payload,
            records,
            file_relpath=f"institutions/{institution_id}.json",
            file_sha256=inst_sha,
        )
        index_path = tmp_dir / "index.json"
        index_path.write_text(
            admissions_index.serialize_index(
                {"schema_version": "admissions-storage-1.0", "runtime_active": True, "institutions": [summary]}
            ),
            encoding="utf-8",
            newline="\n",
        )

        old_catalog = admissions_catalog.CATALOG_PATH
        old_tr_dir = admissions_translations.ADMISSIONS_TRANSLATIONS_DIR
        try:
            admissions_catalog.CATALOG_PATH = index_path
            admissions_translations.ADMISSIONS_TRANSLATIONS_DIR = tr_dir
            admissions_catalog.clear_cache()
            admissions_translations.clear_cache()
            admissions_catalog.validate_all_institutions()
            result = admissions_translations.validate_translations()
            return list(result.get("errors") or [])
        finally:
            admissions_catalog.CATALOG_PATH = old_catalog
            admissions_translations.ADMISSIONS_TRANSLATIONS_DIR = old_tr_dir
            admissions_catalog.clear_cache()
            admissions_translations.clear_cache()


def apply_cutover(
    *,
    institution_id: str,
    institution_updates: Mapping[str, Any] | None = None,
    universities_path: Path = DEFAULT_DATA_PATH,
    translations_path: Path = DEFAULT_UNIVERSITIES_TRANSLATIONS_PATH,
) -> None:
    """Cut over one reviewed university row in `universities.json` (and optional `fact_sources`)."""
    universities = json.loads(universities_path.read_text(encoding="utf-8"))
    if not isinstance(universities, list):
        raise DossierExpansionError([f"{universities_path} must contain a JSON array"])

    target_idx = next(
        (i for i, row in enumerate(universities) if isinstance(row, dict) and row.get("id") == institution_id),
        None,
    )
    if target_idx is None:
        raise DossierExpansionError([f"{institution_id!r} was not found in {universities_path}"])

    row = copy.deepcopy(universities[target_idx])
    row["admissions_catalog_id"] = institution_id
    for key in (*RETIRED_ADMISSIONS_KEYS, "deadlines", "coverage_by_program", "admission_programs"):
        row.pop(key, None)

    factors_meta = row.get("factors_meta")
    if isinstance(factors_meta, dict) and isinstance(factors_meta.get("raw_metrics"), dict):
        factors_meta["raw_metrics"].pop("admissions_acceptance_percent_avg", None)

    updates = dict(institution_updates or {})
    if "admission_statistics" in updates:
        if updates["admission_statistics"] is None:
            row.pop("admission_statistics", None)
        else:
            row["admission_statistics"] = copy.deepcopy(updates["admission_statistics"])
    if "enrollment_breakdown" in updates:
        if updates["enrollment_breakdown"] is None:
            row.pop("enrollment_breakdown", None)
        else:
            row["enrollment_breakdown"] = copy.deepcopy(updates["enrollment_breakdown"])
    if "housing" in updates:
        if updates["housing"] is None:
            row.pop("housing", None)
        else:
            row["housing"] = copy.deepcopy(updates["housing"])

    drop_outcomes = bool(updates.get("drop_outcomes", True))
    provenance = row.get("fact_provenance")
    facts_meta = provenance.get("facts") if isinstance(provenance, dict) and isinstance(provenance.get("facts"), dict) else None
    if facts_meta is not None:
        facts_meta.pop("acceptance_rate_percent", None)
        facts_meta.pop("tuition_total_cost_year_usd", None)
        if drop_outcomes:
            for key in VALID_EXCLUSION_OUTCOME_FACTS:
                facts_meta.pop(key, None)
    if drop_outcomes:
        row["outcomes"] = {}

    universities[target_idx] = row
    write_json_atomic(universities_path, universities)

    fact_source_tr = updates.get("fact_source_translations")
    if isinstance(fact_source_tr, dict) and translations_path.is_file():
        tr_data = json.loads(translations_path.read_text(encoding="utf-8"))
        languages = tr_data.get("languages") if isinstance(tr_data, dict) else None
        if isinstance(languages, dict):
            changed = False
            for lang in ("rus", "kaz"):
                lang_updates = fact_source_tr.get(lang)
                if not isinstance(lang_updates, dict) or not lang_updates:
                    continue
                lang_pack = languages.setdefault(lang, {})
                existing = lang_pack.setdefault("fact_sources", {})
                if isinstance(existing, dict):
                    merged = {**existing, **{str(k): str(v) for k, v in lang_updates.items()}}
                    lang_pack["fact_sources"] = dict(sorted(merged.items()))
                    changed = True
            if changed:
                write_json_atomic(translations_path, tr_data)


def expand_dossier(
    *,
    dossier_path: Path,
    admissions_dir: Path = DEFAULT_ADMISSIONS_DIR,
    write: bool = False,
    rebuild_index_file: bool = True,
    activate: bool = False,
    cutover: bool = False,
    universities_path: Path = DEFAULT_DATA_PATH,
    universities_translations_path: Path = DEFAULT_UNIVERSITIES_TRANSLATIONS_PATH,
    exceptions_path: Path | None = None,
) -> dict[str, Any]:
    """Validate and optionally write expanded storage, structured, translation, index, and cutover files."""
    if cutover and not write:
        raise DossierExpansionError(["cutover requires write mode"])
    if not dossier_path.is_file():
        raise DossierExpansionError([f"dossier file does not exist: {dossier_path}"])
    try:
        dossier = json.loads(dossier_path.read_text(encoding="utf-8"))
    except (OSError, UnicodeDecodeError, json.JSONDecodeError) as exc:
        raise DossierExpansionError([f"cannot read {dossier_path}: {exc}"]) from exc

    pub_vocab, rev_vocab = _load_vocabulary()
    institution_payload, summary_sections, records, price_exceptions, errors = _validate_and_normalize_dossier(
        dossier, dossier_path, pub_vocab, rev_vocab
    )
    if errors:
        raise DossierExpansionError(errors)

    institution_id = str(institution_payload["institution"]["id"])
    institution_text = admissions_structured_common.dump_records(institution_payload, depth=3) + "\n"
    structured_text = admissions_structured.serialize_structured_file(institution_id, records)
    inst_summary = admissions_index.build_institution_summary(
        institution_payload,
        records,
        file_relpath=f"institutions/{institution_id}.json",
        file_sha256=admissions_structured_common.content_sha256(institution_text.encode("utf-8")),
    )
    coverage_errors = _check_price_coverage_for_institution(institution_payload, inst_summary, price_exceptions)
    if coverage_errors:
        raise DossierExpansionError(coverage_errors)

    packs = _build_translation_packs(dossier, institution_payload, summary_sections, records)
    rt_errors = _validate_runtime_translations_in_memory(institution_payload, structured_text, packs, admissions_dir)
    if rt_errors:
        raise DossierExpansionError(rt_errors)

    result = {
        "institution_id": institution_id,
        "study_options": len(institution_payload["study_options"]),
        "application_routes": len(institution_payload["application_routes"]),
        "facts": len(institution_payload["facts"]),
        "unknowns": len(institution_payload["unknowns"]),
        "structured_records": len(records),
        "price_coverage_exceptions": len(price_exceptions),
        "wrote": write,
    }

    if not write:
        if cutover:
            apply_cutover(
                institution_id=institution_id,
                institution_updates=dossier.get("institution_updates"),
                universities_path=universities_path,
                translations_path=universities_translations_path,
            )
        return result

    admissions_dir = admissions_dir.resolve()
    inst_path = admissions_dir / "institutions" / f"{institution_id}.json"
    str_path = admissions_dir / admissions_structured.STRUCTURED_DIR_NAME / f"{institution_id}.json"
    tr_inst_dir = admissions_dir / "translations" / institution_id
    exc_file = (exceptions_path or (admissions_dir / "price_coverage_exceptions.json")).resolve()

    inst_path.parent.mkdir(parents=True, exist_ok=True)
    str_path.parent.mkdir(parents=True, exist_ok=True)
    tr_inst_dir.mkdir(parents=True, exist_ok=True)

    write_atomic(inst_path, institution_text)
    write_atomic(str_path, structured_text)
    for lang, pack in packs.items():
        write_atomic(tr_inst_dir / f"{lang}.json", admissions_translations.dump_translation_pack(pack))

    # Update price_coverage_exceptions.json cleanly
    if exc_file.is_file():
        exc_payload = json.loads(exc_file.read_text(encoding="utf-8"))
    else:
        exc_payload = {
            "schema_version": PRICE_COVERAGE_EXCEPTIONS_SCHEMA,
            "allowed_reasons": sorted(PRICE_COVERAGE_EXCEPTION_REASONS),
            "institutions": {},
        }
    exc_institutions = exc_payload.setdefault("institutions", {})
    exc_institutions[institution_id] = dict(price_exceptions)
    write_json_atomic(exc_file, exc_payload)

    if rebuild_index_file:
        index_path = admissions_dir / "index.json"
        if activate and not index_path.is_file():
            # Seed runtime_active: true so rebuild_index preserves active status on fresh temp directories.
            write_atomic(
                index_path,
                admissions_index.serialize_index(
                    {"schema_version": "admissions-storage-1.0", "runtime_active": True, "institutions": []}
                ),
            )
        rebuilt, current = rebuild_index(admissions_dir)
        if activate:
            parsed_index = json.loads(rebuilt)
            if not parsed_index.get("runtime_active"):
                parsed_index["runtime_active"] = True
                rebuilt = admissions_index.serialize_index(parsed_index)
        if rebuilt != current:
            write_atomic(index_path, rebuilt)

    if cutover:
        apply_cutover(
            institution_id=institution_id,
            institution_updates=dossier.get("institution_updates"),
            universities_path=universities_path,
            translations_path=universities_translations_path,
        )

    admissions_catalog.clear_cache()
    admissions_translations.clear_cache()
    return result


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "target",
        nargs="?",
        help="Institution ID (resolves backend/data/drafts/<id>/dossier.json) or path to dossier.json",
    )
    parser.add_argument("--dossier", type=Path, help="Explicit path to dossier.json")
    parser.add_argument("--id", dest="institution_id", help="Institution ID resolving backend/data/drafts/<id>/dossier.json")
    parser.add_argument("--check", action="store_true", help="Validate only without writing files (default)")
    parser.add_argument("--write", action="store_true", help="Write expanded institution, structured, translation, and exception files")
    parser.add_argument("--no-index", action="store_true", help="Skip rebuilding index.json during --write")
    parser.add_argument("--activate", action="store_true", help="Ensure index.json has runtime_active: true")
    parser.add_argument("--cutover", action="store_true", help="Apply coordinated cutover update to universities.json")
    parser.add_argument("--admissions-dir", type=Path, default=DEFAULT_ADMISSIONS_DIR, help="Admissions output directory")
    parser.add_argument("--universities-path", type=Path, default=DEFAULT_DATA_PATH, help="Path to universities.json")
    parser.add_argument(
        "--universities-translations-path",
        type=Path,
        default=DEFAULT_UNIVERSITIES_TRANSLATIONS_PATH,
        help="Path to universities_translations.json",
    )
    parser.add_argument("--exceptions-path", type=Path, default=None, help="Path to price_coverage_exceptions.json")
    args = parser.parse_args(argv)

    dossier_path: Path | None = args.dossier
    if dossier_path is None:
        raw_id = args.institution_id or args.target
        if not raw_id:
            parser.error("Provide an institution ID, dossier path, or --dossier")
        candidate = Path(raw_id)
        dossier_path = candidate if candidate.suffix == ".json" or candidate.is_file() else DEFAULT_DRAFTS_DIR / raw_id / "dossier.json"

    if args.check and args.write:
        parser.error("--check and --write are mutually exclusive")

    try:
        summary = expand_dossier(
            dossier_path=dossier_path.resolve(),
            admissions_dir=args.admissions_dir.resolve(),
            write=bool(args.write),
            rebuild_index_file=not bool(args.no_index),
            activate=bool(args.activate),
            cutover=bool(args.cutover),
            universities_path=args.universities_path.resolve(),
            universities_translations_path=args.universities_translations_path.resolve(),
            exceptions_path=args.exceptions_path.resolve() if args.exceptions_path else None,
        )
    except DossierExpansionError as exc:
        print(f"[expand-light-dossier] ERROR ({dossier_path}):", file=sys.stderr)
        for line in exc.errors:
            print(f"  - {line}", file=sys.stderr)
        return 1

    action = "Expanded" if summary["wrote"] else "Validated"
    print(
        f"[expand-light-dossier] {action} {summary['institution_id']}: "
        f"options={summary['study_options']}, routes={summary['application_routes']}, "
        f"facts={summary['facts']}, unknowns={summary['unknowns']}, "
        f"structured={summary['structured_records']}, price_exceptions={summary['price_coverage_exceptions']}"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
