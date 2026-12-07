"""Reading an admission context: fill in what leaves nothing to choose, then assess the result.

The university page, its Overview, the comparison, and UniFit scoring all read a path through `read_context`, so a
context that leaves exactly one way forward is completed the same way everywhere (see docs/adr/0002). A value the reader
set is never replaced, and every filled-in value is reported in `auto_filled` so callers never store it as a choice.
"""

from __future__ import annotations

from typing import Any

from app.services import admissions_assessment, admissions_catalog

FUNDING_CLASSIFICATION = "financial_support_application"


def _resolve(institution_id: str, profile: dict[str, Any], context: dict[str, Any]) -> dict[str, Any]:
    return admissions_catalog.resolve_context(institution_id, profile=profile, context=context)


def _sole_route_id(institution_id: str, resolved: dict[str, Any]) -> str:
    """The only way to apply to the selected study option, or "" when there is a choice or nothing to read.

    A funding application is not a way in, and a route declaring other study levels does not serve the selected level.
    """
    effective = resolved["context"]
    if effective.get("application_route_id") or not resolved.get("selected_option") or resolved.get("selected_route"):
        return ""
    if "mismatched" in resolved.get("context_applicability", {}).values():
        return ""
    level = effective.get("study_level")
    ways_in = [route for route in resolved.get("available_routes", [])
               if route.get("classification") != FUNDING_CLASSIFICATION
               and not (level and (levels := admissions_catalog.route_levels(institution_id, route["id"])) and level not in levels)]
    return ways_in[0]["id"] if len(ways_in) == 1 else ""


def read_context(
    institution_id: str,
    profile: dict[str, Any] | None = None,
    context: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Resolve and assess an admission context, filling in the values it leaves no choice about.

    In order: the default shared route when neither a study option nor a route is chosen, the only way to apply to a
    chosen study option, and the only entry cycle the path publishes when the assessment needs one. Returns the resolved
    context with `assessment` and `auto_filled` (the filled-in context keys and their values).
    """
    profile = profile or {}
    request = dict(context or {})
    auto_filled: dict[str, str] = {}
    resolved = _resolve(institution_id, profile, request)

    effective = resolved["context"]
    if not effective.get("study_option_id") and not effective.get("application_route_id"):
        route = admissions_catalog.default_shared_route(institution_id)
        if route:
            auto_filled.update(application_route_id=route["id"], study_level="undergraduate")
            request.update(auto_filled)
            resolved = _resolve(institution_id, profile, request)

    route_id = _sole_route_id(institution_id, resolved)
    if route_id:
        auto_filled["application_route_id"] = request["application_route_id"] = route_id
        resolved = _resolve(institution_id, profile, request)

    resolved["assessment"] = admissions_assessment.assess_resolved_context(resolved, profile)
    if not resolved["context"].get("intended_entry_cycle") and resolved["assessment"].get("reason") == "entry_cycle_required":
        cycle = admissions_catalog.single_published_entry_cycle(resolved)
        if cycle:
            auto_filled["intended_entry_cycle"] = request["intended_entry_cycle"] = cycle
            resolved = _resolve(institution_id, profile, request)
            resolved["assessment"] = admissions_assessment.assess_resolved_context(resolved, profile)

    resolved["auto_filled"] = auto_filled
    return resolved
