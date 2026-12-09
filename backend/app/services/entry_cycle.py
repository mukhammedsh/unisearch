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


def catalog_cycle(value: Any) -> tuple[int, str | None] | None:
    """Parse a reviewed admissions entry-cycle label (English, Russian, or Kazakh) into ``(year, season)``."""
    label = str(value or "").strip().casefold()
    localized = re.fullmatch(r"(осенний|весенний) набор (20\d{2})(?: года)?", label)
    if localized:
        return int(localized[2]), "fall" if localized[1] == "осенний" else "spring"
    localized = re.fullmatch(r"(20\d{2}) жылғы (күзгі|көктемгі) қабылдау", label)
    if localized:
        return int(localized[1]), "fall" if localized[2] == "күзгі" else "spring"
    # Plain applicant wording such as "осень 2027" or "2027 күз" names the same intake.
    season = r"(осень|осенью|осенний набор|весна|весной|весенний набор|күз|күзгі|күзі|көктем|көктемгі|көктемі)"
    localized = (
        re.fullmatch(season + r" (20\d{2})(?: года| г\.?| жыл| жылы)?", label)
        or re.fullmatch(r"(20\d{2})(?: года| г\.?| жылғы| жыл| жылы)? " + season + r"(?: қабылдау| набор)?", label)
    )
    if localized:
        term, year = (localized[1], localized[2]) if localized[1][0].isalpha() else (localized[2], localized[1])
        return int(year), "fall" if term.startswith(("осен", "күз")) else "spring"
    cycle_parts = label.rsplit(None, 1)
    if len(cycle_parts) == 2 and cycle_parts[1] == "entry":
        label = cycle_parts[0]
    match = re.fullmatch(r"(20\d{2})", label)
    if match:
        return int(match[1]), None
    match = re.fullmatch(r"(fall|autumn|spring)\s+(20\d{2})|(20\d{2})\s+(fall|autumn|spring)", label)
    if match:
        term = match[1] or match[4]
        return int(match[2] or match[3]), "fall" if term == "autumn" else term
    match = re.fullmatch(r"(20\d{2})-(\d{2}|20\d{2})\s+entry", str(value or "").strip().casefold())
    if match:
        first_year = int(match[1])
        last_year = int(match[2]) if len(match[2]) == 4 else 2000 + int(match[2])
        if last_year == first_year + 1:
            return first_year, None
    return None


def cycle_axis(published: Any, selected: Any) -> str:
    """Compare a published cycle label against an applicant's intended entry cycle."""
    if not published or not selected:
        return "unknown"
    if str(published).strip().casefold() == str(selected).strip().casefold():
        return "matched"
    actual, expected = catalog_cycle(published), catalog_cycle(selected)
    if actual is None or expected is None:
        return "unknown"
    if actual[0] != expected[0]:
        return "mismatched"
    if expected[1] and not actual[1]:
        return "unknown"
    if actual[1] and expected[1] and actual[1] != expected[1]:
        return "mismatched"
    return "matched"
