import sys
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

sys.path.insert(0, str(Path(__file__).parent.parent))
from app.main import app  # noqa: E402

TESTS = Path(__file__).parent


@pytest.fixture(autouse=True)
def data_dir(tmp_path, monkeypatch):
    monkeypatch.setenv("RESUME_DATA_DIR", str(tmp_path))
    return tmp_path


@pytest.fixture
def client():
    return TestClient(app, base_url="http://127.0.0.1:8756")
