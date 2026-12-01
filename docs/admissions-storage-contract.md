# Admissions storage contract

This contract defines the active `admissions-storage-1.0` representation for the accepted Massachusetts Institute of Technology, Imperial College London, Stanford University, and Nazarbayev University datasets. Offline preparation still emits inactive candidates for review; [snapshot maintenance](../backend/data/admissions/README.md) documents activation, and the [runtime contract](admissions-runtime-contract.md) documents the live APIs. This contract follows [the product model](admissions-product-model.md).

Preparation does not activate a catalog or migrate a saved selection. The runtime derives reviewed membership from the active index and reads the split snapshot in `backend/data/admissions/index.json` and `backend/data/admissions/institutions/<university_id>.json`, through the APIs and consumers documented in [the runtime contract](admissions-runtime-contract.md). The coordinated cutover removes their earlier policy fields from `universities.json`, preserves retired records outside runtime, and deliberately resets earlier selections with a visible explanation. Track remaining verification and later batches in [todo.md](../todo.md).

## Prepare and check the accepted batch

Run commands from the repository root using the existing backend environment. On Windows:

```powershell
.\backend\.venv\Scripts\python.exe -X utf8 backend/scripts/prepare_admissions_catalog.py
npm run test:backend -- test_admissions_catalog_preparation
```

On macOS/Linux, use `backend/.venv/bin/python` in place of the Windows interpreter. The preparation command is offline and checks the accepted batch without writing files by default. It reads only the four accepted draft directories and their explicitly linked evidence. It does not discover or activate other drafts.

To inspect a generated catalog, choose a new directory below `.tmp_test`:

```powershell
.\backend\.venv\Scripts\python.exe -X utf8 backend/scripts/prepare_admissions_catalog.py --output-dir .tmp_test/admissions-preparation
```

The command writes `index.json`, `institutions/<university_id>.json` and a copy of the reviewed `structured/<university_id>.json` records only after validating the complete batch. Every prepared institution needs its records file in `backend/data/admissions/structured/` (an empty `records` list is valid); a missing or inconsistent file fails both the default check and `--output-dir`. An output outside `.tmp_test` or an existing output directory is rejected. Keep generated catalogs out of version control; the accepted drafts, preparation command, and input hashes reproduce them. Preparation never writes `universities.json`, official synchronization inputs, or application code.

The [JSON Schema](../backend/data/drafts/integration/schema.json) describes the prepared representation. The backend uses compact and context-selected projections of that representation; the complete storage envelope is not a default HTTP response. See [snapshot maintenance](../backend/data/admissions/README.md) for the reviewed refresh procedure.

## Reviewed price, date, minimum, and requirement records

Prices, admission dates, published minimum checks, and non-assessed requirement guidance of the reviewed universities come only from strict records in `backend/data/admissions/structured/<university_id>.json` (`admissions-structured-1.3`, models in `backend/app/schemas/admissions_structured.py`). A record names one fact by `fact_id` and `fact_sha256` and adds only typed values. It never repeats the fact's scope, cycle, status, conditions or sources; the fact stays the evidence. One file holds all four kinds in order: `price`, `date`, `minimum`, `requirement`, with at most one `minimum` record and at most one `requirement` record per `fact_id`.

### Price records

| Field | Meaning |
| --- | --- |
| `id`, `kind: "price"`, `fact_id`, `fact_sha256` | Stable record ID and the reviewed fact it reads. |
| `basis` | `tuition`, `annual_total` (a published budget) or `living` (a living-cost estimate). |
| `amount`, `amount_max`, `published_zero` | The published number; integers stay integers. `amount_max` is only a living-cost upper bound. A zero amount needs `published_zero: true`, which no other amount may carry, so an unknown price never becomes zero. |
| `currency`, `billing_period` | ISO currency; `academic_year`, `whole_program`, `per_credit`, `term` (with `terms_per_year` and a `terms_evidence` fact reference) or, for living costs only, `month`. |
| `period_label`, `source_year` | The current source period label, and a year only when the source states one (`Academic year` is not a year). |
| `fee_category` | `null` or `{code, label}`: `label` is the exact source category; `code` is `home` or `overseas` for those panels and `null` otherwise. Categories such as `full tuition` or `self-paying candidate` are kept without interpretation. |
| `exclusions`, `study_modes`, `campus`, `study_years`, `reference_only` | Excluded costs, published modes, campus and study years; a `reference_only` price stays out of catalog prices. |
| `option_ids` | Absent: the fact's own scope. A list (even empty) replaces it, and levels then come from those options. |

The index keeps record order. A `term` price enters `cost_quotes` as `amount × terms_per_year` per academic year and keeps `term_amount` and `terms_per_year` beside it; that yearly figure is our calculation, not institution data. Living estimates stay out of `cost_quotes`. Only living estimates published for an academic year (such as Imperial's nine-month range or Stanford's three-quarter total) enter `living_estimates`; a monthly estimate is never multiplied into a year and stays a monthly price record. The nine-month length is used only to recognise a source period stated as nine months.

A price is general when its fact names no options, listed options or routes (an institution-, level- or applicant-wide rate); any other price is a program's own. A program with its own tuition never also takes a general tuition or budget. Where only some programs pay a general rate, the general records list them in `option_ids`: MIT's standard graduate tuition and budget name the programs on standard tuition, so Sloan programs, Supply Chain Management, Real Estate, System Design and Management and DEDP take their own price, or show none when their own price is not confirmed for a new entry, instead of the standard rate.

A fee printed without a period takes its billing period only from a rule the university publishes, recorded in the fact with its source: Imperial's course facts quote "We charge tuition fees for every year that your course lasts" from its postgraduate taught and undergraduate tuition pages, while a fee marked "total fee" or "whole programme" stays a whole-programme price. A record never marks full-time or part-time study, so a course with both shows only its full-time price, with "full-time" in the period label, and its part-time rates stay in the fact.

Price checks: the strict model (unknown fields, wrong types and non-finite or negative amounts are rejected), a price-capable status, the amount published in the fact's `value` (a number found only in an ID, a source, provenance, a hash or the scope does not count), the currency named in the fact, a fee category, campus, period label and year supported by it, the billing period stated with the value, an explicit option list inside the fact's options, listed options or routes, terms evidence for the same academic year and levels, no contradicting records for one variant, and no option with its own tuition that a general price also covers. Different periods, fee categories, campuses or option sets are separate variants, not conflicts.

Open-option price completeness is checked separately in `npm run audit:data` (never at backend runtime) against `backend/data/admissions/price_coverage_exceptions.json` (`admissions-price-coverage-exceptions-1.0`). Every active open study option (`entry` in `external` or `external_restricted`) in the active index must either match at least one active price quote in `index.json` or appear in `price_coverage_exceptions.json` with a note and one closed reason (`funded`, `not_published`, `past_intake`, `period_not_published`, `several_variants`, `load_dependent`, `ambiguous`, `outside_scope`). The audit fails in both directions when an open option loses coverage or an exception becomes stale because a price was added or the option became non-open/removed.

### Date records

A date record restates one published date of a fact. The pages read only these records for the calendar, its ICS export, the next-deadline answer, the date tables, the comparison and its PDF; official wording may be shown, but no date, year, time, zone or recurrence is computed from it.

| Field | Meaning |
| --- | --- |
| `id`, `kind: "date"`, `fact_id`, `fact_sha256` | Stable record ID and the reviewed fact it reads. |
| `event` | `application`, `decision`, `funding`, `funding_consideration`, `test`, `test_submission`, `booking`, `booking_open`, `opens`, `reply` or `start`. |
| `name` | The round, window or entry name as published (`Round 2`, `Early Action`, `Spring 2027 (February)`); without it the page uses the selected program or route title. |
| `date`, `month_day`, `annual`, `text` | An exact `date` (YYYY-MM-DD); a `month_day` (MM-DD) the source publishes without a year, with `annual: true` only when the fact says the date recurs every year; or `text`, wording kept as published (an approximate date, TBA or a period). `text` may accompany an exact `date` when a table shows the source's own form of it. |
| `time`, `time_text`, `timezone`, `timezone_label` | A clock time, or published time wording that is not a clock time (`before midnight`); the zone ID that fixes the instant and the label the page shows. A label must map to its zone (`ET` and `EST` → `America/New_York`, `PST` → `America/Los_Angeles`, `GMT`, `BST` and `UK time` → `Europe/London`): the reviewed universities write EST, PST, GMT and BST for their local clock time all year (MIT Architecture gives "5 p.m. EST" for April 15), so the instant follows the local zone's daylight-saving changes while the page shows the label as published. |
| `time_source` | `{fact_id, fact_sha256}` when the time comes from another fact (the Stanford coterm deadline time). The page shows the time only while that fact is part of the path, reviewed and not mismatched. |
| `past_cycle`, `cycle` | A dated reference from an earlier cycle: shown with its cycle, never counted down to, offered as a calendar file or put in the comparison PDF. `cycle` is the cycle the dated entry names; without it the page uses the fact's scope cycle. |
| `applicant_categories`, `application_category`, `exam_id`, `tests`, `source_url` | Restrictions named with the date, the financial-support category, one of alternative tests (TMUA/ESAT, SAT/ACT), the tests a test window lists, and the official page a dated entry names for itself. |
| `rolling`, `international_dates_pending` | Notes of a published application `period`: a rolling intake, and dates still to be announced for some international applicants. |
| `group` | The published layout the date belongs to: `rounds`, `tests`, `entries`, `programs`, `ucas`, `events`, `dated_reference`, `scholarship`, `aid_priority`, `award` or `period`. A date without a group appears only in the calendar. |
| `calendar` | `false` keeps an exact date off the calendar, countdown and event tables: a date the page has never shown there, or an earlier-cycle entry its source no longer confirms (such an entry also stays out of the dated-reference table). |
| `option_ids`, `exclude_option_ids` | Absent: the fact's own scope. `option_ids` narrows the date to listed options; `exclude_option_ids` removes options (the UCAS equal-consideration date excludes Medicine, which has its own date). |

Date checks: an evidence-reviewed fact that is published, published with limits or partly published; the date written in the fact's `value` (ISO, `15 October 2026`, `October 15, 2026` or, for a yearless day, `November 1`, `1 November` and `December 15th`), matched as a whole number or word; the time (`23:59`, `11:59 pm`, or a whole hour such as `2 pm` and `2 p.m`) and zone published with it, or in the `time_source` fact, which must be reviewed and published with an unchanged hash; every word of the name and cycle published in the fact (a nameless ordered list of rounds may be named `Round N` by position); restrictions, tests and source URL named by the fact; `annual` only with recurring wording; `past_cycle` only when the fact labels that cycle as earlier (`past_cycle`, or `cycle` beside a `future_cycle`); rolling and pending notes only when the fact says so; options inside the fact's scope; no repeated records.

Allowed review states for `price` and `date` records are `verified`, `verified_with_limits` and `carried_forward`; allowed publication states are `published`, `published_with_limits` and `partially_published`, because every value comes from an explicit reviewed record. A fact published with limits or only partly published shows only the dated entries its records list (events, a dated reference, yearless rounds or a period); the rest of the fact stays in its source record and its status is not changed for display. An entry whose source no longer confirms it keeps `calendar: false`.

### Minimum records

A minimum record binds reviewed published entry checks (or a marker that a fact carries unassessed numeric minimums) to one fact without inspecting `fact["value"]` at request time.

| Field | Meaning |
| --- | --- |
| `id`, `kind: "minimum"`, `fact_id`, `fact_sha256` | Stable record ID and the reviewed fact it reads (at most one minimum record per fact). |
| `scope` | Explicit applicability selectors (`option_ids`, `route_ids`, `levels`, `applicant_routes`, `cycles`) checked against the resolved context. |
| `checks` | Non-empty list of typed checks (`exam_alternatives`, `academic_requirement`, `language_requirement`, `manual_minimum`, `scoped_gpa`, `enrollment`, `enrollment_units`, `credential`, `covered_minima`, or a single `unassessed_minimum` marker), with unique `id`s. `exam_alternatives` may carry `no_numeric_cutoff: true` when the fact explicitly publishes `cutoff: null`. |
| `remaining_conditions` | Unassessed source conditions kept visible alongside the checks. |

Minimum checks: the strict model (unique IDs, `price`/`date`/`minimum`/`requirement` order, non-empty alternatives, valid GPA scales `1..5` with `minimum <= scale`, valid calendar date windows with `start <= end`, and `unassessed_minimum` alone without remaining conditions), `fact_sha256` match, allowed statuses (`verified`, `verified_with_limits`, `carried_forward`, `conflicting`, plus `superseded` only when every check is `covered_minima`; publication in `published`, `published_with_limits`, `partially_published`, `conflicting`), `option_ids` and `route_ids` inside the institution and the fact's scope, every `exam_id` and component against `exams.json` or `languages.json` (with its `language`), institution-owned `credential_id`s, and `covered_minima` pointing to a non-superseded target fact's check IDs of kind `scoped_gpa`, `enrollment_units`, or `language_requirement`. At assessment time, explicit non-`unassessed_minimum` checks are evaluated uniformly for `normalized_status.publication` in `{published, published_with_limits, partially_published}` and `normalized_status.review` in `{verified, verified_with_limits, carried_forward}` (conflicting or unverified sources emit `source_state` without contributing a numeric score).

### Requirement guidance records

A `requirement` record (`kind: "requirement"`) supplies non-assessed requirement and language guidance to the university page and Overview summary without entering UniFit or numeric check scoring:

| Category | Meaning and validation |
| --- | --- |
| `language_recommendation` | Recommended English exams (`exam_id` validated against `languages.json`, `label`, `scale`, `test_date_before` / `test_date_from`, `minimum`, `recommended`), `presence`, and `non_native_english_only`, matched against the fact's `minima_and_recommendations` and conditions. |
| `ielts_levels` | Published `standard` and `higher` IELTS Academic `{overall, section}` bands matched against the central IELTS fact and `languages.json` bounds. |
| `course_english_level` | Explicit `level` (`standard` or `higher`) matched against the course fact's English requirement text. |
| `english_not_required` | Unconditional statement that undergraduate English proficiency exams are not required. |
| `exam_presence` | Published test alternatives, `presence` / `presence_kind`, and `no_numeric_cutoff` flag for non-assessed requirement reading and Overview items. |

Requirement records require `fact_sha256` parity, review in `{verified, verified_with_limits, carried_forward}`, and publication in `{published, published_with_limits, partially_published}`.

### Integrity, loading and rebuild

The content hash covers the fact without its derived `applicability` and `normalized_status`; changing a fact's value, scope, sources or attributes invalidates its records. No fact carries derived date lists: the former `attributes.deadline_events` projection of NU was removed, and the standalone `assessments.json` and `nu-assessments.json` files are retired in favor of `structured/*.json`.

Each `index.json` entry names its records file as `structured_file` and `structured_sha256`, the SHA-256 of the file's canonical text; the index carries no copy of the records. Catalog lists, the map and university cards read only `index.json`, and `get_assessment_revision` is derived directly from the `structured_sha256` hashes in `index.json`. A request for one university's admissions context reads the records file together with the university's full data, checks it against `structured_sha256`, and keeps its plain rows (including indexed minimum records by `fact_id`) in the same cache entry; it never runs the strict models or re-reads disk on repeated requests. A missing or changed records file makes the admissions context unavailable (HTTP 503) rather than empty. The response returns `price_records`, `date_records`, and `requirement_records` for the facts in the context, without hashes, and filtered by `option_ids` and `exclude_option_ids` for the selected option.

Preparation, the rebuild command below and `npm run audit:data` use one index builder and the same checks, and the audit also confirms that each records file is the one the index names. To add a price, date, or minimum check, add or extend the institution's records file from a reviewed fact, then rebuild and check the index. A new institution needs its own records file before preparation succeeds. Rebuild `index.json` from `institutions/*.json` and `structured/*.json` without reading drafts:

```powershell
.\backend\.venv\Scripts\python.exe -X utf8 backend/scripts/build_admissions_index.py
.\backend\.venv\Scripts\python.exe -X utf8 backend/scripts/build_admissions_index.py --write
```

Without `--write` the command only reports whether `index.json` is current (exit code 1 when stale). `--write` replaces it atomically after the complete rebuild; any failure leaves the previous index unchanged.

### ID-indexed admissions translations

Reviewed-institution translations live in per-institution files under `backend/data/admissions/translations/<university_id>/{eng,rus,kaz}.json` (`schema_version: 2`, serialized compactly with one record per line via `dump_records(..., depth=2)`) instead of monolithic language files or English-text lookup maps. Each file is self-contained for one reviewed institution and language and stores:

- `shared`: deduplicated phrase translations (`p_<hash>`) and localized field/column labels (`field:<key>`) used by that institution, each with `text` and `source_sha256`.
- `entries`: translations addressed by stable entity and RFC 6901 JSON Pointer IDs (`<fact_id>#<pointer>`, `<unknown_id>#<pointer>`, `<option_id>#<pointer>`, `<route_id>#<pointer>`, `<record_id>#<pointer>`, or `<source_id>`), referencing `shared` or carrying inline `text`, plus `source_sha256` of the cleaned English original. Closed-vocabulary enumerable codes (`publication_status`, `scope/levels`, `levels`, `panel_status`, structured `price.basis`, `date` machine fields, and canonical study-option language lists) are excluded from per-address entries and translated via shared UI localization maps instead.
- `summaries`: section summaries (`study`, `requirements`, `application`, `deadlines`, `costs`, `funding`) keyed by `<fact_id>`, `<fact_id>#/value/<field>`, `<option_id>#/overviews/<idx>/text`, or `<entity_id>#/scope/applicant_categories` / `#/applicant_categories`, each with `source_sha256` of the cleaned English source and per-section text or `shared` refs.

Runtime packing (`GET /universities/{university_id}/admissions-translations?lang=<lang>` and `frontend/snapshot/admissions/<university_id>/translations/<lang>.json`) reads only the requested institution's file, verifies every `source_sha256` against the current editorial-cleaned English original (including strict parity `shared[ref].source_sha256 == item.source_sha256` for both `entries` and `summaries`), omits any stale or mismatched entry rather than serving outdated text, and sends compact `id -> text` maps (`admissions_entries`, `admissions_fields`, `admissions_summaries`) without hashes. The global catalog bundle (`/universities/translations` and `frontend/snapshot/translations/<lang>.json`) omits reviewed admissions packs so catalog startup stays lightweight (< 1 MB). `npm run audit:data` fails on broken addresses, missing or malformed `source_sha256`, stale hashes, `shared`-ref hash mismatches, or leftover monolithic translation files, and reports `rus`/`kaz` coverage and parity. `backend/data/universities_translations.json` retains `admission_exact` only for the 46 non-reviewed institutions.

## Shared representation

The index identifies the storage version and lists the active institution IDs and their files. The current batch contains four institutions. Preparation explicitly emits `runtime_active: false`; the production loader requires `runtime_active: true` after the coordinated review and activation. The shared shape supports both states without changing evidence records. Each institution retains its catalog snapshot and an input manifest with repository-relative paths and SHA-256 hashes. The blocks only maintainers use (`organization`, `dossier_metadata`, `collection_tasks`, `supporting_records`, `historical_provenance`) are stored per institution in `backend/data/admissions/research.json` (`admissions-research-1.0`) instead of the runtime snapshot; the backend does not read that file. Hashes identify the exact input bytes; they do not establish source freshness or research completeness.

| Entity | Shared fields and meaning |
| --- | --- |
| Institution | Stable institution ID and full official name; snapshot, coverage, and organization remain separately identified. |
| Study option | Stable catalog ID, title, browsing levels, awards, actual route links, parent option, fact/source links, and resolved option evidence. |
| Application route | Stable route/context ID, target/title, classification, destination, linked options/facts/sources, and explicitly established shared-policy references. |
| Fact | Stable ID, original topic, normalized scope, exact value, conditions and exceptions, sources, independent publication/review states, review dates, and provenance. |
| Source | Stable source ID, official URL/title, original checked date, and retained access/content-review metadata. |
| Unknown | Stable ID, researched reason, official next step, scope, sources, and whatever publication/review/date evidence was actually recorded. |

`attributes` retains institution-specific fields not represented by the shared fields. Linked index metadata that is not part of the original evidence is retained separately. These fields may contain significant curriculum, application-classification, fee-panel, phase, or source-review details; a later consumer must inspect them rather than discard them because they lack a numeric check. Original values, condition prose, labelled fee panels, and conflicts are not summarized or parsed into invented thresholds.

Resolved evidence remains traceable to its original record ID and evidence file. A record's `provenance` holds only that reference (`evidence_file`, `original_id`, plus NU's `packet_id`); the original scope and source IDs stay in the evidence file instead of being copied into the snapshot, and the preparation test resolves every reference against that file. Catalog IDs are the authoritative cross-reference keys in the prepared representation. Local dossier IDs remain provenance, and Stanford's namespaced IDs remain namespaced. IDs are never regenerated from translated titles. Same-named routes, shared portals, and repeated dossier views are not deduplicated into one application.

Catalog inventory, subjects, families, variant relationships, and exclusions retain their institutional meaning. Supporting research files and historical runtime snapshots remain references with hashes where they are not current entity records. Historical runtime imports do not become freshly reviewed policies.

Option and route `fact_ids` combine existing catalog evidence links with facts that explicitly name that option or route in their normalized scope. These are traversal references, not proof that a fact applies universally to every applicant, option, or cycle on the route. Consumers must still intersect the complete scope and conditions. Shared-policy links are not expanded into inherited fact lists.

## Scope and levels

The shared scope exposes `option_ids`, `route_ids`, `levels`, `applicant_categories`, `cycle`, `fee_status`, and additional source-specific dimensions. The original evidence scope is retained separately. Normalization changes structural aliases and resolves documented IDs; it does not decide that a condition applies to an applicant.

Canonical browsing levels are `preparation`, `undergraduate`, `masters`, `doctoral`, `professional`, `residency`, and `non_degree`. MIT's `Bachelor`, `Master`, and `Doctorate` map to the corresponding browsing levels. The award stays separate: Imperial Computing MEng retains undergraduate entry and its MEng award. An award name does not determine the application route. Original level labels remain traceable in evidence.

Scope dimensions intersect. A fact specifying an option and a route belongs to that option within that route. Several IDs within one dimension may describe alternatives; the original condition can further restrict them. Empty arrays do not mean every option, every applicant, or every route. A shared policy requires its explicit remaining scope and conditions before a consumer may use it.

Retain dimensions such as qualification, degree, programme phase, fee panel, current-student status, and funding scheme. A registered PhD rule does not automatically govern a preceding MRes phase. An internal or coterminal route does not inherit an external graduate checklist. Family membership and a common application portal do not transfer policy.

Cycles and periods remain source-labelled. Do not extract an entry year from a review date, an academic-year price, or a recurring deadline. Exact date/time/timezone and window labels remain in their original values. A later API consumer must distinguish a known incompatible cycle from unconfirmed applicability.

## Publication, review, history, and missing evidence

Publication state, content review, HTTP access, and applicant assessment are separate concepts. Preparation preserves the source status vocabulary verbatim in `publication_status` and `review_status`, including specific reviewed-selector states, partial publication, conflicting evidence, and not-yet-published values. It does not collapse them into a verified/unverified boolean.

### Closed vocabulary

`normalized_status` is the status gate for structured records. The common eligible publication states are `published`, `published_with_limits`, and `partially_published`. The common eligible review states are `verified`, `verified_with_limits`, and `carried_forward`. A record from a source published with limits carries only the explicit value in its reviewed record. The per-kind rules above further constrain exact calendar entries and allow selected conflicting or superseded minimum annotations to preserve evidence without making them assessable. Applicant applicability, calendar inclusion and comparable cost still depend on their separate typed fields.

Research labels are descriptive and differ by institution. Preparation maps each one through [`vocabulary.json`](../backend/data/drafts/integration/vocabulary.json) into closed values that consumers use instead of parsing labels:

| Field | Values |
| --- | --- |
| `normalized_status.publication` on facts and unknowns | `published`, `published_with_limits` (value published; cycle or scope unconfirmed), `partially_published`, `not_yet_published`, `not_found`, `conflicting`, `historical`, `unknown` |
| `normalized_status.review` on facts and unknowns | `verified`, `verified_with_limits` (verified content with a stated scope limit), `partially_verified`, `carried_forward`, `conflicting` (official sources disagree), `needs_resolution`, `superseded`, `not_recorded` |
| `entry` on routes and study options | `external`, `external_restricted`, `internal` (current students only), `no_admission` (awarded during another degree), `closed`, `unresolved` |

A study option's `entry` comes from its own application classifications, taking the most open value (`external` first). An option without its own classification uses its routes. Explicit recruitment-closed availability makes it `closed`. A route without a source classification needs an explicit `route_entry_by_id` entry. An unknown with no recorded status is `unknown`/`not_recorded`.

When a new institution introduces a label, preparation fails until the label is added to exactly one canonical group. Choose the group from the label's evidence, never from its spelling alone. The derived status is excluded from assessment fact hashes, so remapping a label does not invalidate reviewed assessment mappings.

Absent status or review-date fields remain `null` in their shared slots. A separate content-review or recheck date does not replace the original checked date. An unknown, unavailable amount, or unpublished future deadline does not become zero, an empty successful response, or personal ineligibility.

Superseded records retain their reason and related-fact links as history. They must not be presented or scored as current policy. Researched unknowns retain their evidence and official next step. Open collection tasks remain distinct and prevent preparation of an accepted batch; resolved historical collection notes remain historical.

Conditions and exceptions remain independent fields where the evidence records them independently. Preserve exam alternatives, waivers, test age/edition/section details, internal GPA scales, prerequisite credentials, and missing applicant evidence. Preparation does not infer legal residence, fee status, recognition of a qualification, or aid eligibility from citizenship or current residence.

## NU acceptance and source projections

The NU converter requires B's independent acceptance manifest to match the exact consolidated research catalog and each source packet/handoff fingerprint. It preserves all 333 original facts and 29 evidenced unknowns, and adds 66 source-linked section facets for compound program-page records. The 96 runtime options include three explicitly documented additional offerings; unknown current recruitment remains unknown. Two residency status contexts share the original application family rather than inventing separate forms.

The offline NU evidence gate accepts Git-equivalent LF/CRLF representations of the reviewed UTF-8 text. It still rejects any other catalog, packet or handoff content change. This keeps the original review fingerprints useful across Windows/macOS/Linux checkouts without treating a line-ending conversion as new research; it does not permit arbitrary JSON reformatting or changed facts.

Original source values/statuses/dates and scope prose remain intact. Runtime scope resolution limits ALEKS to its Finance/MBA/DBA programs, financial-support minima to their own route, and graduate references to their actual levels. Unsupported source level labels remain in additional dimensions. The source's future policy-review date is a refresh step, not a prerequisite to using its currently effective policy.

Reviewed minimum checks live in `structured/nazarbayev-university-kaz-astana.json` alongside its price and date records (preparation no longer emits a separate `nu-assessments.json`). Dates come only from [date records](#date-records), prices only from [price records](#price-records), and minimums only from [minimum records](#minimum-records); preparation no longer projects dates into fact attributes. Recorded input fingerprints hash the LF form of each file, so Windows and Unix checkouts agree; the NU acceptance check still compares the exact reviewed text.

## Institutional contrasts

- MIT undergraduate majors retain university-wide first-year and transfer links and post-admission selection. BCS MEng retains its separate technical/overall GPA measures and internal eligibility. DEDP retains its MicroMasters prerequisite and exception to the ordinary prior-degree rule. An evidenced unresolved award retains no invented external application.
- Imperial Computing MEng retains its undergraduate UCAS context and course-specific conditions. Same-page award selectors keep their own curricula and labelled fees. Business MRes retains the integrated doctoral procedure and phase restrictions. Exit awards and internal progression are not converted into external application targets.
- Stanford retains institutional first-year/transfer admission, distinct external MS/PhD and coterm contexts, and restricted/joint/current-student procedures. Explicit shared-policy bridges remain links rather than permission to copy every central condition. Repeated procedure views are not additional independent application forms.

These are converter fidelity cases drawn from the accepted drafts, not fresh policy verification or applicant eligibility decisions.

## Validation and activation

Preparation checks the fixed batch, source/dossier freshness fingerprints, unique IDs, resolved references, complete evidence indexing, retained scopes/statuses/conditions, and the absence of open collection. Focused tests exercise the real datasets and rejection of broken references and unsafe output paths. These checks establish structural fidelity; they do not reread official sources or certify the application UI.

Backend integration provides paginated program search, explicit option/route context, fact groups and sources, canonical selection support and [typed evidence checks](admissions-runtime-contract.md#applicant-evidence-and-test-attempts). Reviewed assessment mappings preserve source fact IDs/hashes and remaining conditions; unsupported rules stay unassessed. Canonical ranking may use a supported, explicitly labelled reference or tuition comparison through the [runtime price contract](admissions-runtime-contract.md#catalog-reference-prices); unavailable or incompatible costs do not borrow a legacy price. Such a comparison does not establish a complete personal or future-cycle budget. ROI remains unavailable without applicable scoped cost and outcome evidence. Reviewed [price records](#price-records) carry the academic year, native tuition/total and excluded items of a priced fact, and [date records](#date-records) its published dates, while the fact keeps its original prose.

The accepted cutover connects fact groups to the detail and comparison consumers, keeps study/degree-completion facts separate from admissions, resets earlier selection pointers, and coordinates cache revisions. Saved canonical selections include their per-institution applicant/cycle/fee context instead of rewriting general profile preferences. No route is inferred from a legacy choice or a common portal.

After a reviewed refresh, follow [snapshot maintenance](../backend/data/admissions/README.md) and verify the affected discovery, detail, calendar, and comparison journeys. Annual cost and outcome projections require reviewed periods, cycles, and applicant scopes that establish comparable values.

The other 46 institutions are not reviewed new-format datasets by virtue of this preparation. Paused drafts remain outside runtime. No permanent second runtime reader is introduced by this offline command.
