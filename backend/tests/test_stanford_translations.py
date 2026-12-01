"""Russian and Kazakh coverage of the Stanford admissions text shown for the CS BS and CS MS journeys."""

import collections
import re
import unittest

from app.services import (
    admissions_assessment,
    admissions_catalog,
    admissions_editorial,
    admissions_translations,
    universities as university_service,
)

STANFORD = "stanford-university-usa-ca"
JOURNEYS = {
    "cs-bs": {"study_option_id": "stanford-option-cs-bs", "application_route_id": "undergraduate-shared-evidence:stanford-first-year"},
    "cs-ms": {"study_option_id": "stanford-option-cs-ms", "application_route_id": "directory-evidence:stanford-graduate-cs-ms"},
}
# Maintainer-only fields and strings that expose raw status codes or dict dumps are cleaned in the source, not translated.
HIDDEN_KEYS = {"id", "provenance", "scope", "attributes", "sources", "fact_groups", "reference_labels", "excluded", "context", "inputs",
               "applicability", "normalized_status", "publication_status", "review_status", "topic", "url", "href", "source_links"}
UNTRANSLATED = re.compile(r"\{'|[a-z]+_[a-z]+_[a-z]+|Doerr|dossier|^https?://", re.I)

MONTHS = [("january", "январ", "қаңтар"), ("february", "феврал", "ақпан"), ("march", "март", "наурыз"), ("april", "апрел", "сәуір"),
          ("may", r"ма[йя]\b", "мамыр"), ("june", "июн", "маусым"), ("july", "июл", "шілде"), ("august", "август", "тамыз"),
          ("september", "сентябр", "қыркүйек"), ("october", "октябр", "қазан"), ("november", "ноябр", "қараша"),
          ("december", "декабр", "желтоқсан")]
THOUSANDS = re.compile(r"(?<=\d)[,   ](?=\d{3}(?!\d))")
PM_RANGE = re.compile(r"(?<!\d)(1[0-1]|[1-9])(?::([0-5]\d)(?::([0-5]\d))?)?\s*[-–]\s*(1[0-1]|[1-9])(?::([0-5]\d)(?::([0-5]\d))?)?\s*p\.?m\.?(?![a-z])", re.I)
PM_TIME = re.compile(r"(?<!\d)(1[0-1]|[1-9])(?::([0-5]\d)(?::([0-5]\d))?)?\s*p\.?m\.?(?![a-z])", re.I)
KZ_PM_TIME = re.compile(r"\b(?:кешкі|күндізгі|түстен\s+кейінгі)\s+(?:сағат\s+)?(1[0-1]|[1-9])(?::([0-5]\d)(?::([0-5]\d))?)?\b", re.I)
RU_PM_TIME = re.compile(r"(?<!\d)(1[0-1]|[1-9])(?::([0-5]\d)(?::([0-5]\d))?)?\s+(?:час(?:а|ов)?\s+)?(?:дня|вечера)\b", re.I)


def _to_24h(text):
    def fmt(hour, minute, second):
        parts = [str(int(hour) + 12)]
        if minute:
            parts.append(minute)
        if second:
            parts.append(second)
        return ":".join(parts)

    text = PM_RANGE.sub(lambda m: f"{fmt(m.group(1), m.group(2), m.group(3))}-{fmt(m.group(4), m.group(5), m.group(6))}", text)
    text = PM_TIME.sub(lambda m: fmt(m.group(1), m.group(2), m.group(3)), text)
    text = KZ_PM_TIME.sub(lambda m: fmt(m.group(1), m.group(2), m.group(3)), text)
    return RU_PM_TIME.sub(lambda m: fmt(m.group(1), m.group(2), m.group(3)), text)


def numbers(text):
    return collections.Counter(str(int(number)) for number in re.findall(r"\d+", THOUSANDS.sub("", text)))


def source_numbers(text):
    """Numbers of the English source; month names beside a number and 12h p.m. times normalize for Russian/Kazakh 24h style."""
    counts = numbers(_to_24h(text))
    for index, (name, _, _) in enumerate(MONTHS, 1):
        month = name.capitalize()  # case-sensitive so the verb "may" after a number is not read as May
        counts[str(index)] += len(re.findall(rf"\b{month}\b\s*\d|\d\s*\b{month}\b", text))
    return counts


def translated_numbers(text):
    counts = numbers(_to_24h(text))
    for index, (_, russian, kazakh) in enumerate(MONTHS, 1):
        counts[str(index)] += len(re.findall(f"{russian}|{kazakh}", text.lower()))
    return counts


def addressed_leaves(value, prefix):
    if isinstance(value, dict):
        for key, item in value.items():
            if key not in HIDDEN_KEYS and key not in admissions_editorial.OFFICIAL_TEXT_KEYS:
                yield from addressed_leaves(item, f"{prefix}/{admissions_translations.escape_pointer(key)}")
    elif isinstance(value, list):
        for idx, item in enumerate(value):
            yield from addressed_leaves(item, f"{prefix}/{idx}")
    elif isinstance(value, str):
        yield prefix, value.strip()


def journey_entries(context):
    resolved = admissions_catalog.resolve_context(STANFORD, profile={}, context=context)
    resolved["assessment"] = admissions_assessment.assess_resolved_context(resolved, {})
    resolved["selected_costs"] = admissions_catalog.selected_costs(STANFORD, resolved["context"])
    cleaned = admissions_editorial.strip_applicant_payload(resolved)
    pairs = {}
    for col in ("facts", "unknowns"):
        for row in cleaned.get(col, []):
            for addr, text in addressed_leaves({k: v for k, v in row.items() if k != "id"}, f"{row['id']}#"):
                if len(text) >= 40 and " " in text and not UNTRANSLATED.search(text):
                    pairs[addr] = text
    opt = cleaned.get("selected_option") or {}
    if opt.get("id"):
        for addr, text in addressed_leaves({k: v for k, v in opt.items() if k not in ("id", "overviews")}, f"{opt['id']}#"):
            if len(text) >= 40 and " " in text and not UNTRANSLATED.search(text):
                pairs[addr] = text
    for route in cleaned.get("available_routes", []):
        for addr, text in addressed_leaves({k: v for k, v in route.items() if k != "id"}, f"{route['id']}#"):
            if len(text) >= 40 and " " in text and not UNTRANSLATED.search(text):
                pairs[addr] = text
    return pairs


class StanfordTranslationTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.packs = {lang: admissions_translations.build_institution_runtime_pack(STANFORD, lang)["admissions_entries"] for lang in ("rus", "kaz")}

    def test_cs_journeys_are_translated_into_russian_and_kazakh(self):
        for name, context in JOURNEYS.items():
            entries = journey_entries(context)
            self.assertGreater(len(entries), 100, name)
            for lang, pack in self.packs.items():
                with self.subTest(journey=name, lang=lang):
                    missing = sorted(addr for addr in entries if addr not in pack)
                    self.assertLessEqual(len(missing), len(entries) * 0.03, missing[:5])

    def test_translations_read_as_plain_guidance_in_the_target_language(self):
        english = ("ACT or SAT is required for first-year applicants. Stanford has no minimum score and no score guarantees admission.")
        bechtel = "International newly admitted undergraduates and graduate students receive a Bechtel Connect invitation"
        source_texts = admissions_translations.collect_current_sources().entry_texts
        for lang, pack in self.packs.items():
            for prefix in (english, bechtel):
                addr = next(k for k, text in source_texts.items() if text.startswith(prefix) and k in pack)
                translated = pack[addr]
                with self.subTest(lang=lang, prefix=prefix[:20]):
                    self.assertGreater(len(re.findall(r"[А-Яа-яӘәҒғҚқҢңӨөҰұҮүІіҺһ]", translated)), len(translated) * 0.4)
                    self.assertNotIn("do not", translated.lower())

    def test_every_stanford_translation_keeps_the_numbers_of_its_source(self):
        institution = admissions_catalog.get_institution(STANFORD)
        notes = admissions_editorial.load_clauses()["eng"], admissions_editorial.load_rewrites()["eng"]
        checked = 0
        for row in [*institution["facts"], *institution["unknowns"]]:
            for addr, source in addressed_leaves({key: value for key, value in row.items() if key not in HIDDEN_KEYS and key != "id"}, f"{row['id']}#"):
                edited = admissions_editorial.clean_text(source, *notes)
                for lang, pack in self.packs.items():
                    if addr not in pack:
                        continue
                    checked += 1
                    with self.subTest(lang=lang, addr=addr, source=edited[:60]):
                        self.assertFalse(source_numbers(edited) - translated_numbers(pack[addr]), pack[addr][:120])
        self.assertGreater(checked, 800)


if __name__ == "__main__":
    unittest.main()
