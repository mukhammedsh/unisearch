import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from app.services import gemini_embeddings, ml_scoring
from app.services.gemini_embeddings import GeminiEmbeddingsError
from app.services.ml_scoring import MLRecommender, _normalize_ml_text, compute_corpus_hash


class MlScoringNormalizationTests(unittest.TestCase):
    def test_normalize_ml_text_expands_common_short_forms(self):
        query = "I want ICT, gamedev, ui/ux and genai"
        normalized = _normalize_ml_text(query)

        self.assertIn("information communication technology", normalized)
        self.assertIn("game development", normalized)
        self.assertIn("user interface", normalized)
        self.assertIn("generative ai", normalized)

    def test_normalize_ml_text_preserves_unicode_characters(self):
        query = "робототехника, AI & 计算机"
        normalized = _normalize_ml_text(query)

        self.assertIn("робототехника", normalized)
        self.assertIn("artificial intelligence", normalized)
        self.assertIn("计算机", normalized)


class MlRecommenderTests(unittest.TestCase):
    def setUp(self):
        MLRecommender._instance = None
        self._tmp = tempfile.TemporaryDirectory()
        self.data_path = Path(self._tmp.name) / "universities.json"
        self.embeddings_path = Path(self._tmp.name) / "university_embeddings.json"
        self.universities = [
            {
                "id": "u1",
                "name": "Semantic Tech University",
                "description": "Artificial intelligence and robotics focus",
                "location": {"city": "Astana", "country": "Kazakhstan"},
                "academics": {"programs": [{"name": "Computer Science"}]},
                "tags": ["ai", "robotics"],
                "major_focus": ["ai", "computer science"],
                "admission_categories": [
                    {
                        "id": "direct-ai",
                        "label": "Direct AI Category",
                        "description": "Bachelor AI admission",
                        "study_mode": ["On-campus", "Online"],
                        "extra_requirements": ["Portfolio"],
                        "requirement_profiles": [
                            {
                                "id": "direct-ai",
                                "label": "Direct AI Profile",
                                "description": "Deep learning and machine vision",
                            }
                        ],
                    }
                ],
            },
            {
                "id": "u2",
                "name": "Business Academy",
                "description": "Finance and management",
                "location": {"city": "Almaty", "country": "Kazakhstan"},
                "academics": {"programs": [{"name": "Business Administration"}]},
            },
        ]
        self.data_path.write_text(json.dumps(self.universities, ensure_ascii=False), encoding="utf-8")
        with patch.object(MLRecommender, "_load_and_fit", return_value=None):
            self.recommender = MLRecommender(
                data_path=str(self.data_path),
                embeddings_path=str(self.embeddings_path),
            )

    def tearDown(self):
        MLRecommender._instance = None
        self._tmp.cleanup()

    def _write_embeddings(
        self,
        vectors: dict[str, list[float]],
        *,
        model: str = "gemini-embedding-001",
        dimensions: int = 2,
    ) -> None:
        payload = {
            "schema_version": 1,
            "provider": "gemini",
            "model": model,
            "dimensions": dimensions,
            "task_type": "RETRIEVAL_DOCUMENT",
            "normalized": True,
            "vectors": vectors,
        }
        self.embeddings_path.write_text(json.dumps(payload), encoding="utf-8")

    def test_prepare_text_features_includes_admission_category_fields(self):
        docs = self.recommender.prepare_text_features(self.universities)
        self.assertEqual(2, len(docs))
        doc = docs[0].lower()

        self.assertIn("direct ai category", doc)
        self.assertIn("direct ai profile", doc)
        self.assertIn("deep learning and machine vision", doc)
        self.assertIn("portfolio", doc)
        self.assertTrue(("on-campus" in doc) or ("on campus" in doc))

    def test_canonical_inventory_enters_interest_corpus_without_legacy_programs(self):
        docs = self.recommender.prepare_text_features([
            {"id": "mit-usa-cambridge", "name": "MIT"},
            {"id": "imperial-college-london-uk", "name": "Imperial"},
            {"id": "stanford-university-usa-ca", "name": "Stanford"},
        ])
        self.assertIn("computer science", docs[0].lower())
        self.assertIn("digital chemistry", docs[1].lower())
        self.assertIn("computer science", docs[2].lower())

    def test_canonical_revision_refreshes_existing_corpus(self):
        self.recommender._data_mtime = self.data_path.stat().st_mtime
        self.recommender._embeddings_mtime = -1.0
        self.recommender._catalog_revision = "previous"
        with patch.object(ml_scoring.admissions_catalog, "get_revision", return_value="current"), patch.object(
            self.recommender, "_load_and_fit"
        ) as reload_corpus:
            self.recommender._ensure_fresh()
        reload_corpus.assert_called_once()

    def test_predict_relevance_uses_semantic_when_available(self):
        self.recommender._university_ids = ["u1", "u2"]
        with patch.object(self.recommender, "_ensure_fresh", return_value=None), patch.object(
            self.recommender,
            "_predict_semantic",
            return_value={"u1": 0.91, "u2": 0.11},
        ) as semantic_mock:
            out = self.recommender.predict_relevance("ai robotics")

        self.assertEqual({"u1": 0.91, "u2": 0.11}, out)
        semantic_mock.assert_called_once()

    def test_predict_relevance_returns_zeroes_when_semantic_unavailable(self):
        self.recommender._university_ids = ["u1", "u2"]
        with patch.object(self.recommender, "_ensure_fresh", return_value=None), patch.object(
            self.recommender,
            "_predict_semantic",
            return_value=None,
        ) as semantic_mock:
            out = self.recommender.predict_relevance("business finance")

        self.assertEqual({"u1": 0.0, "u2": 0.0}, out)
        semantic_mock.assert_called_once()

    def test_predict_relevance_strict_returns_none_on_api_failure(self):
        self.recommender._university_ids = ["u1", "u2"]
        with patch.object(self.recommender, "_ensure_fresh", return_value=None), patch.object(
            self.recommender,
            "_predict_semantic",
            return_value=None,
        ):
            self.assertIsNone(self.recommender.predict_relevance_strict("robotics"))

    def test_runtime_status_reports_semantic_mode(self):
        self.recommender._university_ids = ["u1"]
        self.recommender._semantic_ready = True
        self.recommender._semantic_embeddings = {"u1": (1.0, 0.0)}
        self.recommender._runtime_reason = "semantic_ready"

        with patch.object(self.recommender, "_ensure_fresh", return_value=None):
            status = self.recommender.runtime_status()

        self.assertTrue(bool(status.get("available")))
        self.assertEqual("semantic", str(status.get("mode")))
        self.assertEqual("semantic_ready", str(status.get("reason")))
        self.assertEqual("", str(status.get("message")))
        self.assertEqual("gemini", str(status.get("semanticProvider")))
        self.assertTrue(bool(status.get("semanticReady")))
        self.assertEqual(1, int(status.get("semanticEmbeddingsLoaded")))

    def test_runtime_status_reports_unavailable_reason(self):
        self.recommender._university_ids = ["u1"]
        self.recommender._semantic_ready = False
        self.recommender._runtime_reason = "semantic_api_key_missing"
        self.recommender._semantic_error = "semantic_api_key_missing"

        with patch.object(self.recommender, "_ensure_fresh", return_value=None):
            status = self.recommender.runtime_status()

        self.assertFalse(bool(status.get("available")))
        self.assertEqual("unavailable", str(status.get("mode")))
        self.assertEqual("semantic_api_key_missing", str(status.get("reason")))
        self.assertEqual("Machine Learning unavailable", str(status.get("message")))

    def test_fit_semantic_reports_explicit_configuration_and_file_failures(self):
        cases = [
            ("disabled", False, "key", ["u1"], False, "semantic_disabled"),
            ("missing api key", True, "", ["u1"], False, "semantic_api_key_missing"),
            ("empty corpus", True, "key", [], False, "empty_corpus"),
            ("missing embeddings file", True, "key", ["u1"], False, "semantic_embeddings_missing"),
        ]
        for name, enabled, api_key, ids, create_file, expected_error in cases:
            with self.subTest(name=name):
                if create_file:
                    self._write_embeddings({"u1": [1.0, 0.0]})
                elif self.embeddings_path.exists():
                    self.embeddings_path.unlink()
                with patch.object(ml_scoring, "ML_SEMANTIC_EMBEDDINGS_ENABLED", enabled), patch.object(
                    ml_scoring, "ML_SEMANTIC_EMBEDDINGS_API_KEY", api_key
                ):
                    self.recommender._fit_semantic(ids)

                self.assertFalse(self.recommender._semantic_ready)
                self.assertIsNone(self.recommender._semantic_embeddings)
                self.assertEqual(expected_error, self.recommender._semantic_error)

    def test_fit_semantic_rejects_model_and_dimension_mismatch(self):
        self._write_embeddings({"u1": [1.0, 0.0]}, model="other-model", dimensions=2)
        with patch.object(ml_scoring, "ML_SEMANTIC_EMBEDDINGS_ENABLED", True), patch.object(
            ml_scoring, "ML_SEMANTIC_EMBEDDINGS_API_KEY", "test-key"
        ), patch.object(ml_scoring, "ML_SEMANTIC_EMBEDDINGS_MODEL", "gemini-embedding-001"), patch.object(
            ml_scoring, "ML_SEMANTIC_EMBEDDINGS_DIMENSIONS", 2
        ):
            self.recommender._fit_semantic(["u1"])
        self.assertEqual("semantic_model_mismatch", self.recommender._semantic_error)

        self._write_embeddings({"u1": [1.0, 0.0]}, model="gemini-embedding-001", dimensions=2)
        with patch.object(ml_scoring, "ML_SEMANTIC_EMBEDDINGS_ENABLED", True), patch.object(
            ml_scoring, "ML_SEMANTIC_EMBEDDINGS_API_KEY", "test-key"
        ), patch.object(ml_scoring, "ML_SEMANTIC_EMBEDDINGS_MODEL", "gemini-embedding-001"), patch.object(
            ml_scoring, "ML_SEMANTIC_EMBEDDINGS_DIMENSIONS", 768
        ):
            self.recommender._fit_semantic(["u1"])
        self.assertEqual("semantic_dimensions_mismatch", self.recommender._semantic_error)

    def test_fit_semantic_loads_precomputed_vectors_and_caches_query_embeddings(self):
        self._write_embeddings({"u1": [0.8, 0.6], "u2": [0.0, 1.0]}, dimensions=2)
        with patch.object(ml_scoring, "ML_SEMANTIC_EMBEDDINGS_ENABLED", True), patch.object(
            ml_scoring, "ML_SEMANTIC_EMBEDDINGS_API_KEY", "test-key"
        ), patch.object(ml_scoring, "ML_SEMANTIC_EMBEDDINGS_MODEL", "gemini-embedding-001"), patch.object(
            ml_scoring, "ML_SEMANTIC_EMBEDDINGS_DIMENSIONS", 2
        ), patch.object(ml_scoring, "ML_SEMANTIC_EMBEDDINGS_SCORE_MIN", 0.45), patch.object(
            ml_scoring, "ML_SEMANTIC_EMBEDDINGS_SCORE_SPAN", 0.35
        ), patch.object(
            ml_scoring, "embed_text", return_value=(1.0, 0.0)
        ) as embed_mock:
            self.recommender._university_ids = ["u1", "u2"]
            self.recommender._fit_semantic(["u1", "u2"])
            first = self.recommender._predict_semantic("robotics")
            second = self.recommender._predict_semantic("robotics")

        self.assertTrue(self.recommender._semantic_ready)
        self.assertEqual("", self.recommender._semantic_error)
        self.assertIsNotNone(first)
        self.assertEqual(first, second)
        self.assertAlmostEqual(1.0, first["u1"], places=4)
        self.assertAlmostEqual(0.0, first["u2"], places=4)
        # Second identical query hits the in-memory LRU cache.
        embed_mock.assert_called_once()

    def test_predict_semantic_returns_none_when_gemini_api_fails(self):
        self._write_embeddings({"u1": [1.0, 0.0]}, dimensions=2)
        with patch.object(ml_scoring, "ML_SEMANTIC_EMBEDDINGS_ENABLED", True), patch.object(
            ml_scoring, "ML_SEMANTIC_EMBEDDINGS_API_KEY", "test-key"
        ), patch.object(ml_scoring, "ML_SEMANTIC_EMBEDDINGS_DIMENSIONS", 2), patch.object(
            ml_scoring,
            "embed_text",
            side_effect=GeminiEmbeddingsError("gemini_http_error:429", status_code=429),
        ) as embed_mock:
            self.recommender._university_ids = ["u1"]
            self.recommender._fit_semantic(["u1"])
            self.assertIsNone(self.recommender._predict_semantic("robotics"))
            # Second call during 429 backoff skips upstream API call.
            self.assertIsNone(self.recommender._predict_semantic("biology"))
            self.assertEqual(1, embed_mock.call_count)

    def test_embed_query_truncates_long_queries_to_max_chars(self):
        self._write_embeddings({"u1": [1.0, 0.0]}, dimensions=2)
        captured_queries: list[str] = []

        def fake_embed(text, **kwargs):
            captured_queries.append(text)
            return (1.0, 0.0)

        with patch.object(ml_scoring, "ML_SEMANTIC_EMBEDDINGS_ENABLED", True), patch.object(
            ml_scoring, "ML_SEMANTIC_EMBEDDINGS_API_KEY", "test-key"
        ), patch.object(ml_scoring, "ML_SEMANTIC_EMBEDDINGS_DIMENSIONS", 2), patch.object(
            ml_scoring, "ML_SEMANTIC_EMBEDDINGS_MAX_QUERY_CHARS", 20
        ), patch.object(ml_scoring, "embed_text", side_effect=fake_embed):
            self.recommender._university_ids = ["u1"]
            self.recommender._fit_semantic(["u1"])
            self.recommender._predict_semantic("a" * 50)

        self.assertEqual(1, len(captured_queries))
        self.assertEqual(20, len(captured_queries[0]))

    def test_embed_query_throttles_cache_misses_per_client_ip(self):
        from app.core.security import SlidingWindowRateLimiter

        self._write_embeddings({"u1": [1.0, 0.0]}, dimensions=2)
        self.recommender._query_rate_limiter = SlidingWindowRateLimiter(limit=2, window_seconds=60)
        token = ml_scoring.set_semantic_client_key("203.0.113.10")
        try:
            with patch.object(ml_scoring, "ML_SEMANTIC_EMBEDDINGS_ENABLED", True), patch.object(
                ml_scoring, "ML_SEMANTIC_EMBEDDINGS_API_KEY", "test-key"
            ), patch.object(ml_scoring, "ML_SEMANTIC_EMBEDDINGS_DIMENSIONS", 2), patch.object(
                ml_scoring, "ML_SEMANTIC_EMBEDDINGS_RATE_LIMIT_REQUESTS", 2
            ), patch.object(ml_scoring, "embed_text", return_value=(1.0, 0.0)) as embed_mock:
                self.recommender._university_ids = ["u1"]
                self.recommender._fit_semantic(["u1"])
                self.assertIsNotNone(self.recommender._predict_semantic("query one"))
                self.assertIsNotNone(self.recommender._predict_semantic("query two"))
                # Third distinct query from the same IP is throttled; cached query still works.
                self.assertIsNone(self.recommender._predict_semantic("query three"))
                self.assertIsNotNone(self.recommender._predict_semantic("query one"))
                self.assertEqual(2, embed_mock.call_count)
        finally:
            ml_scoring.reset_semantic_client_key(token)

    def test_corpus_hash_is_order_independent(self):
        h1 = compute_corpus_hash(["u1", "u2"], ["doc a", "doc b"])
        h2 = compute_corpus_hash(["u2", "u1"], ["doc b", "doc a"])
        self.assertEqual(h1, h2)


class GeminiEmbeddingsClientTests(unittest.TestCase):
    def test_embed_text_sends_expected_rest_payload_and_normalizes(self):
        captured = {}

        def fake_post(url, payload, *, api_key, timeout_sec):
            captured["url"] = url
            captured["payload"] = payload
            captured["api_key"] = api_key
            captured["timeout_sec"] = timeout_sec
            return {"embedding": {"values": [3.0, 4.0]}}

        with patch.object(gemini_embeddings, "_post_json", side_effect=fake_post):
            vec = gemini_embeddings.embed_text(
                "robotics",
                api_key="secret",
                model="gemini-embedding-001",
                task_type="RETRIEVAL_QUERY",
                output_dimensionality=2,
                timeout_sec=2.5,
            )

        self.assertEqual(
            "https://generativelanguage.googleapis.com/v1beta/models/gemini-embedding-001:embedContent",
            captured["url"],
        )
        self.assertEqual("RETRIEVAL_QUERY", captured["payload"]["taskType"])
        self.assertEqual(2, captured["payload"]["outputDimensionality"])
        self.assertEqual("secret", captured["api_key"])
        self.assertAlmostEqual(0.6, vec[0], places=6)
        self.assertAlmostEqual(0.8, vec[1], places=6)

    def test_batch_embed_texts_normalizes_each_vector(self):
        with patch.object(
            gemini_embeddings,
            "_post_json",
            return_value={"embeddings": [{"values": [3.0, 4.0]}, {"values": [0.0, 5.0]}]},
        ):
            vecs = gemini_embeddings.batch_embed_texts(
                ["doc 1", "doc 2"],
                api_key="secret",
                output_dimensionality=2,
            )

        self.assertEqual(2, len(vecs))
        self.assertAlmostEqual(0.6, vecs[0][0], places=6)
        self.assertAlmostEqual(1.0, vecs[1][1], places=6)


if __name__ == "__main__":
    unittest.main()
