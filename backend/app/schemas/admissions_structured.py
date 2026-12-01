"""Strict reviewed price, date, minimum, and requirement records of the admissions catalog (`admissions-structured-1.3`).

A record never restates a fact's scope, cycle, status, or sources. It names one reviewed fact by ID and content
hash and adds only the typed values the index and the pages need; consistency with that fact is checked by
`app.services.admissions_structured` (prices), `app.services.admissions_structured_dates` (dates),
`app.services.admissions_structured_minimums` (minimums), and `app.services.admissions_structured_requirements` (requirements).
"""

from __future__ import annotations

from datetime import date
from typing import Annotated, Final, Literal

from pydantic import BaseModel, ConfigDict, Field, StrictBool, StrictFloat, StrictInt, model_validator

STRUCTURED_SCHEMA_VERSION: Final = "admissions-structured-1.3"

_ID_PATTERN = r"^[a-z0-9][a-z0-9:._-]*$"
_SHA256_PATTERN = r"^[0-9a-f]{64}$"

RecordId = Annotated[str, Field(min_length=1, max_length=200, pattern=_ID_PATTERN)]
Sha256 = Annotated[str, Field(pattern=_SHA256_PATTERN)]
Label = Annotated[str, Field(min_length=1, max_length=300)]
LongLabel = Annotated[str, Field(min_length=1, max_length=1000)]
# A published integer stays an integer; a fractional amount is a float. Neither may be negative or non-finite.
Amount = Annotated[StrictInt, Field(ge=0)] | Annotated[StrictFloat, Field(ge=0, allow_inf_nan=False)]
GpaScale = Annotated[StrictInt, Field(ge=1, le=5)] | Annotated[StrictFloat, Field(ge=1.0, le=5.0, allow_inf_nan=False)]
StudyLevel = Literal["preparation", "undergraduate", "masters", "doctoral", "professional", "residency", "non_degree"]
ApplicantRoute = Literal["first_year", "transfer", "graduate"]

PriceBasis = Literal["tuition", "annual_total", "living"]
BillingPeriod = Literal["academic_year", "whole_program", "per_credit", "term", "month"]
Exclusion = Literal["insurance", "travel", "one_time_fees", "living", "application_and_guarantee_fees"]
StudyMode = Literal["on-campus", "online"]


class _Strict(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True, strict=True)


class FactReference(_Strict):
    """Another reviewed fact that supports a record's derivation, such as the number of terms in a year."""

    fact_id: Label
    fact_sha256: Sha256


class FeeCategory(_Strict):
    """The fee category exactly as the source labels it; `code` is set only for Home/Overseas panels."""

    code: Literal["home", "overseas"] | None
    label: Label

    @model_validator(mode="after")
    def _code_matches_label(self) -> FeeCategory:
        if self.code is not None and not self.label.lower().startswith(self.code):
            raise ValueError(f"fee category code {self.code!r} does not match label {self.label!r}")
        return self


class PriceRecord(_Strict):
    id: RecordId
    kind: Literal["price"]
    fact_id: Label
    fact_sha256: Sha256
    basis: PriceBasis
    amount: Amount
    amount_max: Amount | None = None
    # A published price of zero must say so; an unknown price never becomes zero.
    published_zero: StrictBool = False
    currency: Annotated[str, Field(pattern=r"^[A-Z]{3}$")]
    billing_period: BillingPeriod
    terms_per_year: Annotated[StrictInt, Field(ge=2, le=6)] | None = None
    terms_evidence: FactReference | None = None
    period_label: Label | None = None
    source_year: Label | None = None
    fee_category: FeeCategory | None = None
    exclusions: list[Exclusion] = Field(default_factory=list)
    study_modes: list[StudyMode] = Field(default_factory=list)
    campus: Label | None = None
    study_years: list[Annotated[StrictInt, Field(ge=1, le=10)]] = Field(default_factory=list)
    reference_only: StrictBool = False
    # Absent means the fact's own scope; an explicit list (even an empty one) replaces it.
    option_ids: list[Label] | None = None

    @model_validator(mode="after")
    def _consistent_shape(self) -> PriceRecord:
        errors = []
        if (self.amount == 0) != self.published_zero:
            errors.append("an amount of zero needs published_zero: true, and only a zero amount may carry it")
        if self.amount_max is not None and (self.basis != "living" or self.amount_max < self.amount):
            errors.append("amount_max is only a living-cost upper bound and cannot be below amount")
        if (self.billing_period == "term") != (self.terms_per_year is not None) or (self.terms_per_year is None) != (self.terms_evidence is None):
            errors.append("a term price needs terms_per_year with terms_evidence, and only a term price has them")
        if self.basis == "living":
            if self.billing_period not in ("academic_year", "month"):
                errors.append("a living estimate is published per academic year or per month")
            if self.fee_category or self.reference_only or self.study_modes or self.study_years or self.campus or self.option_ids is not None:
                errors.append("a living estimate takes its scope from the fact only")
            if self.source_year is not None:
                errors.append("a living estimate keeps its label in period_label")
        else:
            if self.billing_period == "month":
                errors.append("only a living estimate is published per month")
            if not self.period_label:
                errors.append("a price needs its period label")
        if len(set(self.exclusions)) != len(self.exclusions) or len(set(self.study_modes)) != len(self.study_modes):
            errors.append("exclusions and study modes must not repeat")
        if errors:
            raise ValueError("; ".join(errors))
        return self


IsoDate = Annotated[str, Field(pattern=r"^20\d{2}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])$")]
MonthDay = Annotated[str, Field(pattern=r"^(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])$")]
ClockTime = Annotated[str, Field(pattern=r"^(?:[01]\d|2[0-3]):[0-5]\d$")]
TimeZoneId = Annotated[str, Field(pattern=r"^(?:[A-Z][A-Za-z_]+(?:/[A-Za-z_+-]+){1,2}|Etc/GMT(?:[+-]\d{1,2})?)$")]
DateEvent = Literal["application", "decision", "funding", "funding_consideration", "test", "test_submission", "booking",
                    "booking_open", "opens", "reply", "start"]
# The published layout a date belongs to on the dates and costs tabs; a date with no group appears only in the calendar.
DateGroup = Literal["rounds", "tests", "entries", "programs", "ucas", "events", "dated_reference", "scholarship", "aid_priority",
                    "award", "period"]


class DateRecord(_Strict):
    """One published date of a reviewed fact: an exact day, a yearless day, or wording kept as published."""

    id: RecordId
    kind: Literal["date"]
    fact_id: Label
    fact_sha256: Sha256
    event: DateEvent
    # The round, window or entry name as published; the page falls back to the selected program or route title.
    name: Label | None = None
    date: IsoDate | None = None
    # A day the source publishes without a year; `annual` only when the fact says the date recurs every year.
    month_day: MonthDay | None = None
    annual: StrictBool = False
    # Wording shown as published: an approximate date, a period, or an exact date the source writes in its own form.
    text: Label | None = None
    time: ClockTime | None = None
    # Published time wording that is not a clock time ("before midnight"); it is shown, never converted.
    time_text: Label | None = None
    timezone: TimeZoneId | None = None
    timezone_label: Label | None = None
    # The time comes from another reviewed fact and is shown only while that fact applies.
    time_source: FactReference | None = None
    # A date of an earlier admissions cycle, kept as a dated reference and never counted down to.
    past_cycle: StrictBool = False
    cycle: Label | None = None
    applicant_categories: list[Label] | None = None
    application_category: Literal["financial_support"] | None = None
    # One of alternative admissions tests; a date for a test the applicant does not take is left out of the countdown.
    exam_id: Label | None = None
    tests: list[Label] = Field(default_factory=list)
    rolling: StrictBool = False
    international_dates_pending: StrictBool = False
    group: DateGroup | None = None
    # False keeps an exact date off the calendar and countdown where the page has never shown it there.
    calendar: StrictBool = True
    # Absent means the fact's own scope; an explicit list narrows it to those options.
    option_ids: list[Label] | None = None
    exclude_option_ids: list[Label] = Field(default_factory=list)
    # The official page a dated entry of the fact names for itself; otherwise the page cites the fact's sources.
    source_url: Annotated[str, Field(pattern=r"^https://\S+$", max_length=500)] | None = None

    @model_validator(mode="after")
    def _consistent_shape(self) -> DateRecord:
        errors = []
        if (self.date is not None) + (self.month_day is not None) > 1 or (self.date is None and self.month_day is None and self.text is None):
            errors.append("a date is an exact date, a yearless day, or published wording")
        if self.annual and self.month_day is None:
            errors.append("only a yearless day can recur annually")
        if (self.time is not None or self.time_source is not None) and self.date is None:
            errors.append("a time belongs to an exact date")
        if self.time is not None and self.time_text is not None:
            errors.append("a time is either a clock time or published wording")
        if self.time_source is not None and self.time is None:
            errors.append("a time source needs the time it supports")
        if (self.timezone is None) != (self.timezone_label is None) or (self.timezone is not None and self.time is None and self.time_text is None):
            errors.append("a time zone needs its published label and a time")
        if self.past_cycle and self.date is None:
            errors.append("a past-cycle reference is an exact date")
        if not self.calendar and self.date is None:
            errors.append("only an exact date can be kept off the calendar")
        if (self.rolling or self.international_dates_pending) and self.group != "period":
            errors.append("rolling and pending notes belong to a published application period")
        if self.exam_id is not None and self.event not in ("test", "test_submission", "booking", "booking_open"):
            errors.append("an exam ID belongs to a test or booking date")
        if self.option_ids is not None and self.exclude_option_ids:
            errors.append("a date either lists or excludes options")
        for name, values in (("tests", self.tests), ("exclude_option_ids", self.exclude_option_ids), ("option_ids", self.option_ids or []),
                             ("applicant_categories", self.applicant_categories or [])):
            if len(set(values)) != len(values):
                errors.append(f"{name} must not repeat")
        if self.applicant_categories is not None and not self.applicant_categories:
            errors.append("applicant categories, when given, are not empty")
        if errors:
            raise ValueError("; ".join(errors))
        return self


BoundIsoDate = Annotated[str, Field(pattern=r"^(?:19|20)\d{2}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])$")]
DateWindow = Annotated[list[BoundIsoDate], Field(min_length=2, max_length=2)]


def _validate_date_window(window: list[str], field_name: str) -> None:
    try:
        start = date.fromisoformat(window[0])
        end = date.fromisoformat(window[1])
    except ValueError as error:
        raise ValueError(f"{field_name} contains an invalid calendar date") from error
    if start > end:
        raise ValueError(f"{field_name} start date cannot follow end date")


class MinimumScope(_Strict):
    """Selection selectors that govern when a minimum record applies."""

    option_ids: list[Label] = Field(default_factory=list)
    route_ids: list[Label] = Field(default_factory=list)
    levels: list[StudyLevel] = Field(default_factory=list)
    applicant_routes: list[ApplicantRoute] = Field(default_factory=list)
    cycles: list[Label] = Field(default_factory=list)

    @model_validator(mode="after")
    def _unique_items(self) -> MinimumScope:
        for name in ("option_ids", "route_ids", "levels", "applicant_routes", "cycles"):
            values = getattr(self, name)
            if len(set(values)) != len(values):
                raise ValueError(f"{name} must not repeat")
        return self


class CheckScope(_Strict):
    """Optional narrowing inside one minimum record check."""

    option_ids: list[Label] = Field(default_factory=list)
    route_ids: list[Label] = Field(default_factory=list)
    levels: list[StudyLevel] = Field(default_factory=list)

    @model_validator(mode="after")
    def _unique_items(self) -> CheckScope:
        for name in ("option_ids", "route_ids", "levels"):
            values = getattr(self, name)
            if len(set(values)) != len(values):
                raise ValueError(f"{name} must not repeat")
        return self


class ComponentCountRule(_Strict):
    count: Annotated[StrictInt, Field(ge=1)]
    minimum: Amount
    exam_ids: list[Label] = Field(default_factory=list)

    @model_validator(mode="after")
    def _unique_exam_ids(self) -> ComponentCountRule:
        if len(set(self.exam_ids)) != len(self.exam_ids):
            raise ValueError("component exam_ids must not repeat")
        return self


class ExamPresenceAlternative(_Strict):
    exam_id: Label
    windows: list[DateWindow] = Field(default_factory=list)
    modules: list[Label] = Field(default_factory=list)
    max_age_years: Annotated[StrictInt, Field(ge=1, le=20)] | None = None

    @model_validator(mode="after")
    def _consistent_shape(self) -> ExamPresenceAlternative:
        for window in self.windows:
            _validate_date_window(window, "windows")
        if len(set(self.modules)) != len(self.modules):
            raise ValueError("modules must not repeat")
        return self


class CredentialAlternative(_Strict):
    credential_id: Label
    university_id: Label
    minimum: Amount
    max_age_years: Annotated[StrictInt, Field(ge=1, le=20)] | None = None


class AcademicGpaAlternative(_Strict):
    profile_field: Literal["gpa"]
    minimum: Amount
    scale: GpaScale

    @model_validator(mode="after")
    def _within_scale(self) -> AcademicGpaAlternative:
        if self.minimum > self.scale:
            raise ValueError("GPA minimum cannot exceed its scale")
        return self


class _ScoredExamAlternative(_Strict):
    exam_id: Label
    minimum: Amount | None = None
    component_minimums: dict[Label, Amount] = Field(default_factory=dict)
    components_at_least: ComponentCountRule | None = None
    additional_component_counts: list[ComponentCountRule] = Field(default_factory=list)
    windows: list[DateWindow] = Field(default_factory=list)
    date_boundary: DateWindow | None = None
    max_age_years: Annotated[StrictInt, Field(ge=1, le=20)] | None = None
    requires_review: StrictBool = False

    def _has_minimum(self) -> bool:
        return (
            self.minimum is not None
            or bool(self.component_minimums)
            or self.components_at_least is not None
            or bool(self.additional_component_counts)
        )

    def _validate_windows(self) -> None:
        for window in self.windows:
            _validate_date_window(window, "windows")
        if self.date_boundary is not None:
            _validate_date_window(self.date_boundary, "date_boundary")


class AcademicExamAlternative(_ScoredExamAlternative):
    @model_validator(mode="after")
    def _consistent_shape(self) -> AcademicExamAlternative:
        if not self._has_minimum():
            raise ValueError("academic exam alternative requires at least one numeric minimum")
        self._validate_windows()
        return self


class LanguageExamAlternative(_ScoredExamAlternative):
    @model_validator(mode="after")
    def _consistent_shape(self) -> LanguageExamAlternative:
        if not self.requires_review and not self._has_minimum():
            raise ValueError("language exam alternative requires a minimum unless requires_review is true")
        self._validate_windows()
        return self


class ExamAlternativesCheck(_Strict):
    id: RecordId
    kind: Literal["exam_alternatives"]
    scope: CheckScope | None = None
    no_numeric_cutoff: StrictBool = False
    alternatives: list[CredentialAlternative | ExamPresenceAlternative] = Field(min_length=1)


class AcademicRequirementCheck(_Strict):
    id: RecordId
    kind: Literal["academic_requirement"]
    scope: CheckScope | None = None
    alternatives: list[AcademicGpaAlternative | AcademicExamAlternative] = Field(min_length=1)


class LanguageRequirementCheck(_Strict):
    id: RecordId
    kind: Literal["language_requirement"]
    scope: CheckScope | None = None
    language: Label = "en"
    primary_english_exemption: StrictBool = False
    possible_exemption_evidence_kinds: list[Literal["education", "primary_language"]] = Field(default_factory=list)
    max_age_years: Annotated[StrictInt, Field(ge=1, le=20)] | None = None
    alternatives: list[LanguageExamAlternative] = Field(min_length=1)

    @model_validator(mode="after")
    def _unique_exemption_kinds(self) -> LanguageRequirementCheck:
        if len(set(self.possible_exemption_evidence_kinds)) != len(self.possible_exemption_evidence_kinds):
            raise ValueError("possible_exemption_evidence_kinds must not repeat")
        return self


class ManualMinimumCheck(_Strict):
    id: RecordId
    kind: Literal["manual_minimum"]
    scope: CheckScope | None = None
    minimum: Amount | None = None
    scale: GpaScale | None = None

    @model_validator(mode="after")
    def _consistent_scale(self) -> ManualMinimumCheck:
        if self.scale is not None:
            if self.minimum is None:
                raise ValueError("manual minimum with a GPA scale requires a minimum value")
            if self.minimum > self.scale:
                raise ValueError("manual minimum cannot exceed its GPA scale")
        return self


class ScopedGpaCheck(_Strict):
    id: RecordId
    kind: Literal["scoped_gpa"]
    scope: CheckScope | None = None
    university_id: Label
    program_id: Label | None = None
    metric: Literal["overall", "technical", "major"]
    scale: GpaScale
    minimum: Amount

    @model_validator(mode="after")
    def _within_scale(self) -> ScopedGpaCheck:
        if self.minimum > self.scale:
            raise ValueError("scoped GPA minimum cannot exceed its scale")
        return self


class EnrollmentCheck(_Strict):
    id: RecordId
    kind: Literal["enrollment"]
    scope: CheckScope | None = None
    university_id: Label
    program_id: Label | None = None
    status: Literal["enrolled", "on_leave", "completed", "not_enrolled", "unknown"]


class EnrollmentUnitsCheck(_Strict):
    id: RecordId
    kind: Literal["enrollment_units"]
    scope: CheckScope | None = None
    university_id: Label
    program_id: Label | None = None
    minimum: Amount
    alternative: LongLabel | None = None
    units_field: Literal["units", "major_units"] | None = None
    subjects_field: Literal["completed_major_subjects"] | None = None
    subjects_minimum: Annotated[StrictInt, Field(ge=1)] | None = None


class CredentialCheck(_Strict):
    id: RecordId
    kind: Literal["credential"]
    scope: CheckScope | None = None
    university_id: Label
    credential_id: Label
    status: Literal["completed", "in_progress", "not_completed", "unknown"]


class CoveredMinimaCheck(_Strict):
    id: RecordId
    kind: Literal["covered_minima"]
    scope: CheckScope | None = None
    covered_by_fact_id: Label
    covered_check_ids: list[RecordId] = Field(min_length=1)

    @model_validator(mode="after")
    def _unique_covered_ids(self) -> CoveredMinimaCheck:
        if len(set(self.covered_check_ids)) != len(self.covered_check_ids):
            raise ValueError("covered_check_ids must not repeat")
        return self


class UnassessedMinimumCheck(_Strict):
    id: RecordId
    kind: Literal["unassessed_minimum"]
    scope: CheckScope | None = None


MinimumCheck = Annotated[
    ExamAlternativesCheck
    | AcademicRequirementCheck
    | LanguageRequirementCheck
    | ManualMinimumCheck
    | ScopedGpaCheck
    | EnrollmentCheck
    | EnrollmentUnitsCheck
    | CredentialCheck
    | CoveredMinimaCheck
    | UnassessedMinimumCheck,
    Field(discriminator="kind"),
]


class MinimumRecord(_Strict):
    """Reviewed published minimum or requirement check bound to one fact."""

    id: RecordId
    kind: Literal["minimum"]
    fact_id: Label
    fact_sha256: Sha256
    scope: MinimumScope = Field(default_factory=MinimumScope)
    checks: list[MinimumCheck] = Field(min_length=1)
    remaining_conditions: list[LongLabel] = Field(default_factory=list)

    @model_validator(mode="after")
    def _consistent_checks(self) -> MinimumRecord:
        check_ids: set[str] = set()
        for check in self.checks:
            if check.id in check_ids:
                raise ValueError(f"duplicate check ID {check.id!r}")
            check_ids.add(check.id)
        kinds = {check.kind for check in self.checks}
        if "unassessed_minimum" in kinds and (len(self.checks) != 1 or self.remaining_conditions):
            raise ValueError("unassessed_minimum must be the sole check without remaining conditions")
        return self


RequirementCategory = Literal[
    "language_recommendation",
    "ielts_levels",
    "course_english_level",
    "english_not_required",
    "exam_presence",
]


class RecommendedLanguageExam(_Strict):
    """One published language exam entry inside a non-assessed recommendation record."""

    exam_id: Label
    label: Label
    scale: Label | None = None
    test_date_before: IsoDate | None = None
    test_date_from: IsoDate | None = None
    minimum: Amount
    recommended: Amount | None = None

    @model_validator(mode="after")
    def _consistent_shape(self) -> RecommendedLanguageExam:
        if self.test_date_before is not None and self.test_date_from is not None:
            raise ValueError("a test date boundary cannot set both test_date_before and test_date_from")
        if self.recommended is not None and self.recommended < self.minimum:
            raise ValueError("recommended score cannot be below minimum")
        return self


class IeltsBand(_Strict):
    """Published IELTS Academic overall band and optional per-section minimum."""

    overall: Amount
    section: Amount | None = None


class RequirementRecord(_Strict):
    """Reviewed non-assessed requirement or language guidance record bound to one fact."""

    id: RecordId
    kind: Literal["requirement"]
    category: RequirementCategory
    fact_id: Label
    fact_sha256: Sha256
    presence: Label | None = None
    presence_kind: Literal["required", "recommended", "strongly_recommended", "conditional"] | None = None
    non_native_english_only: StrictBool = False
    exams: list[RecommendedLanguageExam] = Field(default_factory=list)
    standard: IeltsBand | None = None
    higher: IeltsBand | None = None
    level: Literal["standard", "higher"] | None = None
    alternatives: list[Label] = Field(default_factory=list)
    no_numeric_cutoff: StrictBool = False

    @model_validator(mode="after")
    def _consistent_shape(self) -> RequirementRecord:
        errors: list[str] = []
        if self.category == "language_recommendation":
            if self.presence not in ("strongly_recommended", "recommended", "required"):
                errors.append("language_recommendation requires presence in required/recommended/strongly_recommended")
            if not self.exams:
                errors.append("language_recommendation requires at least one exam")
            if any(value is not None for value in (self.presence_kind, self.standard, self.higher, self.level)) or self.alternatives or self.no_numeric_cutoff:
                errors.append("language_recommendation carries unexpected fields for another category")
        elif self.category == "ielts_levels":
            if self.standard is None or self.higher is None:
                errors.append("ielts_levels requires both standard and higher bands")
            if any(value is not None for value in (self.presence, self.presence_kind, self.level)) or self.non_native_english_only or self.exams or self.alternatives or self.no_numeric_cutoff:
                errors.append("ielts_levels carries unexpected fields for another category")
        elif self.category == "course_english_level":
            if self.level is None:
                errors.append("course_english_level requires level")
            if any(value is not None for value in (self.presence, self.presence_kind, self.standard, self.higher)) or self.non_native_english_only or self.exams or self.alternatives or self.no_numeric_cutoff:
                errors.append("course_english_level carries unexpected fields for another category")
        elif self.category == "english_not_required":
            if any(value is not None for value in (self.presence, self.presence_kind, self.standard, self.higher, self.level)) or self.non_native_english_only or self.exams or self.alternatives or self.no_numeric_cutoff:
                errors.append("english_not_required carries unexpected fields for another category")
        elif self.category == "exam_presence":
            if not self.presence or self.presence_kind is None or not self.alternatives:
                errors.append("exam_presence requires presence, presence_kind, and non-empty alternatives")
            if any(value is not None for value in (self.standard, self.higher, self.level)) or self.non_native_english_only or self.exams:
                errors.append("exam_presence carries unexpected fields for another category")
        if len(set(self.alternatives)) != len(self.alternatives):
            errors.append("alternatives must not repeat")
        if errors:
            raise ValueError("; ".join(errors))
        return self


StructuredRecord = Annotated[PriceRecord | DateRecord | MinimumRecord | RequirementRecord, Field(discriminator="kind")]
_KIND_ORDER: Final[dict[str, int]] = {"price": 0, "date": 1, "minimum": 2, "requirement": 3}


class StructuredFile(_Strict):
    schema_version: Literal["admissions-structured-1.3"]
    institution_id: Label
    records: list[StructuredRecord]

    @model_validator(mode="after")
    def _unique_ids_and_order(self) -> StructuredFile:
        seen: set[str] = set()
        duplicates: set[str] = set()
        minimum_facts: set[str] = set()
        requirement_facts: set[str] = set()
        last_order = -1
        for record in self.records:
            (duplicates if record.id in seen else seen).add(record.id)
            order = _KIND_ORDER[record.kind]
            if order < last_order:
                raise ValueError("records must appear in order: price, date, minimum, requirement")
            last_order = order
            if isinstance(record, MinimumRecord):
                if record.fact_id in minimum_facts:
                    raise ValueError(f"duplicate minimum record for fact {record.fact_id!r}")
                minimum_facts.add(record.fact_id)
            elif isinstance(record, RequirementRecord):
                if record.fact_id in requirement_facts:
                    raise ValueError(f"duplicate requirement record for fact {record.fact_id!r}")
                requirement_facts.add(record.fact_id)
        if duplicates:
            raise ValueError(f"duplicate record IDs: {sorted(duplicates)}")
        return self
