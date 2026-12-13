# InsightLab

InsightLab is a local-first data exploration workspace for analysts and data scientists. Upload a dataset, inspect its structure, review quality issues, explore generated charts and understand which columns deserve further attention.

## Repository layout

```text
apps/web/                 Next.js + TypeScript dashboard
  src/app/                Dashboard route and global styles
  src/components/         Reusable visualization components
services/api/             FastAPI upload and analysis API
  app/ingestion.py         File-format adapters
  app/analytics.py         Profiling, quality, intelligence and chart data
  tests/                   API and analytics tests
services/worker/           Reserved for background analysis jobs
services/analytics/        Reserved for a separately installable analytics package
infrastructure/            Deployment and service configuration
docs/                      Architecture and product roadmap
```

## Requirements

- Node.js 20.9 or later
- pnpm 9 or later
- Python 3.11 or later (the current local environment uses Python 3.13)

## Run locally on Windows

Open two VS Code terminals.

### Terminal 1 — Python API

From the repository root:

```powershell
cd services/api

# Create the environment once, if it does not already exist.
python -m venv .venv

# Install or refresh dependencies.
.\.venv\Scripts\python.exe -m pip install -r requirements.txt

# Start the API.
.\.venv\Scripts\python.exe -m uvicorn app.main:app --reload --host 127.0.0.1 --port 8000
```

API health: http://localhost:8000/api/v1/health
Interactive API docs: http://localhost:8000/docs

If the `python` command is not available, use your installed Python launcher (for example, `py -3.13 -m venv .venv`) for the environment creation step.

### Terminal 2 — Next.js frontend

From the repository root:

```powershell
pnpm install
pnpm dev
```

Open http://localhost:3000.

The frontend uses `NEXT_PUBLIC_API_URL` when configured and otherwise connects to `http://localhost:8000`.

## Current first-slice capabilities

- Upload CSV, TSV, XLSX, XLS, JSON, JSONL/NDJSON and Parquet datasets.
- Try the included synthetic employee-workforce sample from the dashboard to see duplicates, missing values, outlier candidates and chart recommendations.
- Enforce a configurable 50 MB local-development upload limit.
- Preview the first 20 rows and inspect column names/types.
- Calculate numeric descriptive statistics and categorical top values.
- Detect missing cells, constant columns, exact duplicate rows and IQR outlier candidates.
- Generate data-backed histogram, category bar, scatter and numeric correlation previews.
- Rank columns using a clearly labelled exploratory score derived from completeness and normalized value entropy.
- Store uploaded originals and analysis metadata locally.
- Reopen, list and delete saved datasets through the dashboard.

## How to interpret Column Intelligence

The current score is **exploratory usefulness**, not machine-learning feature importance. It combines completeness (55%) and normalized entropy/value diversity (45%), and applies a penalty to likely identifier columns. The table also shows the component metrics and the reason for each classification.

A high score does not mean a column predicts a target, causes an outcome or is universally important. Target-based relevance (mutual information, statistical association, model-based importance and permutation/SHAP explanations) is a later phase.

## Local data and privacy

When running in local development mode, uploaded files and metadata are stored under `services/api/data/`; these paths are ignored by Git. Local mode is intended for localhost development only. Production mode instead requires authenticated Supabase access and private cloud storage.

Uploads are still processed synchronously in the API process. Keep limits conservative. Background workers, distributed rate limiting, and production compute quotas are not implemented yet.

## Production foundation (in progress)

Production mode (`APP_ENV=production`) requires Supabase URL and anon/publishable key configuration and refuses to start without them. The API verifies Supabase access tokens, uses the caller token for PostgreSQL/Storage Row Level Security, and stores originals in a private `insightlab-datasets` bucket. The frontend includes email/password sign-up and sign-in. Apply `supabase/migrations/202612140001_initial_schema.sql` to a Supabase project before enabling production mode. Never configure a service-role key in the browser or API.

This is not yet a public-launch approval: live Supabase tenant-isolation tests, backup/restore, distributed rate limiting, bounded concurrency, and an isolated background worker are still required. See [the production runbook](docs/PRODUCTION_DEPLOYMENT.md).

## Tests

From the repository root:

```powershell
# Backend
cd services/api
.\.venv\Scripts\python.exe -m pytest -q

# Frontend (from another terminal, or after returning to the root)
cd ..\..\apps\web
pnpm lint
pnpm build
```

Production deployment is currently blocked on authentication, dataset ownership, and durable private storage. See [the production deployment runbook](docs/PRODUCTION_DEPLOYMENT.md) for the security audit, deployment configuration, and release gates.

## Design principles

1. Statistical results come from deterministic code, not generated text.
2. The uploaded original is preserved until the user deletes the dataset.
3. Exploratory scores are labelled with their limitations.
4. Expensive work moves to isolated background workers before upload limits are increased.
5. User data must be isolated by server-side authorization before multi-user deployment.
6. New file formats and analysis methods should be added as adapters/modules.
