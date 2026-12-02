import hashlib
import io
import json
import unittest
from email.message import Message
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch
from urllib.error import HTTPError, URLError

from scripts.monitor_official_sources import Result, check_source, collect_sources, normalize_html, write_report

URL = "https://admissions.example.edu/deadlines"


class Response(io.BytesIO):
    status = 200

    def __init__(self, html: bytes, content_type: str = "text/html; charset=utf-8") -> None:
        super().__init__(html)
        self.headers = Message()
        self.headers["Content-Type"] = content_type


class SourceMonitorTests(unittest.TestCase):
    def test_uses_only_sources_linked_from_active_strict_records(self) -> None:
        with TemporaryDirectory() as directory:
            root = Path(directory)
            index = {"runtime_active": True, "institutions": [
                {"id": "reviewed", "file": "facts.json", "structured_file": "strict.json"},
                {"id": "legacy", "file": "unused.json"},
            ]}
            (root / "index.json").write_text(json.dumps(index), encoding="utf-8")
            (root / "strict.json").write_text(json.dumps({"records": [
                {"fact_id": "dates", "kind": "date"}, {"fact_id": "cost", "kind": "price"},
            ]}), encoding="utf-8")
            (root / "facts.json").write_text(json.dumps({
                "facts": [
                    {"id": "dates", "source_ids": ["dates"]}, {"id": "cost", "source_ids": ["cost"]},
                    {"id": "unlinked", "source_ids": ["unlinked"]},
                ],
                "sources": [
                    {"id": "dates", "url": f"{URL}#dates"}, {"id": "cost", "url": f"{URL}#cost"},
                    {"id": "unlinked", "url": "https://example.edu/unused"},
                ],
            }), encoding="utf-8")
            self.assertEqual(collect_sources(root), {URL: {"reviewed": {"date", "price"}}})
            index["runtime_active"] = False
            (root / "index.json").write_text(json.dumps(index), encoding="utf-8")
            self.assertEqual(collect_sources(root), {})

    def test_normalizes_layout_and_removes_dynamic_noise(self) -> None:
        page = """<title>Timestamp</title><header>Menu</header><main>
          <div id="cookie-banner">Accept cookies now</div>
          <!-- timestamp --><p>The fee is <b>100</b>&nbsp;USD.</p>
          <script>nonce = 42;</script><style>p {color:red}</style>
          <div hidden><input value="hidden">Last visited today</div>
          <p>Deadline: 15 October 2027</p></main><footer>Clock</footer>"""
        self.assertEqual(normalize_html(page), "The fee is 100 USD. Deadline: 15 October 2027")
        self.assertEqual(normalize_html("<p>One<br>Two</p><nav>menu</nav>"), "One Two")

    def test_compares_text_hashes_without_network(self) -> None:
        digest = hashlib.sha256(b"January 15").hexdigest()
        for previous, state in [(None, "unbaselined"), (digest, "unchanged"), ("stale", "changed")]:
            with self.subTest(state=state), patch(
                "scripts.monitor_official_sources.urlopen", return_value=Response(b"<p>January <b>15</b></p>"),
            ):
                self.assertEqual(check_source(URL, previous), Result(URL, state, 200, digest, previous))
        with patch("scripts.monitor_official_sources.urlopen", return_value=Response(b"%PDF", "application/pdf")):
            self.assertEqual(check_source(URL, None).state, "content_manual_check")

    def test_distinguishes_broken_and_blocked_http_statuses(self) -> None:
        for code, state in [(404, "broken"), (410, "broken"), (403, "blocked_manual_check"), (429, "blocked_manual_check")]:
            with self.subTest(code=code), patch(
                "scripts.monitor_official_sources.urlopen", side_effect=HTTPError(URL, code, "", Message(), None),
            ):
                self.assertEqual(check_source(URL, None), Result(URL, state, code, detail=f"HTTP {code}"))
        with patch("scripts.monitor_official_sources.urlopen", side_effect=URLError("Offline")):
            self.assertEqual(check_source(URL, None).state, "broken")

    def test_writes_json_and_markdown_with_manual_checks_separate_from_alerts(self) -> None:
        blocked = "https://example.edu/fees"
        new = "https://example.edu/deadlines"
        with TemporaryDirectory() as directory:
            root = Path(directory)
            write_report(
                root,
                [Result(URL, "changed"), Result(blocked, "blocked_manual_check", 403), Result(new, "unbaselined")],
                {URL: {"reviewed": {"minimum", "date"}}, blocked: {"reviewed": {"price"}}, new: {"reviewed": {"date"}}},
                updated=False,
            )
            report = json.loads((root / "report.json").read_text(encoding="utf-8"))
            self.assertEqual(report["alerts"], 2)
            self.assertEqual(report["counts"], {"changed": 1, "blocked_manual_check": 1, "unbaselined": 1})
            self.assertEqual(report["results"][0]["references"], {"reviewed": ["date", "minimum"]})
            markdown = (root / "report.md").read_text(encoding="utf-8")
            self.assertIn(f"## Changes and failures\n\n- `changed` — <{URL}>", markdown)
            self.assertIn("## Manual review", markdown)
            self.assertIn(f"## No baseline yet\n\n- `unbaselined` — <{new}>", markdown)
