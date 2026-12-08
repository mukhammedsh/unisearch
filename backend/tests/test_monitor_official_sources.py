import hashlib
import io
import json
import unittest
from email.message import Message
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import call, patch
from urllib.error import HTTPError, URLError

from scripts.monitor_official_sources import (
    FactReference, Result, check_source, collect_sources, normalize_html, scan_sources, write_report,
)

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
                {"id": "date-1", "fact_id": "dates", "kind": "date", "event": "application",
                 "name": "Regular Decision", "date": "2026-01-15", "cycle": "2026 entry",
                 "time": "17:00", "timezone_label": "ET"},
                {"id": "price-1", "fact_id": "cost", "kind": "price", "basis": "living",
                 "amount": 800, "amount_max": 950, "currency": "EUR", "billing_period": "month"},
            ]}), encoding="utf-8")
            (root / "facts.json").write_text(json.dumps({
                "facts": [
                    {"id": "dates", "source_ids": ["dates", "dates"], "scope": {"route_ids": ["first-year"]}},
                    {"id": "cost", "source_ids": ["cost"]},
                    {"id": "unlinked", "source_ids": ["unlinked"]},
                ],
                "application_routes": [{"id": "first-year", "title": "First-year admission"}],
                "sources": [
                    {"id": "dates", "url": f"{URL}#dates"}, {"id": "cost", "url": f"{URL}#cost"},
                    {"id": "unlinked", "url": "https://example.edu/unused"},
                ],
            }), encoding="utf-8")
            self.assertEqual(collect_sources(root), {URL: [
                FactReference("reviewed", "date", "dates", "date-1", f"{URL}#dates",
                              "Regular Decision: 2026-01-15 17:00 ET", "2026 entry", ("First-year admission",)),
                FactReference("reviewed", "price", "cost", "price-1", f"{URL}#cost",
                              "living: 800–950 EUR / month", "", ()),
            ]})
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

    def test_imperva_challenge_is_not_a_readable_source(self) -> None:
        challenge = b'<head><script src="/_Incapsula_Resource?test"></script></head>'
        with patch("scripts.monitor_official_sources.urlopen", return_value=Response(challenge)):
            result = check_source(URL, "previous")
        self.assertEqual(result, Result(URL, "blocked_manual_check", 200, detail="Imperva challenge page"))

    def test_scan_retries_network_failures_once_but_keeps_real_http_failures(self) -> None:
        changed = Result(URL, "changed", 200, "new", "old")
        timeout = Result(URL, "broken", detail="Network error (TimeoutError)")
        missing = Result(URL, "broken", 404, detail="HTTP 404")
        for answers, expected in (
            ([timeout, changed], changed), ([timeout, timeout], timeout), ([missing], missing),
        ):
            with self.subTest(answers=answers), patch(
                "scripts.monitor_official_sources.check_source", side_effect=answers,
            ) as fetch:
                self.assertEqual([expected], scan_sources([URL], {URL: "old"}))
                self.assertEqual([call(URL, "old")] * len(answers), fetch.call_args_list)

    def test_writes_json_and_markdown_with_manual_checks_separate_from_alerts(self) -> None:
        blocked = "https://example.edu/fees"
        new = "https://example.edu/deadlines"
        unchanged = "https://example.edu/requirements"
        deadline = FactReference("reviewed", "date", "dates", "date-1", f"{URL}#regular",
                                "Regular Decision: 2027-01-15", "2027 entry", ("First year",))
        price = FactReference("reviewed", "price", "cost", "price-1", blocked, "tuition: 100 USD", "", ())
        minimum = FactReference("reviewed", "minimum", "tests", "minimum-1", unchanged, "academic tests", "", ())
        with TemporaryDirectory() as directory:
            root = Path(directory)
            write_report(
                root,
                [Result(URL, "changed"), Result(blocked, "blocked_manual_check", 403),
                 Result(new, "unbaselined"), Result(unchanged, "unchanged")],
                {URL: [deadline], blocked: [price], new: [deadline], unchanged: [minimum]},
                updated=False,
            )
            report = json.loads((root / "report.json").read_text(encoding="utf-8"))
            self.assertEqual(report["alerts"], 2)
            self.assertEqual(report["counts"], {"changed": 1, "blocked_manual_check": 1,
                                                "unbaselined": 1, "unchanged": 1})
            self.assertEqual(report["results"][0]["references"], {"reviewed": ["date"]})
            self.assertEqual(report["results"][0]["facts_to_review"][0]["source_url"], f"{URL}#regular")
            self.assertEqual(report["results"][1]["facts_to_review"][0]["record_id"], "price-1")
            self.assertNotIn("facts_to_review", report["results"][3])
            markdown = (root / "report.md").read_text(encoding="utf-8")
            self.assertIn(f"## Changes and failures\n\n- `changed` — <{URL}>", markdown)
            self.assertIn("## Manual review", markdown)
            self.assertIn(f"Regular Decision: 2027-01-15 (2027 entry / First year) · `date-1` · <{URL}#regular>", markdown)
            self.assertIn(f"## No baseline yet\n\n- `unbaselined` — <{new}>", markdown)
