"""Where a university's admissions facts come from: the reviewed catalog or the legacy record.

A reviewed university is one in the accepted admissions catalog; every other university is described by its
legacy record in ``universities.json``. Search, UniFit and cost display ask the source instead of checking
catalog membership themselves, so both kinds answer the same questions through one interface:

- ``reviewed``: whether the catalog describes it. Funding and format facts of a reviewed university live in the
  catalog, so a missing legacy value means unknown, never "no".
- ``revision``: a cache key that changes when the facts behind the answers change.
- ``costs(...)``: published reference costs in the catalog cost shape.
- ``study_options(major, study_level)``: the catalog study options matching a subject and level; legacy records
  have none.
- ``matches_major(major, study_level)``: whether the university offers the subject. Search filters and UniFit
  use this one rule, so a university the major filter shows is never reported as missing the major, and back.
"""

from dataclasses import dataclass
from functools import cached_property
from typing import Any

from app.services import admissions_catalog, university_costs
from app.services.finance_modes import normalize_study_mode
from app.services.university_costs import _get_list
from app.services.university_tracks import (
    _canonical_major,
    _iter_programs,
    _major_tags_from_text,
    _normalize_major_text,
)

LEGACY_REVISION = "legacy"


@dataclass(frozen=True)
class LegacySubjects:
    """The subjects a legacy record names: canonical subject tags plus the raw major and program names."""

    tags: frozenset[str]
    majors: tuple[str, ...]
    program_names: tuple[str, ...]


def subject_tags(texts: list[Any]) -> list[str]:
    """Canonical subject tags named by any of the texts, first occurrence order, without duplicates."""
    seen: dict[str, None] = {}
    for text in texts:
        for tag in _major_tags_from_text(text):
            seen.setdefault(tag, None)
    return list(seen)


def legacy_subjects(university: dict[str, Any]) -> LegacySubjects:
    """The subjects of a legacy record: its majors, program names and their explicit subject tags."""
    programs = _iter_programs(university)
    majors = [str(value) for value in _get_list(university, ["academics", "majors"]) if value]
    program_names = [str(program.get("name")) for program in programs if program.get("name")]
    tags: list[Any] = list(_get_list(university, ["academics", "major_tags"]))
    for program in programs:
        program_tags = program.get("major_tags")
        if isinstance(program_tags, list):
            tags.extend(program_tags)
        elif program_tags is not None:
            tags.append(program_tags)
    return LegacySubjects(
        tags=frozenset(subject_tags(majors + program_names + tags)),
        majors=tuple(majors),
        program_names=tuple(program_names),
    )


def _legacy_major_match(subjects: LegacySubjects, major: str) -> bool:
    # A recognised subject must match a tag. Free text must equal a listed major or program name: a word such as
    # "Science" alone does not name "Computer Science".
    canonical = _canonical_major(major)
    if canonical:
        return canonical in subjects.tags
    wanted = _normalize_major_text(major)
    return bool(wanted) and any(_normalize_major_text(name) == wanted for name in subjects.majors + subjects.program_names)


@dataclass(frozen=True)
class ReviewedSource:
    """A university described by the accepted admissions catalog."""

    institution_id: str
    reviewed: bool = True

    @property
    def revision(self) -> str:
        return admissions_catalog.get_revision()

    @property
    def summary(self) -> dict[str, Any]:
        """The catalog index entry: study options with titles, levels and awards."""
        return admissions_catalog.get_institution_summary(self.institution_id) or {"study_options": []}

    def costs(
        self,
        study_level: str | None = None,
        study_mode: str = "any",
        profile: dict[str, Any] | None = None,
        *,
        major: str | None = None,
        fee_status_context: str | None = None,
        intended_entry_cycle: str | None = None,
    ) -> dict[str, Any]:
        return admissions_catalog.catalog_costs(
            self.institution_id,
            study_level,
            study_mode,
            profile,
            major=major,
            fee_status_context=fee_status_context,
            intended_entry_cycle=intended_entry_cycle,
        )

    def study_options(self, major: str | None = None, study_level: str | None = None) -> list[dict[str, Any]]:
        return admissions_catalog.matching_study_options(self.institution_id, major, study_level)

    def matches_major(self, major: str | None, study_level: str | None = None) -> bool:
        return not major or bool(self.study_options(major, study_level))


@dataclass(frozen=True)
class LegacySource:
    """A university described only by its legacy record."""

    university: dict[str, Any]
    indexed_subjects: LegacySubjects | None = None
    reviewed: bool = False
    revision: str = LEGACY_REVISION

    @cached_property
    def subjects(self) -> LegacySubjects:
        return self.indexed_subjects or legacy_subjects(self.university)

    def costs(
        self,
        study_level: str | None = None,
        study_mode: str = "any",
        profile: dict[str, Any] | None = None,
        *,
        major: str | None = None,
        fee_status_context: str | None = None,
        intended_entry_cycle: str | None = None,
    ) -> dict[str, Any]:
        # Legacy records publish one price per study mode; level, major, fee status and cycle select nothing.
        del study_level, major, fee_status_context, intended_entry_cycle
        return university_costs.legacy_costs(self.university, study_mode, profile)

    def study_options(self, major: str | None = None, study_level: str | None = None) -> list[dict[str, Any]]:
        del major, study_level
        return []

    def matches_major(self, major: str | None, study_level: str | None = None) -> bool:
        # Legacy records do not tie subjects to levels, so the level selects nothing here.
        del study_level
        return not major or _legacy_major_match(self.subjects, major)


AdmissionsSource = ReviewedSource | LegacySource


def for_university(university: dict[str, Any], subjects: LegacySubjects | None = None) -> AdmissionsSource:
    """The source of one university's admissions facts.

    ``subjects`` lets a caller that already indexed a legacy record (the search index) skip recomputing them.
    """
    institution_id = str(university.get("id") or "").strip()
    if institution_id and institution_id in admissions_catalog.institution_ids():
        return ReviewedSource(institution_id)
    return LegacySource(university, subjects)


def catalog_costs(u: dict[str, Any], format_preference: object = "any") -> dict[str, Any]:
    """The costs a list request attached to the card, else the source's published costs for the study mode."""
    if isinstance(u.get("catalog_costs"), dict):
        return u["catalog_costs"]
    return for_university(u).costs(study_mode=normalize_study_mode(format_preference))


def catalog_cost_range_usd(
    u: dict[str, Any],
    basis: str = "annual_total",
    format_preference: object = "any",
    *,
    published_only: bool = False,
) -> tuple[float, float] | None:
    quote = catalog_costs(u, format_preference).get(basis)
    return university_costs.catalog_quote_range_usd(quote, published_only=published_only)
