"""Strict reviewed price records that feed the admissions index (`admissions-structured-1.0`).

A record never restates a fact's scope, cycle, status, or sources. It names one reviewed fact by ID and content
hash and adds only the typed numbers the index needs; consistency with that fact is checked by
`app.services.admissions_structured`.
"""

from __future__ import annotations

from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, StrictBool, StrictFloat, StrictInt, model_validator

STRUCTURED_SCHEMA_VERSION = "admissions-structured-1.0"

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


class StructuredFile(_Strict):
    schema_version: Literal["admissions-structured-1.0"]
    institution_id: Label
    records: list[PriceRecord]

    @model_validator(mode="after")
    def _unique_ids(self) -> StructuredFile:
        seen: set[str] = set()
        duplicates: set[str] = set()
        for record in self.records:
            (duplicates if record.id in seen else seen).add(record.id)
        if duplicates:
            raise ValueError(f"duplicate record IDs: {sorted(duplicates)}")
        return self
