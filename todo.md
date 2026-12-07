# Admissions work tracker

This file contains current scope, open decisions, and unfinished work. Completed implementation and verification history belongs in `CHANGELOG.md` and Git; source evidence belongs in the relevant university draft. Do not treat removed checkpoints or old test totals as current verification.

## Current scope and decisions

- The catalog plan covers the first ten universities in local catalog order, then the forty after them. The original deep-reviewed runtime batch is Massachusetts Institute of Technology, Imperial College London, Stanford University, and Nazarbayev University. NU is outside the first-ten ordering and was accepted separately. National University of Singapore is now integrated in the new light-dossier model across 324 options and 18 routes; its six evidenced fee/source/intake gaps are listed in its dossier coverage.
- Six first-ten institutions remain: Oxford, Harvard, and Cambridge research is paused; ETH Zurich, California Institute of Technology, and the University of Chicago are the next research batch after a bounded handoff.
- Forty institutions follow the first-ten cohort; NU is already accepted within that later cohort. In total, 45 catalog institutions still use the earlier admissions presentation.
- Keep unaccepted data outside runtime. Resume Oxford, Harvard, or Cambridge only after an explicit user request. Do not force MIT's structure onto another university.
- Use the [light dossier standard](docs/admissions-light-dossier.md) for future research. Follow the [per-university workflow](docs/admissions-product-model.md#per-university-research-and-update-workflow) and stop at the assigned stage boundary.
- The catalog study-level filter is an optional browsing preference. Do not infer a user's next education level.

## Current applicant-work follow-up

- Restore calendar navigation and ICS export for reviewed admissions contexts using only dated source facts, their published time zones, and applicant restrictions. Keep yearless windows yearless.
- Check that a Russian-speaking novice can choose among source-language program and route names and understand the next action; translated generic labels alone do not prove comprehension.
- Ask novice applicants to use the four deep-reviewed detail pages and NUS's new light-dossier page, record concrete confusion or missed information, and fix confirmed issues before extending the presentation to another batch. Automated checks do not replace this feedback.
- Before a release that changes admissions wording, have a fluent Kazakh reviewer check terminology and policy nuance.

## Open data quality work

- Find dated, institution-wide enrolment figures from Narxoz University and KIMEP University. Refresh historical counts when newer figures with comparable coverage are published. Al-Farabi Kazakh National University and L.N. Gumilyov Eurasian National University publish approximate or lower-bound figures; use exact counts for UniFit's research-focus indicator.
- The 12 earlier-format Kazakhstan acceptance-rate estimates did not verify against official sources on 2026-12-03 and are excluded from applicant-facing results. Add a rate only when the university publishes it or reports the applicant and admission counts for the same intake and scope.
- When converting each institution, distinguish the official application minimum from the latest recorded competitive cutoff or admitted-student results. Follow the [light dossier standard](docs/admissions-light-dossier.md).

## Hosting and data delivery (2026-11-24)

- Static public snapshot: implemented on 2026-11-24 — `.github/workflows/firebase-hosting.yml` builds `frontend/snapshot/` at deploy time with `backend/scripts/build_static_snapshot.py --include-assets` (pure Python stdlib, reusing backend projection logic) and enables `APP_STATIC_SNAPSHOT=1` via `scripts/build-firebase-env.mjs`. Public catalog cards, map points, per-university detail JSONs (`eng`/`rus`/`kaz`), translation packs, reference configs, reviewed `study-options`, and credited campus photos are served from Firebase Hosting without waking Render; UniFit, profile-scoped catalog costs, reviewed admissions-context assessments, exam/language validation, and live exchange rates remain on the FastAPI backend with profile data kept out of static files and shared caches.
- Memory limit: resolved for runtime storage on 2026-11-24 — the reviewed admissions catalog is now split into a compact `backend/data/admissions/index.json` (~391 KB) and per-institution files under `backend/data/admissions/institutions/<id>.json` loaded lazily into a bounded LRU cache (`MAX_LOADED_INSTITUTIONS = 6`), keeping startup, listing, map, detail, and unselected UniFit reads off full institution payloads as more institutions are converted.
- `backend/data/drafts/` stays in place: the per-institution admissions files under `backend/data/admissions/institutions/` record provenance paths and hashes into it, and the paused Oxford, Harvard, and Cambridge work lives there untracked. Splitting `universities_translations.json` by language would save about 7 MB and 50 ms, so it is not worth doing.

## Later catalog batches

- After the paused research is explicitly resumed and accepted, finish the next three first-ten institutions: ETH Zurich, California Institute of Technology, and the University of Chicago. NUS is now the first active light dossier. Track source snapshots, coverage, unique structures, evidence-backed gaps, and draft paths in their university folders.
- After the first-ten handoff, convert the remaining earlier-format institutions in reviewed batches using the same light dossier standard. Preserve institutional differences, provenance, conditions, and unknowns; do not start an all-catalog rewrite or activate unreviewed drafts.

## References

- [Admissions product model](docs/admissions-product-model.md)
- [Light dossier standard](docs/admissions-light-dossier.md)
- [Admissions work runbook](orchestrator.md)
- [Roadmap](docs/roadmap.md)
