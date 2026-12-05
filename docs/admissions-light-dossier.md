# Light admissions dossier standard

This standard bounds how much is researched and stored for one university. It applies to every institution added or converted after the four accepted deep datasets (Massachusetts Institute of Technology, Imperial College London, Stanford University, Nazarbayev University), which remain valid as collected. It follows [the product model](admissions-product-model.md) and expands into the existing [storage contract](admissions-storage-contract.md), so the runtime keeps one reader.

Status: the standard and its research rule are adopted (2026-11-12). The authoring format below was verified in an offline feasibility run over all 46 earlier-format institutions; the expander (`backend/scripts/expand_light_dossier.py`) and the [runtime prerequisites](#runtime-prerequisites) are implemented, and National University of Singapore is the first active light dossier.

## Purpose

An applicant uses UniSearch to find universities worth considering, understand in a few minutes whether one is realistic for them, and continue on the official site. A dossier therefore answers: what can I study, how do I apply, what do I need, when, how much, what funding exists, and where do I go next. It is not a copy of the university's website.

## What a dossier contains

| Part | Content | Typical size |
| --- | --- | --- |
| Sources | Official pages and university-hosted documents, each with its real title and checked date | 5–15 |
| Programs | Official title, level, award, duration, teaching language, mode and the program page as its source | the catalog list |
| Routes | The real application paths: first-year, transfer, graduate, preparation or professional, with the official application link and the programs they serve | 1–5 |
| Facts | One applicant-ready statement per topic and route, with optional structured data and its sources | 10–15 per route |
| Unknowns | A plain sentence saying what was not found and the official next step | as needed |

A fact has a closed topic: `eligibility`, `academic_tests`, `language_tests`, `documents`, `application_process`, `application_windows`, `tuition`, `costs`, `funding`, `offer_enrollment`, or `admitted_profile` for published statistics about admitted students.

Each fact carries a short summary written for an applicant in English, Russian and Kazakh (about 400 characters), the sources it rests on, its publication state from the closed vocabulary, and the cycle or period it was published for. Measurable content also goes into one of three closed structures so the site can compute with it:

- `minimums` — published minimum scores, with alternatives and component minimums, using the exam identifiers in `backend/data/exams.json`. Qualification alternatives (for example a national grade average, IB or A-levels) are alternatives of one requirement on one route, never separate routes. A GPA entry states its scale.
- `windows` — named application windows with ISO date, time and timezone where published.
- `quotes` — costs with currency, period, level, fee status and what the amount includes.

## What a dossier leaves out

- Curriculum, course lists and degree-completion rules: the program's official page is linked instead.
- Rare exceptions and individual circumstances beyond the fact budget: one sentence and a link to the official page that governs them.
- Program-specific facts where the university admits to the institution as a whole, or where a program's requirement equals the route's. Add a program-specific fact only when the university admits by program and the published requirement differs; group programs that share it.
- Research process notes, provenance bookkeeping and repeated boilerplate. The expander writes the storage fields that carry no authored meaning.

A bounded dossier must never be presented as exhaustive: the page keeps the official links and says where the full rules are.

## Rules that do not change

- Only official university sources and university-hosted documents. Missing data is better than invented data.
- Store a published typical offer, prior competitive cutoff, or admitted score as `admitted_profile`. Keep it out of the minimum-requirements check.
- For Kazakhstan, record the UNT minimum to apply separately from the observed cutoff for a specific programme or programme group, intake, and grant or paid competition. For example, Astana Medical University published a minimum of 90 and a competitive cutoff of 103 for the paid Medicine intake in 2026–2027. The same year's grant competition had a cutoff of 127. [Paid competition results](https://amu.edu.kz/ru/postupayushchim/abiturientam/statistika-priema-dokumentov-na-konkurs-po-platnomu-obucheniyu-na-2025-2026-uchebnyy-god/) · [Grant competition cutoffs](https://amu.edu.kz/ru/postupayushchim/abiturientam/Minimum-passing-points/)
- Every amount has a currency, period and scope; every dated value keeps its cycle. A value from another cycle is labelled, not presented as current.
- Fee status, residency and aid eligibility are never inferred from nationality.
- Unknown stays unknown: no zero, no guessed date, no presumed ineligibility.
- A converted earlier-format record that was not rechecked against its sources is marked `carried_forward` and shown to applicants as not yet rechecked.

## Converting the earlier-format institutions

The feasibility run produced a median dossier of 9 programs, 1 route, 13 facts and about 8 KB (27 stored records after expansion), against 731–2,998 records and 1.4–10 MB for each deep dataset. It also exposed problems that a mechanical conversion would carry over, so each conversion includes a recheck of its facts against the official pages:

- 15 of 81 requirement profiles store a typical admitted score as a minimum;
- 23% of converted facts have a source matched only by topic, and 16 have none;
- 23 institutions have no cycle on any fact;
- 35 institutions hold a local-currency amount in a field named for US dollars;
- generated "paid" funding options and templated grant descriptions are not facts and are dropped.

### Per-institution conversion checklist

Each conversion replaces the institution's earlier-format record in one change and is complete only when the university page works without its "data not yet rechecked" note. That note, on the page and on catalog cards, follows `admissions_catalog.availability` and disappears automatically once the institution is reviewed; do not remove it separately.

1. **Shared or per-program admission.** Record whether first-year undergraduates apply to the institution as a whole. Model a whole-institution application as a route linked to all of its undergraduate options, so the overview can answer dates, cost and requirements without a chosen program. Where applicants apply per course, keep per-course routes; the overview then offers study-level shortcuts instead.
2. **Typical scores.** Move every typical or admitted score stored as a minimum into `admitted_profile`. Yale's earlier GPA cutoff was removed from the requirements. Add any historical GPA with its original source, cycle and population when Yale is converted.
3. **Admission statistics.** Collect the institution's own published applicant and admitted (or offer) counts for the latest named intake into `admission_statistics`, with source and check date. Use only university-hosted pages or documents, including a Common Data Set the university links. Record offers per application as `offers`, not as admits, and keep a combined foundation/undergraduate pool explicit. Leave the field out when nothing is published.
4. **Dates.** Collect application windows with their year, or mark them recurring when the source gives none, so the overview can show the next date and a countdown. An earlier-format record without dates currently sends readers to the official website.
5. **Costs and aid.** Give every quote its currency, period, level and fee status. Record the published aid policy as a short statement, never as an award.
6. **Institution figures.** Keep or recheck `enrollment_breakdown` and `housing` with their sources. Drop outcome earnings unless they are rechecked against an official, dated source.
7. **Study formats.** Use campus, hybrid or online wording for formats; describe a single program's schedule on that program, not on the institution.
8. **Verify.** Open the overview, the four tabs and a catalog card in English, Russian and Kazakh, and check that every overview link opens a filled tab.

## Authoring schema (`dossier.json`)

Each light-dossier university lives in one UTF-8 JSON file at `backend/data/drafts/<university_id>/dossier.json` and expands via `backend/scripts/expand_light_dossier.py` into `institutions/<id>.json` (`admissions-storage-1.0`), `structured/<id>.json` (`admissions-structured-1.3`), and `translations/<id>/{eng,rus,kaz}.json` (`schema_version: 2`).

Write all summaries, labels, conditions, and unknown notes strictly in **applicant-facing voice**. Do not include research-process words or maintainer instructions (`"the reviewed ..."`, `"does not establish"`, `"inferred"`, `"dossier"`, `"runtime"`, `"snapshot"`, `"selectors"`, `"do not carry"`, `"preserve both"`, etc.); both `expand_light_dossier.py --check` and `test_admissions_editorial` reject them.

### Top-level envelope

```json
{
  "schema_version": "admissions-light-dossier-1.0",
  "institution": {
    "id": "university-id-slug",
    "official_name": "Full Official University Name",
    "attributes": {}
  },
  "snapshot": {
    "checked_at": "2026-11-20",
    "cycle": "2027 entry",
    "status": "reviewed",
    "reviewed_at": "2026-11-20"
  },
  "sources": [],
  "study_options": [],
  "application_routes": [],
  "facts": [],
  "unknowns": [],
  "price_coverage_exceptions": {},
  "institution_updates": {}
}
```

- `institution.id` must match the `universities.json` `id` and directory slug (`^[a-z0-9][a-z0-9-]*$`). `institution.official_name` is the full official English name.
- `snapshot.checked_at` (and optional `snapshot.reviewed_at`) use ISO `YYYY-MM-DD`.
- `price_coverage_exceptions` and `institution_updates` are optional objects.

### `sources[]`

Each entry records an official university page or university-hosted document (never third-party aggregators):

| Field | Type / rule | Required |
| --- | --- | --- |
| `id` | Unique non-empty slug (`^[a-z0-9][a-z0-9:._-]*$` recommended) | Yes |
| `url` | `https://...` official URL or document link | Yes |
| `title` | Real English page or document title | Yes |
| `checked_at` | `YYYY-MM-DD` (or `null` only if unrecorded) | Yes |
| `translations` | `{"rus": "...", "kaz": "..."}` localized source titles | No |
| `attributes` | Object for extra source metadata (default `{}`) | No |

### `study_options[]`

Each entry represents one program or catalog offering:

| Field | Type / rule | Required |
| --- | --- | --- |
| `id` | Unique non-empty string (`^[a-z0-9][a-z0-9:._-]*$` recommended) | Yes |
| `title` | Full official English program title (including award suffix such as `"Computer Science (BSc)"` if applicable) | Yes |
| `levels` | Non-empty subset of `["preparation", "undergraduate", "masters", "doctoral", "professional", "residency", "non_degree"]` | Yes |
| `awards` | Array of non-empty award strings (e.g. `["BA"]`, `["MSc"]`, `["PhD"]`, or `[]` if none) | Yes |
| `entry` | Closed enum: `"external"`, `"external_restricted"`, `"internal"`, `"no_admission"`, `"closed"`, `"unresolved"` | Yes |
| `source_ids` | Non-empty list of IDs in `sources` | Yes |
| `route_ids` | Array of IDs in `application_routes` (empty `[]` for `no_admission` or unresolved options; expander ensures bi-directional consistency with `application_routes[].option_ids`) | No (default `[]`) |
| `parent_option_id` | Parent option ID or `null` | No (default `null`) |
| `course_url` | `https://...` official program page URL | No |
| `translations` | `{"rus": "...", "kaz": "..."}` full localized program titles | No |
| `format` | `{"mode": "on-campus" \| "online" \| "hybrid", "duration"?, "language"?: ["English", ...], "campus"?, "department"?, "start_date"?}` | No |
| `format_translations` | `{"rus": {"duration"?, "campus"?, "location"?, "department"?, "start_date"?, "language"?}, "kaz": {...}}` for non-canonical values (canonical `"English"`, `"Kazakh"`, `"Russian"` and `mode` translate via UI tables) | No |
| `overview` | `{"eng": "...", "rus": "...", "kaz": "..."}` (1–3 sentence study overview stored cleanly as the option's overview without exposing boilerplate in catalog search) | No |
| `search_aliases` | Array of alternative English search strings (e.g. common abbreviations or alternate titles) | No |
| `attributes` | Extra attributes (e.g. `{"catalog_classification": "ucas_course_choice"}`) | No |

### `application_routes[]`

Each entry represents one real application path (`first-year`, `transfer`, `graduate`, `preparation`, `internal`, etc.):

| Field | Type / rule | Required |
| --- | --- | --- |
| `id` | Unique non-empty string | Yes |
| `title` | English route title shown in pickers (`{"rus": "...", "kaz": "..."}` in `translations`) | Yes |
| `classification` | Source route classification string (`"institution_wide"`, `"course_application"`, `"postgraduate_course_choice"`, `"external_program_specific_application"`, `"internal"`, `"financial_support_application"`, etc.) | Yes |
| `entry` | Closed enum: `"external"`, `"external_restricted"`, `"internal"`, `"no_admission"`, `"closed"`, `"unresolved"` | Yes |
| `applicant_route` | `"first_year"`, `"transfer"`, `"graduate"`, or `null` (use `null` for internal, closed, unresolved, or mixed-category routes) | Yes |
| `option_ids` | Array of IDs in `study_options` served by this route (merged symmetrically with `study_options[].route_ids`) | Yes |
| `source_ids` | Non-empty list of IDs in `sources` | Yes |
| `application_url` | `https://...` official application portal / Apply URL (`null` if `no_admission` or `closed`) | Recommended |
| `admission_scope` | Set `"institution_wide_undergraduate"` **only** when undergraduate applicants apply to the institution as a whole (so Overview and Comparison can read the shared route without choosing a major); omit for per-course admission | No |
| `target`, `destination`, `shared_form_family` | Descriptive strings or `null` | No |
| `shared_policy_context_ids`, `policy_for_route_ids` | Arrays of other `application_routes` IDs | No |
| `translations` | `{"rus": "...", "kaz": "..."}` (or dict with `title`, `target`, `destination`) | No |
| `attributes` | Extra route attributes | No |

### `facts[]`

Each fact must use a lowercase ID matching `^[a-z0-9][a-z0-9:._-]*$` (required by `admissions-structured-1.3` record IDs).

#### Core fields

- `topic` (required): one of the 11 closed values:
  - Requirements & fit: `eligibility`, `academic_tests`, `language_tests`
  - Reference-only statistics: `admitted_profile` (mapped to presentation domain `reference` — never enters `fact_groups.requirements` or minimum scoring)
  - Application & enrollment: `documents`, `application_process`, `offer_enrollment`
  - Dates & costs: `application_windows`, `tuition`, `costs`, `funding`
- `topics` (optional): additional closed-enum topic tags; never mix `admitted_profile` with assessed requirement topics when `minimums` or `requirements` are attached.
- `scope` (required):
  ```json
  {
    "option_ids": [],
    "route_ids": ["route-id"],
    "levels": ["undergraduate"],
    "applicant_categories": ["first_year"],
    "applicant_categories_translations": {"rus": ["..."], "kaz": ["..."]},
    "cycle": "2027 entry",
    "cycle_translations": {"rus": "...", "kaz": "..."},
    "fee_status": ["self_reported_home_domestic", "self_reported_international_overseas"],
    "additional_dimensions": {}
  }
  ```
  Dimensions intersect (empty `option_ids` / `route_ids` means not restricted to specific options/routes, only bounded by non-empty axes such as `route_ids` and `levels`). Use `fee_status` values `"self_reported_home_domestic"` and/or `"self_reported_international_overseas"` only when the source actually distinguishes Home vs. Overseas fees; otherwise keep `[]`.
- `publication_status` (required): `"published"`, `"published_with_limits"`, `"partially_published"`, `"not_yet_published"`, `"not_found"`, `"conflicting"`, `"historical"`, or `"unknown"` (or an exact label listed in `backend/data/drafts/integration/vocabulary.json`).
- `review_status` (required): `"verified"`, `"verified_with_limits"`, `"partially_verified"`, `"carried_forward"`, `"conflicting"`, `"needs_resolution"`, `"superseded"`, or `"not_recorded"` (or an exact vocabulary label).
- `checked_at` (required): `YYYY-MM-DD`.
- `period` (required, may be `null`): string, `null`, or `{"kind": "named" | "yearless_policy", "label": "..."}`. Use `{"kind": "yearless_policy", "label": "Recurring ..."}` with `"recurring"` wording only when the university's published policy states no entry year and confirms the dates recur annually. Optional `period_translations: {"rus": "...", "kaz": "..."}` when non-standard wording needs localization.
- `source_ids` (required): non-empty list of IDs in `sources`.
- `summary` (required):
  ```json
  {
    "eng": "Concise applicant-facing summary.",
    "rus": "Краткое описание для абитуриента.",
    "kaz": "Талапкерге арналған қысқаша мәлімет."
  }
  ```
  Optional `"sections": [...]` overrides which reading-tab summary slots receive this text (`"requirements"`, `"application"`, `"deadlines"`, `"costs"`, `"funding"`). Default mapping by `topic`:
  - `eligibility`, `academic_tests`, `language_tests`, `admitted_profile` → `["requirements"]` (`admitted_profile` renders as context alongside Additional references, excluded from Requirements Match)
  - `documents`, `application_process`, `offer_enrollment` → `["application"]` (link `route_ids` or `option_ids` so `application` summaries show on the Admission tab; unlinked institution-wide `offer_enrollment` defaults to `["requirements"]`)
  - `application_windows` → `["deadlines"]`
  - `tuition`, `costs` → `["costs"]`
  - `funding` → `["funding"]`

#### Optional content, conditions & helpers

- `value`: explicit string, object, or array if the fact carries machine-readable fields or rich prose that structured validators check against. When omitted, `expand_light_dossier.py` sets expanded `fact.value` to `summary["eng"]` (augmented cleanly by any helpers below). Remember that all numbers/currencies/dates/fee-category labels referenced by `quotes` and `windows` must appear in `fact.value` (and `period` for billing periods).
- `required_documents` (+ optional `required_documents_translations: {"rus": [...], "kaz": [...]}`): populates `value.required` on `documents` or `application_process` facts so Overview and Admission document checklists render in all three languages.
- `international_need` (+ optional `international_need_translations: {"rus": "...", "kaz": "..."}`): populates `value.international_need` on `funding` facts so Admission key facts highlight the need-based aid policy statement.
- `funding_program`, `availability`, `eligibility_note` (+ optional `funding_program_translations`, `eligibility_note_translations`): populates funding cards on the Costs tab (`availability`, `eligibility_note`).
- `budget_breakdown`: optional object (`currency`, `total_before_aid`, and any of `tuition`, `student_life_fee`, `housing_estimate`, `food_estimate`, `materials_estimate`, `personal_estimate`, `health_insurance`, `exclusions`) to display the cost-breakdown progress bar on the Costs tab.
- `conditions`, `conditions_and_exceptions`, `exceptions`: optional string, list of strings, or object (default `null` / `[]`), with optional sibling `conditions_translations`, `conditions_and_exceptions_translations`, `exceptions_translations` (`{"rus": ..., "kaz": ...}`).
- `related_fact_ids`: optional list of IDs in `facts`.
- `conflict_resolution`: optional `{"reason": "...", "next_official_step": "...", "translations"?: {"rus": {"reason"?: "...", "official_next_step"?: "..."}, "kaz": {...}}}` for `conflicting` or `needs_resolution` facts (projected into `attributes.resolution`).
- `attributes`: optional dict (`retain_as_dated_history`, `entry_cycle_aliases`, etc.).

#### Optional inline structured records (`quotes`, `windows`, `minimums`, `requirements`)

Only facts with `publication_status` in `{"published", "published_with_limits", "partially_published"}` and `review_status` in `{"verified", "verified_with_limits", "carried_forward"}` can emit `quotes`, `windows`, or `requirements`. `minimums` additionally accepts `"conflicting"` (and `"superseded"` only when all checks are `covered_minima`). Neither `minimums` nor `requirements` may appear on an `admitted_profile` fact.

1. **`quotes[]` → `PriceRecord` (`backend/app/schemas/admissions_structured.py`)**
   - Required: `basis` (`"tuition" | "annual_total" | "living"`), `amount` (int/float >= 0; integer amounts stay integers), `currency` (3-letter ISO code named or symbolized in `fact.value`), `billing_period` (`"academic_year" | "whole_program" | "per_credit" | "term" | "month"`).
   - `amount == 0` requires `"published_zero": true`; non-zero amounts cannot set `"published_zero": true`.
   - `"living"` quotes require `billing_period` in `["academic_year", "month"]`, allow optional `amount_max >= amount`, and forbid `fee_category`, `source_year`, `campus`, `study_modes`, `study_years`, `reference_only`, and `option_ids`.
   - Non-`living` quotes require `period_label` (and optional `source_year` when a year is stated; e.g. `"2026-27"`), and billing-period words (`year`/`annual`/`9 months`/`whole`/`total`/`credit`/`term`/`quarter`/`semester`/`month`) must appear in `fact.value` or `fact.period`.
   - `billing_period: "term"` requires `terms_per_year` (`2..6`) and `terms_evidence_fact_id` (an existing fact whose `fact_id` resolves cleanly).
   - `fee_category`: `null` or `{"code": "home" | "overseas" | null, "label": "..."}`. `label` must appear verbatim in the fact and start with `code` when `code` is `"home"` or `"overseas"`. Optional `fee_category_translations: {"rus": "...", "kaz": "..."}`.
   - Optional: `exclusions` (`"insurance"`, `"travel"`, `"one_time_fees"`, `"living"`, `"application_and_guarantee_fees"`), `study_modes` (`"on-campus"`, `"online"`), `campus` (+ optional `campus_translations`), `study_years` (`[1..10]`), `reference_only` (`bool`), `option_ids`, `period_label_translations`, `id` (lowercase record ID override matching `^[a-z0-9][a-z0-9:._-]*$`).
   - Never assign both a general `tuition`/`annual_total` quote and a program-specific `tuition` quote to the same `option_id` unless the general record's `option_ids` explicitly excludes it.

2. **`windows[]` → `DateRecord` (`backend/app/schemas/admissions_structured.py`)**
   - Required: `event` (`"application"`, `"decision"`, `"funding"`, `"funding_consideration"`, `"test"`, `"test_submission"`, `"booking"`, `"booking_open"`, `"opens"`, `"reply"`, `"start"`), and at least one of exact `date` (`YYYY-MM-DD`), yearless `month_day` (`MM-DD`), or `text` (exact substring published in `fact.value`).
   - `annual: true` is allowed **only** with `month_day` (no `date`) and recurring wording (`recurring`, `each year`, `every year`, `annual`) in `fact.value` or `fact.period`.
   - `time` (`HH:MM`, 24-hour) or `time_text` belongs on an exact `date`, paired when a timezone is known with both `timezone` (`America/New_York`, `America/Los_Angeles`, `Europe/London`, `Europe/Zurich`, `Asia/Singapore`, `Asia/Almaty`, etc.) and `timezone_label` (`EST`/`ET`/`EDT`, `PST`/`PDT`, `GMT`/`BST`/`UK time`, `CET`/`CEST`, `SGT`, `Asia/Almaty`, or the zone wording published in `fact.value`). Optional `time_source_fact_id` when the time comes from another published fact.
   - `name` (round/window name whose words appear in the fact, or `"Round N"` for an unlabelled ordered list), `cycle` (when words appear in the fact), `past_cycle` (`true` only when `fact.value` labels `past_cycle` or `cycle` alongside `future_cycle`), `group` (`"rounds"`, `"tests"`, `"entries"`, `"programs"`, `"ucas"`, `"events"`, `"dated_reference"`, `"scholarship"`, `"aid_priority"`, `"award"`, `"period"`), `calendar` (`bool`, default `true`), `rolling`, `international_dates_pending` (`group == "period"` only), `applicant_categories` (+ `applicant_categories_translations`), `application_category`, `exam_id`, `tests`, `option_ids`, `exclude_option_ids`, `source_url`, `text_translations`, `name_translations`, `cycle_translations`, `id`.

3. **`minimums` → one `MinimumRecord` per fact**
   - Object `{"scope"?: {...}, "checks": [...], "remaining_conditions"?: [...], "remaining_conditions_translations"?: {"rus": [...], "kaz": [...]}}` (may also include optional record `id`).
   - Every check has unique `id` (`^[a-z0-9][a-z0-9:._-]*$`), `kind`, optional `scope` (`option_ids`, `route_ids`, `levels`), and kind-specific fields matching `MinimumRecord`:
     - `academic_requirement`: `alternatives` of `{"profile_field": "gpa", "minimum": float, "scale": 1..5}` or `{"exam_id", "minimum"?, "component_minimums"?: {}, "components_at_least"?, "additional_component_counts"?, "windows"?, "date_boundary"?, "max_age_years"?, "requires_review"?}`.
     - `language_requirement`: `language` (default `"en"`), `primary_english_exemption` (`bool`), `possible_exemption_evidence_kinds` (`["education", "primary_language"]`), `max_age_years`, `alternatives` (`exam_id` from `backend/data/languages.json`).
     - `exam_alternatives`: `no_numeric_cutoff` (`bool`; when `true`, `fact.value` must be an object with `"cutoff": null`), `alternatives` of `{"exam_id", "modules"?, "windows"?, "max_age_years"?}` or `CredentialAlternative`.
     - `manual_minimum`, `scoped_gpa`, `enrollment`, `enrollment_units`, `credential`, `covered_minima`, or sole `unassessed_minimum` (with no `remaining_conditions`).
   - All `exam_id` and component exam IDs must exist in `backend/data/exams.json` or `backend/data/languages.json`.

4. **`requirements` → one `RequirementRecord` per fact**
   - Object with `category` in `["language_recommendation", "ielts_levels", "course_english_level", "english_not_required", "exam_presence"]` and matching category fields checked against `fact.value` (for example `english_not_required` requires an unconditional sentence stating English proficiency tests/exams are not required, `ielts_levels` compares `standard`/`higher` bands with `value.standard`/`value.higher`, `language_recommendation` matches `value.presence` and `value.minima_and_recommendations`).

### `unknowns[]`

Each researched information gap:

| Field | Type / rule | Required |
| --- | --- | --- |
| `id` | Unique non-empty string | Yes |
| `reason` | `{"eng": "...", "rus": "...", "kaz": "..."}` plain applicant explanation | Yes |
| `official_next_step` | `{"eng": "...", "rus": "...", "kaz": "..."}` official action/page for the applicant | Yes |
| `scope` | Same scope object structure as `facts[].scope` | Yes |
| `source_ids` | List of IDs in `sources` (empty `[]` allowed only when no official page covers it) | Yes |
| `checked_at` | `YYYY-MM-DD` | Yes |
| `publication_status` | Defaults to `"not_found"` | No |
| `review_status` | Defaults to `"verified"` | No |

### `price_coverage_exceptions`

Optional object keyed by open study option ID (`entry` in `["external", "external_restricted"]`) for options that do not match any active `quotes` entry in `index.json`:

```json
"price_coverage_exceptions": {
  "some-funded-phd-option": {
    "reason": "funded",
    "note": "Explicit applicant-facing reason why this open option carries no single tuition quote."
  }
}
```

Closed `reason` values: `funded`, `not_published`, `past_intake`, `period_not_published`, `several_variants`, `load_dependent`, `ambiguous`, `outside_scope`. During expansion/activation, every open option must either be covered by at least one non-reference, non-living price quote or listed here.

### `institution_updates`

Optional object applied to `backend/data/universities.json` (and `fact_sources` in `backend/data/universities_translations.json`) during `--cutover`:

- `admission_statistics`: reviewed institutional counts (`scope`, `measure`: `"admitted"` or `"offers"`, `cycle`, `entry_year`, `applicants`, `admitted`, `rate_percent`, `rate_stated_by_source`, optional `international`/`preparation`/`note`, plus `source`, `source_url`, `checked_at`), or `null` to omit.
- `enrollment_breakdown`: reviewed headcount breakdown with `source`, `source_url`, `checked_at`.
- `housing`: reviewed undergraduate/graduate housing object with `source`, `source_url`, `checked_at`.
- `drop_outcomes` (bool, default `true`): clears unverified legacy earnings fields from `outcomes` and `fact_provenance.facts`.
- `fact_source_translations`: `{"rus": {"<source>": "..."}, "kaz": {"<source>": "..."}}` merged into `universities_translations.json`.

## Runtime prerequisites

The four prerequisites for activating light dossiers are in place; the first light dossier (National University of Singapore) is active.

1. **Institution discovery.** The set of catalog-owned institutions comes from `backend/data/admissions/index.json`, so `admissions_catalog.institution_ids()` and the reviewed-IDs endpoint follow it. `backend/data/drafts/integration/schema.json` no longer fixes the institution list.
2. **Minimums read directly.** The requirements match reads each fact's structured `minimums` record, so a light fact needs no hand-reviewed mapping in `backend/data/admissions/assessments.json`. A check that lists several exams as alternatives passes when any one alternative is met; describe a combination rule such as "SAT plus three AP exams" as a `manual_minimum` check and keep its wording in `remaining_conditions`, so no single score is reported as met.
3. **Summaries from the dossier.** `expand_light_dossier.py` writes each fact summary in English, Russian and Kazakh into the institution's translation packs, so readers see the summary in their own language without an exact-text registry entry.
4. **One path per institution.** `expand_light_dossier.py --write --cutover --activate` writes the institution, structured and translation files, rebuilds `index.json`, and applies the `institution_updates` block to `universities.json`, removing the earlier-format programs, finance and admission fields in the same change. An institution is never served by both paths. Regression checks are in `backend/tests/test_light_dossier.py`.