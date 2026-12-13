"""InsightLab FastAPI application for local dataset exploration."""
from __future__ import annotations

import json
import os
import uuid
from pathlib import Path, PurePosixPath
from typing import Any

from fastapi import FastAPI, File, HTTPException, Query, UploadFile
from fastapi.middleware.cors import CORSMiddleware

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
async def upload_dataset(file: UploadFile = File(...)) -> dict[str, Any]:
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
def list_datasets() -> dict[str, Any]:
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
def get_dataset(dataset_id: str) -> dict[str, Any]:
    _, metadata = _read_metadata(dataset_id)
    metadata.pop("stored_file", None)
    return metadata


@app.get("/api/v1/datasets/{dataset_id}/preview")
def preview_dataset(
    dataset_id: str,
    limit: int = Query(default=50, ge=1, le=5000),
    offset: int = Query(default=0, ge=0),
    sample: bool = Query(default=False),
) -> dict[str, Any]:
    _, metadata = _read_metadata(dataset_id)
    try:
        frame = read_dataset(_stored_file(metadata))
    except Exception as exc:
        raise HTTPException(status_code=422, detail="The stored dataset could not be read.") from exc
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
def delete_dataset(dataset_id: str) -> dict[str, str]:
    metadata_path, metadata = _read_metadata(dataset_id)
    stored_path = _stored_file(metadata)
    stored_path.unlink(missing_ok=True)
    metadata_path.unlink(missing_ok=True)
    return {"status": "deleted", "id": str(uuid.UUID(dataset_id))}
