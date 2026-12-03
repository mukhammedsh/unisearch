# Light admissions dossier standard

This standard bounds how much is researched and stored for one university. It applies to every institution added or converted after the four accepted deep datasets (Massachusetts Institute of Technology, Imperial College London, Stanford University, Nazarbayev University), which remain valid as collected. It follows [the product model](admissions-product-model.md) and expands into the existing [storage contract](admissions-storage-contract.md), so the runtime keeps one reader.

Status: the standard and its research rule are adopted (2026-11-12). The authoring format below was verified in an offline feasibility run over all 46 earlier-format institutions; the expander and the runtime changes listed under [Runtime prerequisites](#runtime-prerequisites) are not implemented yet, and no light dossier is active.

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

## Runtime prerequisites

These are required before the first light dossier is activated and are not yet implemented:

1. Derive the set of catalog-owned institutions from the catalog instead of the fixed four-institution list in `backend/app/services/admissions_catalog.py`, and lift the same limit in `backend/data/drafts/integration/schema.json`.
2. Let the requirements match read `minimums` directly, so a light fact needs no hand-reviewed mapping in `backend/data/admissions/assessments.json`.
3. Show a fact's summary in the reader's language from the dossier itself rather than from the exact-text translation registry.
4. Cut each converted institution over to the reviewed page and scoring path together, as was done for the four accepted institutions; an institution is never served by both paths.
