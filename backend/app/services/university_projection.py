"""University schema normalization, URL sanitization, card projection, and map points."""

import urllib.parse
from typing import Any

from app.core.utils import (
    normalize_search_lang as _normalize_search_lang,
)
from app.core.utils import (
    safe_lower as _safe_lower,
)
from app.services import admissions_source
from app.services.finance_modes import normalize_study_mode as _normalize_study_mode
from app.services.university_costs import (
    _effective_university_cost,
    _get_university_acceptance_rate,
    _has_any_aid,
    _rank_meta_from_university,
    _to_bool,
    _to_float,
    _university_cost_range,
)
from app.services.university_covers import cover_available
from app.services.university_localization import (
    SEARCH_LANG_ENG,
    localize_university_payload,
    translate_group_value,
    translate_university_name,
    university_abbreviations,
    university_map_label,
    university_search_aliases,
)

COLLEGE_SCORECARD_PUBLIC_API_KEY = "DEMO_KEY"
COLLEGE_SCORECARD_HOST = "api.data.gov"
COLLEGE_SCORECARD_PATH_PREFIX = "/ed/collegescorecard/"


def _sanitize_public_source_url(value: str) -> str:
    try:
        parsed = urllib.parse.urlsplit(value)
    except ValueError:
        return value
    if parsed.hostname != COLLEGE_SCORECARD_HOST:
        return value
    if not parsed.path.startswith(COLLEGE_SCORECARD_PATH_PREFIX):
        return value

    pairs = urllib.parse.parse_qsl(parsed.query, keep_blank_values=True)
    changed = False
    sanitized_pairs = []
    for key, item_value in pairs:
        if key == "api_key" and item_value != COLLEGE_SCORECARD_PUBLIC_API_KEY:
            sanitized_pairs.append((key, COLLEGE_SCORECARD_PUBLIC_API_KEY))
            changed = True
        else:
            sanitized_pairs.append((key, item_value))
    if not changed:
        return value

    return urllib.parse.urlunsplit(
        parsed._replace(query=urllib.parse.urlencode(sanitized_pairs, doseq=True))
    )


def _sanitize_public_source_urls(data: Any) -> Any:
    if isinstance(data, str):
        return _sanitize_public_source_url(data)
    if isinstance(data, list):
        return [_sanitize_public_source_urls(item) for item in data]
    if isinstance(data, dict):
        return {key: _sanitize_public_source_urls(value) for key, value in data.items()}
    return data


def _normalize_university_schema(u: dict[str, Any]) -> dict[str, Any]:
    """Normalize the public record using the university's admissions source."""
    if not isinstance(u, dict):
        return {}

    u["cover_available"] = cover_available(str(u.get("id") or ""))
    source = admissions_source.for_university(u)
    source.normalize_public_fields(u)
    return u


def to_university_card(
    u: dict[str, Any],
    format_preference: Any = "any",
    search_lang: str | None = None,
) -> dict[str, Any]:
    if not isinstance(u, dict):
        return {}

    lang = _normalize_search_lang(search_lang)
    mode = _normalize_study_mode(format_preference)
    uid = str(u.get("id") or "").strip()
    location = u.get("location")
    location_obj = location if isinstance(location, dict) else {}
    finance = u.get("finance")
    finance_obj = finance if isinstance(finance, dict) else {}
    aid = finance_obj.get("financial_aid")
    aid_obj = aid if isinstance(aid, dict) else {}
    coordinates = u.get("coordinates")
    coordinates_obj = coordinates if isinstance(coordinates, dict) else {}
    card_cost = _effective_university_cost(u, format_preference=mode)
    card_cost_range = _university_cost_range(u)

    name_value = str(u.get("name") or "")
    country_value = location_obj.get("country")
    city_value = location_obj.get("city")
    state_value = location_obj.get("state")
    if lang != SEARCH_LANG_ENG:
        name_value = translate_university_name(uid, name_value, lang)
        country_value = translate_group_value("country", country_value, lang)
        city_value = translate_group_value("city", city_value, lang)
        state_value = translate_group_value("state", state_value, lang)

    out: dict[str, Any] = {
        "id": u.get("id"),
        "name": name_value,
        "rank": u.get("rank"),
        "website": u.get("website"),
        "location": {
            "country": country_value,
            "city": city_value,
            "state": state_value,
        },
        "finance": {
            "total_cost_year_usd": card_cost,
            "total_cost_year_range": card_cost_range,
            "currency": finance_obj.get("currency") or (
                "USD" if card_cost is not None else (card_cost_range or {}).get("currency")
            ),
            "financial_aid": {
                "merit_based": _to_bool(aid_obj.get("merit_based")),
                "need_based": _to_bool(aid_obj.get("need_based")),
            },
        },
        "academics": {
            "acceptance_rate_percent": _get_university_acceptance_rate(u),
        },
        "search_aliases": [
            _safe_lower(x) for x in university_search_aliases(u)
        ],
        "abbreviations": [_safe_lower(x) for x in university_abbreviations(u)],
        "aid_any": _has_any_aid(u),
        "catalog_costs": admissions_source.catalog_costs(u, mode),
        "cover_available": bool(u.get("cover_available")),
    }
    # Compact places such as the compare tray show the same short label as the map.
    map_label = university_map_label(uid, lang)
    if map_label:
        out["map_label"] = map_label
    if isinstance(u.get("admissions_catalog"), dict):
        out["admissions_catalog"] = u["admissions_catalog"]
    admissions_source.for_university(u).filter_card_finance(out)
    rank_meta = _rank_meta_from_university(u)
    if rank_meta:
        out["rank_meta"] = rank_meta

    lat = _to_float(coordinates_obj.get("lat"))
    lon = _to_float(coordinates_obj.get("lon"))
    if lat is not None and lon is not None:
        out["coordinates"] = {"lat": lat, "lon": lon}

    match_data = u.get("matchData")
    if isinstance(match_data, dict):
        out["matchData"] = match_data

    return out


def to_university_map_point(
    u: dict[str, Any],
    search_lang: str | None = None,
) -> dict[str, Any]:
    """Return the compact payload needed to build a clustered map marker."""
    if not isinstance(u, dict):
        return {}

    coordinates = u.get("coordinates")
    coordinates_obj = coordinates if isinstance(coordinates, dict) else {}
    lat = _to_float(coordinates_obj.get("lat"))
    lon = _to_float(coordinates_obj.get("lon"))
    if lat is None or lon is None:
        return {}

    uid = str(u.get("id") or "").strip()
    location = u.get("location")
    location_obj = location if isinstance(location, dict) else {}
    lang = _normalize_search_lang(search_lang)
    name_value = str(u.get("name") or "")
    country_value = location_obj.get("country")
    city_value = location_obj.get("city")
    if lang != SEARCH_LANG_ENG:
        name_value = translate_university_name(uid, name_value, lang)
        country_value = translate_group_value("country", country_value, lang)
        city_value = translate_group_value("city", city_value, lang)

    out: dict[str, Any] = {
        "id": u.get("id"),
        "name": name_value,
        "rank": u.get("rank"),
        "location": {
            "country": country_value,
            "city": city_value,
        },
        "coordinates": {"lat": lat, "lon": lon},
        "cover_available": bool(u.get("cover_available")),
    }
    map_label = university_map_label(uid, lang)
    if map_label:
        out["map_label"] = map_label
    if isinstance(u.get("admissions_catalog"), dict):
        out["admissions_catalog"] = u["admissions_catalog"]
    if isinstance(u.get("catalog_costs"), dict):
        out["catalog_costs"] = u["catalog_costs"]
    return out


def _project_universities(
    items: list[dict[str, Any]],
    response_mode: str,
    format_preference: Any = "any",
    search_lang: str | None = None,
) -> list[dict[str, Any]]:
    mode = _safe_lower(response_mode)
    if mode == "card":
        return [
            to_university_card(
                u, format_preference=format_preference, search_lang=search_lang
            )
            for u in items
        ]
    if mode == "map":
        return [
            point
            for point in (
                to_university_map_point(u, search_lang=search_lang) for u in items
            )
            if point
        ]
    lang = _normalize_search_lang(search_lang)
    if lang == SEARCH_LANG_ENG:
        return items
    return [localize_university_payload(u, search_lang=lang) for u in items]
