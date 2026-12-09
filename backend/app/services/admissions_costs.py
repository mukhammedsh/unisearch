"""Select published reference prices and USD ranges from the reviewed admissions catalog."""

from __future__ import annotations

import re
from collections.abc import Callable, Mapping
from typing import Any

from app.services import admissions_store, price_quote
from app.services.entry_cycle import catalog_cycle, cycle_axis
from app.services.study_levels import catalog_level
from app.services.university_majors import _canonical_major, _major_tags_from_text, _normalize_major_text

# Years in a price period label; the rest of a dated label names a format, not an entry year.
_PERIOD_YEARS = re.compile(r"20\d{2}(?:\s*[-/–]\s*(?:20)?\d{2})?")

SummaryGetter = Callable[[str], dict[str, Any] | None]
OptionFilter = Callable[[list[dict[str, Any]], str | None, str | None], list[dict[str, Any]]]


def _period_format(period: object) -> str:
    """The format a dated period label names beside its year ("12-month format" in "12-month format, 2026-2027"), else ""."""
    text = str(period or "")
    if not _PERIOD_YEARS.search(text):
        return ""
    return _PERIOD_YEARS.sub("", text).strip(" ,;").removesuffix("entry").strip(" ,;")


def _route_options(routes: list[dict[str, Any]], route_ids: list[str]) -> set[str]:
    """Options of the routes a route-scoped price names; such a price never reaches an option outside them."""
    wanted = set(route_ids)
    return {option_id for route in routes if route["id"] in wanted for option_id in route["option_ids"]}


def _default_filter_study_options(
    options: list[dict[str, Any]],
    major: str | None = None,
    study_level: str | None = None,
) -> list[dict[str, Any]]:
    level = catalog_level(study_level)
    subject = _canonical_major(major) if major else None
    return [
        option for option in options
        if (not level or level == "any" or level in option["levels"])
        and (
            not major
            or (
                subject in _major_tags_from_text(option["title"])
                if subject
                else _normalize_major_text(major) == _normalize_major_text(option["title"])
            )
        )
    ]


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
    store: admissions_store.ReviewedCatalogStore | None = None,
    summary_getter: SummaryGetter | None = None,
    option_filter: OptionFilter | None = None,
) -> dict[str, Any]:
    """Return published reference prices without claiming personal affordability."""
    if summary_getter is not None:
        inst_summary = summary_getter(institution_id)
    elif store is not None:
        inst_summary = store.get_institution_summary(institution_id)
    else:
        inst_summary = admissions_store.get_institution_summary(institution_id)
    summary: dict[str, Any] = {"annual_total": None, "tuition": None, "reference": True}
    if inst_summary is None:
        return summary
    profile = profile if isinstance(profile, dict) else None
    choice = (profile or {}).get("selectedAdmissionChoices", {}).get(institution_id, {}) if profile is not None else {}
    level_value = study_level or choice.get("studyLevel", (profile or {}).get("study_level"))
    level = catalog_level(level_value) or ""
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
    filter_options = option_filter or _default_filter_study_options
    if selected_option:
        candidate_ids.intersection_update([selected_option])
    elif major:
        candidate_ids.intersection_update(
            option["id"] for option in filter_options(inst_summary["study_options"], major, level)
        )
    if selected_route:
        route = next((route for route in inst_summary["routes"] if route["id"] == selected_route), None)
        candidate_ids.intersection_update(route["option_ids"] if route else [])
    application_route_id = selected_route
    fee_context = (
        fee_status_context
        if fee_status_context is not None
        else choice.get("feeStatusContext", (profile or {}).get("fee_status_context"))
    ) or None
    fee_status_context = fee_context
    intended_entry_cycle = (
        intended_entry_cycle
        if intended_entry_cycle is not None
        else choice.get("intendedEntryCycle", (profile or {}).get("intended_entry_cycle"))
    )
    # Only a price coded Home or Overseas depends on the self-reported fee status; other categories (such as
    # "company payer" or "resident") stay visible because their meaning is not guessed.
    selected_fee_code = {
        "self_reported_home_domestic": "home",
        "self_reported_international_overseas": "overseas",
    }.get(fee_context or "")
    quotes: list[dict[str, Any]] = []
    summary["scope"] = {
        "study_level": level,
        "major": major,
        "option_ids": sorted(candidate_ids),
        "fee_status_context": fee_context or "unknown",
        "intended_entry_cycle": intended_entry_cycle,
    }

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

    def period_matches(quote: dict[str, Any]) -> bool:
        actual = re.fullmatch(r"(20\d{2})-(?:\d{2}|20\d{2})", quote["period"])
        published = actual[1] if actual else quote["period"]
        target = catalog_cycle(intended_entry_cycle)
        return cycle_axis(published, str(target[0]) if target and target[1] != "spring" else intended_entry_cycle) == "matched"

    def period_rank(quote: dict[str, Any]) -> tuple[bool, str]:
        return period_matches(quote), (re.findall(r"20\d{2}", quote["period"]) or [""])[0]

    # Every priced variant without a published full budget gains the applicable living-cost range.
    living = inst_summary["living_estimates"]
    published_budgets = [quote for quote in quotes if quote["basis"] == "annual_total"]
    for quote in [quote for quote in quotes if quote["basis"] == "tuition" and quote["billing_period"] == "academic_year"]:
        option_ids = set(quote["option_ids"])
        covered_options: set[str] = set()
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
        matches = [
            estimate for estimate in living
            if estimate["currency"] == quote["currency"]
            and (not estimate["levels"] or set(estimate["levels"]).intersection(quote["levels"]))
            and (not estimate["option_ids"] or set(estimate["option_ids"]).intersection(option_ids))
        ]
        if not matches:
            continue
        low, high = min(estimate["min"] for estimate in matches), max(estimate["max"] for estimate in matches)
        living_references = {estimate["reference"] for estimate in matches if estimate["reference"]}
        quotes.append({
            **quote,
            "basis": "annual_total",
            "amount": quote["amount"] + low,
            "amount_max": quote["amount"] + high,
            "living": (low, high),
            "exclusions": sorted({item for estimate in matches for item in estimate["exclusions"]}),
            "living_fact_ids": sorted({estimate["fact_id"] for estimate in matches}),
            "living_reference": next(iter(living_references)) if len(living_references) == 1 else "",
            "source_ids": sorted({*quote["source_ids"], *(value for estimate in matches for value in estimate["source_ids"])}),
        })

    source_urls_map = inst_summary["source_urls"]
    for basis in ("annual_total", "tuition"):
        candidates = [quote for quote in quotes if quote["basis"] == basis]
        if not candidates:
            continue
        if not selected_option and any(quote["annual_comparable"] for quote in candidates):
            candidates = [quote for quote in candidates if quote["annual_comparable"]]
        # Keep one published period per priced variant, so a variant is never counted for two entry years. A period
        # label that also names a format ("12-month format, 2026-2027") is its own variant.
        variants: dict[tuple[Any, ...], dict[str, Any]] = {}
        for quote in candidates:
            key = (tuple(quote["option_ids"]), quote["fee_status"], quote["campus"], _period_format(quote["period"]))
            if key not in variants or period_rank(quote) > period_rank(variants[key]):
                variants[key] = quote
        latest = max(variants.values(), key=period_rank)
        candidates = [
            quote for quote in variants.values()
            if (quote["currency"], quote["billing_period"]) == (latest["currency"], latest["billing_period"])
        ]
        bounds = [
            min(candidates, key=lambda quote: quote["amount"]),
            max(candidates, key=lambda quote: quote.get("amount_max", quote["amount"])),
        ]
        evidence = candidates if profile is not None else bounds
        source_ids = {source_id for quote in evidence for source_id in quote["source_ids"]}
        derived = [quote["living"] for quote in candidates if quote.get("living")]
        quote_summary: dict[str, Any] = {
            "min": min(quote["amount"] for quote in candidates),
            "max": max(quote.get("amount_max", quote["amount"]) for quote in candidates),
            "amounts": sorted({quote["amount"] for quote in candidates}),
            "currency": latest["currency"],
            "period": latest["period"],
            "study_level": level or "",
            "billing_period": latest["billing_period"],
            "annual_comparable": all(quote["annual_comparable"] for quote in candidates),
            "campuses": sorted({quote["campus"] for quote in candidates if quote.get("campus")}),
            "source_year": latest.get("source_year"),
            "fee_statuses": sorted({quote["fee_status"] for quote in candidates if quote["fee_status"]}),
            "fee_codes": sorted({quote["fee_code"] for quote in candidates if quote["fee_code"]}),
            # Tuition this site multiplies from a published per-term price; published prices are not listed.
            "term_calculations": [
                {"tuition": per_term * terms, "per_term": per_term, "terms": terms, "currency": currency}
                for per_term, terms, currency in sorted({
                    (quote["term_amount"], quote["terms_per_year"], quote["currency"])
                    for quote in candidates if quote.get("term_amount") is not None
                })
            ],
            "fee_status_match": (
                "not_required" if not any(quote["fee_code"] for quote in candidates)
                else "unknown" if fee_status_context in (None, "unknown") else "matched"
            ),
            "cycle_status": "matched" if period_matches(latest) else "dated_reference" if intended_entry_cycle else "unspecified",
            "levels": sorted({value for quote in candidates for value in quote["levels"]}),
            "option_ids": sorted({value for quote in candidates for value in quote["option_ids"]}),
            "candidate_option_count": len(candidate_ids),
            "priced_option_count": len({value for quote in candidates for value in quote["option_ids"]}),
            "exclusions": sorted({item for quote in candidates for item in quote["exclusions"]}),
            "fact_ids": sorted(
                {quote["fact_id"] for quote in evidence}
                | {fact_id for quote in evidence for fact_id in quote.get("living_fact_ids", [])}
            ),
            "source_urls": [url for sid, url in source_urls_map.items() if sid in source_ids],
        }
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
                calculation="tuition_plus_living_range",
                living_period="9 months",
                living_min=min(low for low, _high in derived),
                living_max=max(high for _low, high in derived),
            )
            quote_summary["intervals"] = [{"min": low, "max": high} for low, high in quote_summary["intervals"]]
            living_references = {quote["living_reference"] for quote in candidates if quote.get("living_reference")}
            if len(living_references) == 1:
                quote_summary["living_reference"] = next(iter(living_references))
        summary[basis] = quote_summary
    return summary


def selected_costs(
    institution_id: str,
    context: Mapping[str, Any],
    *,
    store: admissions_store.ReviewedCatalogStore | None = None,
    summary_getter: SummaryGetter | None = None,
    option_filter: OptionFilter | None = None,
) -> dict[str, Any]:
    """Published reference costs for one resolved selection, with a USD range when the quote is annual."""
    costs = catalog_costs(
        institution_id,
        context.get("study_level"),
        fee_status_context=context.get("fee_status_context"),
        intended_entry_cycle=context.get("intended_entry_cycle"),
        study_option_id=context.get("study_option_id"),
        application_route_id=context.get("application_route_id"),
        store=store,
        summary_getter=summary_getter,
        option_filter=option_filter,
    )
    for basis in ("annual_total", "tuition"):
        if isinstance(costs.get(basis), dict):
            bounds = price_quote.usd_range(costs[basis])
            costs[basis]["usd"] = {"min": round(bounds[0]), "max": round(bounds[1])} if bounds else None
    return costs
