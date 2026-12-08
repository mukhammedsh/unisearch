import unittest

from app.schemas.admissions import AdmissionContextInput
from app.services import admissions_catalog, admissions_source, universities, university_costs
from app.services.study_levels import catalog_level, legacy_level, same_level

MIT = "mit-usa-cambridge"
OXFORD = "university-of-oxford-uk-oxford"
MAJORS = ("Computer Science", "Medicine", "Economics", "Law", "Mechanical Engineering", "History", "Physics")


def _university(university_id):
    university = universities.get_university_by_id(university_id)
    assert university is not None, university_id
    return university


class AdmissionsSourceTests(unittest.TestCase):
    def test_reviewed_university_reads_the_catalog(self):
        source = admissions_source.for_university(_university(MIT))
        self.assertTrue(source.reviewed)
        self.assertEqual(admissions_catalog.get_revision(), source.revision)
        self.assertEqual(admissions_catalog.catalog_costs(MIT, "masters", "on-campus"), source.costs("masters", "on-campus"))
        options = source.study_options("Computer Science", "undergraduate")
        self.assertTrue(options)
        self.assertEqual(admissions_catalog.matching_study_options(MIT, "Computer Science", "undergraduate"), options)
        self.assertTrue(source.matches_major("Computer Science", "undergraduate"))
        self.assertTrue(source.matches_major(None))

    def test_legacy_university_reads_its_record(self):
        oxford = _university(OXFORD)
        source = admissions_source.for_university(oxford)
        self.assertFalse(source.reviewed)
        self.assertEqual(admissions_source.LEGACY_REVISION, source.revision)
        self.assertEqual(university_costs.legacy_costs(oxford, "on-campus", None), source.costs("masters", "on-campus"))
        self.assertEqual([], source.study_options("Computer Science"))
        self.assertTrue(source.matches_major("Computer Science"))
        self.assertTrue(source.matches_major(""))

    def test_cards_without_attached_costs_read_their_source(self):
        mit, oxford = _university(MIT), _university(OXFORD)
        self.assertEqual(admissions_source.for_university(mit).costs(study_mode="any"), admissions_source.catalog_costs(mit))
        self.assertEqual(admissions_source.for_university(oxford).costs(study_mode="any"), admissions_source.catalog_costs(oxford))

    def test_catalog_costs_preserve_the_quote_attached_to_a_card(self) -> None:
        quote = {"tuition": {"min": 100, "max": 200, "currency": "USD"}}
        university = {"id": MIT, "catalog_costs": quote}
        self.assertIs(quote, admissions_source.catalog_costs(university))
        self.assertEqual((100, 200), admissions_source.catalog_cost_range_usd(university, "tuition"))

    def test_search_index_and_unifit_read_the_same_legacy_subjects(self):
        items, meta = universities.get_universities_with_meta()
        legacy = [(u, m) for u, m in zip(items, meta, strict=True) if not admissions_source.for_university(u).reviewed]
        self.assertGreater(len(legacy), 10)
        for university, meta_row in legacy:
            indexed = admissions_source.for_university(university, meta_row["legacy_subjects"])
            fresh = admissions_source.for_university(university)
            self.assertEqual(fresh.subjects.tags, indexed.subjects.tags, university["id"])
            for major in MAJORS:
                self.assertEqual(fresh.matches_major(major), indexed.matches_major(major), (university["id"], major))

    def test_major_filter_lists_exactly_the_universities_that_offer_the_major(self):
        items, meta = universities.get_universities_with_meta()
        pairs = list(zip(items, meta, strict=True))
        for major in MAJORS:
            listed = {u["id"] for u, _ in universities._filter_pairs_by_major(pairs, major, None)}
            offering = {u["id"] for u in items if admissions_source.for_university(u).matches_major(major)}
            self.assertEqual(offering, listed, major)

    def test_legacy_free_text_major_must_name_a_listed_major_or_program(self):
        record = {"id": "free-text-test", "academics": {"majors": [], "programs": [{"name": "Data Science (SM)"}]}}
        source = admissions_source.for_university(record)
        self.assertTrue(source.matches_major("data science (sm)"))
        self.assertFalse(source.matches_major("Science"))


class StudyLevelTests(unittest.TestCase):
    def test_both_vocabularies_name_the_same_levels(self):
        for left, right in (("bachelor", "undergraduate"), ("Master", "masters"), ("phd", "doctoral"), ("doctorate", "doctoral"),
                            ("foundation", "preparation"), ("MBA", "mba")):
            self.assertTrue(same_level(left, right), (left, right))
        self.assertFalse(same_level("bachelor", "masters"))
        self.assertFalse(same_level("", ""))

    def test_conversions(self):
        self.assertEqual("undergraduate", catalog_level(" Bachelor's "))
        self.assertIsNone(catalog_level(None))
        self.assertEqual("master", legacy_level("MSc Finance"))
        self.assertEqual("bachelor", legacy_level("бакалавриат"))
        self.assertEqual("any", legacy_level(""))

    def test_admission_context_accepts_the_catalog_aliases(self):
        self.assertEqual("masters", AdmissionContextInput(study_level="Master's").study_level)
        self.assertEqual("masters", AdmissionContextInput(study_level="postgraduate_taught").study_level)
        with self.assertRaises(ValueError):
            AdmissionContextInput(study_level="kindergarten")


if __name__ == "__main__":
    unittest.main()
