"""The two study-level vocabularies and the conversions into each.

The reviewed admissions catalog names levels ``preparation``, ``undergraduate``, ``masters``, ``doctoral``,
``professional`` and so on. Legacy university records and UniFit scoring use ``bachelor``, ``master``, ``mba``
and ``doctorate``. Both stay: profiles, URLs and API payloads carry either, so every comparison converts the
values on both sides into one vocabulary first.
"""

import re
from typing import Any

CATALOG_ALIASES = {
    "bachelor": "undergraduate",
    "bachelor's": "undergraduate",
    "master": "masters",
    "master's": "masters",
    "doctorate": "doctoral",
    "phd": "doctoral",
    "postgraduate_taught": "masters",
    "professional graduate": "professional",
    "foundation": "preparation",
    "non-degree": "non_degree",
}


def catalog_level(value: Any) -> str | None:
    """The reviewed-catalog name of a level, or None for an empty value; unknown names pass through."""
    text = str(value or "").strip().casefold()
    return CATALOG_ALIASES.get(text, text) or None


def legacy_level(value: Any) -> str:
    """The legacy scoring name of a level (``bachelor``, ``master``, ``mba``, ``doctorate``), or ``any``.

    Accepts Russian and Kazakh labels and degree abbreviations; unknown text passes through lowercased.
    """
    s = str(value or "").strip().lower()
    if not s or s == "any":
        return "any"
    if any(token in s for token in ("магистрат", "магистр")):
        return "master"
    if any(token in s for token in ("бакалавр", "бакалавриат")):
        return "bachelor"
    if any(token in s for token in ("докторант", "аспирант", "доктор философии")):
        return "doctorate"
    tokens = set(re.sub(r"[^a-z0-9]+", " ", s).split())
    if "mba" in tokens or "master of business administration" in s:
        return "mba"
    if tokens.intersection({"master", "masters", "msc", "ma", "meng", "graduate", "postgrad"}):
        return "master"
    if tokens.intersection({"undergrad", "undergraduate", "bachelor", "bsc", "ba"}) or "first-year" in s or "first_year" in s:
        return "bachelor"
    if tokens.intersection({"doctor", "doctoral", "doctorate", "phd", "dphil"}):
        return "doctorate"
    return s


def same_level(left: Any, right: Any) -> bool:
    """Whether two level names, from either vocabulary, name the same level."""
    first = catalog_level(left)
    return first is not None and first == catalog_level(right)
