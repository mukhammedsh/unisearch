"""Rebuild the admissions index.json from institutions/*.json and structured/*.json, without reading drafts.

Default: check that index.json matches the rebuild and exit 1 if it is stale. With --write, replace index.json
atomically after the complete rebuild succeeds; any failure leaves the previous index untouched. The institution
files are read as stored and never rewritten.
"""

from __future__ import annotations

import argparse
import json
import os
import sys
import tempfile
from pathlib import Path
from types import ModuleType
from typing import Any

REPO = Path(__file__).resolve().parents[2]
DEFAULT_DATA_DIR = REPO / "backend" / "data" / "admissions"


def _services() -> tuple[ModuleType, ModuleType]:
    backend = str(REPO / "backend")
    if backend not in sys.path:
        sys.path.insert(0, backend)
    from app.services import admissions_index, admissions_structured

    return admissions_index, admissions_structured


def _institution_order(data_dir: Path, previous: dict[str, Any] | None) -> list[str]:
    """Keep the existing index order; institutions not listed yet follow in file-name order."""
    available = sorted(path.stem for path in (data_dir / "institutions").glob("*.json"))
    listed = [str(row.get("id")) for row in (previous or {}).get("institutions", []) if isinstance(row, dict)]
    missing = sorted(set(listed) - set(available))
    if missing:
        raise FileNotFoundError(f"index.json lists institutions without a file: {missing}")
    return [*listed, *(institution_id for institution_id in available if institution_id not in listed)]


def rebuild_index(data_dir: Path) -> tuple[str, str | None]:
    """Return the rebuilt index text and the current index text (None when absent)."""
    admissions_index, admissions_structured = _services()
    index_path = data_dir / "index.json"
    current = index_path.read_text(encoding="utf-8") if index_path.exists() else None
    previous = json.loads(current) if current is not None else None
    entries = []
    for institution_id in _institution_order(data_dir, previous):
        relpath = f"institutions/{institution_id}.json"
        raw = (data_dir / relpath).read_bytes()
        entries.append((relpath, raw, json.loads(raw.decode("utf-8"))))
    records = admissions_structured.load_structured_records(
        data_dir / admissions_structured.STRUCTURED_DIR_NAME, [entry[2]["institution"]["id"] for entry in entries])
    payload = admissions_index.build_index_payload(
        entries,
        records,
        schema_version=(previous or {}).get("schema_version", "admissions-storage-1.0"),
        runtime_active=bool((previous or {}).get("runtime_active", False)),
    )
    return admissions_index.serialize_index(payload), current


def write_atomic(path: Path, text: str) -> None:
    temporary = None
    try:
        with tempfile.NamedTemporaryFile("w", encoding="utf-8", newline="\n", dir=path.parent,
                                         prefix=f".{path.name}.", suffix=".tmp", delete=False) as stream:
            temporary = Path(stream.name)
            stream.write(text)
            stream.flush()
            os.fsync(stream.fileno())
        os.replace(temporary, path)
        temporary = None
    finally:
        if temporary is not None:
            temporary.unlink(missing_ok=True)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data-dir", type=Path, default=DEFAULT_DATA_DIR, help="Admissions data directory (default: backend/data/admissions)")
    parser.add_argument("--write", action="store_true", help="Replace index.json with the rebuild")
    args = parser.parse_args(argv)
    _admissions_index, admissions_structured = _services()
    data_dir = args.data_dir.resolve()
    try:
        rebuilt, current = rebuild_index(data_dir)
    except (admissions_structured.StructuredRecordsError, OSError, ValueError, KeyError, TypeError) as error:
        print(f"Admissions index rebuild failed; index.json unchanged: {error}", file=sys.stderr)
        return 1
    if rebuilt == current:
        print("Admissions index.json is up to date.")
        return 0
    if not args.write:
        print("Admissions index.json is out of date; run with --write to rebuild it.", file=sys.stderr)
        return 1
    write_atomic(data_dir / "index.json", rebuilt)
    print("Admissions index.json rebuilt from institutions/ and structured/.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
