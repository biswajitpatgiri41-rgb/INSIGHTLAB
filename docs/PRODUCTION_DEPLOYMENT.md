# InsightLab production deployment runbook

## Release status

**BLOCKED — the cloud integration is implemented but not yet provisioned or end-to-end verified.** The application now has Supabase Auth token verification, user-scoped PostgREST/Storage requests, a private bucket/RLS migration, a sign-in/sign-up screen, and a Render blueprint that refuses to start in production without Supabase configuration. Before public release, apply the migration, configure Supabase Auth and provider secrets, verify cross-account isolation against a real project, and complete the remaining resource/rate-limit and background-worker work. Do not deploy until these steps pass.

The repository includes `render.yaml`, but it contains no credentials. Its `APP_ENV=production` setting causes the API to fail startup if Supabase URL/key configuration is absent; it does not provision a Supabase project or apply SQL migrations.

## Architecture discovered

- **Web:** Next.js 15.5.x, React 19, TypeScript, pnpm 10.12.1 in the root workspace; the dashboard includes interactive 2D/3D visualization and sampled dataset previews. The Vercel project root is `apps/web`.
- **API:** FastAPI 0.115+ / Uvicorn, Python 3.11+ (validated by the project on Python 3.13), rooted at `services/api`.
- **Analytics and ingestion:** Polars parses CSV, TSV, XLS/XLSX, JSON, JSONL/NDJSON, and Parquet. Profiling, quality checks, column intelligence, chart recommendations, and upload processing run synchronously in the API process.
- **Worker and analytics service:** `services/worker` and `services/analytics` are placeholders; there is no queue or separate running worker.
- **Data:** local development uses `INSIGHTLAB_DATA_DIR`. Production mode requires Supabase Auth and stores originals in the private `insightlab-datasets` bucket and dataset metadata/analysis in `public.datasets`. The browser sends its Supabase access token to the API; the API verifies it with Supabase Auth and uses that user token for RLS-protected database and storage requests. No service-role key is required or used.
- **Routes:** `GET /api/v1/health`; `POST /api/v1/datasets/upload`; `GET /api/v1/datasets`; `GET /api/v1/datasets/{dataset_id}`; `GET /api/v1/datasets/{dataset_id}/preview`; `DELETE /api/v1/datasets/{dataset_id}`.
- **Deployment config:** `.github/workflows/ci.yml` runs CI and `render.yaml` describes the API service. Vercel should use `apps/web` as the root directory. `.gitignore` excludes environment files and `services/api/data/`.
- **Git:** the project is connected to `https://github.com/biswajitpatgiri41-rgb/INSIGHTLAB.git` on `main`. The initial source commit was pushed; subsequent implementation changes still need review, commit, and push.

## Environment variables

Do not copy a production API origin into source. Keep `.env.example` for local development and configure real values only in each hosting provider's protected environment settings.

| Variable | Where | Required / behavior |
| --- | --- | --- |
| `NEXT_PUBLIC_API_URL` | Vercel → Project → Settings → Environment Variables | Required for frontend-to-API connectivity. Set to the actual HTTPS API origin, with no trailing slash. This is public browser configuration; never put credentials or private keys in any `NEXT_PUBLIC_*` variable. The production frontend no longer falls back to localhost; if unset, it surfaces a configuration error. |
| `NEXT_PUBLIC_SUPABASE_URL` | Vercel | Required for the browser sign-in flow. Use the Supabase project URL. |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Vercel | Required browser publishable/anon key. This is designed to be public; database and storage RLS must remain enabled. Never use a service-role/secret key here. |
| `APP_ENV` | Render | Must be `production`. This enables mandatory authentication and causes startup to fail if Supabase URL/key configuration is missing. |
| `INSIGHTLAB_REQUIRE_AUTH` | Render | Must be `true`; the Render blueprint sets it. |
| `SUPABASE_URL` | Render | Required; same project URL as the frontend. |
| `SUPABASE_STORAGE_URL` | Render | Optional; use the project's direct Storage hostname (`https://<project-ref>.storage.supabase.co`) for large-file transfer performance. If unset, the API uses `SUPABASE_URL`. |
| `SUPABASE_ANON_KEY` | Render | Required; same publishable/anon key as the frontend. The API uses the caller's bearer token for RLS; do not configure a service-role key. |
| `SUPABASE_STORAGE_BUCKET` | Render | Must match the private bucket created by the migration; default blueprint value is `insightlab-datasets`. |
| `INSIGHTLAB_MAX_UPLOAD_MB` | Render → API service → Environment | Optional; defaults to `50`. Set a conservative limit. The current byte cap does not protect against parser CPU/memory amplification or multipart request buffering. |
| `INSIGHTLAB_MAX_ROWS` / `INSIGHTLAB_MAX_COLUMNS` | Render | Processing limits applied after parsing; defaults are 1,000,000 rows and 500 columns. They do not fully prevent parser memory amplification. |
| `INSIGHTLAB_ALLOWED_ORIGINS` | Render → API service → Environment | Optional in local development; defaults to localhost origins. In production, set the exact HTTPS Vercel origin(s), comma-separated and without trailing slashes. Never use `*`. |
| `INSIGHTLAB_DATA_DIR` | Local API | Local-development storage only. Production mode does not use local disk for dataset persistence. |
| `PYTHON_VERSION` | Render → API service → Environment | Set to a supported Python 3.13 patch release when creating the service; the project currently documents Python 3.11+ and has been developed on Python 3.13. |

Do not configure a Supabase service-role key. The API deliberately uses the user's access token with the public anon key so PostgreSQL and Storage RLS can enforce the authenticated user's ownership.

## Supabase project setup

1. Create a Supabase project in your own account and keep its database password private.
2. In the SQL Editor, run `supabase/migrations/202612140001_initial_schema.sql` from this repository. It creates `public.datasets`, enables row-level security, creates owner-only policies, and creates the private `insightlab-datasets` bucket with a 50 MiB object limit.
3. In Authentication → URL Configuration, set the production Site URL to the Vercel production origin. Add the Vercel preview origin(s) only if you intend to test authentication there.
4. Configure the email confirmation/sign-in settings you want. The UI supports email/password sign-up and sign-in; if email confirmation is enabled, users must confirm before signing in.
5. Copy the project URL and publishable/anon key into the Vercel and Render environment variables listed above. Never copy the service-role key into the app.
6. Test with two separate accounts. Account A must not be able to list, retrieve, preview, or delete Account B's dataset. Verify the same isolation in Storage. Do not accept a release based only on the local mocked auth tests.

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

## Render setup — after Supabase migration and configuration

The checked-in `render.yaml` can be used as the blueprint after the Supabase migration has been applied. It sets `APP_ENV=production`, mandatory authentication, row/column limits, and asks for the project URL, anon key, and allowed frontend origins as protected values.

1. In Render, create a Blueprint instance from the verified GitHub repository and review `render.yaml` before applying it.
2. Confirm the root directory is `services/api`, and use Python 3.13 with build command:

   ```sh
   pip install -r requirements.txt
   ```

3. Use the production ASGI start command below. Render supplies `$PORT`; do not hardcode a port:

   ```sh
   uvicorn app.main:app --host 0.0.0.0 --port $PORT
   ```

4. Set the health-check path to `/api/v1/health`.
5. Enter `SUPABASE_URL`, `SUPABASE_ANON_KEY`, and the exact `INSIGHTLAB_ALLOWED_ORIGINS` value in Render's protected environment settings.
6. Confirm the service starts successfully. If Supabase configuration is missing, production startup must fail rather than use local storage.
7. Do not attach a Render disk for dataset storage; production originals belong in the private Supabase bucket.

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

Only run these against an approved, non-production test environment with synthetic data and authentication/authorization enabled.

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
| Authentication | **IMPLEMENTED, needs live verification:** every dataset route uses Supabase Auth bearer-token verification when `APP_ENV=production`; missing/invalid tokens are rejected. |
| Authorization / ownership / tenant isolation | **IMPLEMENTED, needs live verification:** production requests use the caller token, the migration adds owner-only RLS policies, and object paths are prefixed by authenticated user ID. Cross-account tests against a real Supabase project remain mandatory. |
| Upload validation | Extension allowlist and basename normalization exist; parser determines whether supported contents can be read. Client MIME type is not trusted or validated. No robust file-signature/content validation exists. |
| File size | **Improved:** declared request bodies are rejected before multipart parsing when over the configured limit plus framing allowance; the streamed file-size check remains. Chunked requests still rely on the streamed cap. |
| Malformed files | Parser exceptions return a generic 422 and remove the partial upload; synthetic malformed CSV regression test is included. Complex workbook/archive edge cases still need hardened parser validation. |
| CPU / memory exhaustion | **PARTIALLY MITIGATED:** post-parse row/column caps are configurable. Analysis remains synchronous and there is no isolated worker, hard execution timeout, decompression-bomb protection, or per-user compute quota. This remains a release blocker for unrestricted public use. |
| Rate limiting | **BLOCKED:** no distributed API rate limit, concurrency cap, or per-account quota. Add edge and per-user limits before broad public launch. |
| CORS | Configurable exact allowlist with localhost defaults; CORS is not authentication. Production origins must be explicitly configured. |
| Error responses | Parse and processing errors use generic client messages; they avoid exposing parser internals and local paths. Review logging and error handling again after authentication and storage changes. |
| Secret management | No app secrets are currently required. `.env*` is ignored except `.env.example`; keep real values in provider secret settings. `NEXT_PUBLIC_*` values are public. |
| File storage | **IMPLEMENTED, needs live verification:** production mode uses a private Supabase Storage bucket and user-scoped access; local disk is used only outside production. Backup/restore and retention policies still need to be configured and tested. |
| Dataset deletion / cleanup | Production delete removes the private object and its owner-scoped metadata row. Orphan cleanup, retention jobs, and audit events remain future work. |
| Dependency vulnerabilities | **READY for the currently resolved dependency sets:** `pnpm audit` initially found four PostCSS advisories; a root override updates the transitive dependency to patched PostCSS 8.5.35, and the final Node audit passed. `pip-audit -r requirements.txt` also reports no known vulnerabilities. Python requirements are range-based, so rerun both scanners in CI and for each release. |
| Sensitive logging | Current application code does not intentionally log uploaded contents. Confirm hosting/access logs and future exception instrumentation never record file data, preview values, credentials, or tokens. |

## Recommended production architecture

Complete the remaining operational controls without replacing the current local workflow:

1. Apply the checked-in Supabase migration and verify Auth, PostgreSQL RLS, and private Storage policies against real test accounts.
2. Configure database backup/restore, object retention, and orphan cleanup.
3. Keep metadata in PostgreSQL; do not store preview records or sensitive dataset contents in broadly readable logs or public frontend environment variables.
4. Add distributed rate limits, per-user quotas, bounded concurrency, decompression limits, and request timeouts at both proxy and app layers.
5. Move large-file analysis to a queue and isolated background worker with explicit CPU, memory, and wall-clock limits. Persist job state and make retries/idempotency explicit.
6. Add audit events, monitoring that excludes dataset content, dependency scanning, restore tests, and cross-tenant authorization tests before public access.

## Rollback procedure

After an approved release:

1. **Vercel:** use the project Deployments page to promote the last known-good deployment or redeploy its exact commit. Verify frontend configuration points to the matching backend version.
2. **Render:** redeploy the last known-good commit/deployment and verify `/api/v1/health`. Do not roll back database migrations or delete stored objects automatically; use a documented, backward-compatible migration plan.
3. If an exposure or data-isolation incident is suspected, disable public API access first, preserve relevant audit logs without collecting dataset contents, rotate affected credentials, and follow the incident-response plan.
4. Re-run health, CORS, authentication, cross-account isolation, upload, retrieval, and deletion smoke tests before restoring traffic.

## Explicit release approval

The initial source repository is already pushed. The current Supabase integration and deployment configuration still require review, a new commit/push, a real Supabase project, Render/Vercel project configuration, and live isolation/smoke tests. Do not claim production readiness until those checks pass.
