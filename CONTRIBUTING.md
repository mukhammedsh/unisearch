# Contributing to UniSearch

UniSearch is primarily a maintainer-led project with community contributions. External contributions are welcome when they are small, focused, and easy to review. For decision-making procedures, contributor roles, and project sustainability, see [GOVERNANCE.md](GOVERNANCE.md). All participants are expected to adhere to our [Code of Conduct](CODE_OF_CONDUCT.md).

## Before You Start
- Check the nearest existing implementation before adding a new pattern.
- Keep changes narrow. Avoid mixing feature work, refactors, formatting churn, and data updates in one PR.
- Follow the [admissions product model](docs/admissions-product-model.md): cover undergraduate, master's, doctoral, and professional study, and keep facts scoped to the relevant program and applicant route.
- Do not add dependencies unless they solve a clear problem and fit an open-source project.

## Dependency Management

Choose a dependency only when the standard library or an existing project dependency cannot do the job. Before adding one, review its upstream source, maintenance activity, license, and known security advisories; record any required attribution in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

- JavaScript dependencies are declared in `package.json` and resolved in `package-lock.json`. Use npm to add or update them; do not edit the lockfile by hand.
- Python inputs are maintained in `backend/requirements.txt` and `backend/requirements-dev.txt`. Regenerate the hashed locks with the repository's pinned Python target:
  ```bash
  uv pip compile backend/requirements.txt --universal --python-version 3.12 --generate-hashes --output-file backend/requirements.lock
  uv pip compile backend/requirements-dev.txt --universal --python-version 3.12 --generate-hashes --output-file backend/requirements-dev.lock
  ```
- Install from the lockfiles with `npm ci` and `uv pip install --require-hashes`; do not install unpinned dependency versions in CI or releases.
- In the PR description, explain why a new direct dependency is needed and identify its source and license.

## Local Setup
Install [uv](https://docs.astral.sh/uv/getting-started/installation/) before setting up the Python environment.

```bash
npm install
cp backend/.env.example backend/.env
cd backend
python -m venv .venv
cd ..
```

PowerShell activation:
```powershell
.\backend\.venv\Scripts\Activate.ps1
```

macOS/Linux activation:
```bash
source backend/.venv/bin/activate
```

Then install backend dependencies and start both servers:
```bash
uv pip install --require-hashes --only-binary=:all: -r backend/requirements.lock
npm run dev:backend
npm run dev:frontend
```

## Frontend Changes
- Keep user-facing strings localized in the JSON namespaces under `frontend/Localization/eng/`, `frontend/Localization/rus/` and `frontend/Localization/kaz/`. Put a key in the namespace of the route that uses it, or in `common.json` when several routes read it. Use `tPlural()` with `one`/`other` (plus `few`/`many` for Russian) forms for counts.
- Keep light and dark themes working.
- Use Heroicons through `frontend/javascript/icons.js`.
- Do not hardcode backend URLs; use the existing runtime config flow through `frontend/env.js` and `frontend/config.js`.
- Preserve keyboard-friendly behavior and accessible labels for interactive controls.

## Backend and API Changes
- Keep API contracts explicit in `backend/app/schemas/`.
- Update frontend callers when an API contract changes.
- Add or update focused backend tests for changed behavior.
- Do not expose raw technical errors to users through frontend flows.

## University Data Changes
- Follow the stages in [todo.md](todo.md): research and review the draft data, integrate the accepted batch, then verify its applicant journey. Massachusetts Institute of Technology, Imperial College London, Stanford University and Nazarbayev University are active in the reviewed catalog. Transfer later institutions in accepted batches. Oxford, Harvard and Cambridge drafts remain paused and inactive. Model each institution's own structure and retain sourced exceptions even when the current runtime cannot assess them automatically.
- Use official university pages, official admissions pages, or official university-hosted PDFs/reports only.
- Do not use aggregators, marketing summaries, or inferred facts for verified fields.
- Prefer empty fields over invented data.
- Keep display names as full university names; put abbreviations, short names and other acceptable names only in `backend/data/university_name_variants.json`, per language as official name, main abbreviation, short name, abbreviations and alternatives (they feed search and map marker labels; the official name must equal the stored full name).
- During draft collection, validate draft structure, relationships, coverage, and affected official sources directly. The runtime audit does not prove completeness or validate drafts it does not read. Do not apply drafts through the runtime synchronization scripts before Stage 2 integration.
- For common institution facts and the retained admissions contract of the other 46, the synchronization commands are:
  ```bash
  python backend/scripts/apply_official_facts.py --verified-at YYYY-MM-DD
  python backend/scripts/apply_official_admissions.py
  npm run audit:data
  python backend/scripts/audit_universities_data.py --check-http --http-timeout 10
  ```
- For a fact update, recheck the affected official URLs. Reserve the full `--check-http` scan above for a data release.
- Rows with `admissions_catalog_id` are owned by the activated admissions snapshot. Legacy synchronization must not recreate their program, category, academic acceptance-rate or finance policy fields. Maintain reviewed study/admissions facts through [snapshot preparation and activation](backend/data/admissions/README.md), preserve source periods and conditions, and rerun the affected assessment mappings when source content changes. The [retired history](backend/data/history/README.md) is not a runtime input.

## Checks
Run the smallest relevant check before a PR:

```bash
npm run fix:encoding
npm run check:encoding
npm run check:i18n
npm run audit:data
npm run test:backend
npm run test:e2e:pr
npm run test:all
```

Use `npm run test:all` for broad behavior changes.

For visible UI changes, include screenshots or notes for the relevant desktop and mobile widths, and mention whether light and dark themes were checked.

Every PR must pass the required branch checks before it can merge. These include backend and browser tests, repository hygiene, dependency auditing, CodeQL for JavaScript and Python, Trivy repository checks, repository guards, SonarCloud, and DCO. Fuzzing and the full browser matrix also run on their configured path or scheduled triggers. The workflow files under `.github/workflows/` define the current triggers and commands.

Changes to behavior, API contracts, data processing, persistence, or security controls must add or update automated tests for the changed behavior. Documentation-only changes do not need artificial tests.

## PR Expectations
- Describe what changed and why.
- List the checks you ran.
- Mention any checks you could not run.
- Keep screenshots or short notes for visible UI changes.
- Do not include secrets, local paths, personal IPs, `.env` files, cookies, logs, or generated dumps.
- Add a DCO sign-off to every commit in the PR. Use `git commit -s` to append `Signed-off-by: Full Name <email>`; the repository owner must install the [DCO GitHub App](https://github.com/apps/dco) for this repository and require its status before merging, so it can verify that each sign-off matches the commit author. Read the [Developer Certificate of Origin](https://developercertificate.org/) before signing.
