"""Thread-safe store, validation, and bounded LRU cache for the reviewed admissions catalog."""

from __future__ import annotations

import hashlib
import json
import re
import threading
from collections import OrderedDict
from collections.abc import Callable, Mapping
from pathlib import Path
from typing import Any

from app.core.paths import DATA_DIR
from app.services import admissions_index, admissions_structured
from app.services import search as search_service

DEFAULT_CATALOG_PATH = DATA_DIR / "admissions" / "index.json"
MAX_LOADED_INSTITUTIONS = 6
LEVELS = {"preparation", "undergraduate", "masters", "doctoral", "professional", "residency", "non_degree"}
# Closed values prepared from backend/data/drafts/integration/vocabulary.json.
PUBLICATION_STATES = {
    "published",
    "published_with_limits",
    "partially_published",
    "not_yet_published",
    "not_found",
    "conflicting",
    "historical",
    "unknown",
}
REVIEW_STATES = {
    "verified",
    "verified_with_limits",
    "partially_verified",
    "carried_forward",
    "conflicting",
    "needs_resolution",
    "superseded",
    "not_recorded",
}
ENTRY_VALUES = {"external", "external_restricted", "internal", "no_admission", "closed", "unresolved"}
_SHA256_RE = re.compile(r"[a-f0-9]{64}")


class AdmissionsCatalogError(ValueError):
    """The normalized snapshot is unavailable or invalid."""


class InstitutionNotFoundError(AdmissionsCatalogError):
    """The requested institution is outside the reviewed normalized batch."""


def _route_metadata(route: Mapping[str, Any]) -> dict[str, Any]:
    return {**route.get("attributes", {}), **route.get("index_attributes", {})}


def _records(rows: object, label: str) -> dict[str, dict[str, Any]]:
    if not isinstance(rows, list):
        raise AdmissionsCatalogError(f"Invalid normalized {label}")
    indexed: dict[str, dict[str, Any]] = {}
    for row in rows:
        if not isinstance(row, dict) or not isinstance(row.get("id"), str) or not row["id"] or row["id"] in indexed:
            raise AdmissionsCatalogError(f"Invalid or duplicate normalized {label} ID")
        indexed[row["id"]] = row
    return indexed


def _references(values: object, index: Mapping[str, Any]) -> None:
    if not isinstance(values, list) or any(not isinstance(value, str) or value not in index for value in values):
        raise AdmissionsCatalogError("Broken normalized admissions reference")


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


def _empty_cache() -> dict[str, Any]:
    return {
        "signature": None,
        "revision": None,
        "structured_revision": None,
        "base_dir": None,
        "institution_ids": frozenset(),
        "summaries": {},
        "file_paths": {},
        "loaded": OrderedDict(),
    }


class ReviewedCatalogStore:
    """Thread-safe reader and bounded LRU cache for the reviewed admissions catalog."""

    def __init__(
        self,
        catalog_path: Path | Callable[[], Path] = DEFAULT_CATALOG_PATH,
        *,
        max_loaded: int | Callable[[], int] = MAX_LOADED_INSTITUTIONS,
    ) -> None:
        self._catalog_path = catalog_path
        self._max_loaded = max_loaded
        self._lock = threading.Lock()
        self._cache: dict[str, Any] = _empty_cache()

    def bind_resolvers(
        self,
        *,
        catalog_path: Path | Callable[[], Path] | None = None,
        max_loaded: int | Callable[[], int] | None = None,
    ) -> None:
        """Bind dynamic path/capacity resolvers for compatibility with module-level configuration."""
        with self._lock:
            if catalog_path is not None:
                self._catalog_path = catalog_path
            if max_loaded is not None:
                self._max_loaded = max_loaded

    def _resolve_catalog_path(self) -> Path:
        raw = self._catalog_path() if callable(self._catalog_path) else self._catalog_path
        return Path(raw)

    def _resolve_max_loaded(self) -> int:
        raw = self._max_loaded() if callable(self._max_loaded) else self._max_loaded
        return max(1, int(raw))

    def clear_cache(self) -> None:
        with self._lock:
            self._cache = _empty_cache()

    def loaded_institution_ids(self) -> list[str]:
        """Return institution IDs currently held in the bounded full-record LRU cache."""
        with self._lock:
            return list(self._cache["loaded"].keys())

    def _load_index_unlocked(self) -> dict[str, Any]:
        path = self._resolve_catalog_path()
        try:
            stat = path.stat()
            resolved_path = path.resolve()
            signature = (str(resolved_path), stat.st_mtime_ns, stat.st_ctime_ns, stat.st_size)
            if self._cache["signature"] == signature:
                return self._cache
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
        self._cache = {
            "signature": signature,
            "revision": admissions_index.content_sha256(raw),
            "structured_revision": structured_revision,
            "base_dir": base_dir,
            "institution_ids": frozenset(summaries),
            "summaries": summaries,
            "file_paths": file_paths,
            "loaded": OrderedDict(),
        }
        return self._cache

    def _load_index(self) -> dict[str, Any]:
        with self._lock:
            return self._load_index_unlocked()

    def load_institution(self, institution_id: str) -> tuple[str, dict[str, Any], dict[str, Any]]:
        """Load, validate, and cache one reviewed institution under lock."""
        with self._lock:
            cached = self._load_index_unlocked()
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
            file_sig = (
                str(file_path),
                stat.st_mtime_ns,
                stat.st_ctime_ns,
                stat.st_size,
                structured_stat.st_mtime_ns,
                structured_stat.st_ctime_ns,
                structured_stat.st_size,
            )
            loaded: OrderedDict[str, tuple[tuple[str | int, ...], dict[str, Any], dict[str, Any]]] = cached["loaded"]
            existing = loaded.get(institution_id)
            if existing is not None and existing[0] == file_sig:
                loaded.move_to_end(institution_id)
                return cached["revision"], existing[1], existing[2]
            institution, entities = _validate_and_index_institution(institution_id, file_path, summary["sha256"])
            try:
                # The reviewed price, date, and minimum records travel with the full institution data and share its cache entry.
                structured_records = admissions_structured.read_runtime_records(
                    structured_path,
                    summary["structured_sha256"],
                    institution_id,
                )
                entities["structured_records"] = structured_records
                entities["minimum_records"] = {
                    row["fact_id"]: row for row in structured_records if row.get("kind") == "minimum"
                }
            except admissions_structured.RuntimeRecordsError as error:
                raise AdmissionsCatalogError("Reviewed admissions records are unavailable") from error
            loaded[institution_id] = (file_sig, institution, entities)
            loaded.move_to_end(institution_id)
            cap = self._resolve_max_loaded()
            while len(loaded) > cap:
                loaded.popitem(last=False)
            return cached["revision"], institution, entities

    def validate_all_institutions(self) -> dict[str, dict[str, Any]]:
        """Validate every split institution file and its price and date records, and confirm index.json matches the rebuild.

        Audit-only: this is the one place outside preparation and the index rebuild that runs the strict record models on
        `structured/*.json`. Request handling reads those files too, but only with an institution's full data, checked by
        the SHA-256 in index.json and without the models (`read_runtime_records`).
        """
        cached = self._load_index()
        indexes: dict[str, dict[str, Any]] = {}
        entries = []
        for institution_id, summary in cached["summaries"].items():
            file_path = cached["file_paths"][institution_id]
            institution, entities = _validate_and_index_institution(institution_id, file_path, summary["sha256"])
            entries.append((summary["file"], file_path.read_bytes(), institution))
            indexes[institution_id] = entities
            try:
                admissions_structured.read_runtime_records(
                    cached["base_dir"] / summary["structured_file"],
                    summary["structured_sha256"],
                    institution_id,
                )
            except admissions_structured.RuntimeRecordsError as error:
                raise AdmissionsCatalogError(f"Admissions records file is not the one index.json names: {error}") from error
        try:
            records = admissions_structured.load_structured_records(
                cached["base_dir"] / admissions_structured.STRUCTURED_DIR_NAME,
                cached["summaries"],
            )
            expected = admissions_index.build_index_payload(
                entries,
                records,
                schema_version="admissions-storage-1.0",
                runtime_active=True,
            )
        except admissions_structured.StructuredRecordsError as error:
            raise AdmissionsCatalogError(f"Admissions price or date records are invalid: {error}") from error
        for summary in expected["institutions"]:
            stored = cached["summaries"][summary["id"]]
            if stored != summary:
                stale = sorted(key for key in summary.keys() | stored.keys() if summary.get(key) != stored.get(key))
                raise AdmissionsCatalogError(f"Admissions index entry out of sync for {summary['id']}: {', '.join(stale)}")
        return indexes

    def institution_ids(self) -> frozenset[str]:
        """Return membership from the active index without loading full institution records."""
        return self._load_index()["institution_ids"]

    def get_revision(self) -> str:
        return self._load_index()["revision"]

    def get_structured_revision(self) -> str:
        return self._load_index()["structured_revision"]

    def get_base_dir(self) -> Path:
        return self._load_index()["base_dir"]

    def get_institution_summary(self, institution_id: str) -> dict[str, Any] | None:
        """Return the lightweight index entry for an accepted institution without loading its full file."""
        return self._load_index()["summaries"].get(institution_id)

    def get_institution_summary_with_revision(self, institution_id: str) -> tuple[str, dict[str, Any] | None]:
        """Return ``(revision, summary)`` from one index snapshot without loading the full file."""
        cached = self._load_index()
        return cached["revision"], cached["summaries"].get(institution_id)

    def get_institution(self, institution_id: str) -> dict[str, Any] | None:
        if self.get_institution_summary(institution_id) is None:
            return None
        _, institution, _ = self.load_institution(institution_id)
        return institution

    def get_minimum_records(self, institution_id: str) -> dict[str, dict[str, Any]]:
        """Return cached minimum records indexed by fact_id for one reviewed institution."""
        _, _institution, entities = self.load_institution(institution_id)
        return entities["minimum_records"]

    def get_structured_records(self, institution_id: str) -> list[dict[str, Any]]:
        """Return cached structured records for one reviewed institution. Treat them as read-only."""
        _, _, entities = self.load_institution(institution_id)
        return entities["structured_records"]


default_store = ReviewedCatalogStore()


def clear_cache() -> None:
    default_store.clear_cache()


def loaded_institution_ids() -> list[str]:
    """Return institution IDs currently held in the bounded full-record LRU cache."""
    return default_store.loaded_institution_ids()


def institution_ids() -> frozenset[str]:
    """Return membership from the active index without loading full institution records."""
    return default_store.institution_ids()


def get_revision() -> str:
    return default_store.get_revision()


def get_structured_revision() -> str:
    return default_store.get_structured_revision()


def get_institution_summary(institution_id: str) -> dict[str, Any] | None:
    """Return the lightweight index entry for an accepted institution without loading its full file."""
    return default_store.get_institution_summary(institution_id)


def get_institution(institution_id: str) -> dict[str, Any] | None:
    return default_store.get_institution(institution_id)


def get_minimum_records(institution_id: str) -> dict[str, dict[str, Any]]:
    """Return cached minimum records indexed by fact_id for one reviewed institution."""
    return default_store.get_minimum_records(institution_id)


def get_structured_records(institution_id: str) -> list[dict[str, Any]]:
    """Return cached structured records for one reviewed institution. Treat them as read-only."""
    return default_store.get_structured_records(institution_id)


def load_institution(institution_id: str) -> tuple[str, dict[str, Any], dict[str, Any]]:
    return default_store.load_institution(institution_id)


def validate_all_institutions() -> dict[str, dict[str, Any]]:
    return default_store.validate_all_institutions()
