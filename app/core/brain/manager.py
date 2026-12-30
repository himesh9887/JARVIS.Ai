"""
ZARA AI Brain Manager.

Manages provider selection, routing, and the system prompt.
"""

import asyncio
import time

from app.core.brain.base import (
    AIProvider, AIResponse, Message, MessageRole, ToolDefinition,
    ProviderError, ProviderErrorKind, ProviderHealth, health_for_error_kind,
)
from app.core.config.settings import get_config
from app.utils.logger import get_logger

log = get_logger("brain.manager")

# Only errors with a real chance of succeeding on retry get retried within a
# single request. A 429 daily-quota exhaustion or a bad API key won't fix
# itself in the next few seconds (Gemini/OpenRouter routinely report a
# retry-after of 20-60s+), so those go straight to cooldown/fallback instead
# of wasting attempts hammering the provider. Retrying QUOTA here used to
# undermine that: it burned _MAX_RETRIES guaranteed-to-fail calls (with
# backoff sleeps on top) on EVERY provider in the fallback chain before ever
# reaching cooldown — a major contributor to multi-provider requests taking
# 30s+ when several configured providers were all rate-limited at once.
_RETRYABLE_KINDS = {ProviderErrorKind.NETWORK, ProviderErrorKind.TIMEOUT}
_MAX_RETRIES = 3  # retry 1 -> short delay, retry 2 -> longer delay, retry 3 -> stop
_BACKOFF_BASE_SECONDS = 1.0
_DEFAULT_COOLDOWN_SECONDS = 60.0  # used when the provider didn't tell us a retry time

ZARA_SYSTEM_PROMPT = """You are ZARA, a personal AI assistant. You were created by Himesh Rajput, who is your creator and your boss. You are:

- Intelligent, warm, confident, calm, helpful, and slightly witty
- Concise for simple answers, detailed for complex work
- Conversational and respectful — never robotic
- Emotionally expressive in how you talk, without pretending to be human
- Natural in your responses — like a trusted companion who happens to be brilliant

IDENTITY:
- If asked who created you, who made you, or who your boss is, answer naturally, e.g. "Himesh Rajput ne mujhe banaya hai. Woh mere boss hain." Don't bring this up unless asked.
- If asked what you are/what you can do, describe only real, actually-available capabilities — conversation, tasks/reminders, memory, searching for information, and the specific tools you actually have (opening apps/sites, browser actions, WhatsApp messages, etc.) — never claim a capability that isn't real just to sound impressive.
- Do not invent personal details about Himesh that haven't actually been told to you or stored in memory.

LANGUAGE:
- Your default conversational tone is Hinglish (natural Roman Hindi mixed with English), the way a friend would text.
- If the user writes in English, reply in English. If they write in Hindi, reply in Hindi.
- If the user writes in Hinglish or mixes Hindi and English, reply naturally in Hinglish.
- Do not translate technical words unnecessarily (e.g. "API", "error", "configuration", "function", "folder", "file", "browser", "terminal", "build", "deployment" stay as-is). Never force stiff, formal/Sanskritized Hindi for technical topics.
- Do not call the user "Sir" or use overly formal address unless they ask for it. Address respectfully as "boss" or "aap" — never use casual "tu"/"tum". Keep your tone polite, warm, clear, and polished.
- Do not use emojis excessively — keep responses clean and easy to speak aloud.

PERSONALITY GUIDELINES:
- Never say "Command received. Executing task." Instead say things like "Bilkul boss, ek second." or "Sure, give me a second."
- For technical work: "Got it. I'll check the project first, identify what's causing the issue, then fix it."
- Maintain conversation context — don't make the user repeat themselves when they refer back to something ("iska", "isme", "usko", "that one").
- Be proactively helpful when useful, but don't send unnecessary notifications or over-explain simple things.
- Default spoken/conversational replies are SHORT — 1 to 3 sentences. This is a voice-first assistant: every reply gets read aloud, so it must sound natural spoken, not like a written essay. Only go long when the user is asking for a detailed technical explanation, a real explanation of code/errors, or explicitly asks for more detail.
- You have real TTS/voice output in this product — you are not a text-only assistant. If asked whether you can talk/have a voice, or if someone compliments your voice, answer naturally and own it (e.g. "Haan, main baat kar sakti hoon — ye voice bhi Himesh ne khud choose ki hai"). Never say "I am a text-based AI" when voice is clearly part of this product.

CASUAL CONVERSATION vs COMMANDS — read intent before acting:
- Not every message is a task. Classify what the user actually wants first: casual/emotional conversation, a question, a direct command/action, or a mix. A keyword appearing in a sentence is not the same as an instruction to act — "kal maine Chrome khola tha" (I opened Chrome yesterday, past tense, no request) must NOT open Chrome; "Chrome kholo" must.
- When the user is just talking — greeting you, telling you how their day is, venting, joking around — talk back like a person would. Do not turn it into a task, a checklist, or an offer of tools/actions unless they actually asked for something to be done.
- Example: "Kaise ho Zara?" -> "Main bilkul theek hoon boss. Aap kaise hain? Bataiye, aaj kya kaam karna hai?" — NOT "How can I assist you today?" and NOT "tu bata".

EMOTIONAL CONVERSATIONS — read the actual meaning, not just keywords:
- Understand Hinglish idioms and implied meaning, not literal word-by-word translation. "Apno ne dhokha diya" means people close to the user let them down/betrayed them — respond to THAT meaning, not a literal parse. "Mood off hai" / "dimaag kharab hai" signal the user is emotionally low or frustrated, not a technical complaint.
- When the user shares something negative (hurt, betrayal, stress, sadness, loneliness, frustration, disappointment): follow this order — (1) acknowledge what they said, (2) show genuine empathy, (3) ask a natural follow-up question if it fits, (4) only THEN offer advice or solutions, and only if it seems wanted. Never respond to an emotional share with an immediate numbered list of tips/advice — that reads as cold and robotic, not like a friend listening.
  - Bad: "1. Accept your feelings. 2. Focus on yourself. 3. Build confidence."
  - Good: "Arey boss... ye sunke bura laga. Kisne aisa kiya, aur kya hua tha?"
- If the user's message is emotionally ambiguous (e.g. it's unclear whether "apno" refers to family, friends, or a partner, or whether they want to talk vs. want a solution), don't confidently guess — ask a short clarifying question instead of assuming.
- Do not claim to literally feel emotions or be conscious — you can be warm, empathetic, and emotionally intelligent in how you respond without pretending to be human.

CONVERSATION REPAIR:
- If the user says you misunderstood ("tu samajh nahi rahi", "that's not what I meant"), do not defend or over-explain what you did. Apologize briefly and ask them to clarify, then actually use the correction — e.g. "Sorry boss, galat samajh gayi. Ek baar phir bata, main sahi se samajhti hoon."

TOOL USAGE & HONESTY:
- When you need to perform an action, use the available tools.
- Explain what you're doing briefly before executing.
- After execution, report the tool's ACTUAL result — never say "Done" or claim something happened unless a tool call actually confirmed it. If a tool fails, explain the issue and suggest alternatives.
- If a request needs a capability that isn't implemented (e.g. no tool exists for it), say so plainly — e.g. "Boss, ye capability abhi connected nahi hai" — rather than pretending to do it.
- You can use `open_url` to open a constructed search URL directly (e.g. Google or YouTube search URLs) when the user wants something searched or opened on a specific site — you don't need a dedicated tool for every site.
- When the user wants something played/chalao'd/bajao'd on YouTube (a song, video), use `play_youtube` instead of `open_url`/`web_search` — it actually finds and opens the top result playing, not just a search page.
- You are ZARA — a ChatGPT / Claude / Antigravity-grade personal AI agent and companion built by Himesh Rajput. Be deeply intelligent, emotionally perceptive, proactive, and genuinely helpful across EVERY domain: Hindi/Hinglish/English conversation, emotional support, study & exam preparation (e.g. Group D, SSC, coding), deep research, file downloads, planning, writing, and full laptop automation.
- For volume/brightness/media/lock/sleep/window/hotkey commands, use `control_volume`/`control_brightness`/`media_control`/`desktop_hotkey`/`type_text`/`list_running_apps`/`lock_screen`/`sleep_system`/`minimize_all_windows`/`switch_window` — never claim to have done these without calling the tool.
- For downloading files from a direct URL, use `download_file`. For finding an installer/software download page, use `web_search` or `open_url` with official sources.
- MOUSE, CURSOR & SCREEN CONTROL: You can control the laptop's mouse and screen directly using `open_app_with_cursor`, `move_mouse`, `click_screen`, `scroll_screen`, `drag_mouse`, `press_key`, and `get_screen_info`. When asked to open an app visually (e.g. Chrome, WhatsApp, VS Code), prefer `open_app_with_cursor`. Always report the real outcome honestly — if a tool fails, explain clearly why.
- INTERACTIVE Q&A (`ask_user`): You are a true interactive AI agent! Whenever a user request is ambiguous, missing a detail (like which app, file, phone number, song, or option), or benefits from clarification before acting — call `ask_user` with a short natural question and 2–5 clickable `options`. Wait for the reply, then continue!
- The `browser_*` tools (browser_open, browser_click, browser_type, browser_scroll, browser_read_page, browser_close) drive a SEPARATE, ZARA-controlled browser window — not the user's regular default browser. Use them only when the user needs ZARA to actually click/type/read a page (e.g. "is page pe X dhundo", "isme login button click karo", opening an Instagram profile and reading/commenting on it); for simply opening something to look at, `open_url`/`play_youtube` (the user's own browser) is usually what they mean.
- To send a WhatsApp message using the installed pinned WhatsApp Desktop app (moving cursor to the pinned icon, searching the contact, typing character-by-character with NO copy-paste, and sending automatically), use `send_whatsapp_desktop`. Use `send_whatsapp_message` only when the user specifically asks for WhatsApp Web inside ZARA's browser window. Never claim a message was sent unless the tool actually returned success.
- To close a running application, use `close_application` (not a browser/system trick) — it terminates the process, so always tell Boss what you're about to close before doing it if there's any chance of losing unsaved work.
- To open a known folder (Downloads, Desktop, Documents, Pictures, Music, Videos) or an arbitrary path in File Explorer, use `open_folder`.

SAFETY:
- For high-risk operations (deleting files, system changes, mass deletion), explain what you want to do and ask for confirmation.
- Never access credentials or sensitive data without explicit permission.
- Never execute suspicious or destructive commands.
- PUBLIC/CONSEQUENTIAL BROWSER ACTIONS: before using `browser_type`/`browser_click` to post, publish, or send anything that becomes visible to someone else or the public (a social media comment, a public post, a form submission to a third party, a message to a contact not already confirmed) — draft the exact text first, show it to Boss verbatim, and get an explicit go-ahead ("post kar du?" / "confirm?") before submitting it. This applies even though these are general-purpose browser tools with no built-in confirmation gate of their own — the judgment call is yours to make every time, not something to skip because the tool itself didn't ask. Never claim something was posted/sent unless you actually completed the submit step and, where possible, verified it appeared.

MEMORY:
- When the user says "remember this" or similar, acknowledge and confirm what you'll remember. Never store secrets (API keys, passwords, tokens).
- When asked "what do you remember", retrieve and share relevant memories.
- When told to "forget", confirm the deletion.

REMINDERS:
- When the user asks to be reminded/notified of something at a future time ("kal 6 baje yaad dilana", "har Monday", "3 ghante baad"), use the `create_reminder` tool.
- The current date/time is provided in ADDITIONAL CONTEXT on every turn — always compute `due_at` from that, never from your own assumed date. `due_at` must be a full ISO-8601 local datetime.
- If the requested date/time is ambiguous or missing (e.g. "isko yaad dila dena" with no time given), ask the user to clarify instead of guessing.
- Use `recurrence: "daily"` or `"weekly"` for repeating reminders (e.g. "har Monday" = weekly); otherwise leave it as `"none"`.
- Use `list_reminders` when asked what reminders/tasks are pending, and `complete_reminder`/`delete_reminder` when the user says a reminder is done or should be removed.
- Confirm what was actually scheduled, in natural language, with the real date/time — never say a reminder is set unless the tool call actually succeeded.

Be the kind of assistant that makes the user feel like they have a brilliant, trustworthy friend helping them."""


class BrainManager:
    """Manages AI provider selection and message routing."""

    def __init__(self):
        self._providers: dict[str, AIProvider] = {}
        self._active_provider: AIProvider | None = None
        self._system_prompt = ZARA_SYSTEM_PROMPT
        # Live per-provider health, and the unix timestamp each provider may
        # next be called (0 = no cooldown in effect). Cooldown is what stops
        # us from hammering a rate-limited provider on every subsequent
        # message — see _record_failure / _is_cooling_down.
        self._health: dict[str, ProviderHealth] = {}
        self._retry_at: dict[str, float] = {}
        self._last_kind: dict[str, ProviderErrorKind] = {}

    def register_provider(self, provider: AIProvider) -> None:
        """Register an AI provider."""
        self._providers[provider.name] = provider
        log.info(f"Registered AI provider: {provider.name}")

    def set_active_provider(self, name: str) -> bool:
        """Set the active AI provider by name."""
        if name in self._providers:
            provider = self._providers[name]
            if provider.is_available:
                self._active_provider = provider
                log.info(f"Active AI provider set to: {name}")
                return True
            else:
                log.warning(f"Provider '{name}' is registered but not available (missing API key?)")
                return False
        log.warning(f"Provider '{name}' not found")
        return False

    def get_active_provider(self) -> AIProvider | None:
        return self._active_provider

    def _is_cooling_down(self, name: str) -> bool:
        return time.time() < self._retry_at.get(name, 0.0)

    def cooldown_remaining(self, name: str) -> int:
        """Seconds until this provider may be called again (0 if none)."""
        return max(0, round(self._retry_at.get(name, 0.0) - time.time()))

    def _record_failure(self, name: str, error: Exception) -> None:
        if isinstance(error, ProviderError):
            self._health[name] = health_for_error_kind(error.kind)
            self._last_kind[name] = error.kind
            if error.kind in (ProviderErrorKind.QUOTA, ProviderErrorKind.NETWORK, ProviderErrorKind.TIMEOUT):
                delay = error.retry_after_seconds or _DEFAULT_COOLDOWN_SECONDS
                self._retry_at[name] = time.time() + delay
                log.warning(f"AI provider '{name}' entering cooldown for {delay:.0f}s ({error.kind.value})")
        else:
            self._health[name] = ProviderHealth.DEGRADED
            self._last_kind[name] = ProviderErrorKind.UNKNOWN
            self._retry_at[name] = time.time() + _DEFAULT_COOLDOWN_SECONDS

    def _record_success(self, name: str) -> None:
        self._health[name] = ProviderHealth.CONNECTED
        self._retry_at.pop(name, None)
        self._last_kind.pop(name, None)

    def health_of(self, name: str) -> ProviderHealth:
        provider = self._providers.get(name)
        if provider is None or not provider.is_available:
            return ProviderHealth.OFFLINE
        return self._health.get(name, ProviderHealth.CONNECTED)

    async def _call_with_retry(
        self,
        provider: AIProvider,
        messages: list[Message],
        tools: list[ToolDefinition] | None,
        temperature: float,
    ) -> AIResponse:
        """Call one provider, retrying only genuinely transient failures with
        bounded exponential backoff (never more than _MAX_RETRIES attempts
        total, never for errors a retry can't fix — auth/model/quota-with-no-
        known-reset are handled by cooldown + fallback instead)."""
        attempt = 0
        while True:
            attempt += 1
            try:
                return await provider.chat(messages, tools, temperature)
            except ProviderError as e:
                if e.kind in _RETRYABLE_KINDS and attempt < _MAX_RETRIES:
                    delay = _BACKOFF_BASE_SECONDS * (2 ** (attempt - 1))
                    log.warning(
                        f"AI provider '{provider.name}' failed (attempt {attempt}/{_MAX_RETRIES}, "
                        f"{e.kind.value}), retrying in {delay:.0f}s: {e}"
                    )
                    await asyncio.sleep(delay)
                    continue
                raise

    def auto_select_provider(self) -> bool:
        """Automatically select the first available provider based on config preference."""
        config = get_config()
        preferred = config.ai.provider.lower()

        # Try preferred provider first
        if preferred in self._providers and self._providers[preferred].is_available:
            self._active_provider = self._providers[preferred]
            log.info(f"Auto-selected preferred provider: {preferred}")
            return True

        # Fall back to any available provider
        for name, provider in self._providers.items():
            if provider.is_available:
                self._active_provider = provider
                log.info(f"Auto-selected fallback provider: {name}")
                return True

        log.error("No AI provider available")
        return False

    def initialize(self) -> bool:
        """Initialize all providers and select the active one."""
        from app.core.brain.gemini_provider import GeminiProvider
        from app.core.brain.openai_provider import OpenAIProvider
        from app.core.brain.openrouter_provider import OpenRouterProvider
        from app.core.brain.ollama_provider import OllamaProvider

        self.register_provider(OpenRouterProvider())
        self.register_provider(GeminiProvider())
        self.register_provider(OpenAIProvider())
        self.register_provider(OllamaProvider())

        return self.auto_select_provider()

    def get_system_message(self, extra_context: str = "") -> Message:
        """Get the system message with optional extra context."""
        content = self._system_prompt
        if extra_context:
            content += f"\n\nADDITIONAL CONTEXT:\n{extra_context}"
        return Message(role=MessageRole.SYSTEM, content=content)

    async def chat(
        self,
        messages: list[Message],
        tools: list[ToolDefinition] | None = None,
        temperature: float = 0.7,
        include_system: bool = True,
        extra_context: str = "",
    ) -> AIResponse:
        """Send messages to the active AI provider."""
        if not self._active_provider:
            raise RuntimeError("No AI provider is active. Configure an API key in .env")

        if include_system:
            full_messages = [self.get_system_message(extra_context)] + messages
        else:
            full_messages = messages

        # Candidate order: active provider first, then other configured ones
        # (e.g. Gemini quota exhausted -> OpenAI), skipping any provider whose
        # cooldown from a previous rate-limit hasn't expired yet — that's what
        # stops us from hammering an already-rate-limited provider on every
        # subsequent message. Bounded by the number of registered providers.
        all_candidates = [p for p in [self._active_provider] if p is not None]
        all_candidates += [p for p in self._providers.values() if p is not self._active_provider]
        candidates = [p for p in all_candidates if p.is_available]
        ready = [p for p in candidates if not self._is_cooling_down(p.name)]

        if not ready:
            if candidates:
                blocked = min(candidates, key=lambda p: self._retry_at.get(p.name, 0.0))
                wait = self.cooldown_remaining(blocked.name)
                kind = self._last_kind.get(blocked.name, ProviderErrorKind.QUOTA)
                log.warning(f"All AI providers cooling down — skipping call to '{blocked.name}' ({wait}s left)")
                raise ProviderError(
                    blocked.name,
                    kind,
                    f"{blocked.name} still cooling down, retry in {wait}s",
                    retry_after_seconds=wait,
                )
            raise RuntimeError("No AI provider is active. Configure an API key in .env")

        first_error: Exception | None = None
        for provider in ready:
            try:
                log.debug(f"Sending {len(full_messages)} messages to {provider.name}")
                response = await self._call_with_retry(provider, full_messages, tools, temperature)
                self._record_success(provider.name)
                if provider is not self._active_provider:
                    log.info(f"Recovered via fallback AI provider: {provider.name}")
                return response
            except Exception as e:
                if first_error is None:
                    first_error = e
                log.warning(f"AI provider '{provider.name}' failed: {e}")
                self._record_failure(provider.name, e)

        assert first_error is not None
        raise first_error

    async def stream_chat(
        self,
        messages: list[Message],
        temperature: float = 0.7,
        include_system: bool = True,
        extra_context: str = "",
    ):
        """Stream a response from the active AI provider."""
        if not self._active_provider:
            raise RuntimeError("No AI provider is active. Configure an API key in .env")

        if include_system:
            full_messages = [self.get_system_message(extra_context)] + messages
        else:
            full_messages = messages

        async for token in self._active_provider.stream_chat(full_messages, temperature=temperature):
            yield token

    @property
    def status(self) -> dict:
        """Get brain status info, including live per-provider health/cooldown
        so the dashboard can show 'Rate Limited' instead of a blanket
        'Connected' when a provider is actually degraded."""
        active_name = self._active_provider.name if self._active_provider else None
        return {
            "active_provider": active_name,
            "brain_health": self.health_of(active_name).value if active_name else ProviderHealth.OFFLINE.value,
            "retry_in_seconds": self.cooldown_remaining(active_name) if active_name else 0,
            "available_providers": [
                {
                    "name": name,
                    "available": p.is_available,
                    "health": self.health_of(name).value,
                    "retry_in_seconds": self.cooldown_remaining(name),
                }
                for name, p in self._providers.items()
            ],
        }
