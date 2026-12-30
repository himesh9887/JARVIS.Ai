"""Tests for the streaming /api/tts/chunked endpoint. Verifies chunks are
delivered as separate NDJSON lines (in order, one per sentence) rather than
a single batched JSON array — the whole point being that the frontend can
start playing sentence 1 before sentence 2+ have finished synthesizing.
Never touches the real edge-tts network call."""

import json

import pytest


class _FakeAsyncClient:
    """Stand-in for httpx used elsewhere; unused here but keeps imports of
    app.main side-effect free during collection."""


async def _fake_synthesize(text, voice=None, rate=1.0, volume=1.0, pitch_hz=0.0):
    return f"AUDIO:{text}".encode()


class TestChunkedTTSStreaming:
    @pytest.fixture(autouse=True)
    def patch_synthesize(self, monkeypatch):
        monkeypatch.setattr("app.voice.tts.synthesize", _fake_synthesize)

    def _client(self):
        from fastapi.testclient import TestClient
        from app.main import app
        return TestClient(app, client=("127.0.0.1", 12345))

    def test_streams_one_ndjson_line_per_sentence(self):
        client = self._client()
        text = "Boss, Chrome khol diya. YouTube bhi khul gaya. Kuch aur chahiye?"
        resp = client.post("/api/tts/chunked", json={"text": text})

        assert resp.status_code == 200
        assert "ndjson" in resp.headers["content-type"]

        lines = [l for l in resp.text.strip().split("\n") if l.strip()]
        assert len(lines) == 3  # three sentences -> three separate streamed lines

        parsed = [json.loads(l) for l in lines]
        for chunk in parsed:
            assert set(chunk.keys()) >= {"audio", "text", "emotion", "pause_after_ms"}
            assert chunk["audio"] is not None

        # Order preserved, real per-sentence text (not the whole reply repeated)
        assert parsed[0]["text"].startswith("Boss, Chrome")
        assert parsed[1]["text"].startswith("YouTube")
        assert parsed[2]["text"].startswith("Kuch aur")

        # Last sentence gets no trailing pause
        assert parsed[-1]["pause_after_ms"] == 0

    def test_partial_synthesis_failure_still_streams_other_chunks(self, monkeypatch):
        calls = {"n": 0}

        async def flaky_synthesize(text, voice=None, rate=1.0, volume=1.0, pitch_hz=0.0):
            calls["n"] += 1
            if calls["n"] == 2:
                raise RuntimeError("simulated edge-tts failure")
            return f"AUDIO:{text}".encode()

        monkeypatch.setattr("app.voice.tts.synthesize", flaky_synthesize)

        client = self._client()
        text = "Pehla sentence hai boss. Doosra sentence bhi hai. Teesra aakhri sentence."
        resp = client.post("/api/tts/chunked", json={"text": text})
        assert resp.status_code == 200

        lines = [json.loads(l) for l in resp.text.strip().split("\n") if l.strip()]
        assert len(lines) == 3
        assert lines[0]["audio"] is not None
        assert lines[1]["audio"] is None  # failed chunk falls back to text-only for browser TTS
        assert lines[1]["text"]
        assert lines[2]["audio"] is not None

    def test_empty_text_returns_400_not_a_stream(self):
        client = self._client()
        resp = client.post("/api/tts/chunked", json={"text": "   "})
        assert resp.status_code == 400
        assert resp.json()["error"] == "text_required"

    def test_logs_time_to_first_chunk_for_latency_observability(self, caplog):
        """Debug-only latency instrumentation (never spoken/shown to Boss) —
        lets time-to-first-chunk actually be measured instead of guessed."""
        import logging
        client = self._client()
        with caplog.at_level(logging.DEBUG, logger="zara.main"):
            resp = client.post("/api/tts/chunked", json={"text": "Boss, ek chota sa test hai."})
        assert resp.status_code == 200
        assert any("time_to_first_chunk_ms" in r.message for r in caplog.records)
