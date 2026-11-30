# MigrationGuard build progress

## Project objective

Build an understandable, portfolio-quality developer tool that analyzes PostgreSQL migrations, optionally tests them in disposable Docker databases, and reports only evidence it can support.

## Current development status

- **Current focus**: Day 15–16 Finalization & Cleanup.
- **Active development day**: Day 14 of 16 — Quality & Security Hardening Complete.

---

## Detailed Milestone Status

### ✅ Completed Milestones

#### Day 1, Milestone 1 — Architecture and safety plan
- Inspected the workspace and toolchain (Node.js `v24.17.0`, Git `2.54.0`).
- Documented application architecture, security boundaries, visual palette, and technical risks in `docs/ARCHITECTURE.md`.
- Added `.env.example` template and `.gitignore` rules.
- Added project `README.md`.

#### Day 1, Milestone 2 — Next.js application scaffold
- Created Next.js 16 application with React 19 and strict TypeScript.
- Configured ESLint 9, root layout, and package scripts (`dev`, `build`, `start`, `lint`, `typecheck`, `test`).
- Pinned `pnpm@10.26.1` via Corepack with committed `pnpm-lock.yaml`.
- Created `docs/DEPENDENCIES.md` inventory documenting every package, purpose, and lifecycle commands.

#### Day 1, Milestone 3 — Migration editor and design system
- Built the responsive migration review workspace in `src/components/migration-editor.tsx`.
- Established warm developer design system tokens in `src/app/globals.css` (`#f5f2ec` canvas, `#1c1c1a` ink, `#0f766e` teal accent).
- Added character counter, draft state indicators, and keyboard skip-navigation.

#### Day 2, Milestone 1 — Backend API foundation & Docker configuration
- Added `docker-compose.yml` for local PostgreSQL 16 containerization with health checks and volume persistence.
- Added `docs/DATABASE.md` documenting the separation between persistent application storage and disposable test databases.
- Added `src/lib/config.ts` providing type-safe runtime environment validation and production host guardrails (`isLikelyProductionUrl`).
- Added `src/app/api/health/route.ts` providing a lightweight system status endpoint.
- Added `src/app/api/analyze/route.ts` providing the server-side migration analysis endpoint with JSON validation and payload size protection.
- Added automated unit tests in `tests/config.test.ts` and `tests/api.test.ts`.

#### Day 2, Milestone 2 — Full-stack integration, UX states & Approach page
- Connected `src/components/migration-editor.tsx` to `/api/analyze` using asynchronous `fetch`.
- Added loading state (`isAnalyzing`), disabled button states, and accessible `.alert-error` banners for API error handling.
- Eliminated the homepage 404 broken link by creating a dedicated, responsive Next.js page at `src/app/approach/page.tsx`.

#### Day 2, Milestone 3 — PostgreSQL Client Driver & Application Schema
- Installed `pg` (v8.23.1) and `@types/pg` dev dependency for application database connectivity.
- Built connection pool module in `src/lib/db.ts` with `getPool()`, `query()`, `checkDatabaseHealth()`, and `closePool()`.
- Implemented graceful offline fallback: if local PostgreSQL is unreachable, health check safely reports offline status with 2s timeout without throwing or crashing the server.
- Built `src/db/schema.sql` defining the `migration_reviews` table for storing submitted migrations, severity counts, and structured JSON findings.
- Connected database health status into `GET /api/health`.
- Added automated unit tests in `tests/db.test.ts` (total 20/20 automated tests passing).

#### Day 3, Milestone 1 & 2 — Deterministic SQL analysis rules & unit testing
- Built client-side & server-side deterministic analysis engine in `src/lib/analysis.ts`.
- Rules detect 6 core risk patterns: `DROP TABLE`, `DROP COLUMN`, `ALTER COLUMN TYPE`, `NOT NULL` additions, unvalidated constraints, and non-concurrent indexes.
- Added comment masking (`--`, `/* */`) and string literal masking.
- Fixed line-extraction bug in `evidenceAt` to capture full statement lines.
- Set up zero-dependency Node.js test runner (`node:test` + `--experimental-strip-types`) with passing tests in `tests/analysis.test.ts`.

#### Day 3, Milestone 3 — SQL Statement Tokenization & Boundary Enhancements
- Improved `maskCommentsAndStrings()` in `src/lib/analysis.ts` to mask PostgreSQL dollar-quoted blocks (`$$...$$` and `$tag$...$tag$`) while preserving line numbers and character offsets.
- Extracted `splitStatements()` helper so statement boundaries ignore semicolons inside strings, comments, and dollar-quoted blocks.
- Fixed `analyzeMigration()` to report all occurrences of a rule across multiple statements rather than stopping at the first match, and updated React keys in `src/components/migration-editor.tsx`.
- Added 4 deterministic PostgreSQL rules: `DROP SCHEMA` (`high`), `TRUNCATE` (`high`), volatile `ADD COLUMN ... DEFAULT` expressions (`medium`), and `DISABLE TRIGGER` (`low`), plus `.finding-low` styling in `src/app/globals.css`.
- Expanded `tests/analysis.test.ts` with 6 new test cases (26/26 automated tests passing).

#### Day 4, Milestone 1 — Risk Categorization & Results Presentation
- Added `RiskCategory` (`"destructive" | "locking" | "data-integrity"`) and `AnalysisSummary` types plus `summarizeFindings()` helper in `src/lib/analysis.ts`.
- Updated `POST /api/analyze` (`src/app/api/analyze/route.ts`) to include `summary` counts by severity and category.
- Updated `src/components/migration-editor.tsx` and `src/app/globals.css` with interactive severity filter chips (`All`, `High`, `Medium`, `Low`), category tags on each finding, severity-colored badges, and a restrained green pass indicator when 0 risks match.
- Expanded `tests/analysis.test.ts` and `tests/api.test.ts` to verify categories and summary counts (27/27 tests passing).

#### Day 4, Milestone 2 — Sample Presets & Workspace Health Status
- Extracted migration presets into `src/lib/presets.ts` (`Safe addition`, `Locking risks`, `Destructive & integrity`) for one-click review and interview demonstrations.
- Added a subtle live system health indicator in `src/components/migration-editor.tsx` querying `GET /api/health` on mount with `AbortController` cleanup, reporting API readiness and PostgreSQL connection state without blocking static analysis.
- Added preset bar styling and responsive status alignment in `src/app/globals.css`.
- Added unit tests in `tests/presets.test.ts` verifying every preset's size and expected risk output (31/31 tests passing).

#### Day 6, Milestone 1 — Isolated PostgreSQL Runner Foundation (Docker Sandbox)
- Created `src/lib/execution/baseline.ts` with a realistic sample schema (`users`, `customers`, `orders`, `legacy_sessions`, `audit_events`) and seed rows for disposable test runs.
- Created `src/lib/execution/docker-runner.ts` implementing `checkDockerAvailability()` and `runMigrationInSandbox()` using `execFile`/`spawn` argument arrays (zero shell interpolation), `--network none` isolation, `--memory 256m` / `--cpus 1` limits, execution timeouts, and guaranteed `finally` container cleanup (`docker rm -f`).
- Created `POST /api/execute` (`src/app/api/execute/route.ts`) with JSON validation, payload size protection (`413`), and clean `503` reporting when Docker is unavailable.
- Added comprehensive unit & endpoint tests in `tests/execution.test.ts` (39/39 tests passing).

#### Day 6, Milestone 2 — Connect Isolated Execution UI & Health Reporting
- Updated `GET /api/health` (`src/app/api/health/route.ts`) to check `checkDockerAvailability()` in parallel with `checkDatabaseHealth()`.
- Updated `tests/api.test.ts` to assert `docker.available` and `docker.message` in `/api/health`.
- Updated `src/components/migration-editor.tsx` and `src/app/globals.css` with:
  - Live `Docker ready` / `Docker offline` status in the workspace header.
  - **"Test in Docker"** action button wired to `POST /api/execute`.
  - Clearly separated **Execution Observations** panel displaying measured duration, baseline status, cleanup verification, PostgreSQL stderr errors, or honest Docker-unavailable notice without fabricating metrics.

#### Day 9, Milestone 1 — Evidence-Based Safety Reports
- Created `src/lib/reports/report-builder.ts` with `buildSafetyReport()` and `formatReportAsMarkdown()`, strictly separating `inferred-static-rules` from `measured-docker-sandbox` facts and deduplicating `recommendedActions`.
- Added an exportable **Safety Report** section in `src/components/migration-editor.tsx` and `src/app/globals.css` with **Copy Markdown** and **Download .md** actions.
- Added automated unit tests in `tests/reports.test.ts` covering verdicts, deduplicated recommendations, Docker unavailability, and Markdown output (44/44 tests passing).

#### Day 11, Milestone 1 — Optional Server-Side AI Explanations
- Created `src/lib/ai/explainer.ts` with `buildExplanationPrompt()` and `generateAiGuidance()`, grounding prompts strictly in submitted SQL, static findings, and measured execution observations.
- Added graceful fallback when `OPENAI_API_KEY` is unset (`status: "unconfigured"`) or when the provider returns HTTP errors/malformed JSON (`status: "error"`).
- Created `POST /api/explain` (`src/app/api/explain/route.ts`) with JSON validation and payload size protection (`413`).
- Added an **AI Guidance (optional)** panel in `src/components/migration-editor.tsx` and `src/app/globals.css` with **Explain with AI** button and advisory disclaimer.
- Added automated unit & route tests in `tests/ai.test.ts` (49/49 tests passing).

#### Day 13–14, Milestone 1 — Quality, Security & Documentation Audit
- Added `tests/security.test.ts` verifying command-injection prevention (SQL passed strictly via `stdin`, never CLI args), 50 KB+ valid payload handling, empty input rejection on `/api/execute`, and `isLikelyProductionUrl` edge cases (53/53 tests passing).
- Updated `README.md` with complete, honest documentation covering features, stack, architecture diagram, environment variables, setup, verification commands, and current limitations.

---

### ⏳ Current Pending Milestone

#### Day 15–16, Final Milestone — Final Verification & Temporary Progress Cleanup
- Run full end-to-end verification (`test`, `lint`, `typecheck`, `build`).
- Perform final Day 16 cleanup: ensure all essential documentation is in permanent files, delete `.progress/BUILD_PROGRESS.md` and the empty `.progress/` directory, and verify `AGENTS.md` and all source files remain intact.

---

## Important architecture decisions

- **Three Pillars**: Strict separation between Static Findings, Execution Observations, and AI Guidance.
- **Monolithic Next.js Structure**: Keep UI, server endpoints, and analysis rules in one repository for interview clarity.
- **Safe Database Boundaries**: Untrusted SQL is never executed against application or production databases; testing will target only disposable Docker containers.
- **Zero-Dependency Testing**: Use Node.js built-in `node:test` and `node:assert/strict` with native TypeScript strip-types (`--experimental-strip-types`).
- **Production Host Guardrail**: Server rejects database connection attempts to external/cloud hosts (`isLikelyProductionUrl`).

## Technologies and dependencies

- **Framework**: Next.js 16.4.6, React 19.3.1, React DOM 19.3.1
- **Language**: TypeScript 5.9.3 (strict mode, ES2022)
- **Package Manager**: pnpm 10.26.1 via Corepack
- **Testing**: Node.js built-in test runner (`node:test`, `node:assert/strict`)
- **Linting**: ESLint 9.39.5 (`eslint-config-next`)
- **Infrastructure**: Docker Compose (`postgres:16-alpine`)

## Key files and responsibilities

| File | Responsibility |
| --- | --- |
| `AGENTS.md` | Master project requirements, workflow rules, architecture standards, and schedule. |
| `.progress/BUILD_PROGRESS.md` | Temporary build progress and milestone tracker across sessions. |
| `docker-compose.yml` | Local PostgreSQL 16 container definition with health check and volume. |
| `docs/ARCHITECTURE.md` | Application structure, safety model, visual palette, and technical risks. |
| `docs/DATABASE.md` | Database and Docker operational guide and safety boundaries. |
| `docs/DEPENDENCIES.md` | Dependency inventory and test runner documentation. |
| `.env.example` | Safe local environment-variable contract. |
| `README.md` | Project overview, verification commands, and documentation entry point. |
| `package.json` | Project scripts, package configuration, and package-manager version. |
| `src/app/` | Next.js pages, API route handlers, layout, and responsive styles. |
| `src/app/approach/page.tsx` | Dedicated approach and architecture explanation page. |
| `src/components/migration-editor.tsx` | Interactive, accessible SQL editor connected to backend API. |
| `src/lib/db.ts` | PostgreSQL connection pool, queries, and safe health probing. |
| `src/db/schema.sql` | Application database schema for storing migration analysis history. |
| `src/lib/config.ts` | Type-safe runtime environment configuration and safety checks. |
| `src/lib/ai/explainer.ts` | Optional server-side AI guidance grounded in static and measured evidence. |
| `src/lib/reports/report-builder.ts` | Combines static findings and measured observations into structured reports and Markdown. |
| `src/lib/execution/baseline.ts` | Sample baseline schema and seed rows for disposable PostgreSQL tests. |
| `src/lib/execution/docker-runner.ts` | Isolated Docker PostgreSQL runner with timeouts, network isolation, and cleanup. |
| `src/lib/presets.ts` | Curated sample SQL migration presets for one-click testing. |
| `src/lib/analysis.ts` | Deterministic migration risk rules, evidence extraction, and finding types. |
| `tests/analysis.test.ts` | Automated unit test suite verifying deterministic SQL risk analysis. |
| `tests/execution.test.ts` | Automated tests for Docker sandbox runner, timeouts, cleanup, and `/api/execute`. |
| `tests/presets.test.ts` | Automated tests verifying sample migration presets and risk outputs. |
| `tests/config.test.ts` | Automated tests for environment variable parsing and production URL checks. |
| `tests/api.test.ts` | Automated integration tests for `/api/health` and `/api/analyze` routes. |
| `tests/db.test.ts` | Automated tests for database health check and offline resilience. |
| `tests/reports.test.ts` | Automated tests for evidence-based safety reports and Markdown export. |
| `tests/ai.test.ts` | Automated tests for AI prompt grounding, fallback handling, and `/api/explain`. |
| `tests/security.test.ts` | Automated tests for CLI argument isolation, payload boundaries, and edge cases. |

## Tests executed and actual results

- `corepack pnpm run test`: 53/53 tests passing across 9 suites.
- `corepack pnpm run typecheck`: Passed with 0 errors (`tsc --noEmit`).
- `corepack pnpm run lint`: Passed with 0 errors.
- `corepack pnpm run build`: Production build succeeded (`/`, `/_not-found`, `/approach`, `/api/analyze`, `/api/execute`, `/api/explain`, `/api/health`).

## Next recommended action

Proceed to **Day 15–16, Final Milestone**: Final verification and Day 16 temporary progress cleanup (`.progress/BUILD_PROGRESS.md`).
