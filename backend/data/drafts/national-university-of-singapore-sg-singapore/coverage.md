# National University of Singapore (`national-university-of-singapore-sg-singapore`) — Light Dossier Coverage

Status: **The 2027/2028 undergraduate application choices and shared routes were checked against NUS's official programme directory and application guidance on 2026-12-04. Graduate admissions, AY2027/2028 tuition, and detailed programme-specific requirements remain explicit `unknowns`.** Active in runtime through `expand_light_dossier.py --write --cutover --activate`; `dossier.json` is the authoring source. Common-admission programmes explain their preferred-major choices; the SAT/ACT/AP combination is a `manual_minimum` check (no single score passes it).

## Research basis and anti-bot boundary

Plain HTTP requests (`Invoke-WebRequest`) to `nus.edu.sg` receive an Imperva/Incapsula anti-bot challenge page. Rather than attempting to bypass it, this dossier uses only:

1. The host-verified official `nus.edu.sg` and `osa.nus.edu.sg` extract saved on `2026-12-04` at [official_extract_20261204.md](official_extract_20261204.md) (15 official pages and PDFs).
2. The current NUS Office of Admissions programme directory and application guidance. The dossier now lists the 23 single-degree application choices, with common admissions represented as the parent programme and preferred majors described under that programme. It does not list every major as a separate application choice.

All unverified legacy claims in `backend/data/universities.json` were dropped or corrected:
- **English minimum corrected:** `official_extract_20261204.md` (`english-test-scores.pdf`, Updated September 2026) establishes **IELTS Academic 6.5 Overall, 6.5 Reading, 6.5 Writing** (replacing the stale `IELTS 7.0` in `universities.json`).
- **Standardised tests corrected:** `standardised_test.pdf` (Updated December 2025) establishes three combinations: `>= 5 APs` (min 3 each), `SAT` (`RW 600, Math 650`) + `>= 3 APs`, or `ACT with Writing` (`Composite 29, Writing 8`) + `>= 3 APs`, with AP Calculus BC compulsory (Law may take AB) — replacing the unverified `SAT 1450 / GPA 3.8` and `SAT 1550` entries in `universities.json`.
- **Currency and aid corrected:** All tuition, miscellaneous student fees, and living costs are stored in **SGD** (not USD). Financial aid eligibility reflects need-based (`PCI <= S$1,875/month` for international students; `<= S$3,500/month` for SC/SPR) and non-need-based (HESL Base Provision up to 45% of subsidised tuition) schemes for applicants offered and not rejecting the **MOE Tuition Grant**.
- **Acceptance rate excluded:** The legacy `8%` figure from `topuniversities.com` (third-party aggregator) is excluded; no institution-wide undergraduate acceptance rate or admitted-grade profile is included (`institution_updates.admission_statistics = null`).
- **Programme choices corrected:** NUS's current common-admission structure is preserved for Business Administration, Engineering, Common Computer Science Programmes, and Humanities and Sciences. Software Engineering is no longer shown as a separate programme; it is a Computer Science focus area. Data Science and Applied AI is a Humanities and Sciences major from AY2026/2027 onward.
- **Application fee added:** S$20 for international applicants with international qualifications and S$10 for other applicant groups, inclusive of GST; undergraduate applications for Music are exempt.

## Dossier counts (`dossier.json`)

- **Sources (`sources[]`):** 21 official NUS pages and university-hosted PDFs, all `checked_at: 2026-12-04`, with localized titles (`rus`, `kaz`).
- **Study options (`study_options[]`):** 23 current undergraduate single-degree application choices from NUS OAM, all linked to the applicable qualification/transfer routes. Common admissions retain their preferred-major structure and aliases.
- **Routes (`application_routes[]`):** 3 undergraduate routes (`nus-route-ug-international` with `admission_scope: "institution_wide_undergraduate"`, `nus-route-ug-local`, and `nus-route-ug-transfer`).
- **Facts (`facts[]`):** 18 facts across the closed topics, each with applicant-facing `eng`/`rus`/`kaz` summaries and structured `minimums` (`MinimumRecord`), `windows` (`DateRecord`), and `quotes` (`PriceRecord`).
- **Unknowns (`unknowns[]`):** 6 explicit unknowns with `reason` + `official_next_step` (`eng`/`rus`/`kaz`) and scope (admission statistics/IGP, graduate admissions, programme-specific awards/durations/prerequisites, supporting document checklist, local/transfer subject and GPA rules, and AY2027/2028 tuition and merit scholarships). The application fee is now recorded in a sourced costs fact.
- **Structured records:** 55 tuition quotes, 1 living-cost estimate, 16 dates and 1 manual minimum. `price_coverage_exceptions` covers the Engineering common-admission programme because its 11 majors have multiple published tuition groups. `institution_updates` sets `admission_statistics: null`, verified AY housing summary with localized source label, and `drop_outcomes: true`.

## Validation

- `python backend/scripts/expand_light_dossier.py national-university-of-singapore-sg-singapore --check` — passed (`options=23, routes=3, facts=18, unknowns=6, structured=73, price_exceptions=1`).
- Temporary-directory expansion test verified the institution, structured records, all three translation packs, and index output (`55` tuition quotes, `1` living estimate, `3` routes; `315` localized entries and `39` summaries in Russian and Kazakh).
- `npm run check:encoding` — passed.
