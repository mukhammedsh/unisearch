# National University of Singapore (`national-university-of-singapore-sg-singapore`) — Light Dossier Coverage

Status: **The NUS light dossier is active across the current undergraduate, adult-entry, postgraduate and credit-bearing graduate-certificate catalogs.** It contains 324 study options, 18 routes, and 50 localized facts. Six remaining information gaps are documented with official next steps; they concern unpublished cohort fees or ambiguous specialist routes, not an unlinked program catalog.

## Catalog scope checked 2026-12-05

- **Undergraduate and related pathways (33 options):** 23 OAM single-degree choices; 7 part-time SCALE BIT/BTech options; the part-time Nursing Practice degree; NUS College; and the restricted Engineering and Medicine Track. The 23 single-degree choices include the main NUS programme families; major names and direct multidisciplinary choices are searchable through their home choices and linked current OAM prerequisites. Advance@NUS, SCALE CET, Nursing Career Conversion, and the Nursing concurrent degree are represented as distinct application or progression routes.
- **Postgraduate degree options (246):** NUS's official postgraduate directory lists 135 Master's by Coursework, 35 Master's by Research, 6 Doctorate by Coursework, and 70 Doctorate by Research/PhD entries across 18 schools and faculties. Every option links to the programme's official page; seven application destinations are represented.
- **Credit-bearing Graduate Certificates (45):** L3AP listings across eight NUS schools/units are represented as professional non-degree options, with official course pages and an L3AP route. Credit stacking is described only as conditional where NUS publishes that progression.
- Non-credit short courses and general-interest certificates are outside the admissions study-option catalog. Minors and individual courses are not separate degree options.

The central OAM directory lists 60 majors and additional DDP/CDP/double-major choices. Common-admission majors are grouped under the application choice that admits them; the dossier links the qualification-specific prerequisite lists and explains when a major or additional degree choice is made. Current labels and awards are drawn from the NUS Bulletin AY2026/27 and the official faculty pages.

## Evidence files

- `dossier.json` is the authoring source for study options, routes, localized facts, source links, price coverage, and unknowns.
- `undergraduate_catalog_snapshot_20261205.json` records 23 OAM choices and the associated adult/special pathways.
- `postgraduate_catalog_snapshot_20261205.json` stores postgraduate titles, host school, admission type, intake/mode, and official programme links.
- `graduate_certificate_catalog_20261205.json` stores the 45 current credit-bearing Graduate Certificate titles, host units, and official detail links.
- `official_extract_20261204.md` records the initial admissions research and later catalogue cross-checks.

Verified facts use NUS and university-hosted sources only. Each programme keeps its own official page; program-specific academic rules, application dates, and costs are not collapsed into a false university-wide minimum. Admission likelihood is not estimated.

## Remaining verified gaps

- NUS does not publish one institution-wide undergraduate acceptance rate. The official Indicative Grade Profile is included as prior-offer guidance for A-Level and polytechnic applicants, not as a cut-off or probability.
- AY2027/2028 undergraduate and graduate tuition schedules are not yet published. AY2026/2027 values remain clearly cycle-labelled references; programme-specific fees link to the official page.
- The part-time Nursing Practice page gives an application period in February–April 2027 but labels it AY2026/2027; confirm the intended intake year with NUS Nursing.
- NUS Nursing still lists a 4.5-year Nursing (Honours) + MSc Biomedical Informatics concurrent path, but the linked application page shows a 2022 window; confirm current recruitment.
- Older official SCALE pages mention BTech Computing programmes, but the current undergraduate catalogue and 2026 application guide list BIT and BTech Engineering, not BTech Computing; confirm whether BTech Computing admits a new cohort.

## Validation

- `python backend/scripts/expand_light_dossier.py national-university-of-singapore-sg-singapore --check` — passed (`options=324, routes=18, facts=50, unknowns=6, structured=85, price_exceptions=294`).
- Focused backend checks cover dossier expansion, catalogue counts, official links, price coverage, and route-category handling for graduate, non-degree, and adult-entry programmes.
- `npm run audit:data`, `npm run check:i18n`, `npm run check:version`, `npm run check:encoding`, and `npm run check:tokens` passed after the current runtime build.
