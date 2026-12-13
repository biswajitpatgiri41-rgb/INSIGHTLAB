# InsightLab API

FastAPI service for local dataset uploads, profiling and exploratory analytics.

Run from this directory after creating the virtual environment and installing `requirements.txt`:

```powershell
.\.venv\Scripts\python.exe -m uvicorn app.main:app --reload --host 127.0.0.1 --port 8000
```

API health: http://localhost:8000/api/v1/health
Interactive API docs: http://localhost:8000/docs

Uploaded files and analysis metadata are stored in the local `data/` directory (ignored by Git). The service has no authentication or per-user authorization and is for local development only. Do not expose it publicly.
