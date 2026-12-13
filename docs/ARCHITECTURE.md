# InsightLab architecture

## Current local-development architecture

```text
Browser (Next.js + TypeScript)
   | multipart upload / JSON API
   v
FastAPI (services/api)
   |-- format adapters (Polars)
   |-- profiling and statistics
   |-- data-quality rules (missing, duplicates, IQR candidates)
   |-- column intelligence (completeness + normalized entropy)
   |-- chart data generation (histogram, category, scatter, correlation)
   |-- local original-file and metadata storage
   v
Dashboard (interactive tables, SVG/CSS chart previews and findings)
```

In local development, the API performs analysis synchronously and stores originals and metadata under `services/api/data/`. In production (`APP_ENV=production`), dataset routes require a Supabase access token. The API verifies the token with Supabase Auth and forwards the caller's token—not a service-role key—to PostgREST and Storage so row-level security can enforce ownership. Production originals live in the private `insightlab-datasets` bucket; metadata and the analysis JSON live in `public.datasets`.

## Target production architecture

- **Web:** Next.js, TypeScript and interactive chart components.
- **API:** FastAPI verifies Supabase Auth access tokens, enforces request/row/column limits, and orchestrates analysis.
- **Analytics:** reusable Python package using Polars, DuckDB, NumPy, SciPy and scikit-learn.
- **Jobs:** Redis-backed queue and isolated workers for long-running analysis.
- **Metadata:** Supabase PostgreSQL with owner-based RLS; originals in a private Supabase Storage bucket with user-folder policies.
- **Charts:** versioned JSON chart specifications rendered in the browser.
- **Security:** authenticated users, server-side token verification, PostgreSQL/Storage RLS, upload limits and exact-origin CORS. Distributed quotas, audit records and restore testing remain to be completed.

## Important metric definitions

- **Completeness:** non-missing values as a percentage of rows.
- **Entropy score:** normalized Shannon entropy, used as a descriptive measure of value diversity.
- **Exploration score:** 55% completeness + 45% entropy score, with a penalty for likely identifier columns.
- **Potential duplicate rows:** repeated copies beyond the first occurrence of each distinct row.
- **IQR outlier candidate:** a numeric observation outside Q1 − 1.5×IQR or Q3 + 1.5×IQR.

The exploration score is not predictive feature importance. Target-based relevance must be computed only after a target and task type are selected. Correlation is descriptive and does not demonstrate causation.

## Boundaries and next architectural steps

The local-development mode is intentionally unauthenticated and must stay bound to localhost. Production auth/database/storage integration is implemented but requires a real Supabase project, migration application and cross-account verification. Analysis still runs synchronously; distributed rate limits, worker isolation, decompression protection, backup/restore validation and execution-time quotas are not yet implemented. Do not approve unrestricted public use until these release gates pass.
