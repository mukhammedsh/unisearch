import re
import unittest

from app.services import (
    admissions_assessment,
    admissions_catalog,
    admissions_editorial,
    admissions_translations,
    universities as university_service,
)

IMPERIAL = "imperial-college-london-uk"
CONTEXT = {"study_option_id": "imperial-option-computing-meng", "application_route_id": "procedure-computing-meng",
           "study_level": "undergraduate", "applicant_route": "first_year", "intended_entry_cycle": "2027 entry"}
MSC_CONTEXT = {"study_option_id": "imperial-option-computing", "application_route_id": "procedure-computing",
               "study_level": "masters", "applicant_route": None, "intended_entry_cycle": None}
MENG_CONTEXT = {**CONTEXT, "applicant_route": None, "intended_entry_cycle": None}
CYRILLIC = re.compile(r"[Ѐ-ӿ]")
# Fields the admissions page does not show as text, and leaf names that hold module titles (kept in English by design).
INTERNAL_KEYS = {"id", "topic", "topics", "provenance", "attributes", "index_attributes", "source_locator", "review_attempts", "scope",
                 "measurable", "blocksNumericScore", "addressed_conditions", "covered_check_ids", "subjects_field", "field",
                 "mapping_reviewed_at", "score_strategy", "component_count", "origin", "university_id", "program_id", "option_ids",
                 "route_ids", "applicant_routes", "cycles", "legacy_field"}
INTERNAL_KEY = re.compile(r"(?:^|_)(?:ids?|hash|sha256|refs?)$|(?:Id|Ids|Revision|Hash)$|selector", re.I)
MODULE_KEY = re.compile(r"modules?|components|heading|^Year \d|Research Project|year one|stage", re.I)
KEPT_IN_ENGLISH = {"MSc", "MRes", "PhD", "My Imperial"}


def digits(text):
    return sorted(re.findall(r"\d", text))


def strings(value, skip=admissions_editorial.OFFICIAL_TEXT_KEYS):
    if isinstance(value, dict):
        for key, item in value.items():
            if key not in skip:
                yield from strings(item, skip)
    elif isinstance(value, list):
        for item in value:
            yield from strings(item, skip)
    elif isinstance(value, str):
        yield value


def rendered_strings(resolved):
    """(address, leaf name, cleaned text) for every applicant-visible string of a resolved admissions context."""
    clauses, rewrites = admissions_editorial.load_clauses()["eng"], admissions_editorial.load_rewrites()["eng"]
    found = []

    def walk(value, prefix, key):
        if isinstance(value, dict):
            for name, item in value.items():
                if name not in admissions_editorial.OFFICIAL_TEXT_KEYS and name not in INTERNAL_KEYS and not INTERNAL_KEY.search(name):
                    walk(item, f"{prefix}/{admissions_translations.escape_pointer(name)}", name)
        elif isinstance(value, list):
            for idx, item in enumerate(value):
                walk(item, f"{prefix}/{idx}", key)
        elif isinstance(value, str) and value.strip():
            text = admissions_editorial.clean_text(value, clauses, rewrites).strip()
            if text:
                found.append((prefix, key, text))

    option = resolved["selected_option"] or {}
    opt_id = option.get("id", "")
    for name in ("title", "application_relationship", "awards"):
        walk(option.get(name), f"{opt_id}#/{name}", "option." + name)
    for idx, overview in enumerate(option.get("overviews", [])):
        walk(overview.get("text"), f"{opt_id}#/overviews/{idx}/text", "option.overview")
    for route in [resolved["selected_route"] or {}, *resolved["available_routes"]]:
        rid = route.get("id", "")
        for name in ("title", "destination", "target", "classification"):
            walk(route.get(name), f"{rid}#/{name}", "route." + name)
    for bucket in (resolved["facts"], resolved["unknowns"], resolved["history"]["facts"], resolved["history"]["unknowns"]):
        for row in bucket:
            rowid = row["id"]
            for name in ("value", "conditions", "conditions_and_exceptions", "exceptions", "title", "label", "reason", "official_next_step", "period"):
                walk(row.get(name), f"{rowid}#/{name}", name)
    for source in resolved["sources"]:
        if source.get("title"):
            text = admissions_editorial.clean_text(source["title"], clauses, rewrites).strip()
            if text:
                found.append((source["id"], "source.title", text))
    return found


def is_prose(text):
    return bool(re.search(r"[A-Za-z]", text)) and not re.match(r"https?://", text) and not re.fullmatch(r"[a-z0-9_\-:/.#]+", text)


class ImperialTranslationTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.bundles = {lang: admissions_translations.build_institution_runtime_pack(IMPERIAL, lang)["admissions_entries"] for lang in ("rus", "kaz")}
        resolved = admissions_catalog.resolve_context(IMPERIAL, profile={}, context=dict(CONTEXT))
        resolved["assessment"] = admissions_assessment.assess_resolved_context(resolved, {})
        cls.resolved = admissions_editorial.strip_applicant_payload(resolved)

    def test_main_journey_prose_is_translated_in_both_languages(self):
        facts = {row["id"]: row for row in self.resolved["facts"]}
        required = [(f"{row['id']}#/value", row["value"]) for row in facts.values() if isinstance(row["value"], str) and len(row["value"]) >= 100]
        required += [(f"{row['id']}#/reason", row["reason"]) for row in self.resolved["unknowns"] if len(row.get("reason", "")) >= 100]
        required += [(f"{row['id']}#/official_next_step", row["official_next_step"]) for row in self.resolved["unknowns"] if row.get("official_next_step")]
        required += [(f"{row['id']}#/conditions_and_exceptions", row["conditions_and_exceptions"]) for row in facts.values() if isinstance(row.get("conditions_and_exceptions"), str)]
        required = [(addr, text) for addr, text in required if text.strip()]
        self.assertGreaterEqual(len(required), 20)
        for language, entries in self.bundles.items():
            for addr, text in required:
                with self.subTest(language=language, addr=addr, text=text[:60]):
                    self.assertTrue(addr in entries, "not translated")
                    self.assertRegex(entries[addr], CYRILLIC)
        fee_addr = next(addr for addr, text in required if text.startswith("Imperial assesses Home/Overseas status"))
        self.assertIn("статус оплаты", self.bundles["rus"][fee_addr].lower())
        self.assertIn("төлем мәртебесі", self.bundles["kaz"][fee_addr].lower())

    def test_computing_msc_journey_is_translated_in_both_languages(self):
        def journey(context):
            return rendered_strings(admissions_catalog.resolve_context(IMPERIAL, profile={}, context=dict(context)))

        undergraduate = {text for _, _, text in journey(MENG_CONTEXT)}
        required = [(addr, text) for addr, key, text in journey(MSC_CONTEXT)
                    if is_prose(text) and text not in undergraduate and text not in KEPT_IN_ENGLISH
                    and not MODULE_KEY.search(key) and not re.fullmatch(r"\d[A-Z]", text)]
        self.assertGreater(len(required), 150)
        for language, entries in self.bundles.items():
            missing = sorted(addr for addr, _ in required if not CYRILLIC.search(entries.get(addr, "")))
            self.assertEqual([], missing[:5], f"{language}: {len(missing)} of {len(required)} Computing MSc strings are not translated")

    def test_source_titles_and_scope_labels_are_translated(self):
        sources = [source for source in self.resolved["sources"] if source["title"].endswith("| Study | Imperial College London")]
        self.assertTrue(sources)
        for language, entries in self.bundles.items():
            for source in sources:
                with self.subTest(language=language, title=source["title"]):
                    self.assertRegex(entries[source["id"]], CYRILLIC)

    def test_every_translation_keeps_the_digits_of_its_english_source(self):
        institution = admissions_catalog.get_institution(IMPERIAL)
        imp_ids = {
            row["id"]
            for section in ("facts", "unknowns", "study_options", "application_routes", "sources")
            for row in institution.get(section, [])
            if row.get("id")
        }
        all_sources = admissions_translations.collect_current_sources().entry_texts
        checked = 0
        for language, entries in self.bundles.items():
            for addr, source in all_sources.items():
                if addr.split("#", 1)[0] not in imp_ids or addr not in entries:
                    continue
                if re.fullmatch(r"\d+ years", source):
                    continue  # older duration labels deliberately spell the number out ("три года")
                checked += 1
                self.assertEqual(digits(source), digits(entries[addr]), f"{language}: {addr}: {source[:80]}")
        self.assertGreater(checked, 1800)


if __name__ == "__main__":
    unittest.main()
