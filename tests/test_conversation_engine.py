"""Tests for ZARA's deterministic fast-path intent matching — YouTube
search-and-play query extraction and time/date/day answers that must never
need a slow LLM round-trip."""

from datetime import datetime

import pytest

from app.core.conversation.engine import ConversationEngine
from app.tools.base import ToolResult, RiskLevel


def _engine() -> ConversationEngine:
    """These fast-path matchers are pure functions of the message text and
    don't touch self.brain/memory/tools, so a bare uninitialized instance is
    enough to call them without wiring up the full engine's dependencies."""
    return ConversationEngine.__new__(ConversationEngine)


class _FakeTool:
    risk_level = RiskLevel.SAFE

    async def execute(self, **kwargs):
        return ToolResult(success=True, message="Opened Chrome")


class _FakeTools:
    def get(self, name):
        return _FakeTool()

    async def execute(self, name, **kwargs):
        return ToolResult(success=True, message="Opened Chrome")

    def get_ai_tool_definitions(self):
        return []


class _FakeMemory:
    def add_conversation_message(self, role, text):
        pass

    async def get_relevant_context(self, user_message):
        return ""

    def get_conversation_messages(self):
        return []


class _FakeAudit:
    def log_tool_execution(self, *a, **kw):
        pass


class _FakeTaskManager:
    def __init__(self):
        self.state = None

    def create_task(self, description):
        pass

    def complete_task(self, text):
        pass

    def fail_task(self, err):
        pass

    def cancel_task(self):
        pass


class _FakeAIResponse:
    def __init__(self, content: str):
        self.content = content
        self.tool_calls = []

    @property
    def has_tool_calls(self) -> bool:
        return False


class _FakeBrain:
    """Records the extra_context it was called with, so tests can verify the
    emotional-intelligence tone hint actually reaches the AI call."""

    def __init__(self):
        self.last_extra_context = None

    async def chat(self, messages, tools=None, extra_context=""):
        self.last_extra_context = extra_context
        return _FakeAIResponse("okay boss")


def _wired_engine(brain=None) -> ConversationEngine:
    """A ConversationEngine with fake (but behaviorally real) dependencies —
    enough to actually run process_message() end to end for a fast-path
    command, unlike the bare _engine() above which only supports calling the
    pure-function matchers directly."""
    return ConversationEngine(
        brain=brain, memory=_FakeMemory(), tools=_FakeTools(),
        permissions=None, audit=_FakeAudit(), task_manager=_FakeTaskManager(),
    )


class TestRequestTimingAndPath:
    """Every process_message() result must be tagged with which path handled
    it and how long it took — this is what lets app.main log real per-command
    latency (request_id + path + total_ms/ai_ms/tool_ms) instead of guessing."""

    @pytest.mark.asyncio
    async def test_fast_path_app_command_is_stamped(self):
        eng = _wired_engine()
        result = await eng.process_message("Chrome kholo")
        assert result["path"] == "fast_path_app"
        assert result["timings"]["total_ms"] >= 0
        # Fast path never touches the AI — no ai_ms/tool_ms should appear.
        assert "ai_ms" not in result["timings"]

    @pytest.mark.asyncio
    async def test_datetime_fast_path_is_stamped(self):
        eng = _wired_engine()
        result = await eng.process_message("Zara time kya hua?")
        assert result["path"] == "fast_path_datetime"
        assert "total_ms" in result["timings"]

    @pytest.mark.asyncio
    async def test_special_stop_command_is_stamped(self):
        eng = _wired_engine()
        result = await eng.process_message("stop")
        assert result["path"] == "special_command"
        assert "total_ms" in result["timings"]


class TestYoutubePlayIntent:
    def test_youtube_par_song_play_karo(self):
        eng = _engine()
        assert eng._match_youtube_play_intent("YouTube par Jaat Gele Yaari song play karo.") == "Jaat Gele Yaari"

    def test_youtube_par_chalao_with_wake_word(self):
        eng = _engine()
        assert eng._match_youtube_play_intent("Zara YouTube par Arjan Vailly chalao.") == "Arjan Vailly"

    def test_multi_word_query(self):
        eng = _engine()
        assert eng._match_youtube_play_intent("Zara YouTube par latest Punjabi songs chalao.") == "latest Punjabi songs"

    def test_play_x_on_youtube_order(self):
        eng = _engine()
        assert eng._match_youtube_play_intent("play Despacito on youtube") == "Despacito"

    def test_chalao_x_youtube_par_order(self):
        eng = _engine()
        assert eng._match_youtube_play_intent("chalao Despacito youtube par") == "Despacito"

    def test_plain_open_youtube_does_not_match(self):
        eng = _engine()
        assert eng._match_youtube_play_intent("Zara YouTube kholo") is None

    def test_empty_and_overlong_rejected(self):
        eng = _engine()
        assert eng._match_youtube_play_intent("") is None
        assert eng._match_youtube_play_intent("x" * 200) is None


class TestFolderIntent:
    def test_downloads_folder_kholo(self):
        eng = _engine()
        assert eng._match_folder_intent("Downloads folder kholo") == "downloads"

    def test_open_my_documents(self):
        eng = _engine()
        assert eng._match_folder_intent("open my documents") == "documents"

    def test_desktop_kholo(self):
        eng = _engine()
        assert eng._match_folder_intent("desktop kholo") == "desktop"

    def test_unrelated_message_returns_none(self):
        eng = _engine()
        assert eng._match_folder_intent("kya haal hai") is None


class TestSystemControlIntent:
    def test_volume_up(self):
        eng = _engine()
        assert eng._match_system_control_intent("volume up karo") == ("control_volume", {"action": "up"})

    def test_volume_down_hinglish(self):
        eng = _engine()
        assert eng._match_system_control_intent("volume kam karo") == ("control_volume", {"action": "down"})

    def test_mute(self):
        eng = _engine()
        assert eng._match_system_control_intent("mute kar do") == ("control_volume", {"action": "toggle_mute"})

    def test_lock_screen(self):
        eng = _engine()
        assert eng._match_system_control_intent("lock kar do screen") == ("lock_screen", {})

    def test_minimize_all(self):
        eng = _engine()
        assert eng._match_system_control_intent("minimize sab windows") == ("minimize_all_windows", {})

    def test_switch_window(self):
        eng = _engine()
        assert eng._match_system_control_intent("switch window karo") == ("switch_window", {})

    def test_unrelated_message_returns_none(self):
        eng = _engine()
        assert eng._match_system_control_intent("kya haal hai") is None


class TestCompoundFastIntents:
    def test_spec_example_chains_three_steps(self):
        eng = _engine()
        result = eng._match_compound_fast_intents("Zara Chrome kholo, YouTube kholo aur Jaat Gele Yaari chalao.")
        assert result == [
            ("open_app_with_cursor", {"application": "chrome"}),
            ("open_url", {"url": "https://www.youtube.com"}),
            ("play_youtube", {"query": "Jaat Gele Yaari"}),
        ]

    def test_two_app_opens(self):
        eng = _engine()
        result = eng._match_compound_fast_intents("Chrome kholo and Notepad kholo")
        assert result == [
            ("open_app_with_cursor", {"application": "chrome"}),
            ("open_app_with_cursor", {"application": "notepad"}),
        ]

    def test_system_control_chain(self):
        eng = _engine()
        result = eng._match_compound_fast_intents("volume up karo aur lock kar do screen")
        assert result == [("control_volume", {"action": "up"}), ("lock_screen", {})]

    def test_single_clause_is_not_compound(self):
        eng = _engine()
        assert eng._match_compound_fast_intents("Chrome kholo") is None

    def test_unresolvable_clause_aborts_entirely(self):
        """A tricky case where splitting on 'and' breaks a single youtube
        query in half — neither half should resolve, so this must abort to
        the LLM rather than guessing a wrong compound execution."""
        eng = _engine()
        assert eng._match_compound_fast_intents("YouTube par Tom and Jerry chalao") is None

    def test_plain_chat_is_not_compound(self):
        eng = _engine()
        assert eng._match_compound_fast_intents("kya haal hai") is None


class _FailingTool:
    risk_level = RiskLevel.SAFE

    async def execute(self, **kwargs):
        return ToolResult(success=False, message="Couldn't open that", error="BOOM")


class _FailFirstStepTools:
    """Every tool succeeds except `fails_on`, which always fails — lets a
    test assert that steps AFTER a failure are skipped rather than blindly
    executed."""

    def __init__(self, fails_on: str):
        self.fails_on = fails_on
        self.executed: list[str] = []

    def get(self, name):
        return _FailingTool() if name == self.fails_on else _FakeTool()

    async def execute(self, name, **kwargs):
        self.executed.append(name)
        if name == self.fails_on:
            return ToolResult(success=False, message="Couldn't open that", error="BOOM")
        return ToolResult(success=True, message=f"Opened {name}")


class TestCompoundFastIntentStopsOnFailure:
    """A compound command's steps are typically dependent (e.g. 'YouTube
    kholo aur X chalao' — playing X only makes sense once YouTube actually
    opened), so execution must stop at the first failure instead of
    blindly running every remaining step regardless."""

    @pytest.mark.asyncio
    async def test_later_steps_are_skipped_after_an_earlier_failure(self):
        eng = _engine()
        tools = _FailFirstStepTools(fails_on="open_app_with_cursor")
        eng.tools = tools
        eng.memory = _FakeMemory()
        eng.audit = _FakeAudit()
        eng.task_manager = _FakeTaskManager()

        result = await eng._execute_compound_fast_intents(
            "Chrome kholo, YouTube kholo aur Jaat Gele Yaari chalao.",
            [
                ("open_app_with_cursor", {"application": "chrome"}),
                ("open_url", {"url": "https://www.youtube.com"}),
                ("play_youtube", {"query": "Jaat Gele Yaari"}),
            ],
        )

        # Only the first (failing) step actually ran — the rest never did.
        assert tools.executed == ["open_app_with_cursor"]
        assert result["state"] == "failed"
        skipped_calls = [tc for tc in result["tool_calls"] if tc.get("skipped")]
        assert len(skipped_calls) == 2
        assert result["response"].lower().startswith("boss,")

    @pytest.mark.asyncio
    async def test_all_steps_run_when_none_fail(self):
        eng = _engine()
        tools = _FailFirstStepTools(fails_on="__never__")
        eng.tools = tools
        eng.memory = _FakeMemory()
        eng.audit = _FakeAudit()
        eng.task_manager = _FakeTaskManager()

        result = await eng._execute_compound_fast_intents(
            "Chrome kholo and Notepad kholo",
            [
                ("open_application", {"application": "chrome"}),
                ("open_application", {"application": "notepad"}),
            ],
        )

        assert tools.executed == ["open_application", "open_application"]
        assert result["state"] == "idle"
        assert not any(tc.get("skipped") for tc in result["tool_calls"])


class TestConfirmationAndStopPersona:
    """ZARA's confirmation prompts and stop acknowledgement must match her
    natural Hinglish 'boss' voice used everywhere else in this engine — not a
    robotic markdown-templated prompt like "**Tool**: X\\n**Risk Level**: Y"
    or a flat "Stopped. What would you like to do?"."""

    def test_build_confirmation_response_is_not_a_markdown_template(self):
        eng = _engine()
        result = eng._build_confirmation_response([{
            "tool": "delete_file",
            "risk_level": "high",
            "needs_confirmation": True,
            "warnings": ["This will permanently delete this file"],
        }])
        assert "**Tool**" not in result["response"]
        assert "**Risk Level**" not in result["response"]
        assert "boss" in result["response"].lower()
        assert result["needs_confirmation"] is True

    def test_build_confirmation_response_without_warnings_still_natural(self):
        eng = _engine()
        result = eng._build_confirmation_response([])
        assert "boss" in result["response"].lower()
        assert "I need your confirmation to proceed" not in result["response"]

    @pytest.mark.asyncio
    async def test_declining_confirmation_is_hinglish_not_robotic(self):
        eng = _wired_engine()
        eng._pending_confirmation = {"tool": "delete_file", "params": {"path": "x"}}
        result = await eng.process_message("no")
        assert "Got it, I won't do that." != result["response"]
        assert "boss" in result["response"].lower()

    def test_stop_phrase_response_is_hinglish(self):
        eng = _engine()
        eng.task_manager = _FakeTaskManager()
        result = eng._check_special_commands("stop")
        assert result is not None
        assert result["response"] != "Stopped. What would you like to do?"
        assert "boss" in result["response"].lower()


class TestEmotionalIntelligenceContext:
    """A message with a confident tone cue (stressed, frustrated, ...) must
    reach the AI as context so the response can actually reflect it; an
    ordinary neutral message must not get a manufactured tone hint."""

    @pytest.mark.asyncio
    async def test_stressed_message_adds_tone_hint_to_ai_context(self):
        brain = _FakeBrain()
        eng = _wired_engine(brain=brain)
        await eng.process_message("Yaar aaj bahut stress hai, kuch samajh nahi aa raha.")
        assert brain.last_extra_context is not None
        assert "stressed" in brain.last_extra_context.lower()

    @pytest.mark.asyncio
    async def test_neutral_message_adds_no_tone_hint(self):
        brain = _FakeBrain()
        eng = _wired_engine(brain=brain)
        await eng.process_message("Explain how this function works.")
        assert brain.last_extra_context is not None
        assert "user's current tone" not in brain.last_extra_context.lower()


class TestDatetimeIntent:
    def test_time_question(self):
        eng = _engine()
        response = eng._match_datetime_intent("Zara time kya hua?")
        assert response is not None
        assert datetime.now().strftime("%I:%M") in response or "baj rahe hain" in response

    def test_date_question(self):
        eng = _engine()
        response = eng._match_datetime_intent("aaj ka date kya hai?")
        assert response is not None
        assert datetime.now().strftime("%Y") in response

    def test_day_question(self):
        eng = _engine()
        response = eng._match_datetime_intent("aaj kaunsa din hai")
        assert response is not None
        assert datetime.now().strftime("%A") in response

    def test_relative_day_bails_out_to_llm(self):
        """'kal' (tomorrow) must NOT be answered with today's day/date —
        the fast path should decline so the LLM (which has real current
        datetime in context) reasons about the offset correctly."""
        eng = _engine()
        assert eng._match_datetime_intent("Zara kal kaunsa din hai?") is None
        assert eng._match_datetime_intent("kal ka date kya hoga") is None

    def test_unrelated_message_returns_none(self):
        eng = _engine()
        assert eng._match_datetime_intent("kuch bhi random baat") is None
