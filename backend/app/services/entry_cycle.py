"""Reading an entry cycle, such as "Fall 2027", from free text."""

import re
from typing import Any


def entry_cycle_parts(value: Any) -> tuple[int | None, str | None] | None:
    """The year and season of one entry, ``(None, None)`` for an academic-year range or ambiguous text, None if empty."""
    text = " ".join(str(value or "").strip().casefold().replace("–", "-").replace("—", "-").split())
    if not text:
        return None
    if re.search(r"\b20\d{2}\s*[-/]\s*\d{2,4}\b", text):
        return (None, None)
    years = re.findall(r"(?<!\d)(20\d{2})(?!\d)", text)
    # Academic-year ranges can refer to an application cycle or an entry year;
    # without a more specific schema field their relationship is unknown.
    if len(set(years)) != 1:
        return (None, None)
    year = int(years[0]) if years else None
    seasons = [
        season for season, pattern in (
            ("spring", r"\bspring\b"),
            ("summer", r"\b(?:summer)\b"),
            ("fall", r"\b(?:fall|autumn)\b"),
            ("winter", r"\bwinter\b"),
        ) if re.search(pattern, text)
    ]
    if len(seasons) > 1:
        return (None, None)
    if year is None and not seasons:
        return (None, None)
    return (year, seasons[0] if seasons else None)
