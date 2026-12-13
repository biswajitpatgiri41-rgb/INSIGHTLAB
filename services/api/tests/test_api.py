from fastapi.testclient import TestClient
import uuid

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


def test_cloud_storage_upload_uses_authenticated_tus_protocol(tmp_path, monkeypatch):
    source = tmp_path / "dataset.csv"
    source.write_bytes(b"col\nvalue\n")
    monkeypatch.setattr(main, "SUPABASE_STORAGE_URL", "https://example.storage.supabase.co")
    monkeypatch.setattr(main, "SUPABASE_ANON_KEY", "publishable-test-key")
    calls = {"create": 0, "patch": []}

    class FakeResponse:
        def __init__(self, status_code, headers=None):
            self.status_code = status_code
            self.headers = headers or {}

    def fake_post(url, headers, timeout):
        calls["create"] += 1
        assert url == "https://example.storage.supabase.co/storage/v1/upload/resumable"
        assert headers["Tus-Resumable"] == "1.0.0"
        assert headers["Upload-Length"] == str(source.stat().st_size)
        assert "bucketName " in headers["Upload-Metadata"]
        return FakeResponse(201, {"Location": "https://example.storage.supabase.co/storage/v1/upload/resumable/session"})

    def fake_patch(url, headers, content, timeout):
        calls["patch"].append((url, headers["Upload-Offset"], content))
        return FakeResponse(204, {"Upload-Offset": str(int(headers["Upload-Offset"]) + len(content))})

    monkeypatch.setattr(main.httpx, "post", fake_post)
    monkeypatch.setattr(main.httpx, "patch", fake_patch)
    main._cloud_upload_object(
        {"id": "7f8e2b8a-6d2c-4a88-9b0e-5b5e6d8f9a10", "token": "test-user-token"},
        "7f8e2b8a-6d2c-4a88-9b0e-5b5e6d8f9a10/dataset.csv",
        source,
    )

    assert calls["create"] == 1
    assert len(calls["patch"]) == 1
    assert calls["patch"][0][1] == "0"
    assert calls["patch"][0][2] == b"col\nvalue\n"


def test_production_dataset_routes_reject_requests_without_bearer_auth(monkeypatch):
    monkeypatch.setattr(main, "AUTH_REQUIRED", True)
    monkeypatch.setattr(main, "CLOUD_STORAGE_ENABLED", True)
    client = TestClient(main.app)
    dataset_id = str(uuid.uuid4())

    responses = [
        client.get("/api/v1/datasets"),
        client.post("/api/v1/datasets/upload", files={"file": ("x.csv", b"a\n1\n", "text/csv")}),
        client.get(f"/api/v1/datasets/{dataset_id}"),
        client.get(f"/api/v1/datasets/{dataset_id}/preview"),
        client.delete(f"/api/v1/datasets/{dataset_id}"),
    ]

    assert [response.status_code for response in responses] == [401, 401, 401, 401, 401]


def test_production_auth_verifies_access_token_with_supabase(monkeypatch):
    monkeypatch.setattr(main, "AUTH_REQUIRED", True)
    monkeypatch.setattr(main, "CLOUD_STORAGE_ENABLED", True)
    monkeypatch.setattr(main, "SUPABASE_URL", "https://example.supabase.co")
    monkeypatch.setattr(main, "SUPABASE_ANON_KEY", "public-test-key")

    class FakeResponse:
        status_code = 200

        @staticmethod
        def json():
            return {"id": "7f8e2b8a-6d2c-4a88-9b0e-5b5e6d8f9a10"}

    def fake_get(url, headers, timeout):
        assert url == "https://example.supabase.co/auth/v1/user"
        assert headers["Authorization"] == "Bearer test-access-token"
        assert headers["apikey"] == "public-test-key"
        return FakeResponse()

    monkeypatch.setattr(main.httpx, "get", fake_get)
    user = main.require_user("Bearer test-access-token")

    assert user["id"] == "7f8e2b8a-6d2c-4a88-9b0e-5b5e6d8f9a10"
    assert user["token"] == "test-access-token"


def test_upload_rejects_dataset_over_row_limit_and_cleans_partial_data(tmp_path, monkeypatch):
    uploads, metadata = _configure_storage(tmp_path, monkeypatch)
    monkeypatch.setattr(main, "MAX_ROWS", 2)
    client = TestClient(main.app)

    response = client.post(
        "/api/v1/datasets/upload",
        files={"file": ("too-many-rows.csv", b"score\n1\n2\n3\n", "text/csv")},
    )

    assert response.status_code == 413
    assert "row processing limit" in response.json()["detail"]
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
