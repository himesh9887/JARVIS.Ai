"""Tests for ZARA's emotion/tone classifiers.

classify_emotion reads ZARA's own outgoing text to pick a TTS voice style.
classify_user_tone reads the USER's incoming message so the AI's response
can actually reflect how the user sounds (e.g. "yaar bahut stress hai"
should make ZARA lead with empathy, not dive straight into a solution).
"""

from app.voice.emotion import classify_emotion, classify_user_tone, DEFAULT_EMOTION


class TestClassifyEmotion:
    def test_empty_text_returns_default(self):
        assert classify_emotion("") == DEFAULT_EMOTION

    def test_celebratory_text(self):
        result = classify_emotion("Ho gaya boss! Deploy success ho gaya 🎉")
        assert result["emotion"] == "celebratory"
        assert result["voice_style"] == "excited"

    def test_apologetic_text(self):
        result = classify_emotion("Sorry boss, ye nahi ho paya.")
        assert result["emotion"] == "apologetic"
        assert result["rate_delta"] < 0

    def test_unmatched_text_returns_default(self):
        assert classify_emotion("The quick brown fox jumps over the lazy dog") == DEFAULT_EMOTION


class TestClassifyUserTone:
    def test_empty_text_returns_none(self):
        assert classify_user_tone("") is None

    def test_neutral_message_returns_none(self):
        """An ordinary message must not get a manufactured emotional framing."""
        assert classify_user_tone("Chrome kholo") is None
        assert classify_user_tone("What's the weather like today?") is None

    def test_stressed_hinglish_message_is_detected(self):
        result = classify_user_tone("Yaar aaj bahut stress hai.")
        assert result is not None
        assert result["tone"] == "stressed"
        assert "guidance" in result

    def test_frustrated_message_is_detected(self):
        result = classify_user_tone("Ugh, ye kaam nahi ho raha, so frustrating.")
        assert result is not None
        assert result["tone"] == "frustrated"

    def test_excited_message_is_detected(self):
        result = classify_user_tone("I'm so excited, can't wait for this!")
        assert result is not None
        assert result["tone"] == "excited"

    def test_tired_message_is_detected(self):
        result = classify_user_tone("Boss main bahut thak gaya hoon aaj.")
        assert result is not None
        assert result["tone"] == "tired"

    def test_betrayed_message_is_detected(self):
        """The flagship example: 'apno ne dhokha diya' (betrayed by people
        close to them) must be read as betrayal, not just generic sadness,
        and the guidance must push toward empathy-first, not advice-first."""
        result = classify_user_tone("Yaar aaj apno ne dhokha de diya.")
        assert result is not None
        assert result["tone"] == "betrayed"
        assert "empathy" in result["guidance"].lower() or "acknowledge" in result["guidance"].lower()

    def test_lonely_message_is_detected(self):
        result = classify_user_tone("Boss aajkal bahut lonely feel ho raha hai.")
        assert result is not None
        assert result["tone"] == "lonely"

    def test_past_tense_unrelated_alone_is_not_flagged_lonely(self):
        """Being literally alone (e.g. doing a task solo) is not the same
        as the emotional state of loneliness — must not false-positive."""
        assert classify_user_tone("Main akela movie dekhne gaya tha.") is None
