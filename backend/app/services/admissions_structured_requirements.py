"""Check reviewed non-assessed requirement and language guidance records against their facts and registries."""

from __future__ import annotations

import re
from collections.abc import Mapping
from typing import Any

from app.schemas.admissions_structured import RequirementRecord
from app.services import languages as languages_service
from app.services.admissions_structured import fact_content_sha256

REQUIREMENT_REVIEW_STATES = frozenset({"verified", "verified_with_limits", "carried_forward"})
REQUIREMENT_PUBLICATION_STATES = frozenset({"published", "published_with_limits", "partially_published"})

_NOT_REQUIRED_RE = re.compile(r"English[- ]proficiency (?:exams?|tests?)\b[^.;]*?\bnot required", re.I)
_CONDITIONAL_EXEMPT_RE = re.compile(r"\b(?:unless|except|waive[sd]?|exempt\w*|if you|applicants who)\b", re.I)
_NON_NATIVE_ENGLISH_RE = re.compile(r"\bnon-native English\b", re.I)


def _strings(value: object) -> list[str]:
    if isinstance(value, str):
        return [value]
    if isinstance(value, list):
        return [item for element in value for item in _strings(element)]
    if isinstance(value, Mapping):
        return [item for element in value.values() for item in _strings(element)]
    return []


def _status_problems(fact: Mapping[str, Any]) -> list[str]:
    status = fact.get("normalized_status") or {}
    problems: list[str] = []
    if status.get("review") not in REQUIREMENT_REVIEW_STATES:
        problems.append(f"fact {fact.get('id')} review status {status.get('review')!r} cannot carry a requirement record")
    if status.get("publication") not in REQUIREMENT_PUBLICATION_STATES:
        problems.append(
            f"fact {fact.get('id')} publication status {status.get('publication')!r} cannot carry a requirement record"
        )
    return problems


def _check_exam_range(
    exam_cfg: Mapping[str, Any],
    score: int | float,
    *,
    field: str,
    exam_id: str,
    problems: list[str],
) -> None:
    low = exam_cfg.get("min")
    high = exam_cfg.get("max")
    if isinstance(low, (int, float)) and score < low:
        problems.append(f"{exam_id} {field} {score} is below registry min {low}")
    if isinstance(high, (int, float)) and score > high:
        problems.append(f"{exam_id} {field} {score} exceeds registry max {high}")


def requirement_record_problems(record: RequirementRecord, fact: Mapping[str, Any]) -> list[str]:
    """Every way a requirement guidance record disagrees with its fact or the language registry."""
    problems: list[str] = []
    if fact_content_sha256(fact) != record.fact_sha256:
        problems.append("fact content changed since review (hash mismatch)")
    problems += _status_problems(fact)

    value = fact.get("value")
    langs_idx = languages_service.get_languages_index()
    en_exams = {row["id"]: row for row in langs_idx["exams_by_lang"].get("en", ()) if isinstance(row, Mapping)}

    if record.category == "language_recommendation":
        if not isinstance(value, Mapping):
            return [*problems, "language_recommendation fact value must be an object"]
        if value.get("presence") != record.presence:
            problems.append(f"presence {record.presence!r} does not match fact {value.get('presence')!r}")
        if record.non_native_english_only:
            conditions = fact.get("conditions")
            has_condition = isinstance(conditions, list) and any(
                isinstance(item, Mapping) and _NON_NATIVE_ENGLISH_RE.search(str(item.get("when") or ""))
                for item in conditions
            )
            if not has_condition:
                problems.append("non_native_english_only is not supported by the fact's conditions")
        published = value.get("minima_and_recommendations")
        if not isinstance(published, list):
            return [*problems, "fact does not publish minima_and_recommendations"]
        published_tuples = {
            (
                entry.get("exam"),
                entry.get("scale"),
                entry.get("test_date_before"),
                entry.get("test_date_from"),
                entry.get("minimum"),
                entry.get("recommended"),
            )
            for entry in published
            if isinstance(entry, Mapping)
        }
        for exam in record.exams:
            cfg = en_exams.get(exam.exam_id)
            if cfg is None:
                problems.append(f"unknown English exam_id {exam.exam_id!r}")
            else:
                _check_exam_range(cfg, exam.minimum, field="minimum", exam_id=exam.exam_id, problems=problems)
                if exam.recommended is not None:
                    _check_exam_range(cfg, exam.recommended, field="recommended", exam_id=exam.exam_id, problems=problems)
            key = (
                exam.label,
                exam.scale,
                exam.test_date_before,
                exam.test_date_from,
                exam.minimum,
                exam.recommended,
            )
            if key not in published_tuples:
                problems.append(f"recommended exam {exam.label!r} ({exam.exam_id}) does not match fact values")
        return problems

    if record.category == "ielts_levels":
        if not isinstance(value, Mapping) or fact.get("topic") != "language_tests" or "ielts" not in record.fact_id.lower():
            return [*problems, "ielts_levels must reference an IELTS language_tests fact"]
        ielts_cfg = en_exams.get("IELTS")
        if ielts_cfg is None:
            return [*problems, "IELTS is missing from languages registry"]
        for level_name in ("standard", "higher"):
            band = getattr(record, level_name)
            source_band = value.get(level_name)
            if not isinstance(source_band, Mapping):
                problems.append(f"fact does not publish {level_name} IELTS band")
                continue
            if band.overall != source_band.get("overall"):
                problems.append(f"{level_name} overall {band.overall} does not match fact {source_band.get('overall')!r}")
            if band.section != source_band.get("each_element"):
                problems.append(
                    f"{level_name} section {band.section} does not match fact {source_band.get('each_element')!r}"
                )
            _check_exam_range(ielts_cfg, band.overall, field=f"{level_name}.overall", exam_id="IELTS", problems=problems)
            if band.section is not None:
                _check_exam_range(ielts_cfg, band.section, field=f"{level_name}.section", exam_id="IELTS", problems=problems)
        return problems

    if record.category == "course_english_level":
        if not isinstance(value, Mapping) or not isinstance(value.get("course_english_language_requirement_level"), str):
            return [*problems, "fact does not publish course_english_language_requirement_level"]
        text = value["course_english_language_requirement_level"]
        assert record.level is not None
        if not re.search(rf"\b{re.escape(record.level)}\b", text, re.I):
            problems.append(f"course English level {record.level!r} is not stated in {text!r}")
        return problems

    if record.category == "english_not_required":
        unconditional = any(
            _NOT_REQUIRED_RE.search(sentence) and not _CONDITIONAL_EXEMPT_RE.search(sentence)
            for leaf in _strings(value)
            for sentence in re.split(r"(?<=\.)\s+", leaf)
        )
        if not unconditional:
            problems.append("fact does not unconditionally state that English proficiency exams are not required")
        return problems

    if record.category == "exam_presence":
        if not isinstance(value, Mapping):
            return [*problems, "exam_presence fact value must be an object"]
        if value.get("presence") != record.presence:
            problems.append(f"presence {record.presence!r} does not match fact {value.get('presence')!r}")
        if value.get("alternatives") != record.alternatives:
            problems.append(f"alternatives {record.alternatives!r} do not match fact {value.get('alternatives')!r}")
        if record.no_numeric_cutoff and not ("cutoff" in value and value["cutoff"] is None):
            problems.append("no_numeric_cutoff requires fact value.cutoff to be null")
        return problems

    return problems
