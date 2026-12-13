# InsightLab production deployment runbook

## Release status

**BLOCKED — do not deploy the current API publicly.** The API has no authentication or per-user authorization, stores uploads and analysis metadata on a local filesystem, and processes uploads synchronously without rate or compute limits. A Vercel frontend would be public, and the Render API would expose dataset listing, retrieval, preview, upload, and deletion to unauthenticated callers. CORS is not an access-control boundary. Finish the security and persistence work below, pass the release checks, and obtain explicit approval before any production change.

No Render service manifest is included intentionally: a manifest would make it too easy to deploy the current unsafe API and would not make local disk durable. No deployment URL, credential, or secret is supplied by this runbook.

## Architecture discovered

- **Web:** Next.js 15.5.x, React 19, TypeScript, pnpm 10.12.1 in the root workspace; the dashboard includes interactive 2D/3D visualization and sampled dataset previews. The Vercel project root is `apps/web`.
- **API:** FastAPI 0.115+ / Uvicorn, Python 3.11+ (validated by the project on Python 3.13), rooted at `services/api`.
- **Analytics and ingestion:** Polars parses CSV, TSV, XLS/XLSX, JSON, JSONL/NDJSON, and Parquet. Profiling, quality checks, column intelligence, chart recommendations, and upload processing run synchronously in the API process.
- **Worker and analytics service:** `services/worker` and `services/analytics` are placeholders; there is no queue or separate running worker.
- **Data:** originals are written below `INSIGHTLAB_DATA_DIR/uploads`; JSON metadata, including preview rows and analysis results, is written below `INSIGHTLAB_DATA_DIR/metadata`. The default is `services/api/data`.
- **Routes:** `GET /api/v1/health`; `POST /api/v1/datasets/upload`; `GET /api/v1/datasets`; `GET /api/v1/datasets/{dataset_id}`; `GET /api/v1/datasets/{dataset_id}/preview`; `DELETE /api/v1/datasets/{dataset_id}`.
- **Existing deployment config:** there was no `infrastructure/`, `render.yaml`, Vercel config, or GitHub Actions workflow in the initial inspection. This preparation adds `.github/workflows/ci.yml`; no hosting deployment manifest is added. `.gitignore` excludes environment files and `services/api/data/`; this directory currently contains local files and must not be added to a release.
- **Git:** this folder has no `.git` metadata, so its branch, remotes, tracked status, and uncommitted changes cannot be established. Restore/open the actual Git checkout before creating a release.

## Environment variables

Do not copy a production API origin into source. Keep `.env.example` for local development and configure real values only in each hosting provider's protected environment settings.

| Variable | Where | Required / behavior |
| --- | --- | --- |
| `NEXT_PUBLIC_API_URL` | Vercel → Project → Settings → Environment Variables | Required for frontend-to-API connectivity. Set to the actual HTTPS API origin, with no trailing slash. This is public browser configuration; never put credentials or private keys in any `NEXT_PUBLIC_*` variable. The production frontend no longer falls back to localhost; if unset, it surfaces a configuration error. |
| `INSIGHTLAB_MAX_UPLOAD_MB` | Render → API service → Environment | Optional; defaults to `50`. Set a conservative limit. The current byte cap does not protect against parser CPU/memory amplification or multipart request buffering. |
| `INSIGHTLAB_ALLOWED_ORIGINS` | Render → API service → Environment | Optional in local development; defaults to localhost origins. In production, set the exact HTTPS Vercel origin(s), comma-separated and without trailing slashes. Never use `*`. |
| `INSIGHTLAB_DATA_DIR` | Render → API service → Environment | Optional; defaults to `services/api/data`. Do not point this at Render's ephemeral filesystem for user datasets. Only set a path after a durable private-storage implementation is selected and tested. |
| `PYTHON_VERSION` | Render → API service → Environment | Set to a supported Python 3.13 patch release when creating the service; the project currently documents Python 3.11+ and has been developed on Python 3.13. |

No other backend environment variables are currently read by the application. No database, storage, authentication, or job-queue credentials exist in the current implementation.

## Checks before any hosting setup

1. Work from the actual Git checkout; inspect `git status --short --branch`, `git remote -v`, ignored files, and staged files. Do not stage `.env*` (except `.env.example`), `services/api/data/`, uploads, or database files.
2. From the repository root, install from the committed lockfile and run:

   ```powershell
   pnpm install --frozen-lockfile
   pnpm lint
   pnpm build
   ```

3. From `services/api`, install the declared Python dependencies and run:

   ```powershell
   python -m pip install -r requirements.txt
   python -m pytest -q
   ```

4. Run both `pnpm audit` and `pip-audit -r requirements.txt` against the release dependency set and remediate any findings. The Python requirements currently use compatible version ranges rather than a fully pinned/hashed lockfile; the clean GitHub Actions run and lockfile-based Node installation do not replace a vulnerability audit.
5. Do not run these checks against personal data. API tests use synthetic files and isolated temporary directories.

The GitHub Actions workflow added at `.github/workflows/ci.yml` runs a clean pnpm install, frontend lint and production build, `pnpm audit`, then installs backend requirements, runs pytest, and runs `pip-audit`. Any failed mandatory check fails CI. It does not contain deployment credentials and does not deploy.

## Vercel setup — only after the API release gate is cleared

1. Import the verified GitHub repository into Vercel; do not use this non-Git project folder as a deployment source.
2. Set **Root Directory** to `apps/web`. Keep the monorepo's root `pnpm-lock.yaml` and workspace configuration available to the build. If Vercel prompts about files outside the root directory, allow the monorepo files required by the workspace and the existing Next.js output-tracing root.
3. Use the Next.js framework preset. Build output is the framework default; do not set a static export or custom asset base path.
4. Confirm Node.js 20 and pnpm 10.12.1 are selected. Run the clean install, `pnpm lint`, and `pnpm build` checks above before promoting a Vercel deployment.
5. Add `NEXT_PUBLIC_API_URL` in the Vercel project's Environment Variables for the intended environment(s), using the actual HTTPS Render API origin only after that API is approved and secured. Because this variable is embedded in the client bundle, changing it requires a new build/deployment.
6. Do not add backend credentials to Vercel, source code, build arguments, or client variables.
7. Leave the deployment as a preview until the backend security gate, CORS test, smoke tests, and explicit release approval are complete.

## Render setup — blocked until API controls and storage are implemented

**Do not create or expose a public Render service for the current API.** Once the blockers are resolved:

1. Create a Python web service from the verified GitHub repository with **Root Directory** `services/api`.
2. Use Python 3.13 and build command:

   ```sh
   pip install -r requirements.txt
   ```

3. Use the production ASGI start command below. Render supplies `$PORT`; do not hardcode a port:

   ```sh
   uvicorn app.main:app --host 0.0.0.0 --port $PORT
   ```

4. Set the health-check path to `/api/v1/health`.
5. Configure `INSIGHTLAB_ALLOWED_ORIGINS` with the exact production Vercel origin. Configure the upload limit and storage variables only after the corresponding security and storage controls are in place.
6. Do not assume Render's default filesystem survives restarts, deploys, or instance replacement. A Render persistent disk, where available, is a single-service filesystem and does not provide tenant isolation, object-level access control, high availability, or a backup/retention policy. The current API is not designed to use a private object store.
7. Enable deployment only after all blockers in this document are closed and approval is explicitly given.

## CORS and health verification

The API currently permits only the comma-separated origins in `INSIGHTLAB_ALLOWED_ORIGINS` (localhost defaults locally), and allows credentials. In production use only exact HTTPS frontend origins; do not use a wildcard. CORS restricts browser reads but does not authenticate callers or stop non-browser clients.

After an approved deployment, verify the health route and browser preflight from the actual frontend origin:

```sh
curl -i "$API_URL/api/v1/health"
curl -i -X OPTIONS "$API_URL/api/v1/datasets/upload" \
  -H "Origin: $FRONTEND_ORIGIN" \
  -H "Access-Control-Request-Method: POST" \
  -H "Access-Control-Request-Headers: content-type"
```

Expect HTTP 200 from health and an allowed-origin response for the configured frontend. Repeat with an unapproved origin and confirm it is not granted. Do not treat successful health or CORS as evidence that the API is safe for public data.

## Synthetic production smoke tests

Only run these against an approved, non-production test environment with synthetic data and authentication/authorization already enabled. The current API's dataset routes are public, so do not upload even synthetic data to a public deployment before the gate is cleared.

1. Upload a small synthetic CSV with the authenticated test account; confirm the response includes analysis, preview rows, column intelligence, and chart recommendations.
2. List datasets and confirm only that account's datasets are returned.
3. Retrieve the uploaded dataset and its preview; confirm another account cannot retrieve either.
4. Confirm malformed content, unsupported extensions, empty uploads, and files over the configured limit receive safe 4xx responses and leave no partial files or metadata.
5. Verify charts and column intelligence render on the production frontend.
6. Delete the dataset; confirm original object and metadata are removed and subsequent retrieval returns 404.
7. Verify CORS from the production frontend origin and rejection of an unapproved origin.
8. Confirm API-unavailable and missing-frontend-configuration states show actionable errors without falling back to localhost.
9. Confirm logs contain no file contents, preview rows, credentials, or authorization tokens.

The existing synthetic pytest coverage exercises upload analysis, generated chart data, column intelligence, dataset listing/retrieval/preview/deletion, health, malformed CSV rejection, upload limits, and local CORS. It is not a substitute for testing production authorization, tenant isolation, or object storage.

## Security audit and remaining blockers

| Area | Finding / status |
| --- | --- |
| Authentication | **BLOCKED:** none on any API route. |
| Authorization / ownership / tenant isolation | **BLOCKED:** dataset IDs are UUIDs, not an ownership check; list, retrieve, preview, and delete operate across shared local metadata. UUIDs are not authorization. |
| Upload validation | Extension allowlist and basename normalization exist; parser determines whether supported contents can be read. Client MIME type is not trusted or validated. No robust file-signature/content validation exists. |
| File size | Streaming code enforces the configured default 50 MiB after FastAPI multipart parsing. It does not limit all request-body buffering before the endpoint. |
| Malformed files | Parser exceptions return a generic 422 and remove the partial upload; synthetic malformed CSV regression test is included. Complex workbook/archive edge cases still need hardened parser validation. |
| CPU / memory exhaustion | **BLOCKED:** synchronous full-file parsing, dataframe profiling, unique counts, row comparisons and correlation calculations have no row/column cap, execution timeout, worker isolation, or resource quota. Compressed/complex files may amplify resource use. |
| Rate limiting | **BLOCKED:** no API rate limit, concurrency cap, or per-account quota. |
| CORS | Configurable exact allowlist with localhost defaults; CORS is not authentication. Production origins must be explicitly configured. |
| Error responses | Parse and processing errors use generic client messages; they avoid exposing parser internals and local paths. Review logging and error handling again after authentication and storage changes. |
| Secret management | No app secrets are currently required. `.env*` is ignored except `.env.example`; keep real values in provider secret settings. `NEXT_PUBLIC_*` values are public. |
| File storage | **BLOCKED:** original files and JSON metadata are local filesystem writes. Metadata includes preview values and profiles. No private object storage, encryption policy, backup, lifecycle, or tenant separation exists. Render ephemeral storage is not durable. |
| Dataset deletion / cleanup | Delete removes the local original and metadata for a UUID, but there is no retention/expiry job, orphan cleanup, audit trail, or object-storage deletion path. |
| Dependency vulnerabilities | **READY for the currently resolved dependency sets:** `pnpm audit` initially found four PostCSS advisories; a root override updates the transitive dependency to patched PostCSS 8.5.35, and the final Node audit passed. `pip-audit -r requirements.txt` also reports no known vulnerabilities. Python requirements are range-based, so rerun both scanners in CI and for each release. |
| Sensitive logging | Current application code does not intentionally log uploaded contents. Confirm hosting/access logs and future exception instrumentation never record file data, preview values, credentials, or tokens. |

## Recommended production architecture

Implement this as a separate, tested phase without replacing the current local workflow:

1. Add Supabase Auth (or an equivalent OIDC provider) and verify access tokens server-side on every dataset route.
2. Add Supabase PostgreSQL metadata with a `user_id`/tenant owner on every dataset row; enforce ownership in API queries and PostgreSQL Row Level Security. Never authorize by an unguessable ID alone.
3. Store originals in a private Supabase Storage bucket or another private object store. Keep bucket access private, authorize every operation on the server, use short-lived signed URLs only when needed, and define encryption, retention, backup, and deletion semantics.
4. Keep metadata in PostgreSQL; do not store preview records or sensitive dataset contents in broadly readable logs or public frontend environment variables.
5. Validate size before processing, enforce row/column/decompression limits, inspect actual file format, and use safe parser settings. Add rate limits, per-user quotas, bounded concurrency, and request timeouts at both proxy and app layers.
6. Move large-file analysis to a queue and isolated background worker with explicit CPU, memory, and wall-clock limits. Persist job state and make retries/idempotency explicit.
7. Add audit events, monitoring that excludes dataset content, dependency scanning, restore tests, and cross-tenant authorization tests before public access.

## Rollback procedure

After an approved release:

1. **Vercel:** use the project Deployments page to promote the last known-good deployment or redeploy its exact commit. Verify frontend configuration points to the matching backend version.
2. **Render:** redeploy the last known-good commit/deployment and verify `/api/v1/health`. Do not roll back database migrations or delete stored objects automatically; use a documented, backward-compatible migration plan.
3. If an exposure or data-isolation incident is suspected, disable public API access first, preserve relevant audit logs without collecting dataset contents, rotate affected credentials, and follow the incident-response plan.
4. Re-run health, CORS, authentication, cross-account isolation, upload, retrieval, and deletion smoke tests before restoring traffic.

## Explicit release approval

This preparation does not commit, push, create a hosting project, deploy, or modify any production resource. After the blockers are resolved and checks pass, review the final diff and test results, then give explicit approval before any production-changing action.
