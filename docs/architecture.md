# UniSearch System Architecture

This document provides a comprehensive overview of the UniSearch technical architecture, system components, data flows, and security model.

---

## 1. System Overview & Component Topology

UniSearch is a web application with a vanilla JavaScript frontend and a Python FastAPI API. It serves a source-backed university catalog, optional applicant-profile calculations, and localized program and admission information. Redis is an optional cache; semantic embeddings are available when the configured model is installed.

```mermaid
flowchart TD
    subgraph Client ["Client Layer (Browser)"]
        UI["Calm Academic UI\n(HTML5, Vanilla ES Modules, CSS Tokens)"]
        State["State Management\n(LocalStorage, URL Routing, SafeStorage)"]
        I18N["Client-side Localization\n(English, Russian, Kazakh)"]
    end

    subgraph Gateway ["Edge / Reverse Proxy Layer"]
        Proxy["Reverse Proxy / CDN\n(Deployment-specific TLS and request limits)"]
    end

    subgraph Backend ["Application Layer (FastAPI)"]
        MW["Security Middleware\n(Rate Limiter, Body Limit, CSP, Trusted Proxy Resolution)"]
        Routers["API Routers\n(catalog, reviewed admissions, exams, languages, currency, health, operations)"]
        UniFit["UniFit Composite Engine\n(Personalized Ranking, Sliders)"]
        RequirementsMatch["Minimum requirements match\n(Published Requirements Fit)"]
        ML["ML Semantic Service\n(Precomputed Vectors + Gemini Embeddings API)"]
    end

    subgraph Persistence ["Data & Cache Layer"]
        Redis[("Optional Redis Cache\n(Query and rate cache)")]
        Disk[("Source-Controlled JSON Catalog\n(Coverage varies by institution)")]
        Media["Media Assets\n(Credited Campus Photos, 16:9 Variants)"]
    end

    subgraph External ["External Interfaces"]
        CDN["unpkg\n(Pinned Leaflet assets)"]
        Tiles["OpenStreetMap\n(Map tiles)"]
        Rates["ExchangeRate-API\n(Currency rates)"]
        EmbeddingsAPI["Google Gemini Embeddings API\n(Short interest queries, when enabled)"]
        Telemetry["Sentry\n(Optional telemetry)"]
    end

    UI <--> |HTTP / JSON over HTTPS| Proxy
    Proxy <--> |Reverse Proxy (127.0.0.1:8000)| MW
    MW --> Routers
    Routers --> UniFit
    Routers --> RequirementsMatch
    UniFit <--> ML
    Routers <--> Redis
    Routers --> Disk
    Routers --> Media
    UI --> CDN
    UI --> Tiles
    Routers --> Rates
    ML --> EmbeddingsAPI
    Routers -.-> Telemetry
```

---

## Actors and External Interfaces

| Actor or interface | Purpose and data flow |
| --- | --- |
| Applicant or visitor | Browses public catalog data without an account. Optional profile evidence is kept in browser storage and sent to the API only when needed for a requested calculation or ranking. |
| Contributor and maintainer | Contributors propose source, code, documentation, or data changes through pull requests. Maintainers review and merge changes, administer access, and publish releases. |
| Browser to frontend | The browser downloads static HTML, JavaScript, CSS, and catalog media from the configured frontend host over HTTPS. |
| Browser to FastAPI | The frontend sends JSON requests to the runtime-configured API base. Main routes cover catalog search and details, admissions context, UniFit ranking, Minimum requirements match requirements fit, ROI, validation, and currency rates. Request and response behavior is described in [the API and admissions runtime contract](admissions-runtime-contract.md); CORS and deployment guidance are in [deployment security](deployment_security.md). `/docs` and `/openapi.json` are available only when `DOCS_ENABLED=1`. |
| Browser to unpkg and OpenStreetMap | The map loads version-pinned Leaflet assets from unpkg and map tiles from OpenStreetMap. Tile requests use catalog coordinates; applicant profile data is not sent to these providers. |
| FastAPI to ExchangeRate-API | When currency-rate retrieval is enabled, the backend requests exchange rates from the configured `CURRENCY_RATES_API_URL`. The request contains currency-rate parameters, not applicant profile evidence. |
| FastAPI to Redis | When configured, Redis stores bounded cache entries. Redis is not the authoritative catalog and can be disabled or unavailable without making it the source of application data. |
| FastAPI to Google Gemini Embeddings API | When semantic interest matching is enabled and a query misses the in-memory LRU cache, the backend sends only the normalized interest query string to the configured Gemini Embeddings endpoint (default `gemini-embedding-001`) and compares it locally against precomputed university vectors (`backend/data/university_embeddings.json`). Full applicant profiles are never sent. |
| FastAPI to Sentry | If `SENTRY_DSN` is configured, the backend sends filtered error and transaction telemetry. Default PII and local-variable capture are disabled, and sensitive fields are scrubbed before transmission. |
| Release workflow to GitHub | GitHub Actions builds versioned ZIP assets and a backend container image, publishes them to GitHub Releases and GHCR, and creates build-provenance attestations. |

The backend links users to official university sources but does not fetch arbitrary applicant-supplied URLs. Runtime hosts, the API base, currency provider, optional Redis, model location, and optional telemetry are deployment configuration rather than hardcoded application addresses.

---

## 2. Frontend Layer (Calm Academic Workspace)

The frontend uses **Vanilla JavaScript (ES Modules)**, HTML5, and CSS without a UI framework. Local development (`npm run dev:frontend`) and Playwright browser tests run directly from `frontend/` with no build step. For Firebase Hosting deploys, `npm run build:frontend` bundles and minifies `frontend/` into git-ignored `dist/frontend/` via `esbuild`, emitting content-hashed ESM code-split bundles (`assets/js/main-[hash].js` + lazy route chunks) and two hashed stylesheets per page (`assets/css/shared-[hash].css` + page bundle) while preserving the root `/sw.js`, unhashed `/env.js`, and inline CSP hashes.

### Key Architectural Modules

* **Router & Page Controller (`frontend/javascript/routes.js`):**
  Manages single-page application (SPA) routing, browser history (`pushState` / `popstate`), query parameter synchronization, and viewport lifecycle transitions.
* **Global Search Component (`frontend/javascript/components/navbar-search.js`):**
  Provides a debounced (180ms) autocomplete typeahead with keyboard navigation (arrow keys, Enter, Escape), matched alias badges, network status monitoring, and full mobile drawer overlay.
* **Localization Subsystem (`frontend/javascript/i18n.js` & `frontend/javascript/utils/locale.js`):**
  Dynamic client-side internationalization supporting English, Russian, and Kazakh without full page reloads. Strings live in flat JSON namespaces under `frontend/Localization/{eng,rus,kaz}/` (`common`, `catalog`, `university`, `compare`, `profile`, `guide`, `legal`). `namespacesForPage()` maps each route to `common` plus its own namespaces, and `ensureNamespaces()` loads them before translations are applied and the route controller starts (on first load, on SPA navigation, and for the active namespaces on a language switch); loaded packs are cached in memory and in `sessionStorage` under the pack revision. Keys read by modules shared across routes, including keys composed at runtime, belong in `common`. `t()`/`tFormat()` stay synchronous with an English fallback; `tPlural()` picks `one`/`few`/`many`/`other` forms through `Intl.PluralRules`. Views format numbers and dates for the interface language through `utils/ui-locale.js` (`intlLocale()`, `formatDate()`, `formatMonthYear()`; `intlLocaleFor()` in `utils/locale.js` for modules below i18n); Kazakh dates take their month names and order from `common.month.*` and `common.date.*`. `npm run check:i18n` validates JSON, key parity per namespace, duplicate and cross-namespace keys, placeholders, and the plural categories each language requires. Initial language resolution honors an explicit `?lang=` query parameter or saved manual choice first, defaults first-time visitors in Kazakhstan (by IANA time zone or `-KZ` locale region) to Kazakh, negotiates against the ordered `navigator.languages` list elsewhere, and falls back to Russian in CIS regions or English globally without locking automatic defaults into `localStorage`.
* **State Persistence (`frontend/javascript/utils/persistence.js` & `safe-storage.js`):**
  Safely syncs applicant preferences (GPA, exam scores, budget, currency choices, comparison trays) to browser `localStorage` with migration versioning and corrupted JSON recovery.
* **Design System & Styling (`frontend/css/shared/*`):**
  Adheres strictly to the **Calm Academic Workspace** specification (`docs/design-system.md`):
  - **Borderless by default:** Components use semantic surface shifts (`--bg` → `--surface-solid` → `--surface-soft`) and micro-elevation (`--shadow-xs`) rather than box borders.
  - **4/8-px spacing scale:** Strict layout rhythm without arbitrary margin/padding offsets.
  - **Theming:** Clean Light and Dark modes driven by CSS variables at the `:root` level, meeting WCAG 2.2 AA contrast standards.

---

## 3. Backend Layer (FastAPI API)

The backend is built with **Python 3.12+ and FastAPI**, using ASGI and Pydantic V2 request and response models.

The following tree lists the main request, admissions, and scoring modules; it is not a complete directory listing.

```
backend/app/
├── core/
│   ├── http_cache.py     # HTTP ETag and cache-control helpers
│   ├── security.py       # Sliding-window rate limiter, proxy resolution, CSP headers
│   ├── redis_store.py    # Robust Redis client with automatic fallback suppression
│   ├── settings.py       # Environment variable settings and parsing
│   └── observability.py   # Metrics collection, request duration tracking, structured logging
├── routers/
│   ├── _params.py        # Shared Annotated FastAPI filter dependency
│   ├── universities.py   # Catalog, search, map points, and UniFit ranking
│   ├── admissions.py     # Reviewed study-option and selected-context APIs
│   ├── exams.py          # Standardized exam validation & scoring bounds
│   ├── languages.py      # Language proficiency framework mappings
│   ├── currency.py       # Exchange-rate API
│   └── root.py           # Health probes (/health, /ready), ops admin endpoints
├── schemas/
│   ├── payloads.py       # General Pydantic V2 request & response contracts
│   ├── admissions.py     # Selected admissions-context contract
│   └── admission_evidence.py # Applicant evidence schemas
└── services/
    ├── admissions_store.py       # Thread-safe reviewed catalog store, SHA-256 validation, and LRU cache
    ├── admissions_costs.py       # Published reference cost selection and USD ranges from the reviewed catalog
    ├── admissions_catalog.py     # Reviewed study options, context resolution, and HTTP projections
    ├── admissions_assessment.py  # Source-backed requirements assessment
    ├── admissions_editorial.py   # Applicant-facing admissions copy and localization
    ├── admissions_reading.py     # Fills in what an admission context leaves no choice about, then assesses it
    ├── admissions_source.py      # Reviewed catalog and legacy record adapters for admissions facts
    ├── ai_scoring.py             # UniFit composite personalized ranking orchestrator
    ├── scoring_profile.py        # Profile context, exam/language normalization, and choice selection
    ├── price_quote.py            # Price quotes in US dollars and their budget fit
    ├── entry_cycle.py            # Reading an entry cycle such as "Fall 2027" from free text
    ├── scoring_requirements.py   # Legacy minimum-requirements fit and shared result labels
    ├── universities.py           # Catalog loading, filtering, search, and sorting orchestrator
    ├── university_costs.py       # University cost quotes, financial aid, acceptance rate, and size bands
    ├── university_coverage.py    # Program-scoped catalog coverage summaries
    ├── university_level_coverage.py # Level-scoped catalog coverage helpers
    ├── university_localization.py # Localized names, translation packs, and multilingual search aliases
    ├── university_majors.py      # Canonical major taxonomy and phrase matching
    ├── university_projection.py  # Schema normalization, public source URL sanitization, card and map projections
    ├── university_track_scores.py # Track program-mapping guards and score-profile percentile derivation
    ├── university_tracks.py      # Admission track normalization, product-scope filtering, and choice expansion
    ├── ml_scoring.py             # Multilingual neural embeddings & semantic vector search
    ├── search.py                 # Multi-criteria filtering, fuzzy normalization & sorting
    └── background_tasks.py       # Async startup sync, currency warmup, ML model initialization
```

### Request Lifecycle & Defense-in-Depth Pipeline

1. **Host Handling:** FastAPI does not validate `Host` against an allowlist, and the shipped Nginx example uses `server_name _`. Configure host restrictions at the deployment ingress when required.
2. **Payload Size Guard:** Rejects incoming request bodies exceeding 128 KiB (`REQUEST_BODY_MAX_BYTES`) with HTTP 413.
3. **Client IP Resolution (`request_client_ip`):** When `TRUST_X_FORWARDED_FOR=1` and the direct peer is trusted, walks `X-Forwarded-For` right-to-left. Trusted proxies come from `TRUSTED_PROXY_IPS`; private or local ranges are trusted only when `TRUST_PRIVATE_NETWORK_PROXIES=1`.
4. **Sliding-Window Rate Limiter:** Enforces IP-based rate limits (global requests and expensive calculation budgets) using memory-safe sliding window counters.
5. **Contract Enforcement:** Request payloads are deserialized and strictly validated against Pydantic models in `backend/app/schemas/payloads.py`. Invalid parameters trigger structured HTTP 422 errors.
6. **Security Headers Middleware:** Injects defensive headers into every HTTP response:
   - `Content-Security-Policy (CSP)`
   - `X-Content-Type-Options: nosniff`
   - `X-Frame-Options: DENY`
   - `Referrer-Policy: strict-origin-when-cross-origin`

---

## 4. Scoring & Intelligence Engine

UniSearch keeps personalized ranking separate from published-requirement checks. Neither system represents an admission outcome or funding decision.

```mermaid
sequenceDiagram
    autonumber
    actor User as Applicant
    participant Client as Frontend (SPA)
    participant API as FastAPI Backend
    participant Cache as Ranking Cache
    participant ML as ML Embeddings (e5)
    participant Engine as UniFit

    User->>Client: Sets preferences for study focus, selectivity, location and finance
    Client->>API: POST /universities/ai-sort (Profile, Weights)
    API->>Cache: Check Query Cache Key (Hash of Profile + Weights)
    alt Cache Hit
        Cache-->>API: Return Cached Ranked Universities
    else Cache Miss
        API->>ML: Vectorize interest text
        ML-->>API: Dense Query Embedding Vector
        API->>Engine: Calculate UniFit ranking components
        Note over Engine: Available profile, preference, requirement, cost, and semantic inputs
        Engine-->>API: Ranked results with available explanations
        API->>Cache: Store with the configured cache lifetime
    end
    API-->>Client: JSON Payload (Ranked Universities)
    Client-->>User: Render Borderless Cards with Fit Badges
```

### A. UniFit (Composite Personalized Ranking)
Implemented in `backend/app/services/ai_scoring.py`, UniFit ranks catalog options using the applicant's selected profile context, preference weights, and available cost, academic, language, interest, and semantic inputs. Unavailable components are omitted rather than filled with invented values. UniFit is a sorting aid, not an admission probability or an aid prediction.

### B. Minimum requirements match

Minimum requirements match reports the percentage of evaluable, published academic and language minimum checks met for the applicable admission choice. Its denominator excludes evidence-presence checks, funding conditions, and nonnumeric or holistic requirements. It is a requirements-fit measure, not a probability of admission, overall eligibility decision, or funding prediction.

The user-facing name has changed; internal scoring and saved-state identifiers remain supported. For reviewed institutions, `POST /universities/{university_id}/admissions-context` returns a source-backed assessment for the selected study option, application route, and applicant context. UniFit ranking calls `ai_scoring.estimate_uni_chance`, which asks the university's admissions source to assess requirements fit. The standalone `/uni-chance` HTTP route is retired. Missing required evidence, unresolved numeric applicability, an unsupported numeric minimum, an unreviewed route, or a route with no measurable published minimums produces no percentage. A known unmet measurable minimum may produce zero. Published admitted-score ranges and acceptance rates remain separate context and do not generate or adjust this percentage. See the [admissions product model](admissions-product-model.md#scoring-meaning-and-unresolved-decisions) and [runtime contract](admissions-runtime-contract.md) for its evidence and response contract.

The same admissions source supplies study option titles to semantic matching and public admissions fields and coverage to university responses. Reviewed requirements fit uses the catalog assessment and completes saved choices through `admissions_reading.py`. Earlier records use the legacy assessment in `scoring_requirements.py`.

### C. ML Semantic Matching (Gemini Embeddings)
Implemented in `backend/app/services/ml_scoring.py` and `backend/app/services/gemini_embeddings.py`:
* Uses precomputed L2-normalized university vectors stored in `backend/data/university_embeddings.json` (built via `npm run build:embeddings`) and embeds short user interest queries on demand via Google Gemini Embeddings (default `gemini-embedding-001`, configurable through `ML_SEMANTIC_EMBEDDINGS_MODEL`), with an in-memory LRU query cache.
* Enables multilingual semantic query matching (e.g. an applicant querying in Russian or Kazakh naturally matches English and German program descriptions) without loading PyTorch or transformer weights into backend memory.
* **Unavailable Mode:** If semantic embeddings are disabled, `GEMINI_API_KEY` or `university_embeddings.json` is missing, or the upstream API request fails or times out, the API reports `unavailable` mode. It does not silently substitute lexical matching for a missing semantic result.

---

## 5. Data Architecture & Caching Strategy

### Data Storage Model
* **Catalog (`backend/data/`):**
  Stored as structured JSON files under source control. The active split admissions snapshot (`backend/data/admissions/index.json` plus lazy-loaded per-institution files in `backend/data/admissions/institutions/`) contains four reviewed institutions; the other 46 retain their earlier admissions presentation until their own dataset is accepted. Coverage varies by institution and program; missing facts remain unknown rather than being inferred. Admission facts are scoped to their source, program, applicant route, and cycle where published. Research drafts stay outside runtime.
* **Asset Directory (`backend/data/university_assets/`):**
  - Campus thumbnails: 16:9 WebP and JPEG images generated in multiple responsive resolutions.
* **Data Auditing (`npm run audit:data`):**
  Checks local data structure, required fields and asset references. It does not visit official pages. Run affected HTTP source checks separately and review the source content when its facts or scope change.

### Redis Caching Layer (`app/core/redis_store.py`)
* **Key Prefixes:** Cache entries and rate-limiter keys use `REDIS_PREFIX`, which defaults to `unisearch`; it does not add an environment name automatically. Set a unique prefix for each deployment when environments share a Redis instance.
* **Graceful Failure:** Cache helper exceptions are swallowed and returned as misses or failed writes; `redis_store.py` does not log them. Callers can recompute data after a cache miss.
* **Ping Caching:** Redis connectivity status is cached for 5 seconds. `/ready` and `/ops/runtime` request a fresh check.

### Browser-side Resilience & Deploy-time Static Snapshot
The backend can run on a free host that sleeps when idle and needs up to a minute to wake. The frontend avoids cold-start waits for public browsing without duplicating data logic:
* **Deploy-time static snapshot (`backend/scripts/build_static_snapshot.py`, `frontend/javascript/utils/static-snapshot.js`, `frontend/javascript/pages/universities/snapshot-filter.js`):** Generated during Firebase Hosting deploys (`npm run build:snapshot` / `python3 backend/scripts/build_static_snapshot.py --include-assets`) into git-ignored `frontend/snapshot/` and copied into `dist/frontend/snapshot/` by `npm run build:frontend` using the backend's own projection code (Python stdlib only), enabled on hosted builds via `APP_STATIC_SNAPSHOT=1`. It serves public catalog cards, map points, per-university details (`eng`/`rus`/`kaz`), translation packs, reference configs (`locations`, `exams-config`, `languages-config`), reviewed study options, and credited campus images directly from Firebase CDN. Each catalog entry carries the US-dollar ranges of its prices, converted at build time by `price_quote.py`, so the snapshot price filter and price sort compare numbers and never convert currencies in the browser; the loader accepts only a manifest and catalog whose `schema_version` matches its own. Applicant profile data is never written to static files; UniFit ranking (`POST /universities/ai-sort`), profile-scoped catalog cost overrides (`POST /universities/profiled`), reviewed admissions-context assessments (`POST /universities/{id}/admissions-context`), exam/language validation, and live currency rates continue to use the FastAPI backend.
* **Wake-up probe (`components/backend-wake.js`):** Pages that use the API call `GET /health` once per session window (4 minutes) with low fetch priority. When the static snapshot is active on public browsing pages, the wake-up probe runs silently without blocking public data; when an API-backed view waits longer than 3.5 seconds, a status banner explains the wait, retries every 15 seconds up to six probes, and asks the active page to refetch once the API recovers.
* **Service worker (`sw.js`, `javascript/sw-worker.js`):** Caches same-origin static snapshot JSON (`/snapshot/**`) in the static cache, snapshot campus images (`/snapshot/assets/**`) in the image cache, and `GET` API reads (including a cross-origin backend) via stale-while-revalidate. The page registers the worker as `sw.js?api=<backend origin>&v=<app version>`, so each release has its own caches. `POST` requests, which carry the visitor profile, are never cached.
* **Last catalog result (`pages/universities/stale-list-cache.js`):** When a catalog list or UniFit request still needs the API (`POST /universities/profiled` or `POST /universities/ai-sort`), the browser keeps the last four successful results (keyed by a hash, tied to the app version, valid for seven days) and displays the saved copy if the API takes longer than 1.5 seconds (without storing transient UniFit warnings).

---

## 6. Observability, Health & Startup Lifecycle

UniSearch provides health probes, optional request metrics, and protected operations endpoints:

* **`/health`:** Lightweight liveness check. Returns the service status and version; it does not report uptime.
* **`/ready`:** Checks that the universities, languages, and exams datasets are loaded. It reports Redis status but does not fail readiness when Redis is unavailable, and it does not check ML availability.
* **`/metrics`:** When `METRICS_ENABLED=1` and the Instrumentator dependency is available, the configurable `METRICS_PATH` (default `/metrics`) exposes its standard request metrics. No custom cache or rate-limit counters are registered; metrics are disabled by default.
* **Ops endpoints:** The only routes are `GET /ops/runtime` and `POST /ops/warmup`. `/ops/*` requests require the configured `OPS_ADMIN_TOKEN`; when it is unset, they return 404.
* **Background Startup Warmup (`app/services/background_tasks.py`):** When `AUTO_WARMUP_ON_STARTUP` is enabled (default), a background task loads university, language, and exam data and currency rates. ML warmup is skipped by default (`WARMUP_ML_ON_STARTUP=0`).

---

## 7. Verification & Testing Strategy

The repository enforces progressive, layered testing:

| Test Layer | Framework | Scope and trigger |
| --- | --- | --- |
| **Backend Unit & API** | Python `unittest` + `TestClient` | Routers, scoring, Redis integration, security middleware, and schemas; required on PRs. |
| **Frontend Unit** | Node.js test runner | Formatting, search, localization, persistence, and DOM behavior; required on PRs. |
| **Browser Integration** | Playwright | Chromium applicant and catalog journeys; required on PRs. A broader browser matrix runs nightly. |
| **Security Analysis** | GitHub CodeQL, npm audit, pip-audit, and Trivy | CodeQL and dependency audits run on PRs. Trivy scans repository files for secrets and configuration; it is not a container-image vulnerability scan. |
| **Repository Checks** | GitHub Actions and SonarCloud | Version, encoding, tokens, localization, data, production bundle build & size budgets (`npm run check:bundle-budget`), and quality checks; required statuses are configured on the primary branch. |
| **Fuzzing** | Google ClusterFuzzLite / Atheris | Fuzzes selected backend paths on PRs and runs on a schedule. |
