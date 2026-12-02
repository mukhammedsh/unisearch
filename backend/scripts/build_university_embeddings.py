"""Build or verify precomputed Gemini embeddings for the university catalog."""

from __future__ import annotations

import argparse
import json
import sys
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[2]
BACKEND_DIR = ROOT / "backend"
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.core.paths import DATA_PATH, UNIVERSITY_EMBEDDINGS_PATH
from app.core.settings import (
    ML_SEMANTIC_EMBEDDINGS_API_BASE_URL,
    ML_SEMANTIC_EMBEDDINGS_API_KEY,
    ML_SEMANTIC_EMBEDDINGS_DIMENSIONS,
    ML_SEMANTIC_EMBEDDINGS_MODEL,
)
from app.services.gemini_embeddings import (
    GeminiEmbeddingsError,
    batch_embed_texts,
    normalize_model_name,
)
from app.services.ml_scoring import MLRecommender, compute_corpus_hash


def _load_corpus(data_path: Path) -> tuple[list[str], list[str], str]:
    raw = json.loads(data_path.read_text(encoding="utf-8"))
    universities = [row for row in raw if isinstance(row, dict)] if isinstance(raw, list) else []
    recommender = MLRecommender.__new__(MLRecommender)
    ids = [str(u.get("id", "")).strip() for u in universities]
    docs = recommender.prepare_text_features(universities)
    pairs = [(uid, doc) for uid, doc in zip(ids, docs, strict=True) if uid]
    clean_ids = [uid for uid, _ in pairs]
    clean_docs = [doc for _, doc in pairs]
    return clean_ids, clean_docs, compute_corpus_hash(clean_ids, clean_docs)


def audit_embeddings_file(
    data_path: Path = Path(DATA_PATH),
    embeddings_path: Path = Path(UNIVERSITY_EMBEDDINGS_PATH),
    expected_model: str = ML_SEMANTIC_EMBEDDINGS_MODEL,
) -> tuple[list[str], list[str]]:
    """Return (errors, warnings) for the precomputed university embeddings file."""
    errors: list[str] = []
    warnings: list[str] = []

    if not embeddings_path.is_file():
        warnings.append(
            f"Precomputed semantic embeddings file not found ({embeddings_path.name}); "
            "run `npm run build:embeddings` with GEMINI_API_KEY to enable semantic search."
        )
        return errors, warnings

    try:
        payload = json.loads(embeddings_path.read_text(encoding="utf-8"))
    except (OSError, ValueError) as exc:
        errors.append(f"university_embeddings.json is unreadable or invalid JSON: {exc}")
        return errors, warnings

    if not isinstance(payload, dict):
        errors.append("university_embeddings.json root must be a JSON object")
        return errors, warnings

    ids, _, corpus_hash = _load_corpus(data_path)
    stored_model = normalize_model_name(str(payload.get("model") or ""))
    configured_model = normalize_model_name(expected_model)
    if stored_model != configured_model:
        errors.append(
            f"university_embeddings.json model mismatch: stored={stored_model!r}, expected={configured_model!r}"
        )

    vectors = payload.get("vectors")
    if not isinstance(vectors, dict) or not vectors:
        errors.append("university_embeddings.json has missing or empty 'vectors' mapping")
        return errors, warnings

    dims = int(payload.get("dimensions") or 0)
    if dims <= 0:
        errors.append("university_embeddings.json must specify a positive 'dimensions' integer")
        return errors, warnings

    missing_ids = [uid for uid in ids if uid not in vectors]
    extra_ids = [uid for uid in vectors if uid not in set(ids)]
    if missing_ids:
        errors.append(f"university_embeddings.json is missing vectors for {len(missing_ids)} universities: {missing_ids[:5]}")
    if extra_ids:
        warnings.append(f"university_embeddings.json has {len(extra_ids)} extra university IDs not in catalog")

    bad_dims = [
        uid
        for uid in ids
        if uid in vectors and (not isinstance(vectors[uid], list) or len(vectors[uid]) != dims)
    ]
    if bad_dims:
        errors.append(f"university_embeddings.json has vectors with wrong dimensions for: {bad_dims[:5]}")

    stored_hash = str(payload.get("corpus_hash") or "").strip()
    if stored_hash and stored_hash != corpus_hash:
        warnings.append(
            "university_embeddings.json corpus_hash is out of date with universities/admissions data; "
            "re-run `npm run build:embeddings`."
        )

    return errors, warnings


def build_embeddings(
    *,
    data_path: Path,
    output_path: Path,
    api_key: str,
    model: str,
    dimensions: int,
    base_url: str,
    timeout_sec: float,
    force: bool,
) -> dict[str, Any]:
    ids, docs, corpus_hash = _load_corpus(data_path)
    model_id = normalize_model_name(model)

    if not force and output_path.is_file():
        try:
            existing = json.loads(output_path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            existing = None
        if (
            isinstance(existing, dict)
            and normalize_model_name(str(existing.get("model") or "")) == model_id
            and int(existing.get("dimensions") or 0) == int(dimensions)
            and str(existing.get("corpus_hash") or "") == corpus_hash
            and isinstance(existing.get("vectors"), dict)
            and len(existing["vectors"]) == len(ids)
        ):
            print(f"[build:embeddings] Up to date ({len(ids)} universities, model={model_id}).")
            return existing

    bounded_docs = [doc[:5000].strip() or "university" for doc in docs]
    vectors_list = batch_embed_texts(
        bounded_docs,
        api_key=api_key,
        model=model_id,
        task_type="RETRIEVAL_DOCUMENT",
        output_dimensionality=dimensions,
        base_url=base_url,
        timeout_sec=timeout_sec,
        batch_size=10,
        delay_sec=1.0,
        max_retries=3,
        retry_backoff_sec=20.0,
    )

    vectors_by_id = {
        uid: [round(float(val), 6) for val in vec]
        for uid, vec in zip(ids, vectors_list, strict=True)
    }
    payload: dict[str, Any] = {
        "schema_version": 1,
        "provider": "gemini",
        "model": model_id,
        "dimensions": int(dimensions),
        "task_type": "RETRIEVAL_DOCUMENT",
        "normalized": True,
        "corpus_hash": corpus_hash,
        "generated_at": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "vectors": vectors_by_id,
    }
    output_path.parent.mkdir(parents=True, exist_ok=True)
    output_path.write_text(
        json.dumps(payload, ensure_ascii=False, separators=(",", ":")) + "\n",
        encoding="utf-8",
    )
    print(f"[build:embeddings] Wrote {len(vectors_by_id)} vectors ({dimensions}d, model={model_id}) -> {output_path}")
    return payload


def main() -> None:
    parser = argparse.ArgumentParser(description="Build or check precomputed Gemini embeddings for UniSearch.")
    parser.add_argument("--data", default=DATA_PATH, help="Path to universities.json")
    parser.add_argument("--output", default=UNIVERSITY_EMBEDDINGS_PATH, help="Output embeddings JSON path")
    parser.add_argument("--model", default=ML_SEMANTIC_EMBEDDINGS_MODEL, help="Gemini embedding model ID")
    parser.add_argument("--dimensions", type=int, default=ML_SEMANTIC_EMBEDDINGS_DIMENSIONS, help="Output vector dimensions")
    parser.add_argument("--base-url", default=ML_SEMANTIC_EMBEDDINGS_API_BASE_URL, help="Gemini API base URL")
    parser.add_argument("--timeout", type=float, default=30.0, help="HTTP timeout in seconds")
    parser.add_argument("--force", action="store_true", help="Rebuild even if corpus_hash matches")
    parser.add_argument("--check", action="store_true", help="Verify existing embeddings file without calling the API")
    args = parser.parse_args()

    data_path = Path(args.data).resolve()
    output_path = Path(args.output).resolve()

    if args.check:
        errors, warnings = audit_embeddings_file(data_path, output_path, expected_model=args.model)
        for line in warnings:
            print(f"[build:embeddings] WARNING: {line}")
        for line in errors:
            print(f"[build:embeddings] ERROR: {line}")
        if errors or not output_path.is_file():
            sys.exit(1)
        print("[build:embeddings] Check passed.")
        return

    api_key = str(ML_SEMANTIC_EMBEDDINGS_API_KEY or "").strip()
    if not api_key:
        print("[build:embeddings] ERROR: GEMINI_API_KEY (or ML_SEMANTIC_EMBEDDINGS_API_KEY) is not set.")
        sys.exit(1)

    try:
        build_embeddings(
            data_path=data_path,
            output_path=output_path,
            api_key=api_key,
            model=args.model,
            dimensions=args.dimensions,
            base_url=args.base_url,
            timeout_sec=args.timeout,
            force=bool(args.force),
        )
    except GeminiEmbeddingsError as exc:
        print(f"[build:embeddings] ERROR: {exc}")
        sys.exit(1)


if __name__ == "__main__":
    main()
