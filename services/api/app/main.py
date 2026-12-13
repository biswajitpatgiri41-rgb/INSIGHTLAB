"""InsightLab FastAPI application for local dataset exploration."""
from __future__ import annotations

import json
import base64
import os
import tempfile
import uuid
from pathlib import Path, PurePosixPath
from typing import Any
from urllib.parse import quote, urljoin

import httpx
from fastapi import Depends, FastAPI, File, Header, HTTPException, Query, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from app.analytics import (
    build_column_intelligence,
    build_insights,
    build_profile,
    build_quality_summary,
    json_safe,
    recommend_charts,
)

from app.ingestion import SUPPORTED_EXTENSIONS, read_dataset

BASE_DIR = Path(__file__).resolve().parents[1]
DATA_DIR = Path(os.getenv("INSIGHTLAB_DATA_DIR", str(BASE_DIR / "data"))).resolve()
UPLOAD_DIR = DATA_DIR / "uploads"
METADATA_DIR = DATA_DIR / "metadata"
MAX_UPLOAD_MB = max(1, int(os.getenv("INSIGHTLAB_MAX_UPLOAD_MB", "50")))
MAX_UPLOAD_BYTES = MAX_UPLOAD_MB * 1024 * 1024
MAX_ROWS = max(1, int(os.getenv("INSIGHTLAB_MAX_ROWS", "1000000")))
MAX_COLUMNS = max(1, int(os.getenv("INSIGHTLAB_MAX_COLUMNS", "500")))
APP_ENV = os.getenv("APP_ENV", "development").strip().lower()
SUPABASE_URL = os.getenv("SUPABASE_URL", "").rstrip("/")
SUPABASE_STORAGE_URL = (os.getenv("SUPABASE_STORAGE_URL") or SUPABASE_URL).rstrip("/")
SUPABASE_ANON_KEY = os.getenv("SUPABASE_ANON_KEY", "")
SUPABASE_BUCKET = os.getenv("SUPABASE_STORAGE_BUCKET", "insightlab-datasets")
CLOUD_STORAGE_ENABLED = bool(SUPABASE_URL and SUPABASE_ANON_KEY)
AUTH_REQUIRED = APP_ENV == "production" or os.getenv("INSIGHTLAB_REQUIRE_AUTH", "false").lower() == "true"
if APP_ENV == "production" and not CLOUD_STORAGE_ENABLED:
    raise RuntimeError("Production requires SUPABASE_URL and SUPABASE_ANON_KEY; refusing to start with local storage.")
ALLOWED_ORIGINS = [
    origin.strip()
    for origin in os.getenv("INSIGHTLAB_ALLOWED_ORIGINS", "http://localhost:3000,http://127.0.0.1:3000").split(",")
    if origin.strip()
]

UPLOAD_DIR.mkdir(parents=True, exist_ok=True)
METADATA_DIR.mkdir(parents=True, exist_ok=True)

app = FastAPI(
    title="InsightLab API",
    version="0.2.0",
    description="Dataset ingestion, profiling, quality checks and exploratory analytics.",
)
app.add_middleware(
    CORSMiddleware,
    allow_origins=ALLOWED_ORIGINS,
    allow_credentials=True,
    allow_methods=["GET", "POST", "DELETE"],
    allow_headers=["Content-Type", "Authorization"],
)


@app.middleware("http")
async def limit_upload_request_body(request, call_next):
    """Reject oversized declared bodies before multipart parsing allocates file buffers."""
    if request.url.path == "/api/v1/datasets/upload":
        content_length = request.headers.get("content-length")
        if content_length:
            try:
                declared_size = int(content_length)
            except ValueError:
                return JSONResponse(status_code=400, content={"detail": "Invalid Content-Length header."})
            # Multipart framing adds a small amount beyond the uploaded file bytes.
            if declared_size > MAX_UPLOAD_BYTES + 1024 * 1024:
                return JSONResponse(
                    status_code=413,
                    content={"detail": f"Request exceeds the {MAX_UPLOAD_MB} MB upload limit."},
                )
    return await call_next(request)


def _json_safe_rows(rows: list[dict[str, Any]]) -> list[dict[str, Any]]:
    return [json_safe(row) for row in rows]


def _metadata_path(dataset_id: str) -> Path:
    try:
        parsed_id = str(uuid.UUID(dataset_id))
    except ValueError as exc:
        raise HTTPException(status_code=404, detail="Dataset not found.") from exc
    path = METADATA_DIR / f"{parsed_id}.json"
    if not path.is_file():
        raise HTTPException(status_code=404, detail="Dataset not found.")
    return path


def require_user(authorization: str | None = Header(default=None)) -> dict[str, str | None]:
    """Verify a Supabase access token. Local development remains intentionally local-only."""
    if not AUTH_REQUIRED:
        return {"id": "local-development", "token": None}
    if not CLOUD_STORAGE_ENABLED:
        raise HTTPException(status_code=503, detail="Authentication and private storage are not configured.")
    scheme, _, token = (authorization or "").partition(" ")
    if scheme.lower() != "bearer" or not token.strip():
        raise HTTPException(status_code=401, detail="A valid sign-in session is required.")
    try:
        response = httpx.get(
            f"{SUPABASE_URL}/auth/v1/user",
            headers={"apikey": SUPABASE_ANON_KEY, "Authorization": f"Bearer {token}"},
            timeout=10,
        )
    except httpx.HTTPError as exc:
        raise HTTPException(status_code=503, detail="Authentication service is temporarily unavailable.") from exc
    if response.status_code != 200:
        raise HTTPException(status_code=401, detail="Your sign-in session is invalid or expired.")
    try:
        user_id = response.json().get("id")
    except (ValueError, AttributeError) as exc:
        raise HTTPException(status_code=401, detail="The authentication service returned an invalid user.") from exc
    try:
        user_id = str(uuid.UUID(user_id))
    except (TypeError, ValueError) as exc:
        raise HTTPException(status_code=401, detail="The authentication service returned an invalid user.") from exc
    return {"id": user_id, "token": token}


def _cloud_request(
    method: str,
    path: str,
    user: dict[str, str | None],
    *,
    params: dict[str, str] | None = None,
    payload: Any = None,
    content: bytes | None = None,
    content_type: str | None = None,
    base_url: str | None = None,
) -> Any:
    token = user.get("token")
    if not token:
        raise HTTPException(status_code=401, detail="A valid sign-in session is required.")
    headers = {"apikey": SUPABASE_ANON_KEY, "Authorization": f"Bearer {token}"}
    if payload is not None:
        headers["Content-Type"] = "application/json"
    if content_type:
        headers["Content-Type"] = content_type
    try:
        response = httpx.request(
            method,
            f"{(base_url or SUPABASE_URL)}{path}",
            headers=headers,
            params=params,
            json=payload,
            content=content,
            timeout=60,
        )
    except httpx.HTTPError as exc:
        raise HTTPException(status_code=503, detail="Private dataset storage is temporarily unavailable.") from exc
    if response.status_code >= 400:
        # Never return upstream response bodies; they can contain infrastructure details.
        status = 404 if response.status_code == 404 else 403 if response.status_code in (401, 403) else 503
        detail = "Dataset not found." if status == 404 else "Dataset access was denied." if status == 403 else "Private dataset storage request failed."
        raise HTTPException(status_code=status, detail=detail)
    if not response.content:
        return None
    content_type_header = response.headers.get("content-type", "")
    return response.content if "application/json" not in content_type_header else response.json()


def _cloud_object_path(user: dict[str, str | None], dataset_id: str, suffix: str) -> str:
    return f"{user['id']}/{dataset_id}{suffix}"


def _cloud_upload_object(user: dict[str, str | None], object_path: str, local_path: Path) -> None:
    """Upload with Supabase's TUS endpoint in 6 MiB chunks for reliable large-file transfer."""
    token = user.get("token")
    if not token:
        raise HTTPException(status_code=401, detail="A valid sign-in session is required.")
    endpoint = f"{SUPABASE_STORAGE_URL}/storage/v1/upload/resumable"
    encode = lambda value: base64.b64encode(value.encode("utf-8")).decode("ascii")
    headers = {
        "apikey": SUPABASE_ANON_KEY,
        "Authorization": f"Bearer {token}",
        "Tus-Resumable": "1.0.0",
        "Upload-Length": str(local_path.stat().st_size),
        "Upload-Metadata": ",".join(
            [
                f"bucketName {encode(SUPABASE_BUCKET)}",
                f"objectName {encode(object_path)}",
                f"contentType {encode('application/octet-stream')}",
                f"cacheControl {encode('3600')}",
            ]
        ),
    }
    upload_url: str | None = None
    try:
        created = httpx.post(endpoint, headers=headers, timeout=30)
        if created.status_code != 201 or not created.headers.get("Location"):
            raise HTTPException(status_code=503, detail="Private dataset upload could not be initialized.")
        upload_url = urljoin(f"{endpoint}/", created.headers["Location"])
        offset = 0
        with local_path.open("rb") as source:
            while chunk := source.read(6 * 1024 * 1024):
                uploaded = httpx.patch(
                    upload_url,
                    headers={
                        "apikey": SUPABASE_ANON_KEY,
                        "Authorization": f"Bearer {token}",
                        "Tus-Resumable": "1.0.0",
                        "Upload-Offset": str(offset),
                        "Content-Type": "application/offset+octet-stream",
                    },
                    content=chunk,
                    timeout=90,
                )
                if uploaded.status_code != 204:
                    raise HTTPException(status_code=503, detail="Private dataset upload did not complete.")
                offset = int(uploaded.headers.get("Upload-Offset", offset + len(chunk)))
    except httpx.HTTPError as exc:
        if upload_url:
            try:
                httpx.delete(upload_url, headers={"apikey": SUPABASE_ANON_KEY, "Authorization": f"Bearer {token}", "Tus-Resumable": "1.0.0"}, timeout=10)
            except httpx.HTTPError:
                pass
        raise HTTPException(status_code=503, detail="Private dataset storage is temporarily unavailable.") from exc
    except HTTPException:
        if upload_url:
            try:
                httpx.delete(upload_url, headers={"apikey": SUPABASE_ANON_KEY, "Authorization": f"Bearer {token}", "Tus-Resumable": "1.0.0"}, timeout=10)
            except httpx.HTTPError:
                pass
        raise


def _cloud_store_dataset(user: dict[str, str | None], response: dict[str, Any], local_path: Path) -> str:
    object_path = _cloud_object_path(user, response["dataset"]["id"], local_path.suffix)
    _cloud_upload_object(user, object_path, local_path)
    row = {
        "id": response["dataset"]["id"],
        "user_id": user["id"],
        "name": response["dataset"]["name"],
        "format": response["dataset"]["format"],
        "rows": response["dataset"]["rows"],
        "columns": response["dataset"]["columns"],
        "size_bytes": response["dataset"]["size_bytes"],
        "object_path": object_path,
        "analysis": response,
    }
    try:
        _cloud_request("POST", "/rest/v1/datasets", user, payload=row)
    except HTTPException:
        _cloud_request(
            "DELETE",
            f"/storage/v1/object/{SUPABASE_BUCKET}",
            user,
            payload={"prefixes": [object_path]},
            base_url=SUPABASE_STORAGE_URL,
        )
        raise
    return object_path


def _cloud_get_row(user: dict[str, str | None], dataset_id: str) -> dict[str, Any]:
    try:
        parsed_id = str(uuid.UUID(dataset_id))
    except ValueError as exc:
        raise HTTPException(status_code=404, detail="Dataset not found.") from exc
    rows = _cloud_request(
        "GET",
        "/rest/v1/datasets",
        user,
        params={"id": f"eq.{parsed_id}", "select": "id,object_path,analysis"},
    )
    if not rows:
        raise HTTPException(status_code=404, detail="Dataset not found.")
    return rows[0]


def _read_metadata(dataset_id: str) -> tuple[Path, dict[str, Any]]:
    path = _metadata_path(dataset_id)
    try:
        metadata = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as exc:
        raise HTTPException(status_code=500, detail="Dataset metadata could not be read.") from exc
    return path, metadata


def _stored_file(metadata: dict[str, Any]) -> Path:
    file_name = metadata.get("stored_file", "")
    if not file_name or Path(file_name).name != file_name:
        raise HTTPException(status_code=404, detail="Stored dataset file not found.")
    path = UPLOAD_DIR / file_name
    if not path.is_file():
        raise HTTPException(status_code=404, detail="Stored dataset file not found.")
    return path


@app.get("/api/v1/health")
def health() -> dict[str, str]:
    return {"status": "ok", "service": "insightlab-api", "version": "0.2.0"}


@app.post("/api/v1/datasets/upload")
async def upload_dataset(
    file: UploadFile = File(...),
    user: dict[str, str | None] = Depends(require_user),
) -> dict[str, Any]:
    # Normalize Windows and POSIX separators before using a client-provided name.
    raw_name = (file.filename or "dataset").replace("\\", "/").replace("\x00", "")
    original_name = PurePosixPath(raw_name).name[:180] or "dataset"
    suffix = Path(original_name).suffix.lower()
    if suffix not in SUPPORTED_EXTENSIONS:
        raise HTTPException(
            status_code=415,
            detail=f"Unsupported format. Supported: {', '.join(sorted(SUPPORTED_EXTENSIONS))}",
        )

    dataset_id = str(uuid.uuid4())
    safe_path = UPLOAD_DIR / f"{dataset_id}{suffix}"
    total_bytes = 0

    try:
        with safe_path.open("wb") as destination:
            while chunk := await file.read(1024 * 1024):
                total_bytes += len(chunk)
                if total_bytes > MAX_UPLOAD_BYTES:
                    raise HTTPException(
                        status_code=413,
                        detail=f"File exceeds the {MAX_UPLOAD_MB} MB local-development upload limit.",
                    )
                destination.write(chunk)

        if total_bytes == 0:
            raise HTTPException(status_code=400, detail="The uploaded file is empty.")

        try:
            frame = read_dataset(safe_path)
        except Exception as exc:
            safe_path.unlink(missing_ok=True)
            # Keep parser internals and local file paths out of the API response.
            raise HTTPException(
                status_code=422,
                detail="The file could not be parsed. Check that it is a valid, supported dataset.",
            ) from exc

        if frame.height > MAX_ROWS:
            raise HTTPException(status_code=413, detail=f"Dataset exceeds the {MAX_ROWS:,}-row processing limit.")
        if frame.width > MAX_COLUMNS:
            raise HTTPException(status_code=413, detail=f"Dataset exceeds the {MAX_COLUMNS}-column processing limit.")

        profile = build_profile(frame)
        quality = build_quality_summary(frame, profile)
        intelligence = build_column_intelligence(frame, profile)
        insights = build_insights(profile, quality)
        recommendations = recommend_charts(profile, frame)
        response: dict[str, Any] = {
            "dataset": {
                "id": dataset_id,
                "name": original_name,
                "format": suffix.lstrip("."),
                "rows": frame.height,
                "columns": frame.width,
                "size_bytes": total_bytes,
            },
            "profile": {
                "rows": profile["rows"],
                "columns": profile["columns"],
                "numeric_columns": profile["numeric_columns"],
                "categorical_columns": profile["categorical_columns"],
                "datetime_columns": profile["datetime_columns"],
                "columns": profile["columns_detail"],
            },
            "quality": quality,
            "column_intelligence": intelligence,
            "preview": _json_safe_rows(frame.head(20).to_dicts()),
            "chart_recommendations": recommendations,
            "insights": insights,
        }

        if CLOUD_STORAGE_ENABLED and AUTH_REQUIRED:
            _cloud_store_dataset(user, response, safe_path)
            safe_path.unlink(missing_ok=True)
        else:
            metadata = {**response, "stored_file": safe_path.name}
            metadata_path = METADATA_DIR / f"{dataset_id}.json"
            metadata_path.write_text(json.dumps(metadata, indent=2, ensure_ascii=False), encoding="utf-8")
        return response
    except HTTPException:
        safe_path.unlink(missing_ok=True)
        raise
    except Exception as exc:
        safe_path.unlink(missing_ok=True)
        raise HTTPException(status_code=500, detail="Dataset processing failed. Check the API logs.") from exc
    finally:
        await file.close()


@app.get("/api/v1/datasets")
def list_datasets(user: dict[str, str | None] = Depends(require_user)) -> dict[str, Any]:
    if CLOUD_STORAGE_ENABLED and AUTH_REQUIRED:
        rows = _cloud_request(
            "GET",
            "/rest/v1/datasets",
            user,
            params={"select": "id,name,format,rows,columns,size_bytes", "order": "created_at.desc"},
        )
        return {
            "items": [
                {
                    "id": row["id"],
                    "name": row["name"],
                    "format": row["format"],
                    "rows": row["rows"],
                    "columns": row["columns"],
                    "size_bytes": row["size_bytes"],
                }
                for row in rows
            ],
            "total": len(rows),
        }
    datasets = []
    for metadata_file in sorted(
        METADATA_DIR.glob("*.json"),
        key=lambda item: item.stat().st_mtime,
        reverse=True,
    ):
        try:
            metadata = json.loads(metadata_file.read_text(encoding="utf-8"))
            if "dataset" in metadata:
                datasets.append(metadata["dataset"])
        except (OSError, json.JSONDecodeError, KeyError):
            continue
    return {"items": datasets, "total": len(datasets)}


@app.get("/api/v1/datasets/{dataset_id}")
def get_dataset(dataset_id: str, user: dict[str, str | None] = Depends(require_user)) -> dict[str, Any]:
    if CLOUD_STORAGE_ENABLED and AUTH_REQUIRED:
        return _cloud_get_row(user, dataset_id)["analysis"]
    _, metadata = _read_metadata(dataset_id)
    metadata.pop("stored_file", None)
    return metadata


@app.get("/api/v1/datasets/{dataset_id}/preview")
def preview_dataset(
    dataset_id: str,
    limit: int = Query(default=50, ge=1, le=5000),
    offset: int = Query(default=0, ge=0),
    sample: bool = Query(default=False),
    user: dict[str, str | None] = Depends(require_user),
) -> dict[str, Any]:
    temporary_path: Path | None = None
    try:
        if CLOUD_STORAGE_ENABLED and AUTH_REQUIRED:
            row = _cloud_get_row(user, dataset_id)
            object_path = quote(row["object_path"], safe="/")
            content = _cloud_request(
                "GET",
                f"/storage/v1/object/authenticated/{SUPABASE_BUCKET}/{object_path}",
                user,
                base_url=SUPABASE_STORAGE_URL,
            )
            with tempfile.NamedTemporaryFile(suffix=Path(row["object_path"]).suffix, delete=False) as handle:
                handle.write(content)
                temporary_path = Path(handle.name)
            source_path = temporary_path
        else:
            _, metadata = _read_metadata(dataset_id)
            source_path = _stored_file(metadata)
        frame = read_dataset(source_path)
    except Exception as exc:
        if temporary_path:
            temporary_path.unlink(missing_ok=True)
        if isinstance(exc, HTTPException):
            raise
        raise HTTPException(status_code=422, detail="The stored dataset could not be read.") from exc
    finally:
        if temporary_path:
            temporary_path.unlink(missing_ok=True)
    if sample and offset == 0 and frame.height > limit:
        step = max(1, frame.height // limit)
        rows = frame.gather_every(step).head(limit).to_dicts()
    else:
        rows = frame.slice(offset, limit).to_dicts()
    return {
        "columns": frame.columns,
        "offset": offset,
        "limit": limit,
        "total": frame.height,
        "sampled": bool(sample and offset == 0 and frame.height > limit),
        "items": _json_safe_rows(rows),
    }


@app.delete("/api/v1/datasets/{dataset_id}")
def delete_dataset(dataset_id: str, user: dict[str, str | None] = Depends(require_user)) -> dict[str, str]:
    if CLOUD_STORAGE_ENABLED and AUTH_REQUIRED:
        row = _cloud_get_row(user, dataset_id)
        object_path = row["object_path"]
        _cloud_request(
            "DELETE",
            f"/storage/v1/object/{SUPABASE_BUCKET}",
            user,
            payload={"prefixes": [object_path]},
            base_url=SUPABASE_STORAGE_URL,
        )
        _cloud_request(
            "DELETE",
            "/rest/v1/datasets",
            user,
            params={"id": f"eq.{str(uuid.UUID(dataset_id))}"},
        )
        return {"status": "deleted", "id": str(uuid.UUID(dataset_id))}
    metadata_path, metadata = _read_metadata(dataset_id)
    stored_path = _stored_file(metadata)
    stored_path.unlink(missing_ok=True)
    metadata_path.unlink(missing_ok=True)
    return {"status": "deleted", "id": str(uuid.UUID(dataset_id))}
