"""Price quotes compared in US dollars, and the budget fit they give.

A price quote is one published price: a range in one currency for a billing period. This module is the one
place that converts quotes to US dollars for comparison. A price that cannot be converted, is missing or is
not an annual price gives no US-dollar range, never a zero or the unconverted amount.
"""

from __future__ import annotations

import math
from typing import Literal

from app.services import currency

BudgetStatus = Literal["not_set", "unknown_cost", "over_budget", "within_budget", "uncertain_range"]
UsdRange = tuple[float, float]


def _finite_non_negative(value: object) -> float | None:
    if isinstance(value, bool) or not isinstance(value, (int, float, str)):
        return None
    try:
        number = float(value)
    except ValueError:
        return None
    return number if math.isfinite(number) and number >= 0 else None


def amount_usd(amount: object, currency_code: object) -> float | None:
    """One published amount in US dollars, or None when it is missing or its currency cannot be converted."""
    value = _finite_non_negative(amount)
    code = str(currency_code or "").strip().upper()
    if value is None or not code:
        return None
    if code == "USD":
        return value
    try:
        return float(currency.convert(value, code, "USD"))
    except ValueError:
        return None


def _range_usd(low: object, high: object, currency_code: object) -> UsdRange | None:
    low_value, high_value = _finite_non_negative(low), _finite_non_negative(high)
    if low_value is None or high_value is None or high_value < low_value:
        return None
    low_usd, high_usd = amount_usd(low_value, currency_code), amount_usd(high_value, currency_code)
    if low_usd is None or high_usd is None:
        return None
    return low_usd, high_usd


def usd_range(quote: object, *, published_only: bool = False) -> UsdRange | None:
    """The quote's range in US dollars when it can be compared with an annual budget.

    ``published_only`` reads only amounts the university published: the published intervals when the quote
    has them, and nothing for a total calculated from tuition and living costs.
    """
    if not isinstance(quote, dict) or quote.get("annual_comparable") is False:
        return None
    code = quote.get("currency")
    if published_only and "published_intervals" in quote:
        intervals = quote["published_intervals"]
        if not isinstance(intervals, list) or not intervals:
            return None
        bounds = [_range_usd(row.get("min"), row.get("max"), code) if isinstance(row, dict) else None for row in intervals]
        if any(bound is None for bound in bounds):
            return None
        known = [bound for bound in bounds if bound is not None]
        return min(low for low, _ in known), max(high for _, high in known)
    if published_only and quote.get("calculation") == "tuition_plus_living_range":
        return None
    return _range_usd(quote.get("min"), quote.get("max"), code)


def published_ranges_usd(quote: object) -> list[UsdRange] | None:
    """Each separately published price of a quote in US dollars, for quotes that list several.

    Returns None when the quote lists no separate prices or one of them cannot be converted.
    """
    if not isinstance(quote, dict) or quote.get("annual_comparable") is False:
        return None
    code = quote.get("currency")
    intervals = quote.get("intervals")
    amounts = quote.get("amounts")
    if isinstance(intervals, list) and intervals:
        rows = [(row.get("min"), row.get("max")) if isinstance(row, dict) else (None, None) for row in intervals]
    elif isinstance(amounts, list) and amounts:
        rows = [(amount, amount) for amount in amounts]
    else:
        return None
    ranges = [_range_usd(low, high, code) for low, high in rows]
    if any(bound is None for bound in ranges):
        return None
    return [bound for bound in ranges if bound is not None]


def usd_comparison(quote: object) -> dict[str, list[float] | list[list[float]] | None] | None:
    """The quote's US-dollar range and separately published prices, for a client that compares them itself.

    The static catalog snapshot carries this so its price filter compares numbers instead of converting currencies.
    """
    if not isinstance(quote, dict):
        return None
    bounds = usd_range(quote)
    published = published_ranges_usd(quote)
    return {
        "range": list(bounds) if bounds else None,
        "published": [list(bound) for bound in published] if published else None,
    }


def budget_fit(bounds: UsdRange | None, budget: float | None) -> tuple[BudgetStatus, float | None]:
    """How a US-dollar price range sits against an annual budget, and how far it exceeds it.

    The gap is the share of the lowest price the budget does not cover; it is 0.0 within budget and None
    when the range straddles the budget or the price is unknown.
    """
    if budget is None or not math.isfinite(budget) or budget <= 0:
        return "not_set", None
    if bounds is None:
        return "unknown_cost", None
    low, high = bounds
    if low > budget:
        return "over_budget", min(1.0, max(0.0, 1.0 - budget / low))
    if high <= budget:
        return "within_budget", 0.0
    return "uncertain_range", None
