"""Turn reviewed research notes into plain applicant-facing admissions text.

Reviewed admissions records keep maintainer notes such as "do not carry these amounts
forward" and are written in a researcher's voice ("the reviewed pages do not establish...").
The research files stay unchanged. Applicant responses are edited in two steps, both listed
in ``editorial_notes.json``:

1. ``clauses`` are dropped exactly: they only instruct or inform the maintainer.
2. ``rewrites`` restate the remaining text as guidance to the applicant. A rewrite is either
   a literal ``phrase`` or a regex ``pattern`` with a ``replace`` text, kept per language.

The translation bundle applies the same two steps to every translated string and keys each
translation by the rewritten English source, so the page lookup still finds it.
"""

import functools
import hashlib
import json
import re
import threading
from pathlib import Path
from typing import TypeAlias

from app.core.paths import DATA_DIR
from app.services.admissions_catalog import AdmissionsCatalogError

EDITORIAL_NOTES_PATH = DATA_DIR / "admissions" / "editorial_notes.json"
LANGUAGES = ("eng", "rus", "kaz")
CLAUSE_SPLIT = re.compile(r"(?<=[;.])\s+")
# Official university wording is shown verbatim even when it contains an instruction.
OFFICIAL_TEXT_KEYS = frozenset({"source_content", "published_text", "original_source_text", "source_text",
                                "verbatim", "quote", "official_text", "original_text"})
_LOCK = threading.Lock()
_CACHE = {"signature": None, "notes": None}


_CAPITALIZED_GROUP = re.compile(r"\\u(\d)")


def _capitalize(text):
    return text[:1].upper() + text[1:]


_REGEX_META = frozenset("^$.*+?()[]{}|\\")
_ESCAPED_PUNCT = frozenset("^$.*+?()[]{}|\\:-,;/'\" ")


def _required_literal(pattern: str) -> str | None:
    """Return a guaranteed literal substring of >=4 chars for a case-sensitive regex, or None."""
    depth = 0
    in_class = False
    escaped = False
    runs = []
    cur = []
    n = len(pattern)
    i = 0
    while i < n:
        ch = pattern[i]
        if escaped:
            if not in_class and depth == 0:
                if ch in _ESCAPED_PUNCT:
                    cur.append(ch)
                else:
                    if cur:
                        runs.append("".join(cur))
                        cur = []
            escaped = False
            i += 1
            continue
        if ch == "\\":
            escaped = True
            i += 1
            continue
        if in_class:
            if ch == "]":
                in_class = False
            i += 1
            continue
        if ch == "[":
            if cur:
                runs.append("".join(cur))
                cur = []
            in_class = True
            i += 1
            continue
        if ch == "(":
            if cur:
                runs.append("".join(cur))
                cur = []
            depth += 1
            i += 1
            continue
        if ch == ")":
            depth = max(0, depth - 1)
            i += 1
            continue
        if depth > 0:
            i += 1
            continue
        if ch == "|":
            return None
        if ch in _REGEX_META:
            if (ch in ("?", "*") or (ch == "{" and i + 2 < n and pattern[i + 1] == "0")) and cur:
                cur.pop()
            if cur:
                runs.append("".join(cur))
                cur = []
            i += 1
            continue
        cur.append(ch)
        i += 1
    if cur:
        runs.append("".join(cur))
    best = max((run.strip() for run in runs), key=len, default="")
    return best if len(best) >= 4 else None


# Keep TypeAlias syntax because ClusterFuzzLite compiles backend/app under Python 3.11.
_TrieNode: TypeAlias = dict[str, "_TrieNode"]  # noqa: UP040
_TRIE_END: _TrieNode = {}


def _trie_regex(words: list[str]) -> re.Pattern[str]:
    """Compile a prefix-trie regex matching any substring in ``words``."""
    tree: _TrieNode = {}
    for word in words:
        node = tree
        for ch in word:
            node = node.setdefault(ch, {})
        node[""] = _TRIE_END

    def _build(node: _TrieNode) -> str:
        if "" in node and len(node) == 1:
            return ""
        alts: list[str] = []
        end = "" in node
        for ch, child in sorted(node.items()):
            if ch == "":
                continue
            prefix = [ch]
            cur = child
            while "" not in cur and len(cur) == 1:
                nch, nchild = next(iter(cur.items()))
                prefix.append(nch)
                cur = nchild
            alts.append(re.escape("".join(prefix)) + _build(cur))
        if end:
            return "(?:" + "|".join(alts) + ")?"
        return alts[0] if len(alts) == 1 else "(?:" + "|".join(alts) + ")"

    return re.compile(_build(tree))


class Rewrite:
    """One reviewed edit: a compiled matcher and its replacement.

    A ``pattern`` replacement is a normal regex template; ``\\uN`` inserts group N with its first
    letter capitalised, so a removed sentence opener leaves a correctly capitalised sentence.
    """

    __slots__ = ("source", "matcher", "replacement", "literal", "capitalizes", "anchor")

    def __init__(self, entry):
        phrase, pattern, replace = entry.get("phrase"), entry.get("pattern"), entry["replace"]
        if (phrase is None) == (pattern is None) or not isinstance(replace, str):
            raise ValueError("A rewrite needs exactly one of phrase or pattern, and a replace text")
        self.literal = phrase is not None
        self.source = phrase if self.literal else pattern
        self.matcher = re.compile(re.escape(phrase) if self.literal else pattern)
        self.replacement = replace
        self.capitalizes = not self.literal and _CAPITALIZED_GROUP.search(replace) is not None
        self.anchor = (
            phrase
            if self.literal and phrase
            else (None if (self.matcher.flags & re.IGNORECASE) else _required_literal(pattern))
        )
        if not self.literal and any(int(number) > self.matcher.groups for number in re.findall(r"\\u?(\d)", replace)):
            raise ValueError(f"Rewrite refers to a missing group: {replace}")

    def substitute(self, match):
        """Return the text that replaces one match of this rewrite."""
        if self.literal:
            return self.replacement  # a literal replacement must not be read as a regex template
        if not self.capitalizes:
            return match.expand(self.replacement)
        template = _CAPITALIZED_GROUP.sub(
            lambda token: _capitalize(match.group(int(token.group(1))) or "").replace("\\", "\\\\"), self.replacement)
        return match.expand(template)

    def apply(self, text):
        if self.anchor is not None and self.anchor not in text:
            return text
        if self.literal and self.source:
            return text.replace(self.source, self.replacement)
        if not self.literal and not self.capitalizes:
            return self.matcher.sub(self.replacement, text)
        return self.matcher.sub(self.substitute, text)

    def matches(self, text):
        return self.matcher.search(text) is not None


def clause_core(text):
    return text.strip().rstrip(".;: ").strip()


def _load(path=None):
    """Return the cached notes; a missing or invalid file is an explicit catalog error."""
    path = Path(path or EDITORIAL_NOTES_PATH)
    try:
        stat = path.stat()
        signature = (str(path.resolve()), stat.st_mtime_ns, stat.st_size)
        with _LOCK:
            if _CACHE["signature"] == signature:
                return _CACHE["notes"]
        raw = path.read_bytes()
        data = json.loads(raw.decode("utf-8"))
        notes = {
            "revision": hashlib.sha256(raw).hexdigest(),
            "clauses": {language: frozenset(data["clauses"][language]) for language in LANGUAGES},
            "rewrites": {language: tuple(Rewrite(entry) for entry in data["rewrites"][language]) for language in LANGUAGES},
        }
    except (OSError, UnicodeError, json.JSONDecodeError, KeyError, TypeError, ValueError, re.error) as error:
        raise AdmissionsCatalogError("Admissions editorial notes are unavailable") from error
    with _LOCK:
        _CACHE.update(signature=signature, notes=notes)
    return notes


def revision(path=None):
    """Hash of the notes file; cached HTTP responses that embed edited text must change with it."""
    return _load(path)["revision"]


def load_clauses(path=None):
    """Return {language: frozenset(clauses)}."""
    return _load(path)["clauses"]


def load_rewrites(path=None):
    """Return {language: tuple(Rewrite)} in the order they are applied."""
    return _load(path)["rewrites"]


EditorialRules: TypeAlias = tuple[frozenset[str], tuple[Rewrite, ...]]  # noqa: UP040


def load_language_rules(language: str) -> EditorialRules:
    """Get a language's clauses and ordered rewrites from the same editorial snapshot."""
    notes = _load()
    return notes["clauses"].get(language, frozenset()), notes["rewrites"].get(language, ())


def strip_text(text, clauses):
    """Drop listed clauses; keep every other clause and its original wording."""
    pieces = CLAUSE_SPLIT.split(text)
    kept = [piece for piece in pieces if clause_core(piece) not in clauses]
    if len(kept) == len(pieces):
        return text
    result = " ".join(kept).strip()
    # A removed final clause can leave the previous clause ending with a separator.
    return result[:-1].rstrip() + "." if result.endswith((";", ":")) else result


@functools.lru_cache(maxsize=16)
def _compile_rewrite_steps(rewrites):
    """Group runs of >=4 literal rewrites under a single prefilter regex while keeping rule order."""
    steps = []
    literal_run = []

    def flush_run():
        if len(literal_run) >= 4:
            # A prefix-trie prefilter guarantees none of the run's substrings match when search() is None.
            prefilter = _trie_regex([item.source for item in literal_run])
            steps.append((prefilter, tuple(literal_run)))
        else:
            for item in literal_run:
                steps.append((None, (item,)))
        literal_run.clear()

    for rewrite in rewrites:
        if rewrite.literal and rewrite.source:
            literal_run.append(rewrite)
        else:
            if literal_run:
                flush_run()
            steps.append((None, (rewrite,)))
    if literal_run:
        flush_run()
    return tuple(steps)


def rewrite_text(text, rewrites):
    """Apply the rewrites in order; return the same object when nothing matches."""
    steps = _compile_rewrite_steps(tuple(rewrites))
    for prefilter, group in steps:
        if prefilter is not None and prefilter.search(text) is None:
            continue
        for rewrite in group:
            text = rewrite.apply(text)
    return text


@functools.lru_cache(maxsize=262144)
def _clean_text_cached(text, clauses, rewrites):
    return rewrite_text(strip_text(text, clauses), rewrites)


def clean_text(text, clauses, rewrites=()):
    # Catalog strings repeat across options and routes, and every rewrite is a regex pass, so the
    # result is memoised per rule set; reloaded notes are new objects and therefore new cache keys.
    return _clean_text_cached(text, frozenset(clauses), tuple(rewrites))


def strip_payload(value, clauses, rewrites=()):
    """Return a copy of an API payload without listed clauses and with rewrites applied; emptied list items disappear."""
    if isinstance(value, dict):
        return {key: item if key in OFFICIAL_TEXT_KEYS else strip_payload(item, clauses, rewrites) for key, item in value.items()}
    if isinstance(value, list):
        items = [strip_payload(item, clauses, rewrites) for item in value]
        return [item for item, original in zip(items, value, strict=True) if not (isinstance(original, str) and original and item == "")]
    if isinstance(value, str):
        return clean_text(value, clauses, rewrites)
    return value


def strip_applicant_payload(payload):
    """Applicant responses use the English source; translations are cleaned in the bundle."""
    return strip_payload(payload, *load_language_rules("eng"))


def clean_translation_pack(pack, language):
    """Edit translated admissions text like the English source and key it by the edited English source."""
    notes = _load()
    source_clauses, source_rewrites = notes["clauses"]["eng"], notes["rewrites"]["eng"]
    target_clauses = notes["clauses"].get(language, frozenset())
    target_rewrites = notes["rewrites"].get(language, ())

    def clean(text):
        return clean_text(text, target_clauses, target_rewrites) if isinstance(text, str) else text

    def shorten(key):
        # Summaries of structured values are keyed by the page's JSON.stringify(value); rebuild that key too.
        if key.startswith(("{", "[")):
            try:
                value = json.loads(key)
            except json.JSONDecodeError:
                return clean_text(key, source_clauses, source_rewrites)
            edited = strip_payload(value, source_clauses, source_rewrites)
            return key if edited == value else json.dumps(edited, ensure_ascii=False, separators=(",", ":"))
        return clean_text(key, source_clauses, source_rewrites)

    def rekey(entries, clean_value):
        result = {}
        for key, value in entries.items():
            cleaned = clean_value(value)
            result[key] = cleaned
            short = shorten(key)
            # The API now sends the edited source string, so its translation must be reachable by that key.
            if short and short != key and short not in entries:
                result[short] = cleaned
        return result

    result = dict(pack)
    if isinstance(pack.get("admission_exact"), dict):
        result["admission_exact"] = rekey(pack["admission_exact"], clean)
    return result
