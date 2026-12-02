import hashlib
import json
import math
import re
import threading
import time
from collections import OrderedDict, deque
from contextvars import ContextVar, Token
from pathlib import Path
from typing import Any

from app.core.paths import DATA_PATH, UNIVERSITY_EMBEDDINGS_PATH
from app.core.settings import (
    ML_SEMANTIC_EMBEDDINGS_API_BASE_URL,
    ML_SEMANTIC_EMBEDDINGS_API_KEY,
    ML_SEMANTIC_EMBEDDINGS_BACKOFF_SEC,
    ML_SEMANTIC_EMBEDDINGS_DIMENSIONS,
    ML_SEMANTIC_EMBEDDINGS_ENABLED,
    ML_SEMANTIC_EMBEDDINGS_MAX_QUERY_CHARS,
    ML_SEMANTIC_EMBEDDINGS_MODEL,
    ML_SEMANTIC_EMBEDDINGS_QUERY_CACHE_SIZE,
    ML_SEMANTIC_EMBEDDINGS_RATE_LIMIT_REQUESTS,
    ML_SEMANTIC_EMBEDDINGS_RATE_LIMIT_WINDOW_SEC,
    ML_SEMANTIC_EMBEDDINGS_SCORE_MIN,
    ML_SEMANTIC_EMBEDDINGS_SCORE_SPAN,
    ML_SEMANTIC_EMBEDDINGS_TIMEOUT_SEC,
)
from app.services import admissions_catalog
from app.services.gemini_embeddings import (
    GeminiEmbeddingsError,
    embed_text,
    l2_normalize,
    normalize_model_name,
)

_SEMANTIC_CLIENT_KEY: ContextVar[str] = ContextVar("semantic_client_key", default="")


def set_semantic_client_key(client_key: str) -> Token[str]:
    """Bind the current request client identifier for per-IP semantic API throttling."""
    return _SEMANTIC_CLIENT_KEY.set(str(client_key or "").strip())


def reset_semantic_client_key(token: Token[str]) -> None:
    """Restore the previous semantic client identifier after a request finishes."""
    _SEMANTIC_CLIENT_KEY.reset(token)


class _QueryRateLimiter:
    """Lightweight stdlib-only sliding-window limiter (keeps ml_scoring independent of FastAPI)."""

    def __init__(self, *, limit: int, window_seconds: int) -> None:
        self.limit = max(1, int(limit))
        self.window_seconds = max(1, int(window_seconds))
        self._hits: dict[str, deque[float]] = {}
        self._lock = threading.Lock()

    def allow(self, key: str) -> bool:
        now = time.monotonic()
        cutoff = now - float(self.window_seconds)
        with self._lock:
            bucket = self._hits.setdefault(key, deque())
            while bucket and bucket[0] <= cutoff:
                bucket.popleft()
            if len(bucket) >= self.limit:
                return False
            bucket.append(now)
            return True


def _safe_text(value: Any) -> str:
    if value is None:
        return ""
    return str(value).strip()


# Query/corpus normalization for abbreviated and colloquial terms.
# This improves recall for short user phrases like "gamedev", "ict", "cs", etc.
_PHRASE_EXPANSIONS = {
    r"\bgamedev\b": "game development game design computer graphics interactive media",
    r"\bgame\s*dev\b": "game development game design computer graphics interactive media",
    r"\bcomp\s*sci\b": "computer science",
    r"\bdata\s*sci\b": "data science",
    r"\bsoft\s*eng\b": "software engineering",
    r"\bsoft\s*dev\b": "software development",
    r"\bcyber\s*sec\b": "cybersecurity information security",
    r"\bdata\s*eng\b": "data engineering data pipelines",
    r"\bgame\s*design\b": "game design interactive media computer graphics",
    r"\bui\s*/\s*ux\b": "user interface user experience",
    r"\bux\s*/\s*ui\b": "user experience user interface",
    r"\buiux\b": "user interface user experience",
    r"\buxui\b": "user experience user interface",
    r"\bfull\s*stack\b": "fullstack frontend backend software engineering",
    r"\bfront\s*end\b": "frontend user interface web development",
    r"\bback\s*end\b": "backend server distributed systems",
    r"\bweb\s*dev\b": "web development frontend backend",
    r"\bapp\s*dev\b": "application development software engineering",
    r"\bmachine\s*vision\b": "computer vision image processing",
    r"\bai\s*ml\b": "artificial intelligence machine learning",
    r"\bgen\s*ai\b": "generative ai large language models artificial intelligence",
    r"\binfo\s*sec\b": "information security cybersecurity",
    r"\bfin\s*tech\b": "financial technology fintech",
    r"\bed\s*tech\b": "education technology edtech",
    r"\bhealth\s*tech\b": "health technology digital health",
    r"\bagri\s*tech\b": "agricultural technology smart agriculture",
}

_TOKEN_EXPANSIONS = {
    "ai": ["artificial intelligence", "machine learning"],
    "ml": ["machine learning", "statistical learning"],
    "dl": ["deep learning", "neural networks"],
    "llm": ["large language models", "natural language processing"],
    "nlp": ["natural language processing", "computational linguistics"],
    "cv": ["computer vision", "image processing"],
    "ds": ["data science", "data analytics", "statistics"],
    "da": ["data analytics", "data analysis"],
    "de": ["data engineering", "data pipelines"],
    "se": ["software engineering"],
    "swe": ["software engineering"],
    "cs": ["computer science"],
    "ict": ["information communication technology", "digital technology", "computer science"],
    "isys": ["information systems"],
    "mis": ["management information systems"],
    "db": ["database", "data management"],
    "sql": ["structured query language", "database"],
    "nosql": ["non relational database", "distributed database"],
    "hci": ["human computer interaction", "user experience"],
    "ui": ["user interface", "interaction design"],
    "ux": ["user experience", "interaction design"],
    "frontend": ["web development", "user interface"],
    "backend": ["server engineering", "distributed systems"],
    "fullstack": ["frontend", "backend", "web development"],
    "devops": ["continuous integration", "continuous delivery", "platform engineering"],
    "mlops": ["machine learning operations", "model deployment"],
    "qa": ["quality assurance", "software testing"],
    "sdet": ["software testing", "automation testing"],
    "pm": ["product management", "project management"],
    "po": ["product owner", "product management"],
    "ba": ["business analytics", "business analysis"],
    "erp": ["enterprise resource planning", "information systems"],
    "crm": ["customer relationship management", "information systems"],
    "iot": ["internet of things", "embedded systems"],
    "iiot": ["industrial internet of things", "automation"],
    "embedded": ["embedded systems", "hardware software integration"],
    "robotics": ["robotics", "automation", "control systems"],
    "ar": ["augmented reality", "immersive technology"],
    "vr": ["virtual reality", "immersive technology"],
    "xr": ["extended reality", "immersive technology"],
    "gpu": ["parallel computing", "high performance computing"],
    "hpc": ["high performance computing", "parallel computing"],
    "os": ["operating systems", "systems programming"],
    "algo": ["algorithms", "computational thinking"],
    "algos": ["algorithms", "computational thinking"],
    "oop": ["object oriented programming", "software design"],
    "cpp": ["c plus plus", "systems programming"],
    "csharp": ["c sharp", "software engineering"],
    "js": ["javascript", "web development"],
    "ts": ["typescript", "web development"],
    "py": ["python", "programming"],
    "programming": ["software development", "coding", "computer science"],
    "coding": ["programming", "software development"],
    "gamedev": ["game development", "game design", "computer graphics", "interactive media"],
    "gamedesign": ["game design", "interactive media", "computer graphics"],
    "gameart": ["game art", "computer graphics", "digital media"],
    "gamification": ["gamification", "interactive design", "learning technologies"],
    "cg": ["computer graphics", "visual computing"],
    "vfx": ["visual effects", "computer graphics"],
    "3d": ["three dimensional", "computer graphics"],
    "animation": ["computer graphics", "interactive media"],
    "cyber": ["cybersecurity", "information security", "network security"],
    "cybersec": ["cybersecurity", "information security", "network security"],
    "infosec": ["information security", "cybersecurity"],
    "sec": ["security engineering", "cybersecurity"],
    "appsec": ["application security", "secure software"],
    "netsec": ["network security", "cybersecurity"],
    "cloud": ["cloud computing", "distributed systems"],
    "genai": ["generative ai", "large language models", "artificial intelligence"],
    "rag": ["retrieval augmented generation", "information retrieval", "natural language processing"],
    "agentic": ["ai agents", "autonomous systems", "artificial intelligence"],
    "saas": ["software as a service", "cloud computing"],
    "iaas": ["infrastructure as a service", "cloud computing"],
    "paas": ["platform as a service", "cloud computing"],
    "fintech": ["financial technology", "data analytics", "software engineering"],
    "edtech": ["education technology", "learning systems"],
    "healthtech": ["health technology", "digital health"],
    "biotech": ["biotechnology", "life sciences"],
    "medtech": ["medical technology", "biomedical engineering"],
    "biomed": ["biomedical engineering", "life sciences"],
    "ee": ["electrical engineering"],
    "ece": ["electrical and computer engineering"],
    "mech": ["mechanical engineering"],
    "ce": ["civil engineering"],
    "che": ["chemical engineering"],
    "chemeng": ["chemical engineering"],
    "mateng": ["materials engineering", "materials science"],
    "biochem": ["biochemistry", "life sciences"],
    "aero": ["aerospace engineering"],
    "ae": ["aerospace engineering"],
    "env": ["environmental engineering", "sustainability"],
    "sust": ["sustainability", "climate", "environment"],
    "biz": ["business", "management", "entrepreneurship"],
    "econ": ["economics", "econometrics"],
    "econfin": ["economics", "finance", "quantitative analysis"],
    "product": ["product management", "innovation", "user needs"],
    "entrepreneurship": ["startups", "innovation", "business"],
    "startup": ["startups", "entrepreneurship", "innovation"],
    "startups": ["entrepreneurship", "innovation", "business"],
    "phd": ["doctorate", "research"],
    "msc": ["masters", "graduate study"],
    "bsc": ["bachelor", "undergraduate study"],
}


def _normalize_ml_text(value: Any, for_query: bool = True) -> str:
    raw = _safe_text(value).lower()
    if not raw:
        return ""
    text = raw
    for pattern, replacement in _PHRASE_EXPANSIONS.items():
        text = re.sub(pattern, f" {replacement} ", text, flags=re.IGNORECASE)
    text = text.replace("&", " and ")
    text = re.sub(r"[^\w+.#\s-]+", " ", text, flags=re.UNICODE)
    text = re.sub(r"\s+", " ", text).strip()
    if not text:
        return ""

    tokens = text.split(" ")
    expanded: list[str] = []
    for tok in tokens:
        t = tok.strip().lower()
        if not t:
            continue
        expanded.append(t)
        if not for_query:
            continue
        canonical = re.sub(r"[^\w]+", "", t, flags=re.UNICODE)
        if t in _TOKEN_EXPANSIONS:
            expanded.extend(_TOKEN_EXPANSIONS[t])
        elif canonical and canonical in _TOKEN_EXPANSIONS:
            expanded.extend(_TOKEN_EXPANSIONS[canonical])
    return " ".join(expanded)


def compute_corpus_hash(university_ids: list[str], docs: list[str]) -> str:
    """Return a deterministic SHA-256 digest for the university feature corpus."""
    hasher = hashlib.sha256()
    for uid, doc in sorted(zip(university_ids, docs, strict=False)):
        hasher.update(uid.encode("utf-8"))
        hasher.update(b"\x00")
        hasher.update(doc.encode("utf-8"))
        hasher.update(b"\n")
    return hasher.hexdigest()


class MLRecommender:
    """Singleton multilingual recommender powered by precomputed Gemini embeddings."""

    _instance = None

    def __new__(cls, *args: Any, **kwargs: Any):
        if cls._instance is None:
            cls._instance = super().__new__(cls)
        return cls._instance

    def __init__(
        self,
        data_path: str = DATA_PATH,
        embeddings_path: str = UNIVERSITY_EMBEDDINGS_PATH,
    ) -> None:
        if getattr(self, "_initialized", False):
            return
        self._initialized = True

        self.data_path = Path(data_path)
        self.embeddings_path = Path(embeddings_path)
        self._data_mtime: float = -1.0
        self._embeddings_mtime: float = -1.0
        self._catalog_revision: str | None = None
        self._university_ids: list[str] = []

        self._semantic_embeddings: dict[str, tuple[float, ...]] | None = None
        self._semantic_dimensions: int = 0
        self._semantic_ready = False
        self._semantic_error = ""
        self.last_predict_failed = False
        self._rate_limit_backoff_until: float = 0.0
        self._query_rate_limiter = _QueryRateLimiter(
            limit=max(1, int(ML_SEMANTIC_EMBEDDINGS_RATE_LIMIT_REQUESTS or 15)),
            window_seconds=max(1, int(ML_SEMANTIC_EMBEDDINGS_RATE_LIMIT_WINDOW_SEC or 60)),
        )
        self._query_cache: OrderedDict[str, tuple[float, ...]] = OrderedDict()
        self._query_cache_lock = threading.Lock()

        self._runtime_mode = "unavailable"
        self._runtime_reason = "not_ready"
        self._load_and_fit()

    def _read_universities(self) -> list[dict[str, Any]]:
        try:
            data = json.loads(self.data_path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return []
        if not isinstance(data, list):
            return []
        return [row for row in data if isinstance(row, dict)]

    def prepare_text_features(self, universities: list[dict[str, Any]]) -> list[str]:
        """Build corpus text from university metadata for semantic matching."""
        docs: list[str] = []
        for uni in universities:
            name = _safe_text(uni.get("name"))

            location = uni.get("location", {})
            city = _safe_text(location.get("city")) if isinstance(location, dict) else ""
            country = _safe_text(location.get("country")) if isinstance(location, dict) else ""
            location_text = " ".join(part for part in (city, country) if part)

            program_names: list[str] = []
            academics = uni.get("academics", {})
            if isinstance(academics, dict):
                programs = academics.get("programs", [])
                if isinstance(programs, list):
                    for row in programs:
                        if not isinstance(row, dict):
                            continue
                        p_name = _safe_text(row.get("name"))
                        if p_name:
                            program_names.append(p_name)

            if uni.get("id") in admissions_catalog.institution_ids():
                summary = admissions_catalog.get_institution_summary(uni["id"])
                program_names = [option["title"] for option in (summary["study_options"] if summary else [])]
            unique_programs: list[str] = []
            seen_programs: set[str] = set()
            for p_name in program_names:
                key = re.sub(r"\s+", " ", p_name).strip().lower()
                if key and key not in seen_programs:
                    seen_programs.add(key)
                    unique_programs.append(p_name)
            program_text = ", ".join(unique_programs)
            description = _safe_text(uni.get("description"))

            tags_text = ""
            tags = uni.get("tags", [])
            if isinstance(tags, list):
                tags_text = ", ".join(_safe_text(tag) for tag in tags if _safe_text(tag))
            elif isinstance(tags, str):
                tags_text = _safe_text(tags)

            major_focus_text = ""
            major_focus = uni.get("major_focus", [])
            if isinstance(major_focus, list):
                major_focus_text = ", ".join(_safe_text(item) for item in major_focus if _safe_text(item))
            elif isinstance(major_focus, str):
                major_focus_text = _safe_text(major_focus)

            admission_bits: list[str] = []
            categories = uni.get("admission_categories", [])
            if isinstance(categories, list):
                for category in categories:
                    if not isinstance(category, dict):
                        continue
                    admission_bits.append(_safe_text(category.get("label")))
                    admission_bits.append(_safe_text(category.get("description")))
                    mode_val = category.get("study_mode")
                    if isinstance(mode_val, list):
                        admission_bits.extend(_safe_text(x) for x in mode_val if _safe_text(x))
                    else:
                        admission_bits.append(_safe_text(mode_val))
                    extra = category.get("extra_requirements")
                    if isinstance(extra, list):
                        admission_bits.extend(_safe_text(x) for x in extra if _safe_text(x))
                    profiles = category.get("requirement_profiles")
                    if isinstance(profiles, list):
                        for profile in profiles:
                            if not isinstance(profile, dict):
                                continue
                            admission_bits.append(_safe_text(profile.get("label")))
                            admission_bits.append(_safe_text(profile.get("description")))

            admission_text = " ".join(part for part in admission_bits if part)

            sections = [
                part
                for part in (
                    name,
                    location_text,
                    description,
                    f"Focus: {major_focus_text}" if major_focus_text else "",
                    f"Tags: {tags_text}" if tags_text else "",
                    f"Programs: {program_text}" if program_text else "",
                    admission_text,
                )
                if part
            ]
            docs.append(". ".join(sections).strip() or "university")
        return docs

    def _fit_semantic(self, university_ids: list[str]) -> None:
        self._semantic_ready = False
        self._semantic_embeddings = None
        self._semantic_dimensions = 0
        self._semantic_error = ""

        if not ML_SEMANTIC_EMBEDDINGS_ENABLED:
            self._semantic_error = "semantic_disabled"
            return
        if not str(ML_SEMANTIC_EMBEDDINGS_API_KEY or "").strip():
            self._semantic_error = "semantic_api_key_missing"
            return
        valid_ids = {uid for uid in university_ids if uid}
        if not valid_ids:
            self._semantic_error = "empty_corpus"
            return
        if not self.embeddings_path.is_file():
            self._semantic_error = "semantic_embeddings_missing"
            return

        try:
            payload = json.loads(self.embeddings_path.read_text(encoding="utf-8"))
        except (OSError, ValueError) as exc:
            self._semantic_error = f"semantic_embeddings_invalid:{exc}"
            return

        if not isinstance(payload, dict):
            self._semantic_error = "semantic_embeddings_invalid"
            return

        expected_model = normalize_model_name(str(ML_SEMANTIC_EMBEDDINGS_MODEL))
        stored_model = normalize_model_name(str(payload.get("model") or ""))
        if stored_model != expected_model:
            self._semantic_error = "semantic_model_mismatch"
            return

        raw_vectors = payload.get("vectors")
        if not isinstance(raw_vectors, dict) or not raw_vectors:
            self._semantic_error = "semantic_embeddings_invalid"
            return

        configured_dims = int(ML_SEMANTIC_EMBEDDINGS_DIMENSIONS or 0)
        stored_dims = int(payload.get("dimensions") or 0)
        expected_dims = stored_dims or configured_dims
        if configured_dims > 0 and stored_dims > 0 and stored_dims != configured_dims:
            self._semantic_error = "semantic_dimensions_mismatch"
            return

        loaded: dict[str, tuple[float, ...]] = {}
        inferred_dims = expected_dims
        for uid in valid_ids:
            raw_vec = raw_vectors.get(uid)
            if not isinstance(raw_vec, list) or not raw_vec:
                continue
            try:
                normalized_vec = l2_normalize(raw_vec)
            except (GeminiEmbeddingsError, TypeError, ValueError):
                continue
            if inferred_dims <= 0:
                inferred_dims = len(normalized_vec)
            if len(normalized_vec) != inferred_dims:
                continue
            loaded[uid] = normalized_vec

        if not loaded or inferred_dims <= 0:
            self._semantic_error = "empty_corpus"
            return

        with self._query_cache_lock:
            self._query_cache.clear()
        self._semantic_embeddings = loaded
        self._semantic_dimensions = inferred_dims
        self._semantic_ready = True

    def _load_and_fit(self) -> None:
        self._catalog_revision = admissions_catalog.get_revision()
        try:
            self._data_mtime = self.data_path.stat().st_mtime
        except OSError:
            self._data_mtime = -1.0
        try:
            self._embeddings_mtime = self.embeddings_path.stat().st_mtime
        except OSError:
            self._embeddings_mtime = -1.0

        universities = self._read_universities()
        self._university_ids = [str(u.get("id", "")).strip() for u in universities]

        self._fit_semantic(self._university_ids)

        if self._semantic_ready:
            self._runtime_mode = "semantic"
            self._runtime_reason = "semantic_ready"
        else:
            self._runtime_mode = "unavailable"
            self._runtime_reason = self._semantic_error or "model_not_ready"

    def _ensure_fresh(self) -> None:
        try:
            data_mtime = self.data_path.stat().st_mtime
        except OSError:
            data_mtime = -1.0
        try:
            embeddings_mtime = self.embeddings_path.stat().st_mtime
        except OSError:
            embeddings_mtime = -1.0
        if (
            data_mtime != self._data_mtime
            or embeddings_mtime != self._embeddings_mtime
            or admissions_catalog.get_revision() != getattr(self, "_catalog_revision", None)
        ):
            self._load_and_fit()

    def is_ready(self) -> bool:
        """Return True when semantic ML ranking backend is initialized."""
        self._ensure_fresh()
        has_ids = len([uid for uid in self._university_ids if uid]) > 0
        return bool(has_ids and self._semantic_ready)

    def _embed_query(self, query: str) -> tuple[float, ...] | None:
        max_chars = int(ML_SEMANTIC_EMBEDDINGS_MAX_QUERY_CHARS or 0)
        bounded_query = query[:max_chars].strip() if max_chars > 0 and len(query) > max_chars else query
        if not bounded_query:
            return None

        cache_limit = max(0, int(ML_SEMANTIC_EMBEDDINGS_QUERY_CACHE_SIZE or 0))
        if cache_limit > 0:
            with self._query_cache_lock:
                cached = self._query_cache.get(bounded_query)
                if cached is not None:
                    self._query_cache.move_to_end(bounded_query)
                    return cached

        if time.monotonic() < self._rate_limit_backoff_until:
            return None

        rate_limit_requests = int(ML_SEMANTIC_EMBEDDINGS_RATE_LIMIT_REQUESTS or 0)
        if rate_limit_requests > 0:
            client_key = _SEMANTIC_CLIENT_KEY.get() or "default"
            if not self._query_rate_limiter.allow(client_key):
                return None

        try:
            vector = embed_text(
                bounded_query,
                api_key=str(ML_SEMANTIC_EMBEDDINGS_API_KEY or ""),
                model=str(ML_SEMANTIC_EMBEDDINGS_MODEL or "gemini-embedding-001"),
                task_type="RETRIEVAL_QUERY",
                output_dimensionality=self._semantic_dimensions or int(ML_SEMANTIC_EMBEDDINGS_DIMENSIONS or 768),
                base_url=str(ML_SEMANTIC_EMBEDDINGS_API_BASE_URL),
                timeout_sec=float(ML_SEMANTIC_EMBEDDINGS_TIMEOUT_SEC),
            )
        except GeminiEmbeddingsError as exc:
            if exc.status_code == 429:
                backoff_sec = max(1.0, float(ML_SEMANTIC_EMBEDDINGS_BACKOFF_SEC or 60.0))
                self._rate_limit_backoff_until = time.monotonic() + backoff_sec
            return None

        if cache_limit > 0:
            with self._query_cache_lock:
                self._query_cache[bounded_query] = vector
                self._query_cache.move_to_end(bounded_query)
                while len(self._query_cache) > cache_limit:
                    self._query_cache.popitem(last=False)
        return vector

    def _predict_semantic(self, query: str) -> dict[str, float] | None:
        if not self._semantic_ready or not self._semantic_embeddings:
            return None

        query_vec = self._embed_query(query)
        if query_vec is None or len(query_vec) != self._semantic_dimensions:
            return None

        score_min = float(ML_SEMANTIC_EMBEDDINGS_SCORE_MIN)
        score_span = float(ML_SEMANTIC_EMBEDDINGS_SCORE_SPAN)
        if score_span <= 0.0:
            score_span = 0.35

        out: dict[str, float] = {}
        for uid in self._university_ids:
            if not uid:
                continue
            doc_vec = self._semantic_embeddings.get(uid)
            if doc_vec is None or len(doc_vec) != len(query_vec):
                out[uid] = 0.0
                continue
            sim = math.fsum(a * b for a, b in zip(doc_vec, query_vec, strict=True))
            scaled = (sim - score_min) / score_span
            out[uid] = float(min(1.0, max(0.0, scaled)))
        return out

    def predict_relevance_strict(self, user_interests: str) -> dict[str, float] | None:
        """Return relevance scores or None if semantic API inference failed."""
        self._ensure_fresh()
        self.last_predict_failed = False
        query_raw = _safe_text(user_interests)
        query = _normalize_ml_text(query_raw, for_query=True) or query_raw

        ids = [uid for uid in self._university_ids if uid]
        if not ids:
            return {}
        if not query:
            return dict.fromkeys(ids, 0.0)

        semantic = self._predict_semantic(query)
        if semantic is None:
            self.last_predict_failed = True
        return semantic

    def predict_relevance(self, user_interests: str) -> dict[str, float]:
        """Match interests to universities via precomputed semantic embeddings."""
        semantic = self.predict_relevance_strict(user_interests)
        if semantic is not None:
            return semantic
        ids = [uid for uid in self._university_ids if uid]
        return dict.fromkeys(ids, 0.0)

    def runtime_status(self) -> dict[str, Any]:
        self._ensure_fresh()
        available = self.is_ready()
        mode = "semantic" if self._semantic_ready else "unavailable"
        reason = self._runtime_reason
        if not available and reason in ("not_ready", ""):
            reason = self._semantic_error or "model_not_ready"

        model_name = normalize_model_name(str(ML_SEMANTIC_EMBEDDINGS_MODEL or ""))
        semantic_model = model_name if self._semantic_ready else ""
        return {
            "available": bool(available),
            "mode": mode,
            "reason": reason,
            "message": "" if available else "Machine Learning unavailable",
            "semanticEnabled": bool(ML_SEMANTIC_EMBEDDINGS_ENABLED),
            "semanticReady": bool(self._semantic_ready),
            "semanticProvider": "gemini",
            "semanticModel": semantic_model,
            "semanticModelConfigured": model_name,
            "semanticApiKeyConfigured": bool(str(ML_SEMANTIC_EMBEDDINGS_API_KEY or "").strip()),
            "semanticEmbeddingsLoaded": len(self._semantic_embeddings) if self._semantic_embeddings else 0,
            "semanticDependencyAvailable": True,
            "semanticError": str(self._semantic_error or ""),
        }


def get_ml_recommender() -> MLRecommender:
    return MLRecommender()


def get_ml_runtime_status() -> dict[str, Any]:
    """Expose ML runtime availability for API/UI warnings."""
    try:
        return get_ml_recommender().runtime_status()
    except (OSError, RuntimeError, ValueError):
        return {
            "available": False,
            "mode": "unavailable",
            "reason": "runtime_error",
            "message": "Machine Learning unavailable",
        }
