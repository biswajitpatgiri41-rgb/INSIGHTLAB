# InsightLab development roadmap

## Implemented — local first slice

- Monorepo scaffold with Next.js frontend and FastAPI backend.
- CSV, TSV, XLSX, XLS, JSON, JSONL/NDJSON and Parquet ingestion.
- Dataset preview, schema/type inference and descriptive profiling.
- Missing-value, constant-column, exact-duplicate and IQR outlier-candidate checks.
- Data-backed histogram, category bar, scatter and numeric correlation previews.
- Exploratory column score with completeness, uniqueness and entropy components.
- Local dataset history with reopen, preview and delete endpoints.
- Responsive dark dashboard and first backend tests.

## Next phases

1. **Data exploration:** paginated table API, per-column drill-down, sorting/filtering and richer text/date profiles.
2. **Visualization studio:** chart configuration controls, filters, group-by aggregations, saved visualizations and time-series charting.
3. **Intelligence:** target selection, mutual information, suitable categorical/numeric association tests, model-based and permutation importance, and carefully explained SHAP views.
4. **Data operations:** previewable transformations, type correction, missing-value strategies, duplicate handling and reproducible operation history.
5. **Platform services:** finish live Supabase provisioning and cross-account RLS tests; add background jobs, distributed rate limits, per-user quotas, backup/restore and audit events.
6. **Professional workflow:** DuckDB SQL workspace, report exports, saved dashboards and dataset versioning.
7. **AI assistance:** optional natural-language explanations and controlled query generation grounded in deterministic results. Do not send raw dataset contents to an external model by default.

## Release gates

- Add tests for each supported input format and malformed-file behaviour.
- Keep all dataset operations bounded by file size, memory and execution time.
- Verify authorization and tenant isolation before public deployment.
- Apply the Supabase migration and verify two-account isolation for dataset metadata and private objects.
- Configure Vercel/Render secrets and run authenticated production smoke tests.
- Preserve uploaded originals and require explicit approval for destructive transformations.
