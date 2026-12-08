import unittest

from app.services import universities, university_localization

MIT = "mit-usa-cambridge"
NU = "nazarbayev-university-kaz-astana"


class UniversitySearchFieldsTests(unittest.TestCase):
    def fields(self, university_id):
        university = universities.get_university_by_id(university_id)
        meta = universities._build_university_meta(university)
        return meta, university_localization.search_fields(university, meta["major_exact"])

    def test_search_index_takes_its_localized_fields_from_the_localization_module(self):
        for university_id in (MIT, NU):
            meta, fields = self.fields(university_id)
            self.assertEqual(fields, {key: meta[key] for key in fields}, university_id)

    def test_fields_name_the_university_in_every_language(self):
        _, mit = self.fields(MIT)
        self.assertEqual("массачусетский технологический институт", mit["name_rus"])
        self.assertEqual("массачусетс технологиялық институты", mit["name_kaz"])
        self.assertIn("компьютерные науки", mit["major_exact_rus"])
        _, nu = self.fields(NU)
        self.assertEqual(("астана", "астана"), (nu["city_rus"], nu["city_kaz"]))
        self.assertEqual("назарбаев университеті", nu["name_kaz"])

    def test_language_rows_merge_localized_fields_into_the_english_ones(self):
        meta, _ = self.fields(NU)
        english = university_localization.search_meta_for_lang(meta, "eng")
        self.assertIs(meta, english)
        russian = university_localization.search_meta_for_lang(meta, "rus")
        self.assertIn("назарбаев университет", russian["name"])
        self.assertIn(meta["name"], russian["name"])
        self.assertLessEqual(set(meta["major_exact_rus"]), set(russian["major_exact"]))
        kazakh = university_localization.search_meta_for_lang(meta, "kaz")
        self.assertIn("назарбаев университеті", kazakh["name"])


if __name__ == "__main__":
    unittest.main()
