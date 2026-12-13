from fastapi.testclient import TestClient

from app import main


def _configure_storage(tmp_path, monkeypatch):
    uploads = tmp_path / "uploads"
    metadata = tmp_path / "metadata"
    uploads.mkdir()
    metadata.mkdir()
    monkeypatch.setattr(main, "UPLOAD_DIR", uploads)
    monkeypatch.setattr(main, "METADATA_DIR", metadata)
    return uploads, metadata


def test_csv_upload_returns_profile_insights_and_chart_data(tmp_path, monkeypatch):
    uploads, metadata = _configure_storage(tmp_path, monkeypatch)
    client = TestClient(main.app)
    response = client.post(
        "/api/v1/datasets/upload",
        files={
            "file": (
                "team-data.csv",
                b"age,department,salary\n24,Design,42000\n31,Engineering,68000\n,Design,45000\n",
                "text/csv",
            )
        },
    )

    assert response.status_code == 200
    payload = response.json()
    assert payload["dataset"]["name"] == "team-data.csv"
    assert payload["dataset"]["rows"] == 3
    assert payload["dataset"]["columns"] == 3
    assert len(payload["preview"]) == 3
    assert payload["profile"]["numeric_columns"] == 2
    assert payload["quality"]["missing_cells"] == 1
    assert len(payload["column_intelligence"]) == 3
    assert any(item["chart_type"] == "histogram" for item in payload["chart_recommendations"])
    assert any("missing" in item["title"].lower() for item in payload["insights"])
    assert list(metadata.glob("*.json"))
    assert list(uploads.iterdir())


def test_health_endpoint_reports_service_status():
    response = TestClient(main.app).get("/api/v1/health")

    assert response.status_code == 200
    assert response.json()["status"] == "ok"


def test_saved_dataset_can_be_listed_opened_previewed_and_deleted(tmp_path, monkeypatch):
    uploads, metadata = _configure_storage(tmp_path, monkeypatch)
    client = TestClient(main.app)
    upload = client.post(
        "/api/v1/datasets/upload",
        files={"file": ("numbers.csv", b"score,group\n10,A\n20,B\n30,A\n", "text/csv")},
    )
    assert upload.status_code == 200
    dataset_id = upload.json()["dataset"]["id"]

    listing = client.get("/api/v1/datasets")
    assert listing.status_code == 200
    assert listing.json()["total"] == 1

    detail = client.get(f"/api/v1/datasets/{dataset_id}")
    assert detail.status_code == 200
    assert len(detail.json()["preview"]) == 3
    assert "stored_file" not in detail.json()

    preview = client.get(f"/api/v1/datasets/{dataset_id}/preview?limit=1&offset=1")
    assert preview.status_code == 200
    assert preview.json()["items"][0]["score"] == 20

    deleted = client.delete(f"/api/v1/datasets/{dataset_id}")
    assert deleted.status_code == 200
    assert client.get(f"/api/v1/datasets/{dataset_id}").status_code == 404
    assert not list(metadata.glob("*.json"))
    assert not list(uploads.iterdir())


def test_api_allows_localhost_and_loopback_frontend_origins():
    client = TestClient(main.app)
    response = client.get("/api/v1/health", headers={"Origin": "http://127.0.0.1:3000"})
    assert response.status_code == 200
    assert response.headers["access-control-allow-origin"] == "http://127.0.0.1:3000"


def test_upload_rejects_unsupported_extension():
    client = TestClient(main.app)
    response = client.post(
        "/api/v1/datasets/upload",
        files={"file": ("script.py", b"print('not data')", "text/plain")},
    )
    assert response.status_code == 415


def test_upload_rejects_oversized_file_and_cleans_partial_data(tmp_path, monkeypatch):
    uploads, metadata = _configure_storage(tmp_path, monkeypatch)
    monkeypatch.setattr(main, "MAX_UPLOAD_BYTES", 4)
    client = TestClient(main.app)

    response = client.post(
        "/api/v1/datasets/upload",
        files={"file": ("large.csv", b"first,second\n1,2\n", "text/csv")},
    )

    assert response.status_code == 413
    assert not list(uploads.iterdir())
    assert not list(metadata.iterdir())


def test_malformed_csv_is_rejected_without_leaving_files(tmp_path, monkeypatch):
    uploads, metadata = _configure_storage(tmp_path, monkeypatch)
    client = TestClient(main.app)

    response = client.post(
        "/api/v1/datasets/upload",
        files={"file": ("broken.csv", b"left,right\n1,2\n3,4,5\n", "text/csv")},
    )

    assert response.status_code == 422
    assert response.json()["detail"] == (
        "The file could not be parsed. Check that it is a valid, supported dataset."
    )
    assert not list(uploads.iterdir())
    assert not list(metadata.iterdir())
