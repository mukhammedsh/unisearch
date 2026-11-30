"""Strict reviewed price and date records of the admissions catalog (`admissions-structured-1.1`).

A record never restates a fact's scope, cycle, status, or sources. It names one reviewed fact by ID and content
hash and adds only the typed values the index and the pages need; consistency with that fact is checked by
`app.services.admissions_structured` (prices) and `app.services.admissions_structured_dates` (dates).
"""

from __future__ import annotations

from typing import Annotated, Final, Literal

from pydantic import BaseModel, ConfigDict, Field, StrictBool, StrictFloat, StrictInt, model_validator

STRUCTURED_SCHEMA_VERSION: Final = "admissions-structured-1.1"

_ID_PATTERN = r"^[a-z0-9][a-z0-9:._-]*$"
_SHA256_PATTERN = r"^[0-9a-f]{64}$"

RecordId = Annotated[str, Field(min_length=1, max_length=200, pattern=_ID_PATTERN)]
Sha256 = Annotated[str, Field(pattern=_SHA256_PATTERN)]
Label = Annotated[str, Field(min_length=1, max_length=300)]
# A published integer stays an integer; a fractional amount is a float. Neither may be negative or non-finite.
Amount = Annotated[StrictInt, Field(ge=0)] | Annotated[StrictFloat, Field(ge=0, allow_inf_nan=False)]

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


StructuredRecord = Annotated[PriceRecord | DateRecord, Field(discriminator="kind")]


class StructuredFile(_Strict):
    schema_version: Literal["admissions-structured-1.1"]
    institution_id: Label
    records: list[StructuredRecord]

    @model_validator(mode="after")
    def _unique_ids(self) -> StructuredFile:
        seen: set[str] = set()
        duplicates: set[str] = set()
        for record in self.records:
            (duplicates if record.id in seen else seen).add(record.id)
        if duplicates:
            raise ValueError(f"duplicate record IDs: {sorted(duplicates)}")
        return self
