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

The API currently performs analysis synchronously for a simple local workflow. Original uploads are stored in `services/api/data/uploads/`; generated analysis metadata and preview rows are stored in `services/api/data/metadata/`.

## Target production architecture

- **Web:** Next.js, TypeScript and interactive chart components.
- **API:** FastAPI for authentication-aware request validation and orchestration.
- **Analytics:** reusable Python package using Polars, DuckDB, NumPy, SciPy and scikit-learn.
- **Jobs:** Redis-backed queue and isolated workers for long-running analysis.
- **Metadata:** PostgreSQL; originals and derived files in private object storage.
- **Charts:** versioned JSON chart specifications rendered in the browser.
- **Security:** authenticated users, server-side ownership checks, quotas, short-lived file links and audit records.

## Important metric definitions

- **Completeness:** non-missing values as a percentage of rows.
- **Entropy score:** normalized Shannon entropy, used as a descriptive measure of value diversity.
- **Exploration score:** 55% completeness + 45% entropy score, with a penalty for likely identifier columns.
- **Potential duplicate rows:** repeated copies beyond the first occurrence of each distinct row.
- **IQR outlier candidate:** a numeric observation outside Q1 − 1.5×IQR or Q3 + 1.5×IQR.

The exploration score is not predictive feature importance. Target-based relevance must be computed only after a target and task type are selected. Correlation is descriptive and does not demonstrate causation.

## Boundaries and next architectural steps

The current API is local-only: authentication, per-user access control, PostgreSQL, cloud object storage and background workers are not yet implemented. Do not expose it publicly. Before increasing upload limits or supporting multiple users, move analysis into bounded background jobs, isolate dataset ownership, and enforce CPU, memory and execution-time quotas.
