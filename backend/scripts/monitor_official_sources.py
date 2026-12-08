"""Check the official sources cited by active structured admissions records."""

from __future__ import annotations

import argparse
import hashlib
import http.client
import json
import re
import unicodedata
from collections import Counter, defaultdict
from concurrent.futures import ThreadPoolExecutor
from dataclasses import asdict, dataclass
from html.parser import HTMLParser
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.parse import urldefrag, urlsplit
from urllib.request import Request, urlopen

DATA_DIR = Path(__file__).resolve().parents[1] / "data" / "admissions"
RECORD_KINDS = {"price", "date", "minimum", "requirement"}
ALERTS = {"broken", "changed", "unbaselined"}
MANUAL_REVIEW = {"blocked_manual_check", "content_manual_check"}
MAX_BODY_BYTES = 8 * 1024 * 1024
IGNORED_TAGS = {"head", "script", "style", "template", "noscript", "nav", "footer", "aside", "iframe", "svg"}
VOID_TAGS = {"area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "param", "source", "track", "wbr"}
BLOCK_TAGS = {"address", "article", "blockquote", "br", "dd", "div", "dl", "dt", "h1", "h2", "h3", "h4", "h5", "h6",
              "header", "hr", "li", "main", "ol", "p", "pre", "section", "table", "td", "th", "tr", "ul"}
NOISE_MARKER = re.compile(r"(?:^|[\s_-])(?:cookie[-_](?:banner|consent|notice)|onetrust|live[-_]chat)(?:$|[\s_-])", re.I)


def read_json(path: Path) -> dict:
    data = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(data, dict):
        raise ValueError(f"Expected a JSON object in {path}")
    return data


@dataclass(frozen=True)
class FactReference:
    institution: str
    kind: str
    fact_id: str
    record_id: str
    source_url: str
    label: str
    cycle: str
    scope: tuple[str, ...]


def record_label(record: dict, fact: dict) -> str:
    if record["kind"] == "date":
        name = record.get("name") or record["event"].replace("_", " ")
        value = " ".join(filter(None, (
            record.get("date") or record.get("month_day") or record.get("text"),
            record.get("time") or record.get("time_text"),
            record.get("timezone_label") or record.get("timezone"),
        )))
        return f"{name}: {value}" if value else name
    if record["kind"] == "price":
        amount = str(record["amount"])
        if record.get("amount_max") is not None:
            amount += f'–{record["amount_max"]}'
        fee = (record.get("fee_category") or {}).get("label")
        basis = record["basis"].replace("_", " ")
        period = record["billing_period"].replace("_", " ")
        return f'{basis}: {amount} {record["currency"]} / {period}' + (f" ({fee})" if fee else "")
    if record["kind"] == "minimum" and record.get("checks"):
        return ", ".join(check["id"].replace("-", " ") for check in record["checks"])
    return record.get("category", fact["topic"]).replace("_", " ")


def collect_sources(data_dir: Path) -> dict[str, list[FactReference]]:
    """Follow structured record → institution fact → official source, deduplicating fragments."""
    index = read_json(data_dir / "index.json")
    result: dict[str, list[FactReference]] = defaultdict(list)
    if not index["runtime_active"]:
        return result
    for entry in index["institutions"]:
        if not entry.get("structured_file"):
            continue
        records = read_json(data_dir / entry["structured_file"])["records"]
        institution = read_json(data_dir / entry["file"])
        facts = {fact["id"]: fact for fact in institution["facts"]}
        sources = {source["id"]: source["url"] for source in institution["sources"]}
        titles = {
            item["id"]: item["title"]
            for key in ("application_routes", "study_options")
            for item in institution.get(key, [])
        }
        for record in records:
            if record["kind"] not in RECORD_KINDS:
                continue
            fact = facts[record["fact_id"]]
            scope = fact.get("scope") or {}
            record_scope = record.get("scope") or {}
            option_ids = record.get("option_ids", record_scope.get("option_ids", scope.get("option_ids"))) or []
            excluded = set(record.get("exclude_option_ids") or [])
            route_ids = record_scope.get("route_ids", scope.get("route_ids")) or []
            categories = record.get("applicant_categories") or scope.get("applicant_categories") or []
            levels = record_scope.get("levels") or scope.get("levels") or []
            scope_names = tuple(dict.fromkeys([
                *categories,
                *(titles.get(key, key) for key in route_ids),
                *(titles.get(key, key) for key in option_ids if key not in excluded),
                *levels,
            ]))
            cycle = (record.get("cycle") or record.get("period_label") or scope.get("cycle")
                     or ", ".join(record_scope.get("cycles") or []))
            label = record_label(record, fact)
            source_urls = dict.fromkeys(sources[key] for key in fact["source_ids"])
            for exact_url in source_urls:
                url = urldefrag(exact_url).url
                parsed = urlsplit(url)
                if parsed.scheme not in {"https", "http"} or not parsed.hostname:
                    raise ValueError(f"Invalid official source URL: {url}")
                result[url].append(FactReference(
                    entry["id"], record["kind"], fact["id"], record["id"],
                    exact_url, label, cycle, scope_names,
                ))
    return dict(result)


class PageText(HTMLParser):
    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.document: list[str] = []
        self.main: list[str] = []
        self.stack: list[tuple[str, bool, bool]] = []

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        values = dict(attrs)
        _, hidden, main = self.stack[-1] if self.stack else ("", False, False)
        hidden = (hidden or tag in IGNORED_TAGS or "hidden" in values
                  or values.get("aria-hidden") == "true"
                  or bool(NOISE_MARKER.search(f"{values.get('id') or ''} {values.get('class') or ''}")))
        main = main or tag == "main" or values.get("role") == "main"
        if tag not in VOID_TAGS:
            self.stack.append((tag, hidden, main))
        if not hidden and tag in BLOCK_TAGS:
            self.append(" ", main)

    def handle_endtag(self, tag: str) -> None:
        for idx in range(len(self.stack) - 1, -1, -1):
            current, hidden, main = self.stack[idx]
            if current == tag:
                if not hidden and tag in BLOCK_TAGS:
                    self.append(" ", main)
                del self.stack[idx:]
                break

    def handle_data(self, data: str) -> None:
        _, hidden, main = self.stack[-1] if self.stack else ("", False, False)
        if not hidden:
            self.append(data, main)

    def append(self, data: str, main: bool) -> None:
        self.document.append(data)
        if main:
            self.main.append(data)


def clean_text(text: str) -> str:
    normalized = unicodedata.normalize("NFC", text)
    return " ".join(normalized.translate(dict.fromkeys(map(ord, "\u00ad\u200b\ufeff"))).split())


def normalize_html(html: str) -> str:
    parser = PageText()
    parser.feed(html)
    parser.close()
    return clean_text("".join(parser.main)) or clean_text("".join(parser.document))


@dataclass(frozen=True)
class Result:
    url: str
    state: str
    http_status: int | None = None
    sha256: str | None = None
    previous_sha256: str | None = None
    detail: str = ""


def check_source(url: str, previous: str | None) -> Result:
    request = Request(url, headers={"User-Agent": "UniSearch-SourceMonitor/1.0 (+https://github.com/mukhammedsh/unisearch)"})
    try:
        with urlopen(request, timeout=12) as response:
            status = response.status
            media_type = response.headers.get_content_type()
            if response.headers.get("cf-mitigated") == "challenge":
                return Result(url, "blocked_manual_check", status, detail="Challenge page")
            if media_type not in {"text/html", "application/xhtml+xml", "text/plain"}:
                return Result(url, "content_manual_check", status, detail=f"HTTP checked only: {media_type}")
            body = response.read(MAX_BODY_BYTES + 1)
            if len(body) > MAX_BODY_BYTES:
                return Result(url, "content_manual_check", status, detail="Response exceeds size limit")
            encoding = response.headers.get_content_charset() or "utf-8"
        try:
            decoded = body.decode(encoding)
        except (LookupError, UnicodeDecodeError):
            return Result(url, "content_manual_check", status, detail="Could not decode response text")
        normalized = clean_text(decoded) if media_type == "text/plain" else normalize_html(decoded)
        if not normalized:
            if media_type != "text/plain" and 'src="/_Incapsula_Resource?' in decoded:
                return Result(url, "blocked_manual_check", status, detail="Imperva challenge page")
            return Result(url, "content_manual_check", status, detail="No readable text")
        current = hashlib.sha256(normalized.encode("utf-8")).hexdigest()
        if previous is None:
            return Result(url, "unbaselined", status, current)
        state = "unchanged" if current == previous else "changed"
        return Result(url, state, status, current, previous)
    except HTTPError as error:
        error.close()
        state = "blocked_manual_check" if error.code in {403, 429} else "broken"
        return Result(url, state, error.code, detail=f"HTTP {error.code}")
    except (URLError, OSError, http.client.HTTPException) as error:
        return Result(url, "broken", detail=f"Network error ({type(error).__name__})")


def scan_sources(urls: list[str], baseline: dict[str, str]) -> list[Result]:
    by_host: dict[str | None, list[str]] = defaultdict(list)
    for url in sorted(urls):
        by_host[urlsplit(url).hostname].append(url)

    def check_host(host_urls: list[str]) -> list[Result]:
        results = []
        for url in host_urls:
            previous = baseline.get(url)
            result = check_source(url, previous)
            if result.state == "broken" and result.http_status is None:
                result = check_source(url, previous)
            results.append(result)
        return results

    # Keep at most one request in flight per hostname.
    with ThreadPoolExecutor(max_workers=8) as pool:
        return sorted((row for group in pool.map(check_host, by_host.values()) for row in group), key=lambda row: row.url)


def write_report(
    directory: Path, results: list[Result], sources: dict[str, list[FactReference]], *, updated: bool,
) -> None:
    directory.mkdir(parents=True, exist_ok=True)
    counts = dict(sorted(Counter(row.state for row in results).items()))
    summary = ", ".join(f"`{state}`: {count}" for state, count in counts.items()) or "No active sources."
    alerts = sum(row.state in ALERTS for row in results)
    lines = ["# Official source freshness", "", f"Checked {len(results)} URLs. {summary}", ""]
    lines.extend([
        "The listed records cite the page and need review. A changed page does not establish a change to any record.",
        "",
    ])
    if updated:
        lines.extend(["Baseline saved for readable responses. Statuses above are relative to the previous baseline.", ""])
    for title, states in (
        ("Changes and failures", {"broken", "changed"}),
        ("Manual review", MANUAL_REVIEW),
        ("No baseline yet", {"unbaselined"}),
    ):
        rows = [row for row in results if row.state in states]
        if rows:
            lines.extend([f"## {title}", ""])
            for row in rows:
                detail = f" ({row.detail})" if row.detail else ""
                lines.append(f"- `{row.state}`{detail} — <{row.url}>")
                for ref in sources[row.url]:
                    context = [ref.cycle, *ref.scope[:3]]
                    if len(ref.scope) > 3:
                        context.append(f"+{len(ref.scope) - 3} more (see JSON)")
                    suffix = " / ".join(filter(None, context))
                    lines.append(
                        f"  - {ref.institution} · {ref.kind}: {clean_text(ref.label)}"
                        f"{f' ({clean_text(suffix)})' if suffix else ''} · `{ref.record_id}` · <{ref.source_url}>"
                    )
            lines.append("")
    (directory / "report.md").write_text("\n".join(lines), encoding="utf-8")
    (directory / "report.json").write_text(json.dumps({
        "alerts": alerts,
        "counts": counts,
        "baseline_updated": updated,
        "results": [report_entry(row, sources[row.url]) for row in results],
    }, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")


def report_entry(row: Result, refs: list[FactReference]) -> dict:
    kinds: dict[str, set[str]] = defaultdict(set)
    for ref in refs:
        kinds[ref.institution].add(ref.kind)
    result = {**asdict(row), "references": {key: sorted(value) for key, value in kinds.items()}}
    if row.state in ALERTS or row.state in MANUAL_REVIEW:
        result["facts_to_review"] = [asdict(ref) for ref in refs]
    return result


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--check", action="store_true")
    mode.add_argument("--update-baseline", action="store_true")
    parser.add_argument("--report-dir", type=Path, default=Path(".tmp_test/data-trust/monitor"))
    args = parser.parse_args()
    base_dir = Path.cwd().resolve()
    report_dir = (base_dir / args.report_dir).resolve()
    if not report_dir.is_relative_to(base_dir):
        parser.error("--report-dir must resolve inside the current working directory")
    sources = collect_sources(DATA_DIR)
    baseline_path = DATA_DIR / "source_monitor_baseline.json"
    baseline = read_json(baseline_path) if baseline_path.exists() else {}
    results = scan_sources(list(sources), baseline)
    updated = args.update_baseline and any(row.sha256 for row in results)
    if updated:
        snapshots = {row.url: digest for row in results if (digest := row.sha256 or baseline.get(row.url))}
        pending = baseline_path.with_suffix(".tmp")
        pending.write_text(json.dumps(snapshots, indent=2, sort_keys=True) + "\n", encoding="utf-8", newline="\n")
        pending.replace(baseline_path)
    write_report(report_dir, results, sources, updated=updated)
    print((report_dir / "report.md").as_posix())


if __name__ == "__main__":
    main()
