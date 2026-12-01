#!/usr/bin/env python3
"""Refresh university slider factors from traceable external sources.

Sources:
- OpenAlex Institutions API: research activity metrics.
- Open-Meteo Geocoding API: city population.
- Wikidata and documented official city-population fallbacks when geocoding has no population.

The script updates:
- `factors` (0.0..1.0 values used by UniFit sliders)
- `factors_meta` (provenance, source URLs, and raw metrics)
"""

from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
import datetime as dt
import json
import math
import os
import re
import sys
import time
import urllib.parse
import urllib.request
from difflib import SequenceMatcher
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

from atomic_json import write_json_atomic


ROOT = Path(__file__).resolve().parents[2]
UNIVERSITIES_PATH = (ROOT / "backend" / "data" / "universities.json").resolve()
if not (UNIVERSITIES_PATH == ROOT or ROOT in UNIVERSITIES_PATH.parents):
    raise RuntimeError("Path traversal detected")
sys.path.insert(0, str(ROOT / "backend"))

from app.services.currency import convert as convert_currency  # noqa: E402
from app.services import preference_factors  # noqa: E402

OPENALEX_BASE = "https://api.openalex.org/institutions"
OPEN_METEO_BASE = "https://geocoding-api.open-meteo.com/v1/search"
WIKIDATA_SPARQL_BASE = "https://query.wikidata.org/sparql"
REQUEST_DELAY_SEC_ENV = "UNISEARCH_FACTOR_REFRESH_REQUEST_DELAY_SEC"

COUNTRY_CODE_MAP = {
    "USA": "US",
    "UK": "GB",
    "Switzerland": "CH",
    "Singapore": "SG",
    "Germany": "DE",
    "Canada": "CA",
    "Hong Kong": "HK",
    "Japan": "JP",
    "South Korea": "KR",
    "Netherlands": "NL",
    "China": "CN",
    "Kazakhstan": "KZ",
    "Australia": "AU",
}

COUNTRY_WIKIDATA_QID_MAP = {
    "USA": "Q30",
    "UK": "Q145",
    "Switzerland": "Q39",
    "Singapore": "Q334",
    "Germany": "Q183",
    "Canada": "Q16",
    "Hong Kong": "Q8646",
    "Japan": "Q17",
    "South Korea": "Q884",
    "Netherlands": "Q55",
    "China": "Q148",
    "Kazakhstan": "Q232",
    "Australia": "Q408",
}

OPENALEX_NAME_OVERRIDES = {
    "International Information Technology University": "International Information Technologies University",
    "Kazakhstan-British Technical University": "Kazakh-British Technical University",
    "L.N. Gumilyov Eurasian National University": "L. N. Gumilyov Eurasian National University",
}

# Population of the urban area each university belongs to, from official statistics. OECD functional urban areas
# (FUAs) are used where OECD publishes one; otherwise the national statistics figure for the city. The location
# slider prefers this to the city's own population (see app/services/preference_factors.py).
OFFICIAL_URBAN_AREA_POPULATION: Dict[str, Dict[str, Any]] = {}
for _ids, _name, _population, _year, _source, _url in (
    (['mit-usa-cambridge', 'harvard-usa-cambridge'], 'Boston functional urban area (OECD USA11F)', 4568882, 2024, 'OECD Cities and FUAs database, Population by age and sex (DSD_FUA_DEMO@DF_AGE_SEX)', 'https://sdmx.oecd.org/public/rest/data/OECD.CFE.EDS,DSD_FUA_DEMO@DF_AGE_SEX,/USA11F.A.POP.PS._T._T..FUA.'),
    (['stanford-university-usa-ca', 'uc-berkeley-usa-berkeley'], 'San Francisco (Greater) functional urban area (OECD USA05F)', 6643970, 2024, 'OECD Cities and FUAs database, Population by age and sex (DSD_FUA_DEMO@DF_AGE_SEX)', 'https://sdmx.oecd.org/public/rest/data/OECD.CFE.EDS,DSD_FUA_DEMO@DF_AGE_SEX,/USA05F.A.POP.PS._T._T..FUA.'),
    (['caltech-usa-pasadena'], 'Los Angeles (Greater) functional urban area (OECD USA02F)', 17671828, 2024, 'OECD Cities and FUAs database, Population by age and sex (DSD_FUA_DEMO@DF_AGE_SEX)', 'https://sdmx.oecd.org/public/rest/data/OECD.CFE.EDS,DSD_FUA_DEMO@DF_AGE_SEX,/USA02F.A.POP.PS._T._T..FUA.'),
    (['yale-university-usa-new-haven'], 'New Haven functional urban area (OECD USA27F)', 2011617, 2024, 'OECD Cities and FUAs database, Population by age and sex (DSD_FUA_DEMO@DF_AGE_SEX)', 'https://sdmx.oecd.org/public/rest/data/OECD.CFE.EDS,DSD_FUA_DEMO@DF_AGE_SEX,/USA27F.A.POP.PS._T._T..FUA.'),
    (['johns-hopkins-university-usa-baltimore'], 'Washington (Greater) functional urban area, which OECD assigns Baltimore to (OECD USA04F)', 9453207, 2024, 'OECD Cities and FUAs database, Population by age and sex (DSD_FUA_DEMO@DF_AGE_SEX)', 'https://sdmx.oecd.org/public/rest/data/OECD.CFE.EDS,DSD_FUA_DEMO@DF_AGE_SEX,/USA04F.A.POP.PS._T._T..FUA.'),
    (['princeton-university-usa-princeton'], 'Philadelphia (Greater) functional urban area, which OECD assigns Mercer County to (OECD USA06F)', 6722560, 2024, 'OECD Cities and FUAs database, Population by age and sex (DSD_FUA_DEMO@DF_AGE_SEX)', 'https://sdmx.oecd.org/public/rest/data/OECD.CFE.EDS,DSD_FUA_DEMO@DF_AGE_SEX,/USA06F.A.POP.PS._T._T..FUA.'),
    (['university-of-oxford-uk-oxford'], 'Oxford functional urban area (OECD UK560F)', 606748, 2024, 'OECD Cities and FUAs database, Population by age and sex (DSD_FUA_DEMO@DF_AGE_SEX)', 'https://sdmx.oecd.org/public/rest/data/OECD.CFE.EDS,DSD_FUA_DEMO@DF_AGE_SEX,/UK560F.A.POP.PS._T._T..FUA.'),
    (['university-of-cambridge-uk-cambridge'], 'Cambridge functional urban area (OECD UK017F)', 414802, 2024, 'OECD Cities and FUAs database, Population by age and sex (DSD_FUA_DEMO@DF_AGE_SEX)', 'https://sdmx.oecd.org/public/rest/data/OECD.CFE.EDS,DSD_FUA_DEMO@DF_AGE_SEX,/UK017F.A.POP.PS._T._T..FUA.'),
    (['university-of-edinburgh-uk-edinburgh'], 'Edinburgh functional urban area (OECD UK007F)', 932180, 2024, 'OECD Cities and FUAs database, Population by age and sex (DSD_FUA_DEMO@DF_AGE_SEX)', 'https://sdmx.oecd.org/public/rest/data/OECD.CFE.EDS,DSD_FUA_DEMO@DF_AGE_SEX,/UK007F.A.POP.PS._T._T..FUA.'),
    (['university-of-manchester-uk-manchester'], 'Manchester functional urban area (OECD UK008F)', 3595966, 2024, 'OECD Cities and FUAs database, Population by age and sex (DSD_FUA_DEMO@DF_AGE_SEX)', 'https://sdmx.oecd.org/public/rest/data/OECD.CFE.EDS,DSD_FUA_DEMO@DF_AGE_SEX,/UK008F.A.POP.PS._T._T..FUA.'),
    (['eth-zurich-ch-zurich'], 'Zurich functional urban area (OECD CH002F)', 2130572, 2023, 'OECD Cities and FUAs database, Population by age and sex (DSD_FUA_DEMO@DF_AGE_SEX)', 'https://sdmx.oecd.org/public/rest/data/OECD.CFE.EDS,DSD_FUA_DEMO@DF_AGE_SEX,/CH002F.A.POP.PS._T._T..FUA.'),
    (['epfl-ch-lausanne'], 'Lausanne functional urban area (OECD CH005F)', 681698, 2023, 'OECD Cities and FUAs database, Population by age and sex (DSD_FUA_DEMO@DF_AGE_SEX)', 'https://sdmx.oecd.org/public/rest/data/OECD.CFE.EDS,DSD_FUA_DEMO@DF_AGE_SEX,/CH005F.A.POP.PS._T._T..FUA.'),
    (['technical-university-of-munich-de-munich'], 'Munich functional urban area (OECD DE003F)', 3002043, 2025, 'OECD Cities and FUAs database, Population by age and sex (DSD_FUA_DEMO@DF_AGE_SEX)', 'https://sdmx.oecd.org/public/rest/data/OECD.CFE.EDS,DSD_FUA_DEMO@DF_AGE_SEX,/DE003F.A.POP.PS._T._T..FUA.'),
    (['delft-university-of-technology-nl-delft'], "'s-Gravenhage (The Hague) functional urban area (OECD NL017F)", 1236069, 2025, 'OECD Cities and FUAs database, Population by age and sex (DSD_FUA_DEMO@DF_AGE_SEX)', 'https://sdmx.oecd.org/public/rest/data/OECD.CFE.EDS,DSD_FUA_DEMO@DF_AGE_SEX,/NL017F.A.POP.PS._T._T..FUA.'),
    (['university-of-british-columbia-ca-vancouver'], 'Vancouver functional urban area (OECD CAN03F)', 2635715, 2021, 'OECD Cities and FUAs database, Population by age and sex (DSD_FUA_DEMO@DF_AGE_SEX)', 'https://sdmx.oecd.org/public/rest/data/OECD.CFE.EDS,DSD_FUA_DEMO@DF_AGE_SEX,/CAN03F.A.POP.PS._T._T..FUA.'),
    (['university-of-waterloo-ca-waterloo'], 'Kitchener functional urban area (OECD CAN11F)', 613415, 2021, 'OECD Cities and FUAs database, Population by age and sex (DSD_FUA_DEMO@DF_AGE_SEX)', 'https://sdmx.oecd.org/public/rest/data/OECD.CFE.EDS,DSD_FUA_DEMO@DF_AGE_SEX,/CAN11F.A.POP.PS._T._T..FUA.'),
    (['kaist-kr-daejeon'], 'Daejeon functional urban area (OECD KOR05F)', 1442216, 2023, 'OECD Cities and FUAs database, Population by age and sex (DSD_FUA_DEMO@DF_AGE_SEX)', 'https://sdmx.oecd.org/public/rest/data/OECD.CFE.EDS,DSD_FUA_DEMO@DF_AGE_SEX,/KOR05F.A.POP.PS._T._T..FUA.'),
    (['australian-national-university-au-canberra'], 'Canberra functional urban area (OECD AUS07F)', 473855, 2024, 'OECD Cities and FUAs database, Population by age and sex (DSD_FUA_DEMO@DF_AGE_SEX)', 'https://sdmx.oecd.org/public/rest/data/OECD.CFE.EDS,DSD_FUA_DEMO@DF_AGE_SEX,/AUS07F.A.POP.PS._T._T..FUA.'),
    (['cuhk-hk-shatin'], 'Hong Kong (provisional mid-2026 population, Census and Statistics Department)', 7518300, 2026, 'Hong Kong Government press release on the mid-2026 population', 'https://www.info.gov.hk/gia/general/202608/18/P2026081800255.htm'),
    (['nazarbayev-university-kaz-astana', 'astana-it-university-kaz-astana', 'astana-medical-university-kaz-astana', 'l-n-gumilyov-eurasian-national-university-kaz-astana'], 'Astana (city population on 1 October 2025)', 1612500, 2025, 'Astana city development document, Government of Kazakhstan (gov.kz)', 'https://www.gov.kz/uploads/2025/12/22/0e5576cce1dd20a81765250458ab7dc1_original.610816.doc'),
):
    for _uid in _ids:
        OFFICIAL_URBAN_AREA_POPULATION[_uid] = {
            "name": _name, "population": float(_population), "year": _year, "source": _source, "source_url": _url,
        }

# OpenAlex records that the name search does not find reliably (it matched a 1,053-work record for UNSW and no
# record for Oxford).
OPENALEX_ID_OVERRIDES = {
    "unsw-sydney-au-sydney": "I31746571",
    "university-of-oxford-uk-oxford": "I40120149",
}

OFFICIAL_CITY_POPULATION_FALLBACKS = {
    "Kaskelen": {
        "population": 79482.0,
        "year": 2021,
        "source_url": "https://stat.gov.kz/upload/medialibrary/75f/z2gxd3z3s8gsf7em4x4q5ahd87mgoc5m/%D0%9D%D0%B0%D1%81%D0%B5%D0%BB%D0%B5%D0%BD%D0%B8%D0%B5%201%20%D1%82%D0%BE%D0%BC.pdf",
    },
}


FACTORS_VERSION = "internet_v2"
FACTORS_METHOD = (
    "Fixed scales from app/services/preference_factors.py: research focus is OpenAlex works per enrolled student "
    "(log scale, 0.1 to 30); selectivity (social_vs_hardcore) is applicants per place from the published "
    "first-year admission rate (log scale, 1 to 40); location is city population on the OECD functional-urban-area "
    "size classes (log scale, 50,000 = outside a city to 1.5 million = large metropolitan). Null means the source "
    "data is missing. Location prefers the official urban-area population (OECD functional urban areas or national "
    "statistics). Cost vs prestige averages annual cost in USD (log scale, $1,000 to $100,000) and the official rank "
    "(log scale, 1 to 1,000)."
)


def annual_cost_usd_for_factors(university: Dict[str, Any], finance_usd: Optional[float] = None) -> Optional[float]:
    """Lowest published annual cost in USD: the earlier finance field (already converted by the caller, or converted
    here), else the reviewed catalog's annual total or tuition for first-year study."""
    if finance_usd is None:
        finance_usd = _tuition_usd(university.get("finance") if isinstance(university.get("finance"), dict) else {})
    if finance_usd is not None:
        return finance_usd
    from app.services import admissions_catalog  # noqa: E402  (reviewed institutions only)

    if university.get("id") not in admissions_catalog.institution_ids():
        return None
    costs = admissions_catalog.catalog_costs(university["id"], "bachelor") or {}
    for basis in ("annual_total", "tuition"):
        quote = costs.get(basis)
        if isinstance(quote, dict) and _safe_num(quote.get("min")) is not None:
            try:
                return _safe_num(convert_currency(float(quote["min"]), str(quote.get("currency") or "USD"), "USD"))
            except ValueError:
                return None
    return None


def _request_delay_sec() -> float:
    raw = os.getenv(REQUEST_DELAY_SEC_ENV, "0.12").strip()
    try:
        return max(0.0, float(raw))
    except ValueError:
        return 0.12


def _sleep_between_requests() -> None:
    delay = _request_delay_sec()
    if delay > 0:
        time.sleep(delay)


def _http_get_json(url: str, timeout_sec: float = 25.0) -> Dict[str, Any]:
    req = urllib.request.Request(
        url,
        headers={
            "User-Agent": "UniSearchFactorRefresh/1.0 (+https://github.com)",
            "Accept": "application/json",
        },
    )
    with urllib.request.urlopen(req, timeout=timeout_sec) as resp:  # noqa: S310
        raw = resp.read().decode("utf-8")
    return json.loads(raw)


def _safe_num(value: Any) -> Optional[float]:
    try:
        if value is None or value == "":
            return None
        out = float(value)
        if math.isfinite(out):
            return out
    except Exception:
        return None
    return None


def _tuition_usd(finance: Dict[str, Any]) -> Optional[float]:
    amount = _safe_num(finance.get("total_cost_year_usd"))
    if amount is None:
        return None
    currency = str(finance.get("currency") or "USD").strip().upper()
    try:
        return _safe_num(convert_currency(amount, currency, "USD"))
    except ValueError:
        return None




def _norm_name(value: str) -> str:
    cleaned = re.sub(r"\([^)]*\)", " ", str(value or ""))
    cleaned = cleaned.lower()
    cleaned = re.sub(r"[^a-z0-9]+", " ", cleaned)
    return re.sub(r"\s+", " ", cleaned).strip()


def _name_similarity(a: str, b: str) -> float:
    return SequenceMatcher(a=_norm_name(a), b=_norm_name(b)).ratio()


def _haversine_km(
    lat1: Optional[float],
    lon1: Optional[float],
    lat2: Optional[float],
    lon2: Optional[float],
) -> Optional[float]:
    if None in (lat1, lon1, lat2, lon2):
        return None
    p = math.pi / 180.0
    phi1 = float(lat1) * p
    phi2 = float(lat2) * p
    dphi = (float(lat2) - float(lat1)) * p
    dlambda = (float(lon2) - float(lon1)) * p
    a = (
        math.sin(dphi / 2.0) ** 2
        + math.cos(phi1) * math.cos(phi2) * math.sin(dlambda / 2.0) ** 2
    )
    return 6371.0 * (2.0 * math.atan2(math.sqrt(a), math.sqrt(1.0 - a)))




def _openalex_candidate_score(
    candidate: Dict[str, Any],
    *,
    target_name: str,
    target_country_code: str,
    target_lat: Optional[float],
    target_lon: Optional[float],
) -> float:
    score = 0.0
    cand_name = str(candidate.get("display_name") or "")
    score += 0.70 * _name_similarity(target_name, cand_name)

    cand_country = str(candidate.get("country_code") or "").upper()
    if target_country_code and cand_country == target_country_code:
        score += 0.20

    geo = candidate.get("geo")
    geo = geo if isinstance(geo, dict) else {}
    c_lat = _safe_num(geo.get("latitude"))
    c_lon = _safe_num(geo.get("longitude"))
    dist = _haversine_km(target_lat, target_lon, c_lat, c_lon)
    if dist is not None:
        score += 0.10 * max(0.0, 1.0 - (dist / 120.0))

    return score


def _fetch_openalex_institution(
    university: Dict[str, Any],
) -> Tuple[Optional[Dict[str, Any]], str]:
    override_id = OPENALEX_ID_OVERRIDES.get(str(university.get("id") or ""))
    if override_id:
        url = f"{OPENALEX_BASE}/{override_id}"
        return _http_get_json(url), url
    name = str(university.get("name") or "").strip()
    query_name_base = OPENALEX_NAME_OVERRIDES.get(name, name)
    location = university.get("location")
    location = location if isinstance(location, dict) else {}
    country_code = COUNTRY_CODE_MAP.get(str(location.get("country") or "").strip(), "")
    coords = university.get("coordinates")
    coords = coords if isinstance(coords, dict) else {}
    lat = _safe_num(coords.get("lat"))
    lon = _safe_num(coords.get("lon"))

    cleaned = re.sub(r"\([^)]*\)", "", query_name_base).strip() or query_name_base
    query_candidates = [cleaned, re.sub(r"^the\s+", "", cleaned, flags=re.IGNORECASE), query_name_base, name]
    query_candidates = [q for i, q in enumerate(query_candidates) if q and q not in query_candidates[:i]]

    urls = [
        f"{OPENALEX_BASE}?{urllib.parse.urlencode({'search': q, 'per-page': '8'})}"
        for q in query_candidates
    ]

    def _fetch(url: str) -> Tuple[str, Dict[str, Any]]:
        return url, _http_get_json(url)

    best_row: Optional[Dict[str, Any]] = None
    best_url = ""
    best_score = -1.0

    max_workers = min(len(urls), 4) if urls else 1
    with ThreadPoolExecutor(max_workers=max_workers) as executor:
        for url, payload in executor.map(_fetch, urls):
            results = payload.get("results")
            results = results if isinstance(results, list) else []
            for result in results:
                if not isinstance(result, dict):
                    continue
                score = _openalex_candidate_score(
                    result,
                    target_name=name,
                    target_country_code=country_code,
                    target_lat=lat,
                    target_lon=lon,
                )
                if score > best_score:
                    best_score = score
                    best_row = result
                    best_url = url

    return best_row, best_url


def _open_meteo_candidate_score(
    candidate: Dict[str, Any],
    *,
    state: str,
    target_lat: Optional[float],
    target_lon: Optional[float],
) -> float:
    score = 0.0
    population = _safe_num(candidate.get("population"))
    if population is not None:
        score += min(0.15, math.log1p(population) / 100.0)

    c_lat = _safe_num(candidate.get("latitude"))
    c_lon = _safe_num(candidate.get("longitude"))
    dist = _haversine_km(target_lat, target_lon, c_lat, c_lon)
    if dist is not None:
        score += 0.75 * max(0.0, 1.0 - (dist / 120.0))

    admin1 = str(candidate.get("admin1") or "").strip().lower()
    if state and state.lower() in admin1:
        score += 0.10
    return score


def _fetch_city_population(
    university: Dict[str, Any],
) -> Tuple[Optional[Dict[str, Any]], str]:
    location = university.get("location")
    location = location if isinstance(location, dict) else {}
    city = str(location.get("city") or "").strip()
    state = str(location.get("state") or "").strip()
    country_code = COUNTRY_CODE_MAP.get(str(location.get("country") or "").strip(), "")
    coords = university.get("coordinates")
    coords = coords if isinstance(coords, dict) else {}
    lat = _safe_num(coords.get("lat"))
    lon = _safe_num(coords.get("lon"))

    params = {
        "name": city,
        "count": "10",
        "language": "en",
        "format": "json",
    }
    if country_code:
        params["countryCode"] = country_code
    url = f"{OPEN_METEO_BASE}?{urllib.parse.urlencode(params)}"

    payload = _http_get_json(url)
    results = payload.get("results")
    results = results if isinstance(results, list) else []
    if not results:
        return None, url

    scored = sorted(
        results,
        key=lambda row: _open_meteo_candidate_score(
            row if isinstance(row, dict) else {},
            state=state,
            target_lat=lat,
            target_lon=lon,
        ),
        reverse=True,
    )
    best = scored[0] if scored and isinstance(scored[0], dict) else None
    return best, url


def _fetch_city_population_wikidata(
    university: Dict[str, Any],
) -> Tuple[Optional[float], str]:
    location = university.get("location")
    location = location if isinstance(location, dict) else {}
    city = str(location.get("city") or "").strip()
    country = str(location.get("country") or "").strip()
    country_qid = COUNTRY_WIKIDATA_QID_MAP.get(country, "")
    if not city or not country_qid:
        return None, ""

    city_escaped = city.replace("\\", "\\\\").replace('"', '\\"')
    query = (
        "SELECT ?population WHERE {\n"
        f'  ?city rdfs:label "{city_escaped}"@en;\n'
        f"        wdt:P17 wd:{country_qid}.\n"
        "  OPTIONAL { ?city wdt:P1082 ?population. }\n"
        "}\n"
        "LIMIT 10"
    )
    url = f"{WIKIDATA_SPARQL_BASE}?{urllib.parse.urlencode({'format': 'json', 'query': query})}"

    req = urllib.request.Request(
        url,
        headers={
            "User-Agent": "UniSearchFactorRefresh/1.0 (+https://github.com)",
            "Accept": "application/sparql-results+json",
        },
    )
    with urllib.request.urlopen(req, timeout=30.0) as resp:  # noqa: S310
        payload = json.loads(resp.read().decode("utf-8"))
    bindings = (((payload.get("results") or {}).get("bindings")) if isinstance(payload, dict) else None) or []

    best_val = None
    for row in bindings:
        if not isinstance(row, dict):
            continue
        pop = _safe_num(((row.get("population") or {}).get("value")))
        if pop is None:
            continue
        if best_val is None or pop > best_val:
            best_val = pop
    return best_val, url


def _research_signal(openalex: Optional[Dict[str, Any]]) -> Optional[float]:
    if not isinstance(openalex, dict):
        return None
    works = _safe_num(openalex.get("works_count"))
    cited = _safe_num(openalex.get("cited_by_count"))
    summary = openalex.get("summary_stats")
    summary = summary if isinstance(summary, dict) else {}
    h_index = _safe_num(summary.get("h_index"))

    components = []
    if cited is not None:
        components.append(0.50 * math.log1p(cited))
    if works is not None:
        components.append(0.35 * math.log1p(works))
    if h_index is not None:
        components.append(0.15 * math.log1p(h_index))
    if not components:
        return None
    return float(sum(components))


def _official_rank_position(university: Dict[str, Any]) -> Optional[float]:
    rank_meta = university.get("rank_meta")
    rank_meta = rank_meta if isinstance(rank_meta, dict) else {}
    if str(rank_meta.get("status") or "").strip().lower() != "official":
        return None
    rank = _safe_num(university.get("rank"))
    if rank is None or rank <= 0:
        return None
    return float(rank)




def main() -> None:
    universities = json.loads(UNIVERSITIES_PATH.read_text(encoding="utf-8"))
    if not isinstance(universities, list):
        raise RuntimeError(f"Unexpected JSON shape in {UNIVERSITIES_PATH}")

    now_iso = dt.datetime.now(dt.timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")
    staged: List[Dict[str, Any]] = []

    print(f"Refreshing factors for {len(universities)} universities...")
    for idx, university in enumerate(universities, start=1):
        if not isinstance(university, dict):
            continue
        uni_id = str(university.get("id") or f"idx-{idx}")
        print(f"[{idx:02d}/{len(universities):02d}] {uni_id}")

        openalex_row = None
        openalex_url = ""
        geocode_row = None
        geocode_url = ""
        wikidata_population = None
        wikidata_url = ""
        official_population_fallback = None
        official_population_fallback_year = None
        official_population_fallback_url = ""

        try:
            openalex_row, openalex_url = _fetch_openalex_institution(university)
        except Exception as exc:
            print(f"  OpenAlex lookup failed: {exc}")
        _sleep_between_requests()

        try:
            geocode_row, geocode_url = _fetch_city_population(university)
        except Exception as exc:
            print(f"  Open-Meteo lookup failed: {exc}")
        _sleep_between_requests()

        finance = university.get("finance")
        finance = finance if isinstance(finance, dict) else {}
        tuition = _tuition_usd(finance)
        research = _research_signal(openalex_row)
        official_rank = _official_rank_position(university)
        population = _safe_num((geocode_row or {}).get("population"))
        if population is None:
            city_name = str((university.get("location") or {}).get("city") or "").strip()
            official_fallback = OFFICIAL_CITY_POPULATION_FALLBACKS.get(city_name)
            if isinstance(official_fallback, dict):
                population = _safe_num(official_fallback.get("population"))
                official_population_fallback = population
                official_population_fallback_year = official_fallback.get("year")
                official_population_fallback_url = str(official_fallback.get("source_url") or "")
            else:
                try:
                    wikidata_population, wikidata_url = _fetch_city_population_wikidata(university)
                    population = _safe_num(wikidata_population)
                except Exception as exc:
                    print(f"  Wikidata population lookup failed: {exc}")
                _sleep_between_requests()

        staged.append(
            {
                "university": university,
                "openalex": openalex_row,
                "openalex_url": openalex_url,
                "geocode": geocode_row,
                "geocode_url": geocode_url,
                "official_rank": official_rank,
                "tuition": tuition,
                "research": research,
                "population": population,
                "wikidata_population": wikidata_population,
                "wikidata_url": wikidata_url,
                "official_population_fallback": official_population_fallback,
                "official_population_fallback_year": official_population_fallback_year,
                "official_population_fallback_url": official_population_fallback_url,
            }
        )

    for row in staged:
        university = row["university"]

        openalex = row.get("openalex")
        openalex = openalex if isinstance(openalex, dict) else {}
        geocode = row.get("geocode")
        geocode = geocode if isinstance(geocode, dict) else {}

        university["factors_meta"] = {
            "version": FACTORS_VERSION,
            "computed_at": now_iso,
            "method": FACTORS_METHOD,
            "source_urls": {
                "openalex_query": row.get("openalex_url", ""),
                "open_meteo_query": row.get("geocode_url", ""),
                "wikidata_population_query": row.get("wikidata_url", ""),
                "official_population_fallback": row.get("official_population_fallback_url", ""),
            },
            "raw_metrics": {
                "openalex": {
                    "id": openalex.get("id"),
                    "display_name": openalex.get("display_name"),
                    "country_code": openalex.get("country_code"),
                    "works_count": openalex.get("works_count"),
                    "cited_by_count": openalex.get("cited_by_count"),
                    "h_index": (openalex.get("summary_stats") or {}).get("h_index")
                    if isinstance(openalex.get("summary_stats"), dict)
                    else None,
                },
                "city": {
                    "name": geocode.get("name"),
                    "country_code": geocode.get("country_code"),
                    "admin1": geocode.get("admin1"),
                    "population": geocode.get("population"),
                    "population_wikidata_fallback": row.get("wikidata_population"),
                    "population_official_fallback": row.get("official_population_fallback"),
                    "population_official_fallback_year": row.get("official_population_fallback_year"),
                },
                "urban_area": OFFICIAL_URBAN_AREA_POPULATION.get(str(university.get("id") or "")),
                "rank": {
                    "position": row.get("official_rank"),
                    "status": (
                        str(((university.get("rank_meta") or {}).get("status")) or "").strip().lower()
                        if isinstance(university.get("rank_meta"), dict)
                        else ""
                    ),
                },
                "total_cost_year_usd": row.get("tuition"),
                "derived_signals": {
                    "research_signal_raw": row.get("research"),
                },
            },
        }

        # Research focus, selectivity and location use the fixed scales shared with the API (preference_factors);
        # null means the source data is missing.
        university["factors"] = {
            "practice_vs_science": preference_factors.research_intensity(university),
            "social_vs_hardcore": preference_factors.selectivity(university),
            "budget_vs_prestige": preference_factors.cost_vs_prestige(university, annual_cost_usd_for_factors(university, row.get("tuition"))),
            "city_vs_campus": preference_factors.location(university),
        }

    write_json_atomic(UNIVERSITIES_PATH, universities)

    matched_openalex = sum(1 for row in staged if isinstance(row.get("openalex"), dict))
    matched_population = sum(
        1
        for row in staged
        if (
            _safe_num(((row.get("geocode") or {}).get("population"))) is not None
            or _safe_num(row.get("wikidata_population")) is not None
            or _safe_num(row.get("official_population_fallback")) is not None
        )
    )
    print("")
    print(f"Updated: {UNIVERSITIES_PATH}")
    print(f"OpenAlex matches: {matched_openalex}/{len(staged)}")
    print(f"City population matches (Open-Meteo/Wikidata/official fallback): {matched_population}/{len(staged)}")


if __name__ == "__main__":
    main()
