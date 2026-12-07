"""Check reviewed date records against the facts they name.

A date record restates one published date in a typed form. Every typed value must be found in the fact's own published
value: the day in a written form, the time and its zone, the round name, the cycle and any restriction. A time taken
from another fact is checked against that fact. Nothing here infers a year, a time, a zone, or an annual recurrence.
"""

from __future__ import annotations

import json
import re
from collections.abc import Iterable, Mapping
from typing import Any

from app.schemas.admissions_structured import DateRecord
from app.services.admissions_structured_common import (
    STRUCTURED_PUBLICATION_STATES,
    STRUCTURED_REVIEW_STATES,
    fact_content_sha256,
    scope_options,
)

MONTHS = ("January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December")
# Published zone labels and the zone that fixes their instant; a label that is itself a zone ID maps to itself. The four
# reviewed universities write EST, PST, GMT and BST for their local clock time all year round (MIT Architecture gives
# "5 p.m. EST" for April 15), so these labels read as the local zone and follow its daylight-saving changes.
ZONE_LABELS = {
    "ET": "America/New_York",
    "EST": "America/New_York",
    "EDT": "America/New_York",
    "PST": "America/Los_Angeles",
    "PDT": "America/Los_Angeles",
    "GMT": "Europe/London",
    "BST": "Europe/London",
    "UK time": "Europe/London",
    "SGT": "Asia/Singapore",
    "JST": "Asia/Tokyo",
}
_CET_ZONES = (
    "Europe/Zurich",
    "Europe/Berlin",
    "Europe/Paris",
    "Europe/Vienna",
    "Europe/Amsterdam",
    "Europe/Stockholm",
    "Europe/Copenhagen",
    "Europe/Madrid",
    "Europe/Rome",
)
# Abbreviations shared across multiple countries/IANA zones.
ZONE_LABEL_GROUPS = {"CET": _CET_ZONES, "CEST": _CET_ZONES}
# How a source writes a zone that a record shows by its ID.
ZONE_WORDING = {
    "Asia/Almaty": ("Astana",),
    "Europe/London": ("UK time", "London"),
    "America/Los_Angeles": ("Pacific Time",),
    "America/New_York": ("Eastern", "ET"),
    "Europe/Zurich": ("Zurich", "Zürich", "CET", "CEST"),
    "Asia/Singapore": ("Singapore", "SGT"),
}
_RECURRING = re.compile(r"\b(?:recurring|each year|every year|annual(?:ly)?)\b", re.I)
_PENDING = re.compile(r"\b(?:to be announced|TBA|not (?:yet )?published)\b", re.I)


def _strings(value: object) -> list[str]:
    """Every string leaf and object key of a published value."""
    if isinstance(value, str):
        return [value]
    if isinstance(value, dict):
        return [text for key, item in value.items() for text in (str(key), *_strings(item))]
    if isinstance(value, list):
        return [text for item in value for text in _strings(item)]
    return []


def _date_forms(iso: str) -> list[str]:
    year, month, day = (int(part) for part in iso.split("-"))
    name = MONTHS[month - 1]
    return [iso, f"{day} {name} {year}", f"{name} {day}, {year}", f"{day}{name}{year}", f"{name} {day} {year}"]


def _ordinal(day: int) -> str:
    """"15th", "1st", "22nd": the ordinal form some sources give a day in ("December 15th")."""
    return f"{day}{'th' if 10 <= day % 100 <= 20 else {1: 'st', 2: 'nd', 3: 'rd'}.get(day % 10, 'th')}"


def _month_day_forms(month_day: str) -> list[str]:
    month, day = (int(part) for part in month_day.split("-"))
    name = MONTHS[month - 1]
    return [f"{name} {day}", f"{day} {name}", f"{day}{name}", f"{name}{day}", f"{name} {_ordinal(day)}"]


def _time_forms(clock: str) -> list[str]:
    hour, minute = (int(part) for part in clock.split(":"))
    twelve = hour % 12 or 12
    suffix = "p.m." if hour >= 12 else "a.m."
    forms = [clock, f"{hour}:{minute:02d}", f"{hour:02d}.{minute:02d}", f"{hour}.{minute:02d}", f"{twelve}:{minute:02d} {suffix}",
             f"{twelve}:{minute:02d} {suffix.replace('.', '')}", f"{twelve}:{minute:02d}{suffix.replace('.', '')}"]
    # A whole hour is often written without minutes: "2 pm", "2 p.m." or, as NU writes it, "2 p.m".
    if minute == 0:
        forms += [f"{twelve} {suffix}", f"{twelve} {suffix[:-1]}", f"{twelve} {suffix.replace('.', '')}", f"{twelve}{suffix.replace('.', '')}"]
    return forms


def _found(forms: Iterable[str], texts: list[str], *, case_sensitive: bool = False) -> bool:
    """Whether a form appears as a whole word or number: "8:00" is not found inside "18:00", nor "ET" inside "Sweet"."""
    for form in forms:
        if not form:
            continue
        pattern = (r"(?<![0-9A-Za-z])" if form[0].isalnum() else "") + re.escape(form) + (r"(?![0-9A-Za-z])" if form[-1].isalnum() else "")
        if any(re.search(pattern, text, 0 if case_sensitive else re.I) for text in texts):
            return True
    return False


def _tokens_found(label: str, haystack: str) -> bool:
    """Every word of a label is a word of the fact (or begins one: "date" in "dates")."""
    words = set(re.findall(r"[a-z0-9]+", haystack))
    tokens = re.findall(r"[a-z0-9]+", label.lower())
    # Only a word, never a number, may stand for a longer word: "2" is not found in "2026".
    return bool(tokens) and all(token in words or (token.isalpha() and len(token) >= 3 and any(word.startswith(token) for word in words))
                                for token in tokens)


def _positional_round(name: str, value: object) -> bool:
    """"Round N" names the N-th entry of a published, ordered list of rounds that gives no names of its own."""
    match = re.fullmatch(r"Round (\d+)", name)
    rounds = value.get("rounds") if isinstance(value, dict) else None
    if match is None or not isinstance(rounds, list):
        return False
    return 1 <= int(match[1]) <= len(rounds) and not any(isinstance(row, dict) and (row.get("name") or row.get("label")) for row in rounds)


def _status_problems(fact: Mapping[str, Any], role: str, *, require_published: bool = False) -> list[str]:
    status = fact.get("normalized_status") or {}
    problems = []
    if status.get("review") not in STRUCTURED_REVIEW_STATES:
        problems.append(f"{role} {fact.get('id')} review status {status.get('review')!r} cannot carry a date")
    allowed = {"published"} if require_published else STRUCTURED_PUBLICATION_STATES
    if status.get("publication") not in allowed:
        problems.append(f"{role} {fact.get('id')} publication status {status.get('publication')!r} cannot carry a date")
    return problems


def _zone_problems(record: DateRecord, texts: list[str]) -> list[str]:
    if record.timezone is None or record.timezone_label is None:
        return []
    label = record.timezone_label
    problems = []
    allowed = ZONE_LABEL_GROUPS.get(label)
    if allowed is not None:
        if record.timezone not in allowed:
            problems.append(f"time zone {record.timezone} does not match its label {label!r}")
    elif ZONE_LABELS.get(label, label) != record.timezone:
        problems.append(f"time zone {record.timezone} does not match its label {label!r}")
    if not _found([label], texts, case_sensitive=True) and not (label == record.timezone and _found(ZONE_WORDING.get(label, ()), texts, case_sensitive=True)):
        problems.append(f"time zone {label!r} is not published with the date")
    return problems


def date_record_problems(record: DateRecord, fact: Mapping[str, Any], facts: Mapping[str, Mapping[str, Any]],
                         options: Mapping[str, Mapping[str, Any]], routes: Mapping[str, Mapping[str, Any]]) -> list[str]:
    """Every way the record disagrees with its fact; an empty list means the record restates published values only."""
    problems: list[str] = []
    if fact_content_sha256(fact) != record.fact_sha256:
        problems.append("fact content changed since review (hash mismatch)")
    problems += _status_problems(fact, "fact")
    value = fact.get("value")
    texts = _strings(value)
    scope = fact.get("scope") or {}
    period = fact.get("period")
    labels = json.dumps([value, scope, period], ensure_ascii=False).lower()
    if record.date is not None and not _found(_date_forms(record.date), texts):
        problems.append(f"date {record.date} is not published in the fact")
    if record.month_day is not None and not _found(_month_day_forms(record.month_day), texts):
        problems.append(f"yearless date {record.month_day} is not published in the fact")
    if record.annual and not _RECURRING.search(json.dumps([value, period], ensure_ascii=False)):
        problems.append("the fact does not describe the yearless date as recurring")
    if record.text is not None and not any(record.text in text for text in texts):  # verbatim, as the page shows it
        problems.append(f"wording {record.text!r} is not published in the fact")
    time_texts = texts
    if record.time_source is not None:
        source = facts.get(record.time_source.fact_id)
        if source is None:
            problems.append(f"time source {record.time_source.fact_id} does not exist")
            time_texts = []
        else:
            if fact_content_sha256(source) != record.time_source.fact_sha256:
                problems.append("time source changed since review (hash mismatch)")
            problems += _status_problems(source, "time source", require_published=True)
            time_texts = _strings(source.get("value"))
    if record.time is not None and not _found(_time_forms(record.time), time_texts):
        problems.append(f"time {record.time} is not published")
    if record.time_text is not None and not _found([record.time_text], texts):
        problems.append(f"time wording {record.time_text!r} is not published in the fact")
    problems += _zone_problems(record, time_texts)
    for name, label in (("name", record.name), ("cycle", record.cycle)):
        if name == "name" and label is not None and _positional_round(label, value):
            continue
        if label is not None and not _tokens_found(label, labels):
            problems.append(f"{name} {label!r} is not published in the fact")
    for category in record.applicant_categories or []:
        if not _found([category], _strings([value, scope.get("applicant_categories")])):
            problems.append(f"applicant category {category!r} is not published in the fact")
    for test in [*record.tests, *([record.exam_id] if record.exam_id else [])]:
        if not _found([test], texts, case_sensitive=True):
            problems.append(f"test {test!r} is not published in the fact")
    if record.past_cycle:
        past = isinstance(value, dict) and record.cycle is not None and (
            value.get("past_cycle") == record.cycle or (value.get("cycle") == record.cycle and "future_cycle" in value))
        if not past:
            problems.append("the fact does not label this cycle as an earlier one")
    if record.source_url is not None and record.source_url not in texts:
        problems.append(f"source URL {record.source_url} is not named by the fact's dated entries")
    if record.rolling and not _found(["rolling"], texts):
        problems.append("the fact does not publish a rolling intake")
    if record.international_dates_pending and not any(_PENDING.search(text) for text in texts):
        problems.append("the fact does not say that some dates are still to be announced")
    covered = scope_options(fact, options, routes)
    for name, listed in (("option_ids", record.option_ids or []), ("exclude_option_ids", record.exclude_option_ids)):
        unknown = sorted(set(listed) - set(options))
        outside = sorted(set(listed) - covered - set(unknown))
        if unknown:
            problems.append(f"unknown {name} {unknown}")
        if outside:
            problems.append(f"{name} outside the fact scope {outside}")
    if record.option_ids == []:
        problems.append("an explicit option list must name an option")
    return problems
