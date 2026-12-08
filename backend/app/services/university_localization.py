"""University name variants, translations, search alias expansion, and payload localization."""

import copy
import json
import logging
import re
from collections.abc import Callable
from functools import lru_cache
from typing import Any

from app.core.files import file_mtime
from app.core.paths import UNIVERSITIES_TRANSLATIONS_PATH, UNIVERSITY_NAME_VARIANTS_PATH
from app.core.utils import (
    norm_space as _norm_space,
)
from app.core.utils import (
    norm_tag_key as _norm_tag_key,
)
from app.core.utils import (
    normalize_search_lang as _normalize_search_lang,
)
from app.core.utils import (
    safe_lower as _safe_lower,
)
from app.services import search as search_service
from app.services.query_aliases import word_alias_candidates
from app.services.university_costs import student_size_band

SEARCH_LANG_ENG = "eng"
SEARCH_LANG_RUS = "rus"
SEARCH_LANG_KAZ = "kaz"

_LOGGER = logging.getLogger("unisearch.translations")

_NAME_VARIANTS_CACHE: dict[str, Any] = {"mtime": None, "data": {}}
_UNI_TRANSLATIONS_CACHE: dict[str, Any] = {"mtime": None, "data": {}}

_MAP_LABEL_FALLBACK_ORDER = {
    SEARCH_LANG_ENG: (SEARCH_LANG_ENG,),
    SEARCH_LANG_RUS: (SEARCH_LANG_RUS, SEARCH_LANG_ENG),
    SEARCH_LANG_KAZ: (SEARCH_LANG_KAZ, SEARCH_LANG_RUS, SEARCH_LANG_ENG),
}

_NAME_LANGS = (SEARCH_LANG_ENG, SEARCH_LANG_RUS, SEARCH_LANG_KAZ)


def _as_dict(value: Any) -> dict[str, Any]:
    return value if isinstance(value, dict) else {}


def _as_list(value: Any) -> list[Any]:
    return value if isinstance(value, list) else []


def uniq_non_empty(items: list[Any]) -> list[str]:
    out: list[str] = []
    seen: set[str] = set()
    for it in items:
        s = str(it).strip()
        if not s:
            continue
        k = s.lower()
        if k in seen:
            continue
        seen.add(k)
        out.append(s)
    return out


def _load_university_name_variants() -> dict[str, dict[str, Any]]:
    """Per university id: eng/rus/kaz name lists and map labels (backend/data/university_name_variants.json)."""
    mtime = file_mtime(UNIVERSITY_NAME_VARIANTS_PATH)
    if mtime != _NAME_VARIANTS_CACHE.get("mtime") or mtime is None:
        data: dict[str, dict[str, Any]] = {}
        if mtime is None:
            _LOGGER.warning("University name variants file is missing: %s", UNIVERSITY_NAME_VARIANTS_PATH)
        else:
            try:
                with open(UNIVERSITY_NAME_VARIANTS_PATH, encoding="utf-8") as f:
                    loaded = json.load(f).get("universities")
                if isinstance(loaded, dict):
                    data = {str(key): value for key, value in loaded.items() if isinstance(value, dict)}
            except (OSError, ValueError, AttributeError):
                _LOGGER.warning(
                    "University name variants file is unreadable: %s",
                    UNIVERSITY_NAME_VARIANTS_PATH,
                    exc_info=True,
                )
        _NAME_VARIANTS_CACHE["mtime"] = mtime
        _NAME_VARIANTS_CACHE["data"] = data
    return _NAME_VARIANTS_CACHE["data"]


def _names_in_language(uid: str, lang: str) -> dict[str, Any]:
    """One university's names in one language.

    official: the full name; main_abbreviation: the one abbreviation the map shows ("" when there is none);
    short_name: what the map shows instead when there is no main abbreviation; abbreviations and
    alternatives: every other name, searched in every language.
    """
    names = _load_university_name_variants().get(uid, {}).get(lang)
    if not isinstance(names, dict):
        return {"official": "", "main_abbreviation": "", "short_name": "", "abbreviations": [], "alternatives": []}

    def clean(values: Any) -> list[str]:
        return [str(value).strip() for value in values or [] if str(value or "").strip()]

    return {
        "official": str(names.get("official") or "").strip(),
        "main_abbreviation": str(names.get("main_abbreviation") or "").strip(),
        "short_name": str(names.get("short_name") or "").strip(),
        "abbreviations": clean(names.get("abbreviations")),
        "alternatives": clean(names.get("alternatives")),
    }


def university_map_label(uid: str, lang: str) -> str | None:
    """Marker text for the locale: the main abbreviation, else the short name.

    A language with nothing to show falls back to Russian for Kazakh and to English for Russian.
    """
    for key in _MAP_LABEL_FALLBACK_ORDER.get(lang, (SEARCH_LANG_ENG,)):
        names = _names_in_language(uid, key)
        label = names["main_abbreviation"] or names["short_name"]
        if label:
            return label
    return None


def university_search_aliases(u: dict[str, Any]) -> list[str]:
    """Every name a university goes by in any language: official names, abbreviations and alternatives.

    Search matches all of them whatever the interface language is, so a Cyrillic abbreviation
    finds a university from the English interface and the other way round.
    """
    uid = str((u or {}).get("id") or "").strip()
    if not uid:
        return []
    values: list[Any] = []
    for lang in _NAME_LANGS:
        names = _names_in_language(uid, lang)
        values.extend([names["official"], *names["abbreviations"], *names["alternatives"]])
    return uniq_non_empty(values)


def university_abbreviations(u: dict[str, Any]) -> list[str]:
    """Abbreviations only, in every language (what the search box may show as a badge)."""
    uid = str((u or {}).get("id") or "").strip()
    if not uid:
        return []
    return uniq_non_empty(
        [value for lang in _NAME_LANGS for value in _names_in_language(uid, lang)["abbreviations"]]
    )


def university_full_name(uid: str, lang: str, fallback: str) -> str:
    """The searchable official full name in a language, from the name variants file when the university has one."""
    return _names_in_language(uid, lang)["official"] or fallback


_NON_ALNUM_LOWER_RE = re.compile(r"[^a-z0-9]+")
_SMART_QUOTES_RE = re.compile(r"[\u2018\u2019`]")

_ADMISSION_TEXT_CACHE: dict[str, tuple[Any, dict[str, str]]] = {}
_TRACK_LABEL_CACHE: dict[str, tuple[Any, dict[str, str]]] = {}
_QUERY_ALIAS_CACHE: dict[str, tuple[Any, dict[str, str], dict[str, list[str]], list[tuple[str, str]]]] = {}


@lru_cache(maxsize=4096)
def _keyify_text(text: str) -> str:
    return _NON_ALNUM_LOWER_RE.sub("_", text).strip("_")


def _keyify(value: Any) -> str:
    return _keyify_text(_safe_lower(value))


def translations_raw() -> dict[str, Any]:
    mtime = file_mtime(UNIVERSITIES_TRANSLATIONS_PATH)
    if mtime is None:
        _UNI_TRANSLATIONS_CACHE["mtime"] = None
        _UNI_TRANSLATIONS_CACHE["data"] = {}
        return {}

    if mtime != _UNI_TRANSLATIONS_CACHE.get("mtime"):
        try:
            with open(UNIVERSITIES_TRANSLATIONS_PATH, encoding="utf-8") as f:
                data = json.load(f)
            if not isinstance(data, dict):
                data = {}
        except (OSError, json.JSONDecodeError, ValueError):
            data = {}
        _UNI_TRANSLATIONS_CACHE["mtime"] = mtime
        _UNI_TRANSLATIONS_CACHE["data"] = data

    cached = _UNI_TRANSLATIONS_CACHE.get("data")
    return cached if isinstance(cached, dict) else {}


def _translation_lang_pack(search_lang: Any) -> dict[str, Any]:
    lang = _normalize_search_lang(search_lang)
    data = translations_raw()
    langs = _as_dict(data.get("languages"))
    return _as_dict(langs.get(lang))


def _translation_group(search_lang: Any, group: str) -> dict[str, str]:
    pack = _translation_lang_pack(search_lang)
    groups = _as_dict(pack.get("groups"))
    return _as_dict(groups.get(group))


@lru_cache(maxsize=2048)
def _compiled_word_pattern(src: str) -> re.Pattern[str]:
    escaped = rf"(?<![A-Za-z]){re.escape(src)}(?![A-Za-z])"
    return re.compile(escaped, flags=re.IGNORECASE)


def _replace_insensitive(text: str, search: str, replacement: str) -> str:
    src = str(search or "")
    text_str = str(text or "")
    if not src or not text_str:
        return text_str
    if src.isascii() and text_str.isascii() and src.lower() not in text_str.lower():
        return text_str
    return _compiled_word_pattern(src).sub(lambda _: str(replacement or ""), text_str)


def translate_group_value(group: str, value: Any, search_lang: Any) -> str:
    raw = str(value or "").strip()
    if not raw:
        return raw
    if _normalize_search_lang(search_lang) == SEARCH_LANG_ENG:
        return raw
    group_map = _translation_group(search_lang, group)
    return str(group_map.get(_keyify(raw), raw))


def _translate_program_name(value: Any, search_lang: Any) -> str:
    raw = str(value or "").strip()
    if not raw:
        return raw
    if _normalize_search_lang(search_lang) == SEARCH_LANG_ENG:
        return raw
    pack = _translation_lang_pack(search_lang)
    table = _as_dict(pack.get("program_names"))
    if _keyify(raw) in table:
        return str(table[_keyify(raw)])
    if raw in table:
        return str(table[raw])
    return raw


def _translate_admission_text(value: Any, search_lang: Any) -> str:
    raw = str(value or "").strip()
    if not raw:
        return raw
    lang = _normalize_search_lang(search_lang)
    if lang == SEARCH_LANG_ENG:
        return raw
    pack = _translation_lang_pack(lang)
    cached_entry = _ADMISSION_TEXT_CACHE.get(lang)
    if cached_entry is None or cached_entry[0] is not pack:
        cached_entry = (pack, {})
        _ADMISSION_TEXT_CACHE[lang] = cached_entry
    memo = cached_entry[1]
    if raw in memo:
        return memo[raw]

    exact = _as_dict(pack.get("admission_exact"))
    if raw in exact:
        res = str(exact[raw])
        memo[raw] = res
        return res
    norm_quotes = _SMART_QUOTES_RE.sub("'", raw)
    if norm_quotes in exact:
        res = str(exact[norm_quotes])
        memo[raw] = res
        return res
    rules = _as_list(pack.get("admission_replace"))
    out = raw
    for rule in rules:
        if not isinstance(rule, (list, tuple)) or len(rule) < 2:
            continue
        out = _replace_insensitive(out, str(rule[0]), str(rule[1]))
    memo[raw] = out
    return out


def _translate_track_label(value: Any, search_lang: Any) -> str:
    raw = str(value or "").strip()
    if not raw:
        return raw
    lang = _normalize_search_lang(search_lang)
    if lang == SEARCH_LANG_ENG:
        return raw
    pack = _translation_lang_pack(lang)
    cached_entry = _TRACK_LABEL_CACHE.get(lang)
    if cached_entry is None or cached_entry[0] is not pack:
        cached_entry = (pack, {})
        _TRACK_LABEL_CACHE[lang] = cached_entry
    memo = cached_entry[1]
    if raw in memo:
        return memo[raw]

    table = _as_dict(pack.get("track_labels"))
    direct = table.get(_keyify(raw))
    if direct:
        res = str(direct)
        memo[raw] = res
        return res
    if raw in table:
        res = str(table[raw])
        memo[raw] = res
        return res
    out = _translate_admission_text(raw, lang)
    fallback_rules = _as_list(pack.get("track_label_fallback_replace"))
    for rule in fallback_rules:
        if not isinstance(rule, (list, tuple)) or len(rule) < 2:
            continue
        out = _replace_insensitive(out, str(rule[0]), str(rule[1]))
    memo[raw] = out
    return out


def translate_university_name(
    university_id: Any, fallback: Any, search_lang: Any
) -> str:
    fallback_text = str(fallback or "").strip()
    uid = str(university_id or "").strip()
    if not uid:
        return fallback_text
    pack = _translation_lang_pack(search_lang)
    names = _as_dict(pack.get("university_names"))
    translated = str(names.get(uid, "")).strip()
    return translated or fallback_text


def _translate_university_description(
    university: dict[str, Any], search_lang: Any
) -> str:
    u = university if isinstance(university, dict) else {}
    source = str(u.get("description") or "").strip()
    lang = _normalize_search_lang(search_lang)
    uid = str(u.get("id") or "").strip()
    pack = _translation_lang_pack(lang)

    if source:
        if lang == SEARCH_LANG_ENG:
            return source
        desc_map = _as_dict(pack.get("university_descriptions"))
        if uid:
            localized = str(desc_map.get(uid, "")).strip()
            if localized:
                return localized
        return source
    return ""


def _translate_maybe_list(value: Any, translator: Callable[[Any], str]) -> Any:
    if isinstance(value, list):
        return [translator(x) for x in value]
    if value is None:
        return value
    return translator(value)


def localize_university_payload(
    university: dict[str, Any], search_lang: Any
) -> dict[str, Any]:
    if not isinstance(university, dict):
        return {}
    lang = _normalize_search_lang(search_lang)
    u = copy.deepcopy(university)
    academics = u.get("academics")
    programs = academics.get("programs") if isinstance(academics, dict) else None
    if isinstance(programs, list):
        for program in programs:
            if isinstance(program, dict) and str(program.get("name") or "").strip():
                program["source_name"] = str(program["name"]).strip()
    if lang == SEARCH_LANG_ENG:
        u["description"] = _translate_university_description(u, lang)
        return u

    uid = str(u.get("id") or "").strip()
    u["name"] = translate_university_name(uid, u.get("name"), lang)
    u["description"] = _translate_university_description(u, lang)

    location = u.get("location")
    if isinstance(location, dict):
        location["country"] = translate_group_value(
            "country", location.get("country"), lang
        )
        location["city"] = translate_group_value("city", location.get("city"), lang)
        location["state"] = translate_group_value("state", location.get("state"), lang)

    tags = u.get("tags")
    if isinstance(tags, list):
        u["tags"] = [translate_group_value("tag", tag, lang) for tag in tags]

    student_life = u.get("student_life")
    if isinstance(student_life, dict):
        student_life["size"] = translate_group_value(
            "campus_size", student_size_band(u) or student_life.get("size"), lang
        )

    academics = u.get("academics")
    if isinstance(academics, dict):
        if isinstance(academics.get("majors"), list):
            academics["majors"] = [
                _translate_program_name(x, lang) for x in academics.get("majors", [])
            ]
        if isinstance(academics.get("study_levels"), list):
            academics["study_levels"] = [
                translate_group_value("study_level", x, lang)
                for x in academics.get("study_levels", [])
            ]
        if isinstance(academics.get("formats"), list):
            academics["formats"] = [
                translate_group_value("study_mode", x, lang)
                for x in academics.get("formats", [])
            ]
        programs = academics.get("programs")
        if isinstance(programs, list):
            for p in programs:
                if not isinstance(p, dict):
                    continue
                p["name"] = _translate_program_name(p.get("name"), lang)
                p["study_levels"] = _translate_maybe_list(
                    p.get("study_levels"),
                    lambda x: translate_group_value("study_level", x, lang),
                )
                p["study_mode"] = _translate_maybe_list(
                    p.get("study_mode"),
                    lambda x: translate_group_value("study_mode", x, lang),
                )
                p["language"] = _translate_maybe_list(
                    p.get("language"),
                    lambda x: translate_group_value("language", x, lang),
                )
                if isinstance(p.get("major_tags"), list):
                    p["major_tags"] = [
                        _translate_program_name(x, lang) for x in p.get("major_tags", [])
                    ]

    def localize_admission_payload(row: dict[str, Any]) -> None:
        if not isinstance(row, dict):
            return

        row["label"] = _translate_track_label(row.get("label") or row.get("name"), lang)
        row["track_badge"] = _translate_admission_text(row.get("track_badge"), lang)
        row["description"] = _translate_admission_text(row.get("description"), lang)
        row["funding_description"] = _translate_admission_text(row.get("funding_description"), lang)
        row["funding_program"] = _translate_admission_text(row.get("funding_program"), lang)
        row["funding_source"] = _translate_admission_text(row.get("funding_source"), lang)
        if isinstance(row.get("applicable_majors"), list):
            row["applicable_majors"] = [
                _translate_program_name(x, lang) for x in row.get("applicable_majors", [])
            ]
        if isinstance(row.get("study_mode"), (str, list)):
            row["study_mode"] = _translate_maybe_list(
                row.get("study_mode"),
                lambda x: translate_group_value("study_mode", x, lang),
            )
        if isinstance(row.get("extra_requirements"), list):
            row["extra_requirements"] = [
                _translate_admission_text(x, lang) for x in row.get("extra_requirements", [])
            ]

        lang_reqs = row.get("language_requirements")
        if isinstance(lang_reqs, list):
            for lang_row in lang_reqs:
                if not isinstance(lang_row, dict):
                    continue
                lang_row["code"] = translate_group_value("language", lang_row.get("code"), lang)

        scholarships = row.get("scholarships")
        if isinstance(scholarships, list):
            for scholarship in scholarships:
                if not isinstance(scholarship, dict):
                    continue
                scholarship["name"] = _translate_admission_text(
                    scholarship.get("name") or scholarship.get("label"), lang
                )

        funding_options = row.get("funding_options")
        if isinstance(funding_options, list):
            for option in funding_options:
                localize_admission_payload(option)

        requirement_profiles = row.get("requirement_profiles")
        if isinstance(requirement_profiles, list):
            for profile in requirement_profiles:
                localize_admission_payload(profile)

    categories = u.get("admission_categories")
    if isinstance(categories, list):
        for category in categories:
            localize_admission_payload(category)

    return u


_COUNTRY_LOCALIZED_BY_LANG: dict[str, dict[str, str]] = {
    SEARCH_LANG_RUS: {
        "usa": "США",
        "uk": "Великобритания",
        "switzerland": "Швейцария",
        "singapore": "Сингапур",
        "germany": "Германия",
        "canada": "Канада",
        "hong kong": "Гонконг",
        "japan": "Япония",
        "south korea": "Южная Корея",
        "netherlands": "Нидерланды",
        "china": "Китай",
        "kazakhstan": "Казахстан",
        "australia": "Австралия",
    },
}

_CITY_LOCALIZED_BY_LANG: dict[str, dict[str, str]] = {
    SEARCH_LANG_RUS: {
        "almaty": "Алматы",
        "astana": "Астана",
        "boston": "Бостон",
        "beijing": "Пекин",
        "cambridge": "Кембридж",
        "daejeon": "Тэджон",
        "delft": "Делфт",
        "kaskelen": "Каскелен",
        "kyoto": "Киото",
        "lausanne": "Лозанна",
        "london": "Лондон",
        "melbourne": "Мельбурн",
        "munich": "Мюнхен",
        "seoul": "Сеул",
        "sha tin": "Ша-Тин",
        "singapore": "Сингапур",
        "stanford": "Стэнфорд",
        "tokyo": "Токио",
        "toronto": "Торонто",
        "zurich": "Цюрих",
    },
}

_STATE_LOCALIZED_BY_LANG: dict[str, dict[str, str]] = {
    SEARCH_LANG_RUS: {
        "bavaria": "Бавария",
        "ca": "Калифорния",
        "ma": "Массачусетс",
        "massachusetts": "Массачусетс",
        "ontario": "Онтарио",
        "vaud": "Во",
        "victoria": "Виктория",
    },
}

_MAJOR_LOCALIZED_BY_LANG: dict[str, dict[str, str]] = {
    SEARCH_LANG_RUS: {
        "computer science": "компьютерные науки",
        "engineering": "инженерия",
        "business": "бизнес",
        "medicine": "медицина",
        "natural sciences": "естественные науки",
        "economics": "экономика",
        "physics": "физика",
        "mathematics": "математика",
        "law": "право",
        "social sciences": "социальные науки",
        "architecture": "архитектура",
        "psychology": "психология",
        "humanities": "гуманитарные науки",
        "design": "дизайн",
        "life sciences": "науки о жизни",
        "education": "образование",
        "agriculture": "сельское хозяйство",
        "dentistry": "стоматология",
        "artificial intelligence": "искусственный интеллект",
        "informatics": "информатика",
        "information security": "информационная безопасность",
        "information systems": "информационные системы",
        "petroleum engineering": "нефтегазовая инженерия",
        "oil and gas engineering": "нефтегазовая инженерия",
        "international relations": "международные отношения",
        "digital business": "цифровой бизнес",
        "management": "менеджмент",
        "international law": "международное право",
        "public health": "общественное здоровье",
        "pedagogy and psychology": "педагогика и психология",
    },
}

_MAJOR_QUERY_ALIASES_BY_LANG: dict[str, dict[str, str]] = {
    SEARCH_LANG_KAZ: {
        "компьютерлік ғылым": "computer science",
        "компьютерлік ғылымдар": "computer science",
    },
    SEARCH_LANG_RUS: {
        "компьютерные науки": "computer science",
        "информатика": "computer science",
        "компьютерная инженерия": "computer science",
        "искусственный интеллект": "computer science",
        "машинное обучение": "computer science",
        "кибербезопасность": "computer science",
        "робототехника": "computer science",
        "программная инженерия": "computer science",
        "наука о данных": "computer science",
        "информационные системы": "computer science",
        "инженерия": "engineering",
        "механическая инженерия": "engineering",
        "электротехника": "engineering",
        "аэрокосмическая инженерия": "engineering",
        "гражданское строительство": "engineering",
        "химическая инженерия": "engineering",
        "бизнес": "business",
        "менеджмент": "business",
        "финансы": "business",
        "маркетинг": "business",
        "медицина": "medicine",
        "биомедицина": "medicine",
        "медицинские науки": "medicine",
        "естественные науки": "natural sciences",
        "биология": "natural sciences",
        "химия": "natural sciences",
        "экономика": "economics",
        "физика": "physics",
        "математика": "mathematics",
        "право": "law",
        "социальные науки": "social sciences",
        "архитектура": "architecture",
        "психология": "psychology",
        "гуманитарные науки": "humanities",
        "дизайн": "design",
        "науки о жизни": "life sciences",
        "образование": "education",
        "сельское хозяйство": "agriculture",
    },
}

_TAG_LOCALIZED_BY_LANG: dict[str, dict[str, str]] = {
    SEARCH_LANG_RUS: {
        "academic_mobility": "академическая мобильность",
        "aerospace": "аэрокосмос",
        "agriculture": "сельское хозяйство",
        "ai": "ии",
        "architecture": "архитектура",
        "bilingual": "двуязычное обучение",
        "biomedical": "биомедицина",
        "business": "бизнес",
        "clinical_training": "клиническая подготовка",
        "collegiate": "коллегиальная система",
        "comprehensive": "классический университет",
        "comprehensive_university": "классический университет",
        "computer_science": "компьютерные науки",
        "computing": "компьютерные науки",
        "cybersecurity": "кибербезопасность",
        "data_science": "наука о данных",
        "design": "дизайн",
        "digital_technology": "цифровые технологии",
        "economics": "экономика",
        "education": "образование",
        "engineering": "инженерия",
        "english_medium": "обучение на английском",
        "health_sciences": "науки о здоровье",
        "humanities": "гуманитарные науки",
        "ict": "икт",
        "industry_partnerships": "партнерства с индустрией",
        "innovation": "инновации",
        "interdisciplinary": "междисциплинарность",
        "international_partnerships": "международные партнерства",
        "international_relations": "международные отношения",
        "law": "право",
        "liberal_arts": "свободные искусства",
        "life_sciences": "науки о жизни",
        "medicine": "медицина",
        "mobility": "мобильность",
        "national_university": "национальный университет",
        "natural_resources": "природные ресурсы",
        "natural_sciences": "естественные науки",
        "pedagogy": "педагогика",
        "policy": "политика",
        "private_university": "частный университет",
        "public_health": "общественное здравоохранение",
        "public_policy": "государственная политика",
        "public_university": "государственный университет",
        "research": "исследования",
        "robotics": "робототехника",
        "science_and_technology": "наука и технологии",
        "semiconductors": "полупроводники",
        "social_sciences": "социальные науки",
        "software_engineering": "программная инженерия",
        "startups": "стартапы",
        "stem": "stem",
        "student_life": "студенческая жизнь",
        "sustainability": "устойчивое развитие",
        "technology": "технологии",
        "urban": "городская среда",
    },
}


def localized_university_names(search_lang: str) -> dict[str, str]:
    lang = _normalize_search_lang(search_lang)
    if lang not in {SEARCH_LANG_RUS, SEARCH_LANG_KAZ}:
        return {}
    pack = _translation_lang_pack(lang)
    names = _as_dict(pack.get("university_names"))
    out: dict[str, str] = {}
    for uni_id, uni_name in names.items():
        key = str(uni_id or "").strip()
        value = str(uni_name or "").strip()
        if key and value:
            out[key] = value
    return out


def search_fields(
    u: dict[str, Any],
    major_exact: list[str],
    rus_names: dict[str, str] | None = None,
    kaz_names: dict[str, str] | None = None,
) -> dict[str, Any]:
    """The localized fields of one university's search index row.

    ``major_exact`` is the university's canonical subject tags. ``rus_names`` and ``kaz_names`` are the stored
    translated university names; pass them when indexing many universities to load them once.
    """
    if rus_names is None:
        rus_names = localized_university_names(SEARCH_LANG_RUS)
    if kaz_names is None:
        kaz_names = localized_university_names(SEARCH_LANG_KAZ)
    uni_id = str(u.get("id", "")).strip()
    location = _as_dict(u.get("location"))
    country_key, city_key, state_key = (_norm_space(location.get(key)) for key in ("country", "city", "state"))
    city_raw, country_raw = _safe_lower(location.get("city")), _safe_lower(location.get("country"))
    raw_tags = [str(x or "").strip() for x in (u.get("tags") or []) if str(x or "").strip()]
    tag_keys = [_norm_tag_key(x) for x in raw_tags if _norm_tag_key(x)]

    name_raw = _safe_lower(university_full_name(uni_id, SEARCH_LANG_ENG, str(u.get("name") or "")))
    tags_rus = uniq_non_empty([_TAG_LOCALIZED_BY_LANG[SEARCH_LANG_RUS].get(_norm_tag_key(x), "") for x in tag_keys if x])
    name_rus = _safe_lower(university_full_name(uni_id, SEARCH_LANG_RUS, rus_names.get(uni_id, "")))
    city_rus = _safe_lower(_CITY_LOCALIZED_BY_LANG[SEARCH_LANG_RUS].get(city_key, ""))
    country_rus = _safe_lower(_COUNTRY_LOCALIZED_BY_LANG[SEARCH_LANG_RUS].get(country_key, ""))
    name_kaz = _safe_lower(university_full_name(uni_id, SEARCH_LANG_KAZ, kaz_names.get(uni_id, "")))
    city_kaz = _safe_lower(translate_group_value("city", city_key, SEARCH_LANG_KAZ))
    country_kaz = _safe_lower(translate_group_value("country", country_key, SEARCH_LANG_KAZ))
    tags_kaz = uniq_non_empty([_safe_lower(translate_group_value("tag", value, SEARCH_LANG_KAZ)) for value in raw_tags if value])
    major_exact_rus = uniq_non_empty([_MAJOR_LOCALIZED_BY_LANG[SEARCH_LANG_RUS].get(_safe_lower(x), "") for x in major_exact if x])
    return {
        "name": name_raw,
        "name_rus": name_rus,
        "country_rus": country_rus,
        "city_rus": city_rus,
        "state_rus": _safe_lower(_STATE_LOCALIZED_BY_LANG[SEARCH_LANG_RUS].get(state_key, "")),
        "description_rus": _norm_space(
            f"{name_rus or name_raw} {city_rus or city_raw} {country_rus or country_raw} {' '.join(tags_rus)}"
        ),
        "name_kaz": name_kaz,
        "country_kaz": country_kaz,
        "city_kaz": city_kaz,
        "state_kaz": _safe_lower(translate_group_value("state", state_key, SEARCH_LANG_KAZ)),
        "description_kaz": _norm_space(
            f"{name_kaz or name_raw} {city_kaz or city_raw} {country_kaz or country_raw} {' '.join(tags_kaz)}"
        ),
        "search_aliases": [_safe_lower(x) for x in university_search_aliases(u) if x],
        "tags": [_safe_lower(x) for x in raw_tags if x],
        "tags_rus": [_safe_lower(x) for x in tags_rus if x],
        "tags_kaz": tags_kaz,
        "major_exact_rus": [_safe_lower(x) for x in major_exact_rus if x],
        "major_exact_kaz": uniq_non_empty(
            [_safe_lower(_translate_program_name(value, SEARCH_LANG_KAZ)) for value in major_exact if value]
        ),
    }


def search_meta_for_lang(meta_row: dict[str, Any], search_lang: str) -> dict[str, Any]:
    """The search index row for one language: Russian or Kazakh fields are merged into the English ones."""
    lang = _normalize_search_lang(search_lang)
    if lang not in {SEARCH_LANG_RUS, SEARCH_LANG_KAZ}:
        return meta_row

    out = dict(meta_row)

    def merged_text(*values: Any) -> str:
        vals = uniq_non_empty(
            [str(v or "").strip() for v in values if str(v or "").strip()]
        )
        return " ".join(vals).strip()

    suffix = "kaz" if lang == SEARCH_LANG_KAZ else "rus"
    out["name"] = merged_text(meta_row.get("name"), meta_row.get(f"name_{suffix}", ""))
    out["country"] = merged_text(
        meta_row.get("country"), meta_row.get(f"country_{suffix}", "")
    )
    out["city"] = merged_text(meta_row.get("city"), meta_row.get(f"city_{suffix}", ""))
    out["state"] = merged_text(meta_row.get("state"), meta_row.get(f"state_{suffix}", ""))
    out["description"] = merged_text(
        meta_row.get("description"), meta_row.get(f"description_{suffix}", "")
    )
    out["tags"] = uniq_non_empty(
        list(meta_row.get("tags", []) or [])
        + list(meta_row.get(f"tags_{suffix}", []) or [])
    )

    localized_major_exact = list(meta_row.get(f"major_exact_{suffix}", []) or [])
    out["major_exact"] = uniq_non_empty(
        list(meta_row.get("major_exact", []) or []) + localized_major_exact
    )
    out["majors"] = uniq_non_empty(
        list(meta_row.get("majors", []) or []) + localized_major_exact
    )
    out["program_names"] = uniq_non_empty(
        list(meta_row.get("program_names", []) or []) + localized_major_exact
    )
    return out


def _get_query_alias_index(
    lang: str,
) -> tuple[dict[str, str], dict[str, list[str]], list[tuple[str, str]]]:
    pack = _translation_lang_pack(lang)
    cached = _QUERY_ALIAS_CACHE.get(lang)
    if cached is not None and cached[0] is pack:
        return cached[1], cached[2], cached[3]

    alias_map: dict[str, str] = {}
    program_exact_map: dict[str, list[str]] = {}
    program_paren_prefixes: list[tuple[str, str]] = []

    for source in (
        _COUNTRY_LOCALIZED_BY_LANG.get(lang, {}),
        _CITY_LOCALIZED_BY_LANG.get(lang, {}),
        _STATE_LOCALIZED_BY_LANG.get(lang, {}),
        _MAJOR_LOCALIZED_BY_LANG.get(lang, {}),
        _TAG_LOCALIZED_BY_LANG.get(lang, {}),
    ):
        for canonical, localized in source.items():
            lk = _norm_space(localized)
            ck = _norm_space(canonical)
            if lk and ck:
                alias_map[lk] = ck

    if lang == SEARCH_LANG_KAZ:
        groups = _as_dict(pack.get("groups"))
        for group_name in (
            "country",
            "city",
            "state",
            "tag",
            "study_level",
            "study_mode",
            "language",
        ):
            group_map = groups.get(group_name)
            if not isinstance(group_map, dict):
                continue
            for key, localized in group_map.items():
                lk = _norm_space(localized)
                ck = _norm_space(str(key).replace("_", " "))
                if lk and ck:
                    alias_map[lk] = ck

    program_names = _as_dict(pack.get("program_names"))
    for key, localized in program_names.items():
        lk = _norm_space(localized)
        ck = _norm_space(str(key).replace("_", " "))
        if lk and ck:
            alias_map[lk] = ck
            program_exact_map.setdefault(lk, []).append(ck)
            program_paren_prefixes.append((lk + " (", ck))

    for localized, canonical in (
        _MAJOR_QUERY_ALIASES_BY_LANG.get(lang, {}) or {}
    ).items():
        lk = _norm_space(localized)
        ck = _norm_space(canonical)
        if lk and ck:
            alias_map[lk] = ck

    _QUERY_ALIAS_CACHE[lang] = (pack, alias_map, program_exact_map, program_paren_prefixes)
    return alias_map, program_exact_map, program_paren_prefixes


def search_query_candidates(
    query: Any, search_lang: str = SEARCH_LANG_ENG, match_name_words: bool = False
) -> list[str]:
    raw = str(query or "").strip()
    if not raw:
        return []
    candidates = uniq_non_empty([raw])

    lang = _normalize_search_lang(search_lang)
    flipped = search_service.flip_keyboard_layout(raw)
    if flipped and flipped.lower() != raw.lower():
        candidates.append(flipped)

    if lang == SEARCH_LANG_ENG:
        return uniq_non_empty(candidates)

    norm_query = _norm_space(raw)
    alias_map, program_exact_map, program_paren_prefixes = _get_query_alias_index(lang)
    if norm_query in program_exact_map:
        candidates.extend(program_exact_map[norm_query])
    elif norm_query.endswith(")"):
        for lk_paren, ck in program_paren_prefixes:
            if norm_query.startswith(lk_paren):
                candidates.append(ck + norm_query[len(lk_paren) - 2 :])

    full_alias = alias_map.get(norm_query)
    if full_alias:
        candidates.append(full_alias)
    elif match_name_words:
        # Program search only: one word of a translated program name finds that program.
        candidates.extend(word_alias_candidates(norm_query, alias_map))

    tokens = [part for part in norm_query.split(" ") if part]
    if tokens:
        mapped = [alias_map.get(tok, tok) for tok in tokens]
        candidate = " ".join(mapped).strip()
        if candidate:
            candidates.append(candidate)

    return uniq_non_empty(candidates)
