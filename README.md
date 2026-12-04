<h1 align="center">
  <a href="https://unisearch.web.app/">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="frontend/images/darklogo.svg">
      <source media="(prefers-color-scheme: light)" srcset="frontend/images/whitelogo.svg">
      <img src="frontend/images/whitelogo.svg" alt="UniSearch" width="360">
    </picture>
  </a>
</h1>

<p align="center">
  <a href="https://github.com/mukhammedsh/unisearch/actions/workflows/tests.yml"><img src="https://github.com/mukhammedsh/unisearch/actions/workflows/tests.yml/badge.svg" alt="Tests"></a>
  <a href="https://app.codecov.io/github/mukhammedsh/unisearch"><img src="https://codecov.io/github/mukhammedsh/unisearch/graph/badge.svg" alt="Codecov"></a>
  <a href="https://www.bestpractices.dev/projects/14732"><img src="https://www.bestpractices.dev/projects/14732/badge" alt="OpenSSF Best Practices"></a>
  <a href="https://www.bestpractices.dev/projects/14732"><img src="https://www.bestpractices.dev/projects/14732/baseline" alt="OpenSSF Baseline"></a>
  <a href="https://securityscorecards.dev/viewer/?uri=github.com/mukhammedsh/unisearch"><img src="https://img.shields.io/ossf-scorecard/github.com/mukhammedsh/unisearch?label=openssf+scorecard&style=flat" alt="OpenSSF Scorecard"></a>
  <a href="package.json"><img src="https://img.shields.io/github/package-json/v/mukhammedsh/unisearch?filename=package.json" alt="Version"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-blue.svg" alt="MIT License"></a>
</p>

UniSearch is an open-source university discovery catalog for applicants. Browse without a profile, then optionally use your preferences to sort and compare universities. University pages bring study options, admissions requirements, costs, and funding information together with their official sources.

Facts can vary by program, applicant category, and entry cycle. UniSearch keeps those scopes visible where the source data supports them; catalog coverage varies by institution.

The hosted app at [unisearch.web.app](https://unisearch.web.app/) is the primary way to use UniSearch. The code is open so anyone can inspect it, contribute, or run a fork. Running it locally is meant for contributors and for people who host their own copy.

<p align="center">
  <a href="https://unisearch.web.app/"><strong>Open the app</strong></a>
  &nbsp; · &nbsp;
  <a href="#run-locally">Run locally</a>
  &nbsp; · &nbsp;
  <a href="CONTRIBUTING.md">Contribute</a>
</p>

## Contents

- [Explore the catalog](#explore-the-catalog)
- [How to read estimates](#how-to-read-estimates)
- [Privacy and profile data](#privacy-and-profile-data)
- [Run locally](#run-locally)
- [Configuration and deployment](#configuration-and-deployment)
- [Project structure and API](#project-structure-and-api)
- [Checks and tests](#checks-and-tests)
- [University data contributions](#university-data-contributions)
- [Policies and license](#policies-and-license)

## Explore the catalog

- **Discover:** Search and filter universities by location, cost, and other preferences. Browse in a list or on a map, and sort with optional profile-based UniFit recommendations. You can use UniFit with a subject, level, budget or preferences before adding test results; no exam-data confirmation is required. Reviewed card indicators explain subject availability, saved-route minimum checks and the budget basis actually used.
- **Compare:** Save universities and compare study options, requirements, costs, and funding information. Cost displays support multiple currencies.
- **Compare selected programs:** Two universities with rechecked data are compared on one page. Each column starts from the shared first-year application where one exists; choose a program in a column to compare its dates, requirements checklist, cost before aid and financial aid. Original currencies and source periods remain separate, and every row links to the university page for details. Use **Export to PDF** and choose the PDF destination in the browser's print dialog to save the current selections, published prices, and official source links. A pair is compared within one data group: universities whose data is not rechecked yet keep the earlier comparison with each other.
- **Browse study options:** Search, expand, and select compact program cards across university pages. Cards use available catalog details; their presence does not mean that an institution's admissions data has been reviewed. Selections restore after reloads and language changes.
- **Explore campus photos:** Open a university cover to view the photo at its stored size, scaled to fit smaller screens. Use the zoom buttons, mouse wheel, or pinch gesture to see details, then drag to move the enlarged image. With a keyboard, use `+` and `-` to zoom, Shift with the arrow keys to move, and `0` to reset. Where more photos are available, use the arrows, photo indicators, or a swipe to browse. Each photo shows its available source and license; covers without reusable images show a localized placeholder.
- **Use the deadline calendar:** Open Dates after selecting an application route, with a program where that route is program-specific. MIT and Stanford's institution-wide undergraduate routes do not require a major. Only exact published dates with a year enter the calendar; a past-cycle reference is shown with its cycle and offers no ICS download. ICS downloads retain sources and applicant restrictions, use the published time and timezone when available, and otherwise create an all-day reference. A stated time with an unconfirmed timezone cannot be exported precisely.
- **Compare prices:** Choose tuition or the study-and-living budget in filters; each catalog card shows that one price basis and sorting uses it too. Where compatible published tuition and living-cost estimates exist, the annual reference range combines them; living costs may come from a different year. The selected program, study level, and self-reported fee status narrow applicable ranges. Filters match individual tariff variants and living-cost intervals without filling gaps between them. With both currencies enabled, the conversion and original amount occupy separate lines; large converted amounts use compact notation. Tap, focus or hover the price's information control for the source period, living-cost year when known, fee scope, exclusions and any UniFit budget explanation. Full cost breakdowns remain on the university page. Your profile budget affects UniFit ranking; an explicit price range is a separate catalog filter. Unknown prices stay unknown, and potential aid is not deducted.
- **Review admissions:** On the four reviewed pages, program names follow the selected language, with the English original available for reference and MIT codes explained. Expand a program card for its study overview and official references, then choose or resolve its application route before opening requirements. A program with exactly one application route reads that route directly, without saving it; a program with several routes still needs a route choice. MIT and Stanford undergraduate routes can be read without declaring a major; Stanford CS keeps external, coterm, current-student, intermediate-MS and joint application paths distinct. Profile level and subject appear as removable search suggestions, and the full catalog remains available. A new search collapses the previous expanded result while keeping the selected program and path.
- **Read scoped details:** Reviewed pages summarize published tests, application windows, and dated reference budgets before their full source records. Additional references retain their own conditions; a reference-year budget does not confirm another entry year's price.
- **See the key facts first:** With an application route selected, the Admission tab opens with its key facts: which published minimums your profile meets and what evidence is still missing, the next application deadline (annual dates published without a year show their next occurrence, marked to confirm), the published annual price against your budget, and how funding is applied for. Explanations are written as plain guidance; maintainer research notes are not shown.
- **Explore Nazarbayev University:** Browse Foundation, undergraduate, graduate, professional, residency and non-degree offerings with their actual entry routes. Keep regular admission, financial support, mid-year entry and conditional residency separate; prices retain their academic-year or whole-program basis. From an undergraduate selection, open Edit selection to find a separate university-wide mid-year path; opening it clears the program rather than assuming program eligibility. NUET sections, Nursing NAT percentages, ALEKS and IFOM/USMLE reports use the existing profile evidence editor. Published unknowns and committee decisions remain visible, including options without an established independent application route. Dated micro-credential records remain available in Dates as references; a date in source text does not automatically qualify for calendar export.

- **Read MIT in your language:** All 191 catalogued study options have source-linked overviews in English, Russian and Kazakh, including internal/intermediate awards. Transfer dates retain their applicant restrictions; undergraduate funding shows CSS Profile/IDOC documents, priority dates and international instructions before full source records. FAFSA retains its domestic federal-aid eligibility condition. A degree without an established standalone application shows its official next step rather than an unusable selector.
- **Make it yours:** Choose English, Russian, or Kazakh, and use the system, light, or dark theme. Admissions text for MIT, Imperial College London, Stanford University and Nazarbayev University is translated; official quotations, qualification and test tables, and course and module titles stay in their original language.
- **Learn the terms:** The [Guide](frontend/guide.html) explains admissions requirements, exams, UniFit, minimum requirements match, and comparisons. Search the Guide from its header to find and open a topic in your reading language.

You do not need to complete a profile to browse the catalog or read university pages.

UniFit may show a dismissible note about the profile evidence available for ranking. The note does not block sorting or require exam results. Whether a particular published minimum is met is checked separately for the chosen application path.

The first time you choose UniFit sorting, a short tour highlights the preference sliders. Select the question mark in the UniFit preferences row to reopen it anytime.

## How to read estimates

- **UniFit** sorts the catalog using profile preferences and available university data. Some factors are estimates; unknown costs and possible aid are not treated as zero cost or a guaranteed discount.
- **Minimum requirements match** shows the share of measurable, published academic and language minimums met for the selected admission path. Missing evidence or a path with no measurable minimums produces no score. Even 100% does not establish that all admission conditions are satisfied. The result is not an admission probability or a funding prediction.

Admission checks show the published requirement alongside available profile evidence. A missing value means UniSearch has no applicable catalog fact; it does not mean the university has no such program, requirement, deadline, cost, or funding option. Historical admitted-score ranges and acceptance rates are separate facts, not predictions.

On reviewed pages, browse a program and choose its actual application path to read the relevant conditions. Browsing does not change your UniFit context until you save the application choice. The minimum-check summary stays visible; expand its details to distinguish missing profile evidence from source conditions that require separate review. Unsupported or unnamed source rules remain available without an invented test identity.

## Privacy and profile data

Profiles, favorites, and saved choices are stored in your browser. Profile data is sent to the API when needed for personalized calculations. UniSearch currently has no account login or cross-device profile sync. Read the [Privacy Policy](frontend/privacy.html) for details.

All profile fields are optional. Start with a subject, study level and annual budget. The profile study level fills the catalog's level filter, where you can change or clear it; a changed profile level fills it again. Choose grant or paid places with the catalog's Funding filter. Monetary inputs accept spaces between digit groups. Use the budget's currency control to open Settings. On phones, open Language & region to change currency. Changing currency converts the saved budget without saving unrelated profile drafts.

Open a section from the profile overview to view or edit its answers. The overview shows the saved budget and indicates when more exam results are available in the editor. On wider screens the section list stays in the sidebar beside the editor. On smaller screens, use the back arrow in the section header to return to the overview. Save changes in the active editor, or choose what to do with the draft before switching sections. Use the question mark beside Budget and funding, Grades and exams, or Languages to open the relevant guide article. The UniFit guide is also linked beside the UniFit sort in the catalog.

Use Add or Enter in a score editor to add a report to the profile draft, then Save to keep it on this device. Unadded reports survive interface-language changes and must be added or cleared before Save or Save and close. Clear draft abandons only the editor; Discard changes abandons all unsaved profile edits. Reset requires confirmation and is available on desktop and phones. Saving a general profile preserves university-specific choices saved in another tab; simultaneous edits to the same general profile fields use the last saved values.

## Run locally

This section is for contributors and self-hosting; applicants only need the hosted app.

The CI baseline is **Python 3.12** and **Node.js 20**. Install [uv](https://docs.astral.sh/uv/getting-started/installation/) before installing the backend dependencies. Run commands from the repository root.

### 1. Install dependencies

Install Node dependencies:

    npm ci

Create and activate a Python virtual environment:

**Windows / PowerShell**

    py -3.12 -m venv backend/.venv
    .\backend\.venv\Scripts\Activate.ps1

**macOS / Linux**

    python3.12 -m venv backend/.venv
    source backend/.venv/bin/activate

Install the locked backend dependencies:

    uv pip install --require-hashes --only-binary=:all: -r backend/requirements.lock

### 2. Configure the backend

Copy the example environment file, then set local options in backend/.env. If that file already exists, keep your settings instead of replacing it.

**Windows / PowerShell**

    Copy-Item backend/.env.example backend/.env

**macOS / Linux**

    cp backend/.env.example backend/.env

Unless you run a separate LibreTranslate service, set **ML_INTEREST_TRANSLATION_ENABLED=0** in backend/.env. Semantic ranking downloads the intfloat/multilingual-e5-base model on first startup; for an offline setup, set **ML_SEMANTIC_EMBEDDINGS_ENABLED=0** to disable it.

### 3. Start the app

Start the backend in one terminal and the frontend in another:

    npm run dev:backend
    npm run dev:frontend

Open the [local catalog](http://127.0.0.1:5501/index.html). The API defaults to http://127.0.0.1:8000. Set DOCS_ENABLED=1 in backend/.env to enable API documentation at http://127.0.0.1:8000/docs.

The development scripts detect backend/.venv automatically. On Windows, the backend does not use automatic reload; restart it after changing Python code. Stop each server with Ctrl+C in its terminal.

## Configuration and deployment

Set backend options in backend/.env. Start with [backend/.env.example](backend/.env.example); defaults and supported settings are defined in [settings.py](backend/app/core/settings.py). Frontend API URLs come from the existing runtime configuration, not hard-coded page addresses.

The hosted app runs on free tiers: Firebase Hosting serves the frontend, a Render web service runs the API, and Upstash provides Redis. The free API instance sleeps when idle and needs up to a minute to wake, so the frontend probes `/health` early, explains the wait, and shows the last catalog result saved in the browser (see [the architecture overview](docs/architecture.md#browser-side-resilience-for-a-sleeping-backend)). Render's 750 free instance hours per month cover one always-on service, so keep other free services out of the same workspace.

Docker Compose starts the backend and Redis; serve the static frontend separately. See [deployment and API security](docs/deployment_security.md) for hosting, reverse-proxy, CORS, and secret-handling guidance. Redis is optional for a basic local setup.

After the `FIREBASE_SERVICE_ACCOUNT_UNISEARCH_B3B5F` repository secret is configured, the [Firebase Hosting workflow](.github/workflows/firebase-hosting.yml) deploys the `unisearch` site on every push to `main`. The secret must contain a service-account JSON key for an account granted Firebase Hosting Admin and Service Usage API Keys Viewer roles.

## Project structure and API

| Path | Purpose |
| --- | --- |
| [frontend/](frontend/) | Vanilla JavaScript, HTML, CSS, and localized interface |
| [backend/app/](backend/app/) | FastAPI routes, Pydantic schemas, and application services |
| [backend/data/](backend/data/) | JSON catalog, admissions data, and university media |
| [scripts/](scripts/) and [backend/scripts/](backend/scripts/) | Development, validation, and data-maintenance tools |
| [tests/](tests/) and [backend/tests/](backend/tests/) | Frontend unit tests, Playwright scenarios, and backend tests |

Core API routes include:

- GET /universities and GET /universities/{id} for catalog and university details
- GET /universities/{id}/study-options for reviewed study options
- POST /universities/{id}/admissions-context to resolve a selected study option and application route against reviewed facts
- POST /universities/ai-sort for personalized ordering
- GET /currency/rates for currency conversion rates

Enable DOCS_ENABLED=1 locally to inspect request and response schemas at /docs. For architecture and admissions contracts, see [the architecture overview](docs/architecture.md), [the admissions product model](docs/admissions-product-model.md), and [the runtime API contract](docs/admissions-runtime-contract.md).

## Checks and tests

Run the quick repository checks from the root. Activate backend/.venv before running the data audit.

    npm run check:version
    npm run check:encoding
    npm run check:tokens
    npm run check:i18n
    npm run lint:backend
    npm run typecheck:backend
    npm run audit:data

For tests, install the development dependencies and the required Playwright browser:

    uv pip install --require-hashes --only-binary=:all: -r backend/requirements-dev.lock
    npx playwright install chromium

    npm run test:fast
    npm run test:backend -- test_name
    npm run test:unit -- filter
    npm run test:smoke
    npm run test:e2e:pr

The fast command runs frontend unit and backend tests. The smoke command adds the home-page browser check; the pull-request E2E command runs the Chromium browser suite. Install the full browser matrix with npx playwright install, then run npm run test:e2e:nightly. See [.github/workflows/](.github/workflows/) for CI jobs.

Browser tests start their own API on port 8010 with rate limiting and ML features off, and serve the frontend on port 5510 pointed at that API. A development server on ports 8000 and 5501 can keep running and is never reused. Set `UNISEARCH_E2E_BACKEND_PORT` to use another API port.

## University data contributions

Verified university facts must come from official university websites, official admissions pages, or university-hosted documents. Keep facts tied to the relevant program, applicant category, and admissions cycle, and retain source links and verification dates. Missing data is better than an unsupported assumption.

Start with [the university data workflow](CONTRIBUTING.md#university-data-changes). After changing runtime data, run npm run audit:data; after changing media, run npm run audit:images. The [admissions snapshot guide](backend/data/admissions/README.md) explains how the accepted catalog data is prepared and maintained.

## Policies and license

- [Contributing](CONTRIBUTING.md)
- [Code of Conduct](CODE_OF_CONDUCT.md)
- [Governance](GOVERNANCE.md)
- [Security Policy](SECURITY.md)
- [Support Information](SUPPORT.md)
- [Accessibility](ACCESSIBILITY.md)
- [Forking and reuse](docs/forking-and-reuse.md)
- [Privacy Policy](frontend/privacy.html)
- [Changelog](CHANGELOG.md)

The project source code is distributed under the [MIT License](LICENSE). University names, logos, and photographs belong to their respective owners and are not covered by the code license.
