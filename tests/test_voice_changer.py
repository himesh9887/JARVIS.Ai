from fastapi.testclient import TestClient

from app.main import app
from app.voice.tts import CURATED_VOICES, load_saved_voice, save_voice_pref


def test_curated_voices_include_hindi_and_english_male_and_female():
    locales = {v["locale"] for v in CURATED_VOICES}
    genders = {v["gender"] for v in CURATED_VOICES}
    assert "hi-IN" in locales
    assert "en-IN" in locales
    assert "Male" in genders
    assert "Female" in genders


def test_voice_select_and_list_endpoints(tmp_path, monkeypatch):
    import app.voice.tts as tts_mod
    monkeypatch.setattr(tts_mod, "VOICE_PREFS_PATH", tmp_path / "voice_prefs.json")

    client = TestClient(app, client=("127.0.0.1", 50000))
    r_list = client.get("/api/voices")
    assert r_list.status_code == 200
    data = r_list.json()
    assert len(data["curated"]) >= 8

    r_bad = client.post("/api/voice/select", json={"voice": ""})
    assert r_bad.status_code == 400

    r_ok = client.post("/api/voice/select", json={"voice": "hi-IN-MadhurNeural"})
    assert r_ok.status_code == 200
    assert r_ok.json()["voice"] == "hi-IN-MadhurNeural"
    assert load_saved_voice() == "hi-IN-MadhurNeural"

    save_voice_pref("en-IN-NeerjaNeural")
    assert load_saved_voice() == "en-IN-NeerjaNeural"
