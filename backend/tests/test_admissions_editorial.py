import collections
import json
import re
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from fastapi.testclient import TestClient

from app.core.paths import DATA_DIR
from app.main import app
from app.services import admissions_catalog, admissions_editorial, admissions_translations, universities as university_service

NU = "nazarbayev-university-kaz-astana"
NOTES = json.loads(admissions_editorial.EDITORIAL_NOTES_PATH.read_text(encoding="utf-8"))
# Maintainer-voice clause openings. A match must be either a listed note or a reviewed kept clause.
DIRECTIVE = re.compile(r"^(?:and |but |so )?(?:do not|don't|never |retain|retains|retained as|preserve|preserves|preserved"
                       r"|keep |record |mark |label |display |present |show |avoid |reconcile |model |map |seek |show both"
                       r"|treat |until resolved|rather than (?:carry|silent|copy))", re.I)
# Unambiguous research-process markers ("reviewed 2026-10-01; no entry year inferred", "packet B", "selector").
RESEARCH_MARKERS = re.compile(r"\b(packet [a-c]|dossier|runtime|selectors?|inferred|provenance|snapshot|researched)\b", re.I)
SKIPPED_KEYS = {"provenance", "id", "source_ids", "url", "sources", "inputs", "supporting_records",
                "historical_provenance", "dossier_metadata"}


def catalog_strings():
    admissions_dir = DATA_DIR / "admissions"
    index = json.loads((admissions_dir / "index.json").read_text(encoding="utf-8"))

    def walk(value):
        if isinstance(value, dict):
            for key, item in value.items():
                if key not in SKIPPED_KEYS and key not in admissions_editorial.OFFICIAL_TEXT_KEYS:
                    yield from walk(item)
        elif isinstance(value, list):
            for item in value:
                yield from walk(item)
        elif isinstance(value, str):
            yield value

    research = json.loads((admissions_dir / "research.json").read_text(encoding="utf-8"))
    for entry in index["institutions"]:
        institution = json.loads((admissions_dir / entry["file"]).read_text(encoding="utf-8"))
        for collection in ("facts", "unknowns", "study_options", "application_routes"):
            yield from walk(institution[collection])
    for institution in research["institutions"]:
        yield from walk(institution["organization"])


def json_strings(value):
    if isinstance(value, dict):
        for item in value.values():
            yield from json_strings(item)
    elif isinstance(value, list):
        for item in value:
            yield from json_strings(item)
    elif isinstance(value, str):
        yield value


def pack_strings(language):
    legacy = json.loads((DATA_DIR / "universities_translations.json").read_text(encoding="utf-8"))["languages"][language]
    out = set((legacy.get("admission_exact") or {}).values())
    for uid in sorted(admissions_catalog.institution_ids()):
        raw = admissions_translations.load_raw_translations(uid, language)
        for item in (raw.get("shared") or {}).values():
            if isinstance(item, dict) and isinstance(item.get("text"), str):
                out.add(item["text"])
        for item in (raw.get("entries") or {}).values():
            if isinstance(item, dict) and isinstance(item.get("text"), str):
                out.add(item["text"])
        for item in (raw.get("summaries") or {}).values():
            if isinstance(item, dict) and isinstance(item.get("sections"), dict):
                out.update(text for text in item["sections"].values() if isinstance(text, str))
    return out


IDENTIFIER = re.compile(r"[A-Za-z]+(?:-[A-Za-z0-9]+){2,}")
NUMBER = re.compile(r"\d+(?:[.,]\d+)*")


def numbers(text):
    return sorted(NUMBER.findall(IDENTIFIER.sub("", text)))


def rewrite_blob(strings):
    # One text per sentence start, so patterns anchored on a sentence opener behave as on separate strings.
    return "\n. ".join(sorted(strings))


class AdmissionsEditorialRewriteTests(unittest.TestCase):
    def rule(self, **entry):
        return admissions_editorial.Rewrite(entry)

    def test_literal_rewrite_is_not_read_as_a_regex_template(self):
        rewrite = self.rule(phrase="Do not infer (see note)", replace=r"Check the \1 note \u1")
        self.assertEqual(admissions_editorial.rewrite_text("Do not infer (see note) now", (rewrite,)), r"Check the \1 note \u1 now")

    def test_pattern_rewrite_uses_groups_and_capitalises_a_removed_opener(self):
        rules = (self.rule(pattern=r"(^|[.] )Reviewed (\S)", replace=r"\1\u2"), self.rule(pattern=r"\bthe reviewed (\w+)", replace=r"the \1"))
        self.assertEqual(admissions_editorial.rewrite_text("Reviewed pages are silent. Reviewed forms differ in the reviewed page.", rules),
                         "Pages are silent. Forms differ in the page.")
        unchanged = "Nothing to edit here."
        self.assertIs(admissions_editorial.rewrite_text(unchanged, rules), unchanged)

    def test_invalid_rewrites_are_rejected(self):
        for entry in ({"replace": "x"}, {"phrase": "a", "pattern": "b", "replace": "x"}, {"phrase": "a"},
                      {"pattern": r"(a)", "replace": r"\2"}, {"pattern": "(", "replace": "x"}):
            with self.assertRaises((ValueError, KeyError, re.error), msg=entry):
                self.rule(**entry)

    def test_payload_rewrites_text_but_not_official_wording_or_ids(self):
        rewrite = self.rule(phrase="the reviewed pages do not establish", replace="the pages do not say")
        payload = {"value": {"note": "Here the reviewed pages do not establish a fee.",
                                                                       "source_content": "Official: the reviewed pages do not establish a fee."},
                   "conditions": ["the reviewed pages do not establish"], "amount": 12}
        edited = admissions_editorial.strip_payload(payload, frozenset(), (rewrite,))
        self.assertEqual(edited["value"], {"note": "Here the pages do not say a fee.", "source_content": "Official: the reviewed pages do not establish a fee."})
        self.assertEqual((edited["conditions"], edited["amount"]), (["the pages do not say"], 12))
        # Listed clauses are dropped before rewrites run.
        self.assertEqual(admissions_editorial.strip_payload("keep. drop me", frozenset({"drop me"}), (rewrite,)), "keep.")

    def test_every_rewrite_still_changes_applicant_text(self):
        notes = json.loads(admissions_editorial.EDITORIAL_NOTES_PATH.read_text(encoding="utf-8"))
        structured_records = [
            json.loads(path.read_text(encoding="utf-8"))
            for path in sorted((DATA_DIR / "admissions" / "structured").glob("*.json"))
        ]
        sources = {
            "eng": {admissions_editorial.strip_text(text, frozenset(notes["clauses"]["eng"]))
                    for text in {*catalog_strings(), *json_strings(structured_records)}},
            "rus": {admissions_editorial.strip_text(text, frozenset(notes["clauses"]["rus"])) for text in pack_strings("rus")},
            "kaz": {admissions_editorial.strip_text(text, frozenset(notes["clauses"]["kaz"])) for text in pack_strings("kaz")},
        }
        for language, rewrites in admissions_editorial.load_rewrites().items():
            blob = rewrite_blob(sources[language])
            stale = []
            for rewrite in rewrites:
                updated = rewrite.apply(blob)
                if updated == blob:
                    stale.append(rewrite.source)
                blob = updated
            # A rewrite is stale when earlier rewrites already consumed its source or the source text left the data.
            self.assertEqual(stale, [], f"Remove or update stale {language} rewrites")

    def test_rewrites_keep_numbers_dates_and_amounts(self):
        notes = json.loads(admissions_editorial.EDITORIAL_NOTES_PATH.read_text(encoding="utf-8"))
        sources = {"eng": {*catalog_strings()}, "rus": pack_strings("rus"), "kaz": pack_strings("kaz")}
        for language, rewrites in admissions_editorial.load_rewrites().items():
            blob = rewrite_blob(admissions_editorial.strip_text(text, frozenset(notes["clauses"][language])) for text in sources[language])
            for rewrite in rewrites:
                for match in rewrite.matcher.finditer(blob):
                    self.assertEqual(numbers(match.group(0)), numbers(rewrite.substitute(match)),
                                     f"{language} rewrite changes a number: {match.group(0)[:80]}")
                blob = rewrite.apply(blob)

    def test_researcher_phrases_are_gone_from_edited_catalog_text(self):
        notes = admissions_editorial.load_clauses()["eng"], admissions_editorial.load_rewrites()["eng"]
        leftovers = collections.Counter()
        for text in catalog_strings():
            edited = admissions_editorial.clean_text(text, *notes)
            for piece in admissions_editorial.CLAUSE_SPLIT.split(edited):
                match = RESEARCHER_VOICE.search(piece)
                if match:
                    leftovers[match.group(0)] += 1
        self.assertEqual(dict(leftovers), {}, "Add a rewrite for new researcher-voice wording")

    def test_russian_and_kazakh_rewrites_read_like_guidance(self):
        rewrites = admissions_editorial.load_rewrites()
        self.assertEqual(admissions_editorial.rewrite_text(
            "На проверенной странице не указаны пороги. Проверенные страницы не называют срок.", rewrites["rus"]),
            "На странице не указаны пороги. Страницы не называют срок.")
        self.assertEqual(admissions_editorial.rewrite_text(
            "Тексерілген бетте көрсетілмеген; тексерілген NU бетінде нақты мән жоқ.", rewrites["kaz"]),
            "Бетте көрсетілмеген; NU бетінде нақты мән жоқ.")
        # A verified item that is not a page of research notes keeps its wording.
        kept = "Құжат әлі тексерілген жоқ."
        self.assertIs(admissions_editorial.rewrite_text(kept, rewrites["kaz"]), kept)


# Wording a reviewer reads as research commentary rather than guidance to the applicant. The four-university catalog must not contain it
# after editing; official verbatim fields are excluded by catalog_strings().
RESEARCHER_VOICE = re.compile(r"\b(?:[Tt]he|[Tt]his|[Cc]urrent|[Ss]hared) reviewed [A-Za-z0-9]|\bnot establish(?:ed)?\b|\bcannot establish\b|"
                              r"\bparent-owned\b|\bexecutable (?:eligibility|immigration)? ?(?:rule|decision)\b|\(see [a-z][a-z0-9]*(?:-[a-z0-9]+){2,}\)")


class AdmissionsEditorialTests(unittest.TestCase):
    def test_strip_text_removes_only_listed_clauses(self):
        clauses = frozenset({"Do not carry these amounts into 2027/28 without a new source", "preserve both"})
        self.assertEqual(admissions_editorial.strip_text(
            "Tuition is USD 15,000. Do not carry these amounts into 2027/28 without a new source.", clauses), "Tuition is USD 15,000.")
        self.assertEqual(admissions_editorial.strip_text("Two pages differ on the date; preserve both; ask admissions.", clauses),
                         "Two pages differ on the date; ask admissions.")
        self.assertEqual(admissions_editorial.strip_text("Two pages differ on the date; preserve both.", clauses), "Two pages differ on the date.")
        self.assertEqual(admissions_editorial.strip_text("preserve both", clauses), "")
        unchanged = "Do not submit other supplemental materials."
        self.assertIs(admissions_editorial.strip_text(unchanged, clauses), unchanged)

    def test_strip_payload_keeps_official_text_ids_and_numbers(self):
        clauses = frozenset({"preserve both"})
        payload = {"id": "fact-1", "value": {"amount": 0, "note": "Dates differ; preserve both.",
                                              "source_content": "Official page text; preserve both."},
                   "conditions": ["preserve both", "Applies to transfer applicants."], "flags": [None, 0]}
        self.assertEqual(admissions_editorial.strip_payload(payload, clauses), {
            "id": "fact-1", "value": {"amount": 0, "note": "Dates differ.", "source_content": "Official page text; preserve both."},
            "conditions": ["Applies to transfer applicants."], "flags": [None, 0]})

    def test_every_maintainer_directive_in_the_catalog_is_reviewed(self):
        listed = set(NOTES["clauses"]["eng"]) | set(NOTES["kept_clauses"]["eng"])
        found = set()
        for text in catalog_strings():
            for piece in admissions_editorial.CLAUSE_SPLIT.split(text):
                clause = admissions_editorial.clause_core(piece)
                if " " in clause and (DIRECTIVE.match(clause) or RESEARCH_MARKERS.search(clause)):
                    found.add(clause)
        self.assertEqual(sorted(found - listed), [], "Review new maintainer notes in editorial_notes.json")
        # Minimum records carry remaining source conditions into applicant responses too.
        structured_text = "\n".join(
            path.read_text(encoding="utf-8")
            for path in sorted((DATA_DIR / "admissions" / "structured").glob("*.json"))
        )
        catalog_text = "\n".join([*catalog_strings(), structured_text])
        listed_in_catalog = {clause for clause in NOTES["clauses"]["eng"] if clause in catalog_text}
        self.assertEqual(sorted(set(NOTES["clauses"]["eng"]) - listed_in_catalog), [], "Remove stale notes")

    def test_translated_notes_exist_in_their_language_pack(self):
        for language in ("rus", "kaz"):
            texts = pack_strings(language)
            clauses = {admissions_editorial.clause_core(piece) for text in texts if isinstance(text, str)
                       for piece in admissions_editorial.CLAUSE_SPLIT.split(text)}
            self.assertGreaterEqual(len(set(NOTES["clauses"][language]) & clauses), 75, language)
            served = admissions_translations.build_runtime_pack(language)
            served_texts = list((served.get("admissions_entries") or {}).values()) + [
                text for sections in (served.get("admissions_summaries") or {}).values() for text in sections.values()
            ]
            leaked = {admissions_editorial.clause_core(piece) for text in served_texts if isinstance(text, str)
                      for piece in admissions_editorial.CLAUSE_SPLIT.split(text)} & set(NOTES["clauses"][language])
            self.assertEqual(leaked, set(), language)


class AdmissionsEditorialEndpointTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.client = TestClient(app)

    def context(self):
        return self.client.post(f"/universities/{NU}/admissions-context", json={"profile": {}, "context": {
            "study_option_id": "nu-a-study-bachelor-of-science-in-computer-science", "study_level": "undergraduate"}})

    def test_applicant_context_omits_maintainer_notes_but_keeps_facts(self):
        response = self.context()
        self.assertEqual(response.status_code, 200)
        strings = []

        def walk(value):
            if isinstance(value, dict):
                for key, item in value.items():
                    if key not in admissions_editorial.OFFICIAL_TEXT_KEYS:
                        walk(item)
            elif isinstance(value, list):
                for item in value:
                    walk(item)
            elif isinstance(value, str):
                strings.append(value)

        walk(response.json())
        notes = set(NOTES["clauses"]["eng"])
        leaked = {admissions_editorial.clause_core(piece) for text in strings
                  for piece in admissions_editorial.CLAUSE_SPLIT.split(text)} & notes
        self.assertEqual(leaked, set())
        self.assertNotIn("Keep NUET scoped separately", response.text)
        # The instruction is restated for the applicant instead of dropping the NUFYP minimum it carries.
        self.assertIn("NUET minimums differ by route: NUFYP regular entry 120/50/50", response.text)
        self.assertEqual("USD", response.json()["selected_costs"]["tuition"]["currency"])
        # The threshold itself remains in the facts that publish it.
        self.assertIn("120/50/50", response.text)

    def test_translation_bundle_follows_the_shortened_source_text(self):
        sources = admissions_translations.collect_institution_sources(NU)
        raw_rus = admissions_translations.load_raw_translations(NU, "rus")
        shared = raw_rus.get("shared") or {}
        matching_addrs = [
            addr for addr, item in (raw_rus.get("entries") or {}).items()
            if "Не переносите эти суммы на 2027/28 год без нового источника"
            in (item.get("text") or shared.get(item.get("ref") or "", {}).get("text", ""))
        ]
        self.assertTrue(matching_addrs)
        entries = self.client.get(f"/universities/{NU}/admissions-translations", params={"lang": "rus"}).json()["data"]["admissions_entries"]
        for addr in matching_addrs:
            self.assertIn(addr, entries)
            self.assertIn(addr, sources.entry_texts)
            self.assertNotIn("Не переносите эти суммы на 2027/28 год без нового источника", entries[addr])

    def test_structured_value_summaries_follow_the_cleaned_value(self):
        notes = set(NOTES["clauses"]["rus"])
        total_summaries = 0
        for uid in sorted(admissions_catalog.institution_ids()):
            sources = admissions_translations.collect_institution_sources(uid)
            raw_rus = admissions_translations.load_raw_translations(uid, "rus")
            bundle = self.client.get(f"/universities/{uid}/admissions-translations", params={"lang": "rus"}).json()["data"]["admissions_summaries"]
            self.assertEqual(set(bundle), set(raw_rus["summaries"]) & set(sources.summaries))
            total_summaries += len(bundle)
            leaked = {
                admissions_editorial.clause_core(piece)
                for sections in bundle.values()
                for text in sections.values()
                for piece in admissions_editorial.CLAUSE_SPLIT.split(text)
            } & notes
            self.assertEqual(leaked, set(), uid)
        self.assertGreater(total_summaries, 1000)

    def test_applicant_context_states_research_findings_as_guidance(self):
        response = self.client.post("/universities/imperial-college-london-uk/admissions-context", json={"profile": {}, "context": {
            "study_option_id": "imperial-option-computing-meng", "study_level": "undergraduate",
            "application_route_id": "procedure-computing-meng"}})
        self.assertEqual(response.status_code, 200)
        text = response.text
        for research_voice in ("parent-owned", "course-page fee labels do not establish an applicant fee status", "executable"):
            self.assertNotIn(research_voice, text)
        self.assertIn("University-wide English-language thresholds and application procedures are set out in Imperial's general admissions rules", text)
        self.assertIn("a fee label on the course page does not decide your own fee status", text)
        # The facts the guidance qualifies stay in the response.
        self.assertIn("minimum entry standard", text)

    def test_remaining_research_voice_is_restated_in_main_journeys(self):
        def context(university, option, level, route=None):
            body = {"study_option_id": option, "study_level": level, **({"application_route_id": route} if route else {})}
            response = self.client.post(f"/universities/{university}/admissions-context", json={"profile": {}, "context": body})
            self.assertEqual(response.status_code, 200)
            return response.text

        stanford = "stanford-university-usa-ca"
        first_year = context(stanford, "stanford-option-cs-bs", "undergraduate", "undergraduate-shared-evidence:stanford-first-year")
        self.assertIn("is not determined by where secondary school was attended", first_year)
        self.assertNotIn("is not inferred from where secondary school was attended", first_year)
        masters = context(stanford, "stanford-option-cs-ms", "masters", "directory-evidence:stanford-graduate-cs-ms")
        self.assertIn("A shared GRE requirement for all graduate programs cannot be assumed", masters)
        self.assertNotIn("can be inferred for all graduate programs", masters)
        nuzyp = context(NU, "nu-a-study-nuzyp", "preparation")
        self.assertIn("They do not list a current intake cycle, general entry requirements, tuition or funding terms", nuzyp)
        # Valid guidance to the applicant is not rewritten.
        self.assertIn("Do not treat a conditional offer as unconditional eligibility or a promised seat",
                      context(NU, "nu-a-study-bachelor-of-science-in-computer-science", "undergraduate", "nu-a-route-regular-foundation-undergraduate"))

    def test_translated_nu_findings_read_like_the_edited_english(self):
        sources = admissions_translations.collect_institution_sources(NU)
        addr = next(k for k, v in sources.entry_texts.items() if "Award types/Abay coverage" in v and "are now documented. Current-year quotas" in v)
        for language, described, stale in (("rus", "Описаны виды наград", "Подтверждены виды наград"),
                                           ("kaz", "қызмет өтеу міндеті сипатталған", "дереккөздермен расталған")):
            entries = self.client.get(f"/universities/{NU}/admissions-translations", params={"lang": language}).json()["data"]["admissions_entries"]
            self.assertIn(described, entries[addr], language)
            self.assertNotIn(stale, entries[addr], language)

    def test_translation_bundle_rewrites_the_english_key_and_the_translation_together(self):
        rewrites = admissions_editorial.load_rewrites()
        sources = admissions_translations.collect_institution_sources(NU)
        original_en = "ETS-equivalent TOEFL, exact current conversion not specified in reviewed NU page"
        rewritten_en = "ETS-equivalent TOEFL, exact current conversion not specified in the NU page"
        self.assertEqual(admissions_editorial.rewrite_text(original_en, rewrites["eng"]), rewritten_en)
        eto_addr = next(k for k, v in sources.entry_texts.items() if v == rewritten_en)
        expected = {
            "rus": "Эквивалент TOEFL по таблице ETS; точный действующий перевод баллов на странице NU не указан",
            "kaz": "ETS бойынша баламалы TOEFL; NU бетінде ағымдағы нақты сәйкестендіру көрсетілмеген.",
        }
        for language, translation in expected.items():
            entries = self.client.get(f"/universities/{NU}/admissions-translations", params={"lang": language}).json()["data"]["admissions_entries"]
            self.assertEqual(entries[eto_addr], translation, language)
        # A fully rewritten sentence is reachable by its edited address with a natural translation, not a word-by-word one.
        md_en = "MD-equivalence, English waiver and clinical suitability remain committee decisions. The language shown on the page is not proof that teaching is trilingual."
        md_addr = next(k for k, v in sources.entry_texts.items() if v == md_en)
        entries = self.client.get(f"/universities/{NU}/admissions-translations", params={"lang": "rus"}).json()["data"]["admissions_entries"]
        self.assertTrue(entries[md_addr].endswith("Язык, указанный на странице, не доказывает, что обучение ведётся на трёх языках."))

    def test_study_option_etag_changes_with_the_editorial_notes(self):
        url = f"/universities/{NU}/study-options"
        first = self.client.get(url)
        self.assertEqual(first.status_code, 200)
        with tempfile.TemporaryDirectory() as temporary:
            changed = Path(temporary) / "editorial_notes.json"
            notes = json.loads(admissions_editorial.EDITORIAL_NOTES_PATH.read_text(encoding="utf-8"))
            notes["rewrites"]["eng"].append({"phrase": "text no catalog string contains", "replace": "x"})
            changed.write_text(json.dumps(notes), encoding="utf-8")
            with patch.object(admissions_editorial, "EDITORIAL_NOTES_PATH", changed):
                second = self.client.get(url, headers={"If-None-Match": first.headers["ETag"]})
        self.assertEqual(second.status_code, 200)
        self.assertNotEqual(first.headers["ETag"], second.headers["ETag"])
        self.assertEqual(self.client.get(url, headers={"If-None-Match": first.headers["ETag"]}).status_code, 304)

    def test_missing_notes_fail_explicitly(self):
        with tempfile.TemporaryDirectory() as temporary:
            with patch.object(admissions_editorial, "EDITORIAL_NOTES_PATH", Path(temporary) / "missing.json"):
                self.assertEqual(self.context().status_code, 503)
                bundle = university_service.get_university_translation_bundle("rus")
                self.assertTrue(bundle["data"]["admission_exact"])


if __name__ == "__main__":
    unittest.main()
