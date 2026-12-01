import unittest
from unittest.mock import patch

from fastapi.testclient import TestClient

from app.main import app
from app.routers import universities as universities_router
from app.services import admissions_catalog
from app.services import universities as universities_service


class AiSortLevelFilterTests(unittest.TestCase):
    """Only the catalog's visible level filter narrows UniFit results; the profile level never hides universities."""

    def setUp(self):
        with universities_router._AI_SORT_CACHE_LOCK:
            universities_router._AI_SORT_CACHE.clear()
        self.client = TestClient(app)
        items, meta = universities_service.get_universities_with_meta()
        legacy = [
            (row, dict(meta_row))
            for row, meta_row in zip(items, meta)
            if row.get("id") not in admissions_catalog.institution_ids()
        ][:2]
        self.assertEqual(len(legacy), 2)
        legacy[0][1]["study_levels"] = ["bachelor"]
        legacy[1][1]["study_levels"] = ["master"]
        self.bachelor_id, self.master_id = (row["id"] for row, _ in legacy)
        self.pairs = legacy

    def _ai_sort_ids(self, **extra: object) -> list[str]:
        rows = [row for row, _ in self.pairs]
        metas = [meta_row for _, meta_row in self.pairs]
        with patch.object(universities_service, "get_universities_with_meta", return_value=(rows, metas)), patch.object(
            universities_router.ai_scoring_service,
            "sort_universities_ai",
            side_effect=lambda items, **kwargs: list(items),
        ):
            response = self.client.post("/universities/ai-sort", json={"page": 1, "limit": 24, **extra})
        self.assertEqual(response.status_code, 200)
        return [item["id"] for item in response.json()["items"]]

    def test_profile_level_alone_keeps_every_university(self):
        ids = self._ai_sort_ids(profile={"study_level": "Bachelor"})
        self.assertEqual({self.bachelor_id, self.master_id}, set(ids))

    def test_catalog_level_filter_narrows(self):
        ids = self._ai_sort_ids(profile={"study_level": "Bachelor"}, study_level="master")
        self.assertEqual([self.master_id], ids)


if __name__ == "__main__":
    unittest.main()
