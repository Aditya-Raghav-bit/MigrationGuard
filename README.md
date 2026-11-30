# MigrationGuard

MigrationGuard is a developer tool that analyzes PostgreSQL database migrations for production risks, optionally executes them inside an isolated Docker PostgreSQL container, and generates evidence-based safety reports.

## Why It Exists

Schema migrations can cause unexpected production downtime by dropping data, rewriting large tables under exclusive locks, or adding constraints that existing rows violate. MigrationGuard helps developers catch these risks early while keeping **inferred static warnings**, **measured sandbox execution facts**, and **optional AI guidance** strictly separated.

## Main Features

- **Deterministic Static Analysis (`src/lib/analysis.ts`)**: Masks SQL comments, quoted strings, and PostgreSQL dollar-quoted blocks (`$$...$$`), splits statements safely, and flags `DROP TABLE`, `DROP SCHEMA`, `TRUNCATE`, `DROP COLUMN`, `ALTER COLUMN ... TYPE`, `NOT NULL` enforcement, volatile `DEFAULT` expressions, unvalidated constraints, non-concurrent indexes, and `DISABLE TRIGGER`.
- **Isolated Docker Sandbox (`src/lib/execution/docker-runner.ts`)**: Runs submitted SQL inside a disposable `postgres:16-alpine` container (`--network none`, `--memory 256m`, `--cpus 1`, strict timeout, and guaranteed `docker rm -f` cleanup) preloaded with a sample baseline schema.
- **Evidence-Based Safety Reports (`src/lib/reports/report-builder.ts`)**: Combines static findings and sandbox observations into a structured verdict and exports PR-ready Markdown.
- **Optional Server-Side AI Guidance (`src/lib/ai/explainer.ts`)**: Explains findings and suggests safer DDL alternatives using `OPENAI_API_KEY` on the server, degrading gracefully when unconfigured or offline.
- **Developer-Focused UI**: Interactive SQL editor, curated sample presets, severity filters, and a dedicated `/approach` architecture page.

## Technology Stack

- **Frontend & Backend**: Next.js 16 (App Router), React 19, TypeScript 5.9
- **Database Client**: `pg` (node-postgres) with connection pooling and localhost guardrails
- **Containers**: Docker Compose (`postgres:16-alpine`) & isolated sandbox execution
- **Testing**: Node.js built-in test runner (`node:test`, `node:assert/strict`) with native TypeScript type-stripping

## Architecture Overview

```text
Browser (MigrationEditor + /approach)
  ├── POST /api/analyze  ──▶ Deterministic SQL Rules (src/lib/analysis.ts)
  ├── POST /api/execute  ──▶ Disposable Docker Sandbox (src/lib/execution/docker-runner.ts)
  ├── POST /api/explain  ──▶ Optional AI Guidance (src/lib/ai/explainer.ts)
  └── GET  /api/health   ──▶ App DB Pool + Docker Availability Probe
```

## Local Setup

1. **Install dependencies** using `pnpm` through Corepack:

```bash
corepack pnpm install
```

2. **Configure environment variables** (optional for static analysis; required for local DB or AI):

Copy `.env.example` to `.env` and adjust as needed. Never point `DATABASE_URL` at a production database.

| Variable | Default | Purpose |
| --- | --- | --- |
| `DATABASE_URL` | `postgresql://migrationguard:migrationguard@localhost:5432/migrationguard` | Local application PostgreSQL connection string |
| `POSTGRES_TEST_IMAGE` | `postgres:16-alpine` | Docker image used for disposable sandbox runs |
| `MAX_MIGRATION_SIZE_BYTES` | `102400` | Maximum SQL payload size (100 KB) |
| `MIGRATION_TIMEOUT_MS` | `30000` | Maximum execution timeout for sandboxed migrations |
| `OPENAI_API_KEY` | *(unset)* | Optional server-side key for AI explanations |

3. **Start local PostgreSQL (optional)** via Docker Compose:

```bash
docker compose up -d
```

4. **Run the development server**:

```bash
corepack pnpm dev
```

Open `http://localhost:3000` in your browser.

## Verification & Testing

```bash
corepack pnpm run test       # Run all unit and API integration tests
corepack pnpm run lint       # Run ESLint across the repository
corepack pnpm run typecheck  # Run strict TypeScript typechecking
corepack pnpm run build      # Create production Next.js build
```

## Current Limitations

- Static analysis uses conservative token-masking and pattern rules rather than a full PostgreSQL C AST parser (`libpg_query`), so complex multi-query PL/pgSQL edge cases may not be caught statically.
- Isolated sandbox execution requires Docker to be installed and running on the host machine; when unavailable, MigrationGuard reports `docker-unavailable` honestly while keeping static analysis and Markdown reports fully functional.
- AI guidance requires a valid `OPENAI_API_KEY` in server environment variables.

## Documentation

- [Architecture](docs/ARCHITECTURE.md)
- [Database & Docker guide](docs/DATABASE.md)
- [Dependency inventory](docs/DEPENDENCIES.md)
