"""ID-indexed admissions translations storage, SHA-256 staleness verification, and runtime packing."""

from __future__ import annotations

import hashlib
import json
import re
import threading
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path
from typing import Any

from app.core.files import file_mtime
from app.core.paths import DATA_DIR
from app.services import admissions_catalog, admissions_editorial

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
    "publication_status",
)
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
})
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
            if key in SKIP_RECORD_KEYS:
                continue
            next_ptr = f"{pointer}/{escape_pointer(str(key))}"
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
    inst: dict[str, Any],
    stripped_options: list[dict[str, Any]],
    sources: CurrentSources,
    eng_clauses: frozenset[str],
    eng_rewrites: tuple[Any, ...],
) -> None:
    raw_by_id = {str(o["id"]): o for o in inst.get("study_options", [])}
    for opt in stripped_options:
        opt_id = str(opt["id"])
        for key, value in opt.items():
            if key in SKIP_RECORD_KEYS:
                continue
            _walk_scalar_strings(value, f"/{escape_pointer(str(key))}", opt_id, "study_option", sources)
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
    records: list[dict[str, Any]],
    sources: CurrentSources,
    eng_clauses: frozenset[str],
    eng_rewrites: tuple[Any, ...],
) -> None:
    cleaned_records = admissions_editorial.strip_payload(records, eng_clauses, eng_rewrites)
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
                if key in SKIP_RECORD_KEYS or key == "billing_period":
                    continue
                _walk_scalar_strings(value, f"/{escape_pointer(str(key))}", rid, "price", sources)
        elif kind == "date":
            rid = str(rec.get("id") or "")
            if not rid:
                continue
            for key, value in rec.items():
                if key in SKIP_RECORD_KEYS:
                    continue
                _walk_scalar_strings(value, f"/{escape_pointer(str(key))}", rid, "date", sources)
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


@lru_cache(maxsize=4)
def _collect_current_sources_cached(_cache_key: str) -> CurrentSources:
    notes = admissions_editorial._load()
    eng_clauses = notes["clauses"]["eng"]
    eng_rewrites = notes["rewrites"]["eng"]
    sources = CurrentSources(
        entries={},
        entry_texts={},
        fields={},
        field_texts={},
        summaries={},
        summary_texts={},
        entity_kinds={},
    )
    for uid in sorted(admissions_catalog.INSTITUTION_IDS):
        inst = admissions_catalog.get_institution(uid)
        if inst is None:
            continue
        _, _, indexed = admissions_catalog._load_institution(uid)

        raw_facts = [
            {k: fact[k] for k in _FACT_EXTRACT_KEYS if k in fact}
            for fact in inst.get("facts", [])
        ]
        for fact in admissions_editorial.strip_payload(raw_facts, eng_clauses, eng_rewrites):
            _collect_fact_sources(fact, sources)

        raw_unks = [
            {k: v for k, v in unk.items() if k == "id" or k not in SKIP_RECORD_KEYS}
            for unk in inst.get("unknowns", [])
        ]
        for unk in admissions_editorial.strip_payload(raw_unks, eng_clauses, eng_rewrites):
            unk_id = str(unk["id"])
            if "scope" in unk:
                _walk_field_keys(unk["scope"], sources)
            for key, value in unk.items():
                if key in SKIP_RECORD_KEYS:
                    continue
                _walk_scalar_strings(value, f"/{escape_pointer(str(key))}", unk_id, "unknown", sources)

        raw_srcs = [{"id": s["id"], "title": s.get("title")} for s in inst.get("sources", [])]
        for src in admissions_editorial.strip_payload(raw_srcs, eng_clauses, eng_rewrites):
            title = str(src.get("title") or "").strip()
            if title:
                _register_entry(sources, str(src["id"]), title, "source")

        stripped_options = admissions_editorial.strip_payload(
            [admissions_catalog._option_summary(o) for o in inst.get("study_options", [])],
            eng_clauses,
            eng_rewrites,
        )
        _collect_study_option_sources(inst, stripped_options, sources, eng_clauses, eng_rewrites)

        stripped_routes = admissions_editorial.strip_payload(
            [admissions_catalog._route_summary(r) for r in inst.get("application_routes", [])],
            eng_clauses,
            eng_rewrites,
        )
        for route in stripped_routes:
            route_id = str(route["id"])
            for key, value in route.items():
                if key in SKIP_RECORD_KEYS:
                    continue
                _walk_scalar_strings(value, f"/{escape_pointer(str(key))}", route_id, "route", sources)

        _collect_structured_record_sources(
            indexed.get("structured_records", []),
            sources,
            eng_clauses,
            eng_rewrites,
        )

    return sources


def collect_current_sources() -> CurrentSources:
    """Return all currently active English originals and hashes across the 4 reviewed universities."""
    idx = admissions_catalog._load_index_unlocked()
    notes_rev = admissions_editorial.revision()
    cache_key = f"{idx['revision']}|{idx['structured_revision']}|{notes_rev}"
    with _SOURCES_LOCK:
        return _collect_current_sources_cached(cache_key)


def translation_file_path(lang: str) -> Path:
    """Return the path to the admissions translation file for a language code."""
    return ADMISSIONS_TRANSLATIONS_DIR / f"{lang}.json"


def _read_json(path: Path) -> Any:
    return json.loads(path.read_text(encoding="utf-8"))


@lru_cache(maxsize=8)
def _load_pack_cached(path_str: str, mtime: float | None) -> dict[str, Any]:
    path = Path(path_str)
    if mtime is None or not path.exists():
        return {"schema_version": 1, "shared": {}, "entries": {}, "summaries": {}}
    data = _read_json(path)
    if not isinstance(data, dict):
        raise ValueError(f"Admissions translations file must be a JSON object: {path}")
    return data


def load_raw_translations(lang: str) -> dict[str, Any]:
    """Load the raw admissions translation JSON for a language code."""
    path = translation_file_path(lang)
    return _load_pack_cached(str(path), file_mtime(str(path)))


def _resolve_entry_text(
    item: Any,
    shared: dict[str, Any],
) -> str | None:
    if not isinstance(item, dict):
        return None
    if isinstance(item.get("text"), str):
        return item["text"]
    ref = item.get("ref")
    if isinstance(ref, str):
        shared_item = shared.get(ref)
        if isinstance(shared_item, dict) and isinstance(shared_item.get("text"), str):
            return shared_item["text"]
    return None


def _clean_for_lang(
    text: str,
    clauses: frozenset[str],
    rewrites: tuple[tuple[str, str], ...],
) -> str:
    return admissions_editorial.clean_text(text, clauses, rewrites)


@lru_cache(maxsize=8)
def _build_runtime_pack_cached(
    lang: str,
    path_str: str,
    mtime: float | None,
    cache_key: str,
) -> dict[str, Any]:
    raw = _load_pack_cached(path_str, mtime)
    sources = _collect_current_sources_cached(cache_key)
    notes = admissions_editorial._load()
    clauses = notes["clauses"].get(lang, frozenset())
    rewrites = notes["rewrites"].get(lang, ())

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
        text = _resolve_entry_text(item, shared)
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
            text = sec_item if isinstance(sec_item, str) else _resolve_entry_text(sec_item, shared)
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


def build_runtime_pack(lang: str) -> dict[str, Any]:
    """Verify source_sha256 against current English sources and return compact browser data."""
    idx = admissions_catalog._load_index_unlocked()
    notes_rev = admissions_editorial.revision()
    cache_key = f"{idx['revision']}|{idx['structured_revision']}|{notes_rev}"
    path = translation_file_path(lang)
    with _PACK_LOCK:
        return _build_runtime_pack_cached(lang, str(path), file_mtime(str(path)), cache_key)


def _validate_language_pack(
    lang: str,
    sources: CurrentSources,
) -> tuple[list[str], list[str], dict[str, Any]]:
    errors: list[str] = []
    warnings: list[str] = []
    path = translation_file_path(lang)
    if not path.exists():
        errors.append(f"admissions/translations/{lang}.json is missing")
        return errors, warnings, {}

    raw = _read_json(path)
    if not isinstance(raw, dict) or raw.get("schema_version") != 1:
        errors.append(f"admissions/translations/{lang}.json must have schema_version=1")
        return errors, warnings, {}

    shared = raw.get("shared")
    entries = raw.get("entries")
    summaries = raw.get("summaries")
    if not isinstance(shared, dict) or not isinstance(entries, dict) or not isinstance(summaries, dict):
        errors.append(f"admissions/translations/{lang}.json must define shared, entries, and summaries objects")
        return errors, warnings, {}

    referenced_shared: set[str] = set()

    for skey, sitem in shared.items():
        if not isinstance(sitem, dict) or not isinstance(sitem.get("text"), str):
            errors.append(f"{lang}.json shared[{skey!r}] must define string 'text'")
            continue
        shash = sitem.get("source_sha256")
        if not isinstance(shash, str) or len(shash) != 64:
            errors.append(f"{lang}.json shared[{skey!r}] must define 64-char source_sha256")
            continue
        if skey.startswith(FIELD_PREFIX):
            fkey = skey[len(FIELD_PREFIX) :]
            expected = sources.fields.get(fkey)
            if expected is None:
                errors.append(f"{lang}.json field[{fkey!r}] does not match any active admissions field key")
            elif shash != expected:
                errors.append(f"{lang}.json field[{fkey!r}] source_sha256 mismatch (stale label translation)")

    for addr, item in entries.items():
        if addr not in sources.entries:
            errors.append(f"{lang}.json entries[{addr!r}] broken address (not found in active 4-university data)")
            continue
        if not isinstance(item, dict):
            errors.append(f"{lang}.json entries[{addr!r}] must be an object")
            continue
        if item.get("source_sha256") != sources.entries[addr]:
            errors.append(f"{lang}.json entries[{addr!r}] stale source_sha256 (English source changed)")
        ref = item.get("ref")
        if ref is not None:
            if not isinstance(ref, str) or ref not in shared:
                errors.append(f"{lang}.json entries[{addr!r}] references missing shared key {ref!r}")
            else:
                referenced_shared.add(ref)
        elif not isinstance(item.get("text"), str):
            errors.append(f"{lang}.json entries[{addr!r}] must define either 'text' or 'ref'")

    for addr, sitem in summaries.items():
        if addr not in sources.summaries:
            errors.append(f"{lang}.json summaries[{addr!r}] broken address (not found in active 4-university data)")
            continue
        if not isinstance(sitem, dict):
            errors.append(f"{lang}.json summaries[{addr!r}] must be an object")
            continue
        if sitem.get("source_sha256") != sources.summaries[addr]:
            errors.append(f"{lang}.json summaries[{addr!r}] stale source_sha256 (English source changed)")
        secs = sitem.get("sections")
        if not isinstance(secs, dict) or not secs:
            errors.append(f"{lang}.json summaries[{addr!r}] must define non-empty 'sections'")
            continue
        for sec, sec_val in secs.items():
            if isinstance(sec_val, str):
                continue
            if isinstance(sec_val, dict) and isinstance(sec_val.get("ref"), str):
                ref = sec_val["ref"]
                if ref not in shared:
                    errors.append(f"{lang}.json summaries[{addr!r}].sections[{sec!r}] missing shared ref {ref!r}")
                else:
                    referenced_shared.add(ref)
            else:
                errors.append(f"{lang}.json summaries[{addr!r}].sections[{sec!r}] must be string or ref object")

    unused_shared = [k for k in shared if not k.startswith(FIELD_PREFIX) and k not in referenced_shared]
    if unused_shared:
        warnings.append(f"{lang}.json has {len(unused_shared)} unreferenced shared phrases")

    by_kind_total: dict[str, int] = {}
    by_kind_hit: dict[str, int] = {}
    for addr, kind in sources.entity_kinds.items():
        by_kind_total[kind] = by_kind_total.get(kind, 0) + 1
        if addr in entries:
            by_kind_hit[kind] = by_kind_hit.get(kind, 0) + 1

    fields_hit = sum(1 for fk in sources.fields if f"{FIELD_PREFIX}{fk}" in shared)
    stats = {
        "entries_translated": len(entries),
        "entries_total": len(sources.entries),
        "fields_translated": fields_hit,
        "fields_total": len(sources.fields),
        "summaries_translated": len(summaries),
        "summaries_total": len(sources.summaries),
        "shared_phrases": len(shared) - fields_hit,
        "by_kind": {
            kind: {"translated": by_kind_hit.get(kind, 0), "total": total}
            for kind, total in sorted(by_kind_total.items())
        },
    }
    return errors, warnings, stats


def validate_translations() -> dict[str, Any]:
    """Validate all admissions translation files against active English originals and compute coverage."""
    sources = collect_current_sources()
    all_errors: list[str] = []
    all_warnings: list[str] = []
    stats_by_lang: dict[str, Any] = {}
    for lang in TRANSLATION_LANGS:
        errs, warns, st = _validate_language_pack(lang, sources)
        all_errors.extend(errs)
        all_warnings.extend(warns)
        stats_by_lang[lang] = st

    if "rus" in stats_by_lang and "kaz" in stats_by_lang:
        rus_raw = _read_json(translation_file_path("rus"))
        kaz_raw = _read_json(translation_file_path("kaz"))
        rus_entries = set((rus_raw.get("entries") or {}).keys())
        kaz_entries = set((kaz_raw.get("entries") or {}).keys())
        rus_fields = {k[len(FIELD_PREFIX) :] for k in (rus_raw.get("shared") or {}) if k.startswith(FIELD_PREFIX)}
        kaz_fields = {k[len(FIELD_PREFIX) :] for k in (kaz_raw.get("shared") or {}) if k.startswith(FIELD_PREFIX)}
        rus_sums = set((rus_raw.get("summaries") or {}).keys())
        kaz_sums = set((kaz_raw.get("summaries") or {}).keys())
        stats_by_lang["parity"] = {
            "entries_rus_only": len(rus_entries - kaz_entries),
            "entries_kaz_only": len(kaz_entries - rus_entries),
            "fields_rus_only": len(rus_fields - kaz_fields),
            "fields_kaz_only": len(kaz_fields - rus_fields),
            "summaries_rus_only": len(rus_sums - kaz_sums),
            "summaries_kaz_only": len(kaz_sums - rus_sums),
        }

    return {"errors": all_errors, "warnings": all_warnings, "stats": stats_by_lang}
