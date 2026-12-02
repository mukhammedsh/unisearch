import json
import math
import time
import urllib.error
import urllib.request
from typing import Any


class GeminiEmbeddingsError(RuntimeError):
    """Raised when the Gemini Embeddings REST API fails or returns invalid data."""

    def __init__(self, message: str, *, status_code: int | None = None) -> None:
        super().__init__(message)
        self.status_code = status_code


def normalize_model_name(model_name: str) -> str:
    cleaned = str(model_name or "").strip()
    if cleaned.startswith("models/"):
        cleaned = cleaned[len("models/") :]
    return cleaned or "gemini-embedding-001"


def l2_normalize(vector: list[float] | tuple[float, ...]) -> tuple[float, ...]:
    floats = [float(value) for value in vector]
    norm = math.sqrt(math.fsum(value * value for value in floats))
    if not math.isfinite(norm) or norm <= 0.0:
        raise GeminiEmbeddingsError("embedding vector has zero or non-finite norm")
    return tuple(value / norm for value in floats)


def _post_json(
    url: str,
    payload: dict[str, Any],
    *,
    api_key: str,
    timeout_sec: float,
) -> dict[str, Any]:
    body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
    request = urllib.request.Request(
        url,
        data=body,
        headers={
            "Content-Type": "application/json",
            "x-goog-api-key": api_key,
        },
        method="POST",
    )
    try:
        with urllib.request.urlopen(request, timeout=max(0.2, float(timeout_sec))) as response:
            raw = response.read().decode("utf-8")
    except urllib.error.HTTPError as exc:
        detail = ""
        try:
            err_body = exc.read().decode("utf-8", errors="replace")
            err_json = json.loads(err_body)
            if isinstance(err_json, dict) and isinstance(err_json.get("error"), dict):
                detail = str(err_json["error"].get("message") or "").strip()
        except (OSError, ValueError):
            detail = ""
        suffix = f": {detail}" if detail else ""
        raise GeminiEmbeddingsError(
            f"gemini_http_error:{exc.code}{suffix}",
            status_code=int(exc.code),
        ) from exc
    except (urllib.error.URLError, TimeoutError, OSError) as exc:
        raise GeminiEmbeddingsError(f"gemini_network_error:{exc}") from exc

    try:
        parsed = json.loads(raw)
    except ValueError as exc:
        raise GeminiEmbeddingsError("gemini_invalid_json") from exc

    if not isinstance(parsed, dict):
        raise GeminiEmbeddingsError("gemini_unexpected_payload")
    return parsed


def _extract_vector(entry: Any, *, expected_dimensions: int | None = None) -> tuple[float, ...]:
    if not isinstance(entry, dict):
        raise GeminiEmbeddingsError("gemini_missing_embedding_entry")
    values = entry.get("values")
    if not isinstance(values, list) or not values:
        raise GeminiEmbeddingsError("gemini_empty_embedding_values")
    try:
        vector = l2_normalize([float(x) for x in values])
    except (TypeError, ValueError) as exc:
        raise GeminiEmbeddingsError("gemini_non_numeric_embedding") from exc
    if expected_dimensions is not None and len(vector) != expected_dimensions:
        raise GeminiEmbeddingsError(
            f"gemini_dimension_mismatch:{len(vector)}!={expected_dimensions}"
        )
    return vector


def embed_text(
    text: str,
    *,
    api_key: str,
    model: str = "gemini-embedding-001",
    task_type: str = "RETRIEVAL_QUERY",
    output_dimensionality: int = 768,
    base_url: str = "https://generativelanguage.googleapis.com/v1beta",
    timeout_sec: float = 3.0,
) -> tuple[float, ...]:
    """Fetch a single L2-normalized embedding vector via Gemini REST embedContent."""
    key = str(api_key or "").strip()
    if not key:
        raise GeminiEmbeddingsError("semantic_api_key_missing")

    model_id = normalize_model_name(model)
    endpoint = f"{str(base_url).rstrip('/')}/models/{model_id}:embedContent"
    payload: dict[str, Any] = {
        "taskType": str(task_type or "RETRIEVAL_QUERY"),
        "content": {"parts": [{"text": str(text or "")}]},
    }
    dims = int(output_dimensionality) if output_dimensionality and int(output_dimensionality) > 0 else None
    if dims is not None:
        payload["outputDimensionality"] = dims

    response = _post_json(endpoint, payload, api_key=key, timeout_sec=timeout_sec)
    return _extract_vector(response.get("embedding"), expected_dimensions=dims)


def batch_embed_texts(
    texts: list[str],
    *,
    api_key: str,
    model: str = "gemini-embedding-001",
    task_type: str = "RETRIEVAL_DOCUMENT",
    output_dimensionality: int = 768,
    base_url: str = "https://generativelanguage.googleapis.com/v1beta",
    timeout_sec: float = 30.0,
    batch_size: int = 10,
    delay_sec: float = 0.0,
    max_retries: int = 3,
    retry_backoff_sec: float = 20.0,
) -> list[tuple[float, ...]]:
    """Fetch L2-normalized embeddings for multiple texts via Gemini batchEmbedContents."""
    key = str(api_key or "").strip()
    if not key:
        raise GeminiEmbeddingsError("semantic_api_key_missing")
    if not texts:
        return []

    model_id = normalize_model_name(model)
    endpoint = f"{str(base_url).rstrip('/')}/models/{model_id}:batchEmbedContents"
    dims = int(output_dimensionality) if output_dimensionality and int(output_dimensionality) > 0 else None
    step = max(1, min(100, int(batch_size or 10)))

    results: list[tuple[float, ...]] = []
    for start in range(0, len(texts), step):
        if start > 0 and delay_sec > 0.0:
            time.sleep(float(delay_sec))
        chunk = texts[start : start + step]
        requests_payload: list[dict[str, Any]] = []
        for text in chunk:
            item: dict[str, Any] = {
                "model": f"models/{model_id}",
                "taskType": str(task_type or "RETRIEVAL_DOCUMENT"),
                "content": {"parts": [{"text": str(text or "")}]},
            }
            if dims is not None:
                item["outputDimensionality"] = dims
            requests_payload.append(item)

        attempt = 0
        while True:
            try:
                response = _post_json(
                    endpoint,
                    {"requests": requests_payload},
                    api_key=key,
                    timeout_sec=timeout_sec,
                )
                break
            except GeminiEmbeddingsError as exc:
                attempt += 1
                if exc.status_code == 429 and attempt <= max(0, int(max_retries)):
                    time.sleep(max(1.0, float(retry_backoff_sec)) * attempt)
                    continue
                raise

        raw_embeddings = response.get("embeddings")
        if not isinstance(raw_embeddings, list) or len(raw_embeddings) != len(chunk):
            raise GeminiEmbeddingsError("gemini_batch_count_mismatch")
        for entry in raw_embeddings:
            results.append(_extract_vector(entry, expected_dimensions=dims))

    return results
