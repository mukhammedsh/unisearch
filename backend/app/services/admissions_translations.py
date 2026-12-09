"""Per-institution ID-indexed admissions translations storage, strict SHA-256 verification, and runtime packing."""

from __future__ import annotations

import hashlib
import json
import re
import threading
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path
from typing import Any

from app.core.files import file_mtime
from app.core.paths import DATA_DIR
from app.services import admissions_catalog, admissions_editorial, admissions_index

SCHEMA_VERSION: int = 2
ADMISSIONS_TRANSLATIONS_DIR: Path = DATA_DIR / "admissions" / "translations"
TRANSLATION_LANGS: tuple[str, ...] = ("eng", "rus", "kaz")
FIELD_PREFIX: str = "field:"
SUMMARY_FACT_FIELDS: tuple[str, ...] = (
    "value",
    "scope",
    "conditions",
    "conditions_and_exceptions",
    "exceptions",
    "period",
)
# Recursive non-prose keys skipped across all entity trees.
SKIP_RECORD_KEYS: frozenset[str] = frozenset({
    "id",
    "kind",
    "fact_id",
    "source_ids",
    "option_ids",
    "route_ids",
    "provenance",
    "attributes",
    "index_attributes",
    "normalized_status",
    "review_status",
    "topic",
    "topics",
    "checked_at",
    "published_at",
    "url",
    "urls",
    "currency",
    "fee_code",
    "date",
    "start_date",
    "end_date",
    "kind_code",
    "levels",
    "panel_status",
})
# Top-level closed-vocabulary / machine-code keys skipped only on their owning entity type
# so narrative prose fields inside fact.value (e.g. value/basis, value/entry, value/time) stay translated.
_OPTION_SKIP_KEYS: frozenset[str] = frozenset({"entry", "catalog_classification", "course_url"})
_ROUTE_SKIP_KEYS: frozenset[str] = frozenset({"entry", "applicant_route", "application_url"})
_PRICE_SKIP_KEYS: frozenset[str] = frozenset({"basis", "billing_period"})
_DATE_SKIP_KEYS: frozenset[str] = frozenset({
    "event",
    "group",
    "timezone",
    "timezone_label",
    "time",
    "month_day",
    "exam_id",
    "source_url",
    "application_category",
})
ENUM_PUBLICATION_CODES: frozenset[str] = frozenset({
    "published",
    "not_published",
    "unassessed",
    "unknown",
    "published_with_limits",
    "partially_published",
    "not_yet_published",
    "not_found",
    "conflicting",
    "historical",
    "prior_cycle_only",
    "published_current_page_cycle",
})
ENUM_STUDY_LEVELS: frozenset[str] = frozenset({
    "preparation",
    "undergraduate",
    "masters",
    "doctoral",
    "professional",
    "residency",
    "non_degree",
    "postgraduate_taught",
})
CANONICAL_LANGUAGE_NAMES: frozenset[str] = frozenset({"English", "Kazakh", "Russian"})
_CAMEL_BOUNDARY_RE = re.compile(r"([a-z])([A-Z])")
_AWARD_SUFFIX_RE = re.compile(r" \(([^()]+)\)$")


@dataclass(frozen=True)
class CurrentSources:
    """Cleaned English originals and SHA-256 hashes indexed by stable address."""

    entries: dict[str, str]
    entry_texts: dict[str, str]
    fields: dict[str, str]
    field_texts: dict[str, str]
    summaries: dict[str, str]
    summary_texts: dict[str, str]
    entity_kinds: dict[str, str]


def text_sha256(text: str) -> str:
    """Return the lowercase hex SHA-256 digest of a UTF-8 string."""
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def escape_pointer(segment: str) -> str:
    """Escape a JSON Pointer token per RFC 6901."""
    return str(segment).replace("~", "~0").replace("/", "~1")


def humanize_field_key(key: str) -> str:
    """Convert an admissions JSON key to the exact fallback label used in the UI."""
    spaced = _CAMEL_BOUNDARY_RE.sub(r"\1 \2", str(key)).replace("_", " ")
    return f"{spaced[:1].upper()}{spaced[1:]}" if spaced else ""


def base_program_name(option: dict[str, Any]) -> str:
    """Extract the base program title matching frontend admissionsProgramLabel()."""
    title = str(option.get("title") or "").strip()
    if not title:
        return ""
    match = _AWARD_SUFFIX_RE.search(title)
    if not match:
        return title
    suffix = match.group(1)
    opt_id = str(option.get("id") or "")
    is_mit_course = opt_id.startswith("mit-") and suffix.startswith("Course ")
    awards = option.get("awards") or []
    is_award = any(isinstance(a, str) and a.lower() == suffix.lower() for a in awards)
    return title[: match.start()].strip() if (is_mit_course or is_award) else title


def dump_translation_pack(payload: dict[str, Any]) -> str:
    """Serialize an admissions translation file with one compact line per record."""
    return admissions_index.dump_records(payload, depth=2) + "\n"


def _canonical_json(value: Any) -> str:
    """Serialize structured JSON with compact separators matching JS JSON.stringify."""
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"))


def _register_entry(
    sources: CurrentSources,
    addr: str,
    text: str,
    entity_kind: str,
) -> None:
    stripped = text.strip()
    if not stripped:
        return
    sources.entries[addr] = text_sha256(stripped)
    sources.entry_texts[addr] = stripped
    sources.entity_kinds[addr] = entity_kind


def _register_summary(sources: CurrentSources, addr: str, canonical: str) -> None:
    stripped = canonical.strip()
    if not stripped:
        return
    sources.summaries[addr] = text_sha256(stripped)
    sources.summary_texts[addr] = stripped


def _is_skipped_enum_leaf(key: str, value: Any) -> bool:
    if not isinstance(value, str):
        return False
    stripped = value.strip()
    if key == "publication_status" and stripped in ENUM_PUBLICATION_CODES:
        return True
    return key == "study_level" and stripped in ENUM_STUDY_LEVELS


def _walk_scalar_strings(
    node: Any,
    pointer: str,
    entity_id: str,
    entity_kind: str,
    sources: CurrentSources,
) -> None:
    if isinstance(node, str):
        stripped = node.strip()
        if stripped:
            _register_entry(sources, f"{entity_id}#{pointer}", stripped, entity_kind)
        return
    if isinstance(node, list):
        for idx, item in enumerate(node):
            _walk_scalar_strings(item, f"{pointer}/{idx}", entity_id, entity_kind, sources)
        return
    if isinstance(node, dict):
        for key, value in node.items():
            key_str = str(key)
            if key_str in SKIP_RECORD_KEYS or _is_skipped_enum_leaf(key_str, value):
                continue
            next_ptr = f"{pointer}/{escape_pointer(key_str)}"
            _walk_scalar_strings(value, next_ptr, entity_id, entity_kind, sources)


def _walk_field_keys(node: Any, sources: CurrentSources) -> None:
    if isinstance(node, dict):
        for key, value in node.items():
            k = str(key)
            if k not in sources.fields:
                human = humanize_field_key(k)
                if human:
                    sources.fields[k] = text_sha256(human)
                    sources.field_texts[k] = human
            _walk_field_keys(value, sources)
    elif isinstance(node, list):
        for item in node:
            _walk_field_keys(item, sources)


def _collect_fact_sources(fact: dict[str, Any], sources: CurrentSources) -> None:
    fact_id = str(fact["id"])
    for top_key in SUMMARY_FACT_FIELDS:
        if top_key not in fact or fact[top_key] is None:
            continue
        _walk_scalar_strings(
            fact[top_key],
            f"/{escape_pointer(top_key)}",
            fact_id,
            "fact",
            sources,
        )
    for fk in ("value", "scope", "conditions", "conditions_and_exceptions", "exceptions"):
        if fk in fact:
            _walk_field_keys(fact[fk], sources)

    value = fact.get("value")
    if isinstance(value, str) and value.strip():
        _register_summary(sources, fact_id, value)
    elif value is not None and isinstance(value, (dict, list)):
        _register_summary(sources, fact_id, _canonical_json(value))
        if isinstance(value, dict):
            for k, item in value.items():
                if isinstance(item, str) and item.strip():
                    _register_summary(sources, f"{fact_id}#/value/{escape_pointer(str(k))}", item)
                elif isinstance(item, list):
                    for idx, sub in enumerate(item):
                        if isinstance(sub, str) and sub.strip():
                            _register_summary(
                                sources,
                                f"{fact_id}#/value/{escape_pointer(str(k))}/{idx}",
                                sub,
                            )
            cov = value.get("published_tuition_coverage_options")
            if isinstance(cov, list):
                for idx, opt in enumerate(cov):
                    scope_text = opt.get("scope") if isinstance(opt, dict) else None
                    if isinstance(scope_text, str) and ":" in scope_text:
                        prefix = scope_text.split(":", 1)[0].strip()
                        if prefix:
                            _register_entry(
                                sources,
                                f"{fact_id}#/value/published_tuition_coverage_options/{idx}/scope_summary",
                                prefix,
                                "fact",
                            )

    cats = (fact.get("scope") or {}).get("applicant_categories") if isinstance(fact.get("scope"), dict) else None
    if isinstance(cats, list) and cats:
        joined = "; ".join(c.strip() for c in cats if isinstance(c, str) and c.strip())
        if joined:
            _register_entry(sources, f"{fact_id}#/scope/applicant_categories", joined, "fact")
        cat_val = cats[0].strip() if len(cats) == 1 and isinstance(cats[0], str) else cats
        cat_str = cat_val if isinstance(cat_val, str) else _canonical_json(cat_val)
        _register_summary(sources, f"{fact_id}#/scope/applicant_categories", cat_str)


def _collect_study_option_sources(
    inst: Mapping[str, Any],
    stripped_options: list[dict[str, Any]],
    sources: CurrentSources,
    eng_clauses: frozenset[str],
    eng_rewrites: tuple[admissions_editorial.Rewrite, ...],
) -> None:
    raw_by_id = {str(o["id"]): o for o in inst.get("study_options", [])}
    for opt in stripped_options:
        opt_id = str(opt["id"])
        for key, value in opt.items():
            key_str = str(key)
            if key_str in SKIP_RECORD_KEYS or key_str in _OPTION_SKIP_KEYS or _is_skipped_enum_leaf(key_str, value):
                continue
            if key_str == "format" and isinstance(value, dict):
                # Canonical language lists (English/Kazakh/Russian) translate via trProgramLanguage.
                filtered_fmt: dict[str, Any] = {}
                for fkey, fval in value.items():
                    if fkey == "language" and isinstance(fval, list) and all(
                        isinstance(item, str) and item.strip() in CANONICAL_LANGUAGE_NAMES for item in fval
                    ):
                        continue
                    filtered_fmt[fkey] = fval
                _walk_scalar_strings(filtered_fmt, "/format", opt_id, "study_option", sources)
                continue
            _walk_scalar_strings(value, f"/{escape_pointer(key_str)}", opt_id, "study_option", sources)
        prog_name = base_program_name(opt)
        if prog_name:
            _register_entry(sources, f"{opt_id}#/program_name", prog_name, "study_option")

        # Replicate public_context overview derivation for this study option.
        raw_opt = raw_by_id.get(opt_id, {})
        overviews: list[dict[str, Any]] = []
        for ep in raw_opt.get("evidence_profiles") or []:
            desc = (ep.get("attributes") or {}).get("description") if isinstance(ep, dict) else None
            text = desc.get("text") if isinstance(desc, dict) else desc
            if isinstance(text, str) and text.strip():
                overviews.append({"text": text})
        if not overviews:
            attrs = raw_opt.get("attributes") or {}
            fallback_text = attrs.get("study_detail") or attrs.get("study_content")
            if isinstance(fallback_text, str) and fallback_text.strip():
                overviews.append({"text": fallback_text})
        cleaned_overviews = admissions_editorial.strip_payload(overviews, eng_clauses, eng_rewrites)
        for idx, ov in enumerate(cleaned_overviews):
            ov_text = str(ov.get("text") or "").strip()
            if ov_text:
                addr = f"{opt_id}#/overviews/{idx}/text"
                _register_entry(sources, addr, ov_text, "overview")
                _register_summary(sources, addr, ov_text)


def _collect_structured_record_sources(
    records: Sequence[Mapping[str, Any]],
    sources: CurrentSources,
    eng_clauses: frozenset[str],
    eng_rewrites: tuple[admissions_editorial.Rewrite, ...],
) -> None:
    cleaned_records = admissions_editorial.strip_payload([dict(record) for record in records], eng_clauses, eng_rewrites)
    for rec in cleaned_records:
        kind = rec.get("kind")
        if kind == "minimum":
            fact_id = str(rec.get("fact_id") or "")
            for idx, cond in enumerate(rec.get("remaining_conditions") or []):
                if isinstance(cond, str) and cond.strip() and fact_id:
                    _register_entry(sources, f"{fact_id}#/remaining_conditions/{idx}", cond, "minimum")
        elif kind == "price":
            rid = str(rec.get("id") or "")
            if not rid:
                continue
            for key, value in rec.items():
                key_str = str(key)
                if key_str in SKIP_RECORD_KEYS or key_str in _PRICE_SKIP_KEYS:
                    continue
                if key_str == "fee_category" and isinstance(value, dict):
                    label = value.get("label")
                    if isinstance(label, str) and label.strip():
                        _register_entry(sources, f"{rid}#/fee_category/label", label, "price")
                    continue
                _walk_scalar_strings(value, f"/{escape_pointer(key_str)}", rid, "price", sources)
        elif kind == "date":
            rid = str(rec.get("id") or "")
            if not rid:
                continue
            for key, value in rec.items():
                key_str = str(key)
                if key_str in SKIP_RECORD_KEYS or key_str in _DATE_SKIP_KEYS:
                    continue
                _walk_scalar_strings(value, f"/{escape_pointer(key_str)}", rid, "date", sources)
            cats = rec.get("applicant_categories")
            if isinstance(cats, list) and cats:
                joined = "; ".join(c.strip() for c in cats if isinstance(c, str) and c.strip())
                if joined:
                    _register_entry(sources, f"{rid}#/applicant_categories", joined, "date")
                cat_val = cats[0].strip() if len(cats) == 1 and isinstance(cats[0], str) else cats
                cat_str = cat_val if isinstance(cat_val, str) else _canonical_json(cat_val)
                _register_summary(sources, f"{rid}#/applicant_categories", cat_str)


_SOURCES_LOCK = threading.Lock()
_FACT_EXTRACT_KEYS = ("id", *SUMMARY_FACT_FIELDS)


def collect_sources_from_record(
    institution: Mapping[str, Any],
    structured_records: Sequence[Mapping[str, Any]],
    *,
    editorial_rules: admissions_editorial.EditorialRules,
) -> CurrentSources:
    """Extract cleaned English originals and hashes using the supplied records and rules."""
    eng_clauses, eng_rewrites = editorial_rules
    sources = _empty_sources()

    raw_facts = [
        {k: fact[k] for k in _FACT_EXTRACT_KEYS if k in fact}
        for fact in institution.get("facts", [])
    ]
    for fact in admissions_editorial.strip_payload(raw_facts, eng_clauses, eng_rewrites):
        _collect_fact_sources(fact, sources)

    raw_unks = [
        {k: v for k, v in unk.items() if k == "id" or (k not in SKIP_RECORD_KEYS and k != "publication_status")}
        for unk in institution.get("unknowns", [])
    ]
    for unk in admissions_editorial.strip_payload(raw_unks, eng_clauses, eng_rewrites):
        unk_id = str(unk["id"])
        if "scope" in unk:
            _walk_field_keys(unk["scope"], sources)
        for key, value in unk.items():
            key_str = str(key)
            if key_str in SKIP_RECORD_KEYS or key_str == "publication_status":
                continue
            _walk_scalar_strings(value, f"/{escape_pointer(key_str)}", unk_id, "unknown", sources)

    raw_srcs = [{"id": s["id"], "title": s.get("title")} for s in institution.get("sources", [])]
    for src in admissions_editorial.strip_payload(raw_srcs, eng_clauses, eng_rewrites):
        title = str(src.get("title") or "").strip()
        if title:
            _register_entry(sources, str(src["id"]), title, "source")

    stripped_options = admissions_editorial.strip_payload(
        [admissions_catalog.option_summary(option) for option in institution.get("study_options", [])],
        eng_clauses,
        eng_rewrites,
    )
    _collect_study_option_sources(institution, stripped_options, sources, eng_clauses, eng_rewrites)

    stripped_routes = admissions_editorial.strip_payload(
        [admissions_catalog.route_summary(route) for route in institution.get("application_routes", [])],
        eng_clauses,
        eng_rewrites,
    )
    for route in stripped_routes:
        route_id = str(route["id"])
        for key, value in route.items():
            key_str = str(key)
            if key_str in SKIP_RECORD_KEYS or key_str in _ROUTE_SKIP_KEYS:
                continue
            _walk_scalar_strings(value, f"/{escape_pointer(key_str)}", route_id, "route", sources)

    _collect_structured_record_sources(
        structured_records,
        sources,
        eng_clauses,
        eng_rewrites,
    )
    return sources


def _empty_sources() -> CurrentSources:
    return CurrentSources(
        entries={},
        entry_texts={},
        fields={},
        field_texts={},
        summaries={},
        summary_texts={},
        entity_kinds={},
    )


@lru_cache(maxsize=128)
def _collect_institution_sources_cached(institution_id: str, _cache_key: str) -> CurrentSources:
    institution = admissions_catalog.get_institution(institution_id)
    if institution is None:
        return _empty_sources()
    return collect_sources_from_record(
        institution,
        admissions_catalog.get_structured_records(institution_id),
        editorial_rules=admissions_editorial.load_language_rules("eng"),
    )


@lru_cache(maxsize=4)
def _collect_current_sources_cached(cache_key: str) -> CurrentSources:
    sources = _empty_sources()
    for uid in sorted(admissions_catalog.institution_ids()):
        inst_sources = _collect_institution_sources_cached(uid, cache_key)
        sources.entries.update(inst_sources.entries)
        sources.entry_texts.update(inst_sources.entry_texts)
        sources.fields.update(inst_sources.fields)
        sources.field_texts.update(inst_sources.field_texts)
        sources.summaries.update(inst_sources.summaries)
        sources.summary_texts.update(inst_sources.summary_texts)
        sources.entity_kinds.update(inst_sources.entity_kinds)
    return sources


def _sources_cache_key() -> str:
    catalog_rev = admissions_catalog.get_revision()
    structured_rev = admissions_catalog.get_structured_revision()
    notes_rev = admissions_editorial.revision()
    return f"{catalog_rev}|{structured_rev}|{notes_rev}"


def collect_institution_sources(institution_id: str) -> CurrentSources:
    """Return active cleaned English originals and hashes for one reviewed university."""
    if institution_id not in admissions_catalog.institution_ids():
        raise admissions_catalog.InstitutionNotFoundError(institution_id)
    cache_key = _sources_cache_key()
    with _SOURCES_LOCK:
        return _collect_institution_sources_cached(institution_id, cache_key)


def collect_current_sources() -> CurrentSources:
    """Return all currently active English originals and hashes across active reviewed universities."""
    cache_key = _sources_cache_key()
    with _SOURCES_LOCK:
        return _collect_current_sources_cached(cache_key)


def _allowed_translation_paths() -> dict[tuple[str, str], Path]:
    base_dir = ADMISSIONS_TRANSLATIONS_DIR.resolve()
    paths: dict[tuple[str, str], Path] = {}
    for uid in admissions_catalog.institution_ids():
        for code in TRANSLATION_LANGS:
            candidate = (base_dir / uid / f"{code}.json").resolve()
            if candidate.is_relative_to(base_dir):
                paths[(uid, code)] = candidate
    return paths


def translation_file_path(institution_id: str, lang: str) -> Path:
    """Return the path to the admissions translation file for one reviewed university and language."""
    path = _allowed_translation_paths().get((institution_id, lang))
    if path is None:
        if institution_id not in admissions_catalog.institution_ids():
            raise admissions_catalog.InstitutionNotFoundError(institution_id)
        raise ValueError(f"Unsupported admissions translation language: {lang!r}")
    return path


def _read_json(path: Path) -> Any:
    return json.loads(path.read_text(encoding="utf-8"))


@lru_cache(maxsize=384)
def _load_pack_cached(path_str: str, mtime: float | None) -> dict[str, Any]:
    path = Path(path_str)
    if mtime is None or not path.exists():
        return {"schema_version": SCHEMA_VERSION, "shared": {}, "entries": {}, "summaries": {}}
    data = _read_json(path)
    if not isinstance(data, dict):
        raise ValueError(f"Admissions translations file must be a JSON object: {path}")
    return data


def load_raw_translations(institution_id: str, lang: str) -> dict[str, Any]:
    """Load the raw admissions translation JSON for one reviewed university and language code."""
    if institution_id not in admissions_catalog.institution_ids():
        raise admissions_catalog.InstitutionNotFoundError(institution_id)
    path = translation_file_path(institution_id, lang)
    return _load_pack_cached(str(path), file_mtime(str(path)))


def _resolve_entry_text(
    item: Any,
    shared: dict[str, Any],
    expected_hash: str,
) -> str | None:
    if not isinstance(item, dict):
        return None
    if isinstance(item.get("text"), str):
        return item["text"]
    ref = item.get("ref")
    if isinstance(ref, str):
        shared_item = shared.get(ref)
        if (
            isinstance(shared_item, dict)
            and isinstance(shared_item.get("text"), str)
            and shared_item.get("source_sha256") == expected_hash
        ):
            return shared_item["text"]
    return None


def _clean_for_lang(
    text: str,
    clauses: frozenset[str],
    rewrites: tuple[admissions_editorial.Rewrite, ...],
) -> str:
    return admissions_editorial.clean_text(text, clauses, rewrites)


@lru_cache(maxsize=384)
def _build_institution_runtime_pack_cached(
    institution_id: str,
    lang: str,
    path_str: str,
    mtime: float | None,
    cache_key: str,
) -> dict[str, Any]:
    raw = _load_pack_cached(path_str, mtime)
    sources = _collect_institution_sources_cached(institution_id, cache_key)
    clauses, rewrites = admissions_editorial.load_language_rules(lang)

    raw_shared = raw.get("shared")
    raw_entries_obj = raw.get("entries")
    raw_summaries_obj = raw.get("summaries")
    shared: dict[str, Any] = raw_shared if isinstance(raw_shared, dict) else {}
    raw_entries: dict[str, Any] = raw_entries_obj if isinstance(raw_entries_obj, dict) else {}
    raw_summaries: dict[str, Any] = raw_summaries_obj if isinstance(raw_summaries_obj, dict) else {}

    admissions_entries: dict[str, str] = {}
    for addr, item in raw_entries.items():
        if not isinstance(item, dict):
            continue
        expected_hash = sources.entries.get(addr)
        if not expected_hash or item.get("source_sha256") != expected_hash:
            continue
        text = _resolve_entry_text(item, shared, expected_hash)
        if isinstance(text, str):
            admissions_entries[addr] = _clean_for_lang(text, clauses, rewrites)

    admissions_fields: dict[str, str] = {}
    for skey, sitem in shared.items():
        if not skey.startswith(FIELD_PREFIX) or not isinstance(sitem, dict):
            continue
        field_key = skey[len(FIELD_PREFIX) :]
        expected_hash = sources.fields.get(field_key)
        if not expected_hash or sitem.get("source_sha256") != expected_hash:
            continue
        text = sitem.get("text")
        if isinstance(text, str):
            admissions_fields[field_key] = _clean_for_lang(text, clauses, rewrites)

    admissions_summaries: dict[str, dict[str, str]] = {}
    for addr, sitem in raw_summaries.items():
        if not isinstance(sitem, dict):
            continue
        expected_hash = sources.summaries.get(addr)
        if not expected_hash or sitem.get("source_sha256") != expected_hash:
            continue
        raw_sections = sitem.get("sections")
        if not isinstance(raw_sections, dict):
            continue
        cleaned_sections: dict[str, str] = {}
        for section, sec_item in raw_sections.items():
            text = (
                sec_item
                if isinstance(sec_item, str)
                else _resolve_entry_text(sec_item, shared, expected_hash)
            )
            if isinstance(text, str):
                cleaned_sections[str(section)] = _clean_for_lang(text, clauses, rewrites)
        if cleaned_sections:
            admissions_summaries[addr] = cleaned_sections

    return {
        "admissions_entries": admissions_entries,
        "admissions_fields": admissions_fields,
        "admissions_summaries": admissions_summaries,
    }


_PACK_LOCK = threading.Lock()


def get_institution_translation_revision(institution_id: str, lang: str) -> str:
    """Return a revision string that changes whenever catalog, editorial, or translation files change."""
    if institution_id not in admissions_catalog.institution_ids():
        raise admissions_catalog.InstitutionNotFoundError(institution_id)
    path = translation_file_path(institution_id, lang)
    return f"{_sources_cache_key()}|{file_mtime(str(path))}"


def build_institution_runtime_pack(institution_id: str, lang: str) -> dict[str, Any]:
    """Verify source_sha256 against current English sources and return compact browser data for one university."""
    if institution_id not in admissions_catalog.institution_ids():
        raise admissions_catalog.InstitutionNotFoundError(institution_id)
    cache_key = _sources_cache_key()
    path = translation_file_path(institution_id, lang)
    with _PACK_LOCK:
        return _build_institution_runtime_pack_cached(
            institution_id, lang, str(path), file_mtime(str(path)), cache_key
        )


def build_runtime_pack(lang: str) -> dict[str, Any]:
    """Aggregate verified runtime packs across active reviewed universities (test and tooling helper)."""
    entries: dict[str, str] = {}
    fields: dict[str, str] = {}
    summaries: dict[str, dict[str, str]] = {}
    for uid in sorted(admissions_catalog.institution_ids()):
        pack = build_institution_runtime_pack(uid, lang)
        entries.update(pack["admissions_entries"])
        fields.update(pack["admissions_fields"])
        summaries.update(pack["admissions_summaries"])
    return {
        "admissions_entries": entries,
        "admissions_fields": fields,
        "admissions_summaries": summaries,
    }


def clear_cache() -> None:
    """Clear all in-memory source, raw file, and runtime pack caches."""
    _collect_institution_sources_cached.cache_clear()
    _collect_current_sources_cached.cache_clear()
    _load_pack_cached.cache_clear()
    _build_institution_runtime_pack_cached.cache_clear()


def _validate_institution_pack(
    institution_id: str,
    lang: str,
    sources: CurrentSources,
) -> tuple[list[str], list[str], dict[str, Any], set[str], set[str], set[str]]:
    errors: list[str] = []
    warnings: list[str] = []
    label = f"{institution_id}/{lang}.json"
    path = translation_file_path(institution_id, lang)
    if not path.exists():
        errors.append(f"admissions/translations/{label} is missing")
        return errors, warnings, {}, set(), set(), set()

    raw = _read_json(path)
    if not isinstance(raw, dict) or raw.get("schema_version") != SCHEMA_VERSION:
        errors.append(f"admissions/translations/{label} must have schema_version={SCHEMA_VERSION}")
        return errors, warnings, {}, set(), set(), set()
    if raw.get("institution_id") != institution_id or raw.get("lang") != lang:
        errors.append(f"admissions/translations/{label} institution_id/lang metadata mismatch")

    shared = raw.get("shared")
    entries = raw.get("entries")
    summaries = raw.get("summaries")
    if not isinstance(shared, dict) or not isinstance(entries, dict) or not isinstance(summaries, dict):
        errors.append(f"admissions/translations/{label} must define shared, entries, and summaries objects")
        return errors, warnings, {}, set(), set(), set()

    referenced_shared: set[str] = set()

    for skey, sitem in shared.items():
        if not isinstance(sitem, dict) or not isinstance(sitem.get("text"), str):
            errors.append(f"{label} shared[{skey!r}] must define string 'text'")
            continue
        shash = sitem.get("source_sha256")
        if not isinstance(shash, str) or len(shash) != 64:
            errors.append(f"{label} shared[{skey!r}] must define 64-char source_sha256")
            continue
        if skey.startswith(FIELD_PREFIX):
            fkey = skey[len(FIELD_PREFIX) :]
            expected = sources.fields.get(fkey)
            if expected is None:
                errors.append(f"{label} field[{fkey!r}] does not match any active admissions field key")
            elif shash != expected:
                errors.append(f"{label} field[{fkey!r}] source_sha256 mismatch (stale label translation)")

    for addr, item in entries.items():
        if addr not in sources.entries:
            errors.append(f"{label} entries[{addr!r}] broken address (not found in active institution data)")
            continue
        if not isinstance(item, dict):
            errors.append(f"{label} entries[{addr!r}] must be an object")
            continue
        item_hash = item.get("source_sha256")
        if item_hash != sources.entries[addr]:
            errors.append(f"{label} entries[{addr!r}] stale source_sha256 (English source changed)")
        ref = item.get("ref")
        if ref is not None:
            if not isinstance(ref, str) or ref not in shared:
                errors.append(f"{label} entries[{addr!r}] references missing shared key {ref!r}")
            else:
                referenced_shared.add(ref)
                shared_item = shared[ref]
                if isinstance(shared_item, dict) and shared_item.get("source_sha256") != item_hash:
                    errors.append(
                        f"{label} entries[{addr!r}] shared ref {ref!r} source_sha256 mismatch "
                        f"(shared phrase hash does not match entry source_sha256)"
                    )
        elif not isinstance(item.get("text"), str):
            errors.append(f"{label} entries[{addr!r}] must define either 'text' or 'ref'")

    for addr, sitem in summaries.items():
        if addr not in sources.summaries:
            errors.append(f"{label} summaries[{addr!r}] broken address (not found in active institution data)")
            continue
        if not isinstance(sitem, dict):
            errors.append(f"{label} summaries[{addr!r}] must be an object")
            continue
        sum_hash = sitem.get("source_sha256")
        if sum_hash != sources.summaries[addr]:
            errors.append(f"{label} summaries[{addr!r}] stale source_sha256 (English source changed)")
        secs = sitem.get("sections")
        if not isinstance(secs, dict) or not secs:
            errors.append(f"{label} summaries[{addr!r}] must define non-empty 'sections'")
            continue
        for sec, sec_val in secs.items():
            if isinstance(sec_val, str):
                continue
            if isinstance(sec_val, dict) and isinstance(sec_val.get("ref"), str):
                ref = sec_val["ref"]
                if ref not in shared:
                    errors.append(f"{label} summaries[{addr!r}].sections[{sec!r}] missing shared ref {ref!r}")
                else:
                    referenced_shared.add(ref)
                    shared_item = shared[ref]
                    if isinstance(shared_item, dict) and shared_item.get("source_sha256") != sum_hash:
                        errors.append(
                            f"{label} summaries[{addr!r}].sections[{sec!r}] shared ref {ref!r} source_sha256 mismatch "
                            f"(shared phrase hash does not match summary source_sha256)"
                        )
            else:
                errors.append(f"{label} summaries[{addr!r}].sections[{sec!r}] must be string or ref object")

    unused_shared = [k for k in shared if not k.startswith(FIELD_PREFIX) and k not in referenced_shared]
    if unused_shared:
        warnings.append(f"{label} has {len(unused_shared)} unreferenced shared phrases")

    by_kind_total: dict[str, int] = {}
    by_kind_hit: dict[str, int] = {}
    for addr, kind in sources.entity_kinds.items():
        by_kind_total[kind] = by_kind_total.get(kind, 0) + 1
        if addr in entries:
            by_kind_hit[kind] = by_kind_hit.get(kind, 0) + 1

    field_keys = {k[len(FIELD_PREFIX) :] for k in shared if k.startswith(FIELD_PREFIX) and k[len(FIELD_PREFIX) :] in sources.fields}
    stats = {
        "entries_translated": len(entries),
        "entries_total": len(sources.entries),
        "fields_translated": len(field_keys),
        "fields_total": len(sources.fields),
        "summaries_translated": len(summaries),
        "summaries_total": len(sources.summaries),
        "shared_phrases": len(shared) - len(field_keys),
        "by_kind": {
            kind: {"translated": by_kind_hit.get(kind, 0), "total": total}
            for kind, total in sorted(by_kind_total.items())
        },
    }
    return errors, warnings, stats, set(entries.keys()), field_keys, set(summaries.keys())


def validate_translations() -> dict[str, Any]:
    """Validate all per-institution admissions translation files against active English originals."""
    all_errors: list[str] = []
    all_warnings: list[str] = []
    stats_by_lang: dict[str, Any] = {}

    for legacy_lang in TRANSLATION_LANGS:
        legacy_path = ADMISSIONS_TRANSLATIONS_DIR / f"{legacy_lang}.json"
        if legacy_path.exists():
            all_errors.append(
                f"Legacy monolithic admissions/translations/{legacy_lang}.json must be removed "
                f"(split per-institution layout is active)"
            )

    sources_by_inst = {
        uid: collect_institution_sources(uid)
        for uid in sorted(admissions_catalog.institution_ids())
    }
    all_fields_total = len({fk for s in sources_by_inst.values() for fk in s.fields})
    lang_keys: dict[str, tuple[set[str], set[str], set[str]]] = {}

    for lang in TRANSLATION_LANGS:
        by_inst_stats: dict[str, Any] = {}
        entries_set: set[str] = set()
        fields_set: set[str] = set()
        summaries_set: set[str] = set()
        entries_total = 0
        summaries_total = 0
        shared_phrases = 0
        by_kind_total: dict[str, int] = {}
        by_kind_hit: dict[str, int] = {}

        for uid, sources in sources_by_inst.items():
            errs, warns, st, e_keys, f_keys, s_keys = _validate_institution_pack(uid, lang, sources)
            all_errors.extend(errs)
            all_warnings.extend(warns)
            by_inst_stats[uid] = st
            entries_set |= e_keys
            fields_set |= f_keys
            summaries_set |= s_keys
            entries_total += len(sources.entries)
            summaries_total += len(sources.summaries)
            shared_phrases += int(st.get("shared_phrases", 0))
            for kind, counts in (st.get("by_kind") or {}).items():
                by_kind_total[kind] = by_kind_total.get(kind, 0) + counts["total"]
                by_kind_hit[kind] = by_kind_hit.get(kind, 0) + counts["translated"]

        lang_keys[lang] = (entries_set, fields_set, summaries_set)
        stats_by_lang[lang] = {
            "entries_translated": len(entries_set),
            "entries_total": entries_total,
            "fields_translated": len(fields_set),
            "fields_total": all_fields_total,
            "summaries_translated": len(summaries_set),
            "summaries_total": summaries_total,
            "shared_phrases": shared_phrases,
            "by_kind": {
                kind: {"translated": by_kind_hit.get(kind, 0), "total": total}
                for kind, total in sorted(by_kind_total.items())
            },
            "by_institution": by_inst_stats,
        }

    if "rus" in lang_keys and "kaz" in lang_keys:
        rus_e, rus_f, rus_s = lang_keys["rus"]
        kaz_e, kaz_f, kaz_s = lang_keys["kaz"]
        stats_by_lang["parity"] = {
            "entries_rus_only": len(rus_e - kaz_e),
            "entries_kaz_only": len(kaz_e - rus_e),
            "fields_rus_only": len(rus_f - kaz_f),
            "fields_kaz_only": len(kaz_f - rus_f),
            "summaries_rus_only": len(rus_s - kaz_s),
            "summaries_kaz_only": len(kaz_s - rus_s),
        }

    return {"errors": all_errors, "warnings": all_warnings, "stats": stats_by_lang}
