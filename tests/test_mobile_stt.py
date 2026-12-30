from fastapi.testclient import TestClient

from app.main import app


def test_stt_transcribe_endpoint_validates_empty_and_bad_audio():
    client = TestClient(app, client=("127.0.0.1", 50000))
    r_empty = client.post("/api/stt/transcribe", content=b"", headers={"Content-Type": "audio/wav"})
    assert r_empty.status_code == 400
    assert r_empty.json()["status"] == "empty_audio"

    r_tiny = client.post("/api/stt/transcribe", content=b"RIFF1234", headers={"Content-Type": "audio/wav"})
    assert r_tiny.status_code == 200
    assert r_tiny.json()["success"] is False
    assert r_tiny.json()["status"] == "empty_audio"
