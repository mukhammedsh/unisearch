"""Shared low-level helpers for reviewed admissions facts, scope resolution, and canonical JSON storage.

Kept free of dependencies on the record validators and catalog index builder so every
`admissions_structured*` module and `admissions_index` form a strict acyclic dependency graph.
"""

from __future__ import annotations

import hashlib
import json
from collections.abc import Mapping
from typing import Any

STRUCTURED_REVIEW_STATES = frozenset({"verified", "verified_with_limits", "carried_forward"})
# Limited or partial publication is usable only for values captured by explicit structured records.
STRUCTURED_PUBLICATION_STATES = frozenset({"published", "published_with_limits", "partially_published"})
# Fields derived after review: excluded so a remapped status or resolved applicability keeps reviewed hashes.
_DERIVED_FACT_KEYS = ("applicability", "normalized_status")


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


def reviewed_fact_content(fact: Mapping[str, Any]) -> dict[str, Any]:
    """The reviewed source content of a fact, without its derived status and applicability."""
    return {key: value for key, value in fact.items() if key not in _DERIVED_FACT_KEYS}


def fact_content_sha256(fact: Mapping[str, Any]) -> str:
    """Hash shared by price records and reviewed assessment mappings."""
    encoded = json.dumps(reviewed_fact_content(fact), ensure_ascii=False, sort_keys=True, separators=(",", ":"))
    return hashlib.sha256(encoded.encode("utf-8")).hexdigest()


def scope_options(
    fact: Mapping[str, Any],
    options: Mapping[str, Mapping[str, Any]],
    routes: Mapping[str, Mapping[str, Any]],
) -> set[str]:
    """Options the fact itself covers: its options, a reviewed listed set, or its routes, limited to its levels."""
    scope = fact.get("scope") or {}
    attributes = fact.get("attributes") or {}
    if scope.get("option_ids"):
        covered = set(scope["option_ids"])
    elif attributes.get("listed_option_ids"):
        covered = set(attributes["listed_option_ids"])
    elif scope.get("route_ids"):
        covered = {option_id for route_id in scope["route_ids"] for option_id in (routes.get(route_id, {}).get("option_ids") or [])}
    else:
        covered = set(options)
    levels = set(scope.get("levels") or [])
    return {option_id for option_id in covered if not levels or levels.intersection(options.get(option_id, {}).get("levels") or [])}
