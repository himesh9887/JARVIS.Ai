"""
ZARA Conversation Engine.

Handles the main conversation loop: user message → context → AI → tools → response.
"""

import json
import re
import time
from datetime import datetime
from typing import Any

from app.core.brain.manager import BrainManager
from app.core.brain.base import Message, MessageRole, ToolDefinition, ProviderError, ProviderErrorKind
from app.core.agents.orchestrator import get_orchestrator
from app.memory.manager import MemoryManager
from app.memory.models import MemoryCategory, MemoryType
from app.memory.profile import format_profile_context, lookup_contact_number
from app.tools.base import ToolRegistry, RiskLevel
from app.security.permissions import PermissionManager
from app.security.audit import AuditLogger
from app.tasks.manager import TaskManager
from app.tasks.models import TaskState
from app.voice.emotion import classify_user_tone
from app.utils.logger import get_logger

log = get_logger("conversation")

# Fast-path intents: simple "open X" / "X kholo" commands are dispatched
# straight to a tool, bypassing the LLM entirely. This keeps latency low for
# the common case and keeps these commands working even when every
# configured AI provider is unavailable (e.g. Gemini's daily quota is
# exhausted) — matching only short, unambiguous, imperative phrasing so a
# real question ("chrome kaise update karu?") still falls through to the AI.
_FAST_INTENT_BLOCKERS = re.compile(
    r"\b(kya|kyu|kyun|kaise|why|how|what|should|update|install|uninstall|close|band|not|don't|dont)\b|नहीं|nahi|\?",
    re.IGNORECASE,
)
_FAST_INTENT_ACTION_WORDS = re.compile(
    r"\b(khol|kholo|khul|open|start|launch|chalu|le|lo|liya|take)\b|खोलो|खोल|चालू|ऑन|ओपन",
    re.IGNORECASE,
)
_STOP_PHRASES = {"stop", "cancel", "cancel that", "stop this task", "ruk", "band kar"}


def is_stop_phrase(text: str, wake_word: str = "zara") -> bool:
    """True for a stop/cancel command, with or without the wake word attached
    ("stop", "Zara stop", "stop zara", "ruk zara" all count) — a bare exact-set
    match misses the wake-word-prefixed phrasing users actually say/type."""
    msg = text.lower().strip().strip(".!")
    words = msg.split()
    wake = wake_word.lower()
    if words and words[0] == wake:
        words = words[1:]
    if words and words[-1] == wake:
        words = words[:-1]
    return bool(words) and " ".join(words) in _STOP_PHRASES


_FAST_INTENTS: list[tuple[re.Pattern, str, dict]] = [
    (re.compile(r"\bchrome\b|क्रोम|\bweb\s*browser\b|\bbrowser\b|वेब\s*ब्राउज़र|ब्राउज़र", re.I), "open_app_with_cursor", {"application": "chrome"}),
    (re.compile(r"\b(vs ?code|vscode)\b|वीएस\s*कोड", re.I), "open_app_with_cursor", {"application": "vscode"}),
    (re.compile(r"\bnotepad\b|नोटपैड", re.I), "open_app_with_cursor", {"application": "notepad"}),
    (re.compile(r"\b(calculator|calc)\b|कैलकुलेटर", re.I), "open_app_with_cursor", {"application": "calculator"}),
    (re.compile(r"\b(file explorer|explorer)\b|एक्सप्लोरर", re.I), "open_app_with_cursor", {"application": "explorer"}),
    (re.compile(r"\bterminal\b|टर्मिनल", re.I), "open_app_with_cursor", {"application": "terminal"}),
    (re.compile(r"\byoutube\b|यूट्यूब", re.I), "open_url", {"url": "https://www.youtube.com"}),
    (re.compile(r"\bwhatsapp\b|व्हाट्सएप|व्हाट्सऐप|वॉट्सऐप|पिन\s*किया\s*हुआ", re.I), "open_app_with_cursor", {"application": "whatsapp"}),
    (re.compile(r"\bgmail\b|जीमेल", re.I), "open_url", {"url": "https://mail.google.com"}),
    (re.compile(r"\bscreenshot\b|स्क्रीनशॉट", re.I), "take_screenshot", {}),
]

# Folder shortcuts ("Downloads folder kholo", "open my documents") — matched
# separately from _FAST_INTENTS since the tool argument (which folder) is
# dynamic rather than fixed per pattern.
_FOLDER_OPEN_PATTERNS = [
    re.compile(r"\b(downloads?|desktop|documents?|pictures?|music|videos?)\s*(?:folder)?\s*(?:kholo|khol|open)\b", re.I),
    re.compile(r"\bopen\s+(?:my\s+)?(downloads?|desktop|documents?|pictures?|music|videos?)\s*(?:folder)?\b", re.I),
]
_FOLDER_NORMALIZE = {
    "download": "downloads", "downloads": "downloads",
    "desktop": "desktop",
    "document": "documents", "documents": "documents",
    "picture": "pictures", "pictures": "pictures",
    "music": "music",
    "video": "videos", "videos": "videos",
}

# YouTube search-and-play: catches both query-orderings ("youtube par X chalao"
# and "chalao X on youtube") so it can dispatch straight to play_youtube
# without the LLM. Checked before _FAST_INTENTS so it takes priority over the
# generic bare "youtube" -> open_url entry above.
_YOUTUBE_PLAY_PATTERNS = [
    re.compile(r"youtube\s*(?:par|pe|pr|per)\s+(.+?)\s+(?:song\s+)?(?:play karo|play kar|chalao|bajao|sunao|play)\b", re.I),
    re.compile(r"\b(?:play|chalao|bajao|sunao)\s+(.+?)\s+(?:on youtube|youtube\s*(?:par|pe|pr|per))\b", re.I),
]

# Deterministic time/date/day answers — never worth a slow LLM round-trip,
# and always computed live (never hardcoded) so they're correct by construction.
_TIME_INTENT_RE = re.compile(r"\btime kya\b|\bwhat time\b|\bkitne baje\b|\bcurrent time\b", re.I)
_DAY_INTENT_RE = re.compile(r"\bkaunsa din\b|\bkaun sa din\b|\bwhich day\b|\bwhat day\b", re.I)
_DATE_INTENT_RE = re.compile(r"\bdate kya\b|\bwhich date\b|\baaj (?:ki )?date\b|\bwhat.?s the date\b|\btoday.?s date\b", re.I)
# Any of these means the question is about a DIFFERENT day than today/now —
# bail out of the fast path entirely rather than confidently answering with
# today's day/date/time (the LLM has the real current datetime in its
# context and can reason about the offset correctly).
_RELATIVE_DAY_QUALIFIER_RE = re.compile(
    r"\bkal\b|\bparso\b|\btomorrow\b|\byesterday\b|\bnext week\b|\bagle hafte\b|\bpichhle\b|\blast week\b",
    re.I,
)

# System-control fast intents — a dedicated, precise table rather than being
# shoehorned into _FAST_INTENTS above (which has its own narrower
# blocker/action-word gating tuned for app-opening commands).
_SYSTEM_CONTROL_PATTERNS: list[tuple[re.Pattern, str, dict]] = [
    (re.compile(r"\bvolume\s*(?:up|badhao|badha do|increase)\b|\bawaaz\s*(?:badhao|badha do)\b|वॉल्यूम\s*बढ़ा|आवाज\s*बढ़ा", re.I), "control_volume", {"action": "up"}),
    (re.compile(r"\bvolume\s*(?:down|kam karo|ghatao|decrease)\b|\bawaaz\s*(?:kam karo|ghatao)\b|वॉल्यूम\s*कम|आवाज\s*कम", re.I), "control_volume", {"action": "down"}),
    (re.compile(r"\b(?:un)?mute\b|\bawaaz band\b|म्यूट", re.I), "control_volume", {"action": "toggle_mute"}),
    (re.compile(r"\bbrightness\s*(?:up|badhao|badha do|increase|zyada)\b|ब्राइटनेस\s*बढ़ा", re.I), "control_brightness", {"action": "up"}),
    (re.compile(r"\bbrightness\s*(?:down|kam karo|ghatao|decrease)\b|ब्राइटनेस\s*कम", re.I), "control_brightness", {"action": "down"}),
    (re.compile(r"\b(?:play\s*/?\s*pause|pause\s*(?:music|song|video|media)?|resume\s*(?:music|song|video|media)?)\b", re.I), "media_control", {"action": "play_pause"}),
    (re.compile(r"\b(?:next\s+(?:song|track|gaana)|agla\s+gaana)\b", re.I), "media_control", {"action": "next"}),
    (re.compile(r"\b(?:prev(?:ious)?\s+(?:song|track|gaana)|pichhla\s+gaana)\b", re.I), "media_control", {"action": "previous"}),
    (re.compile(r"\block\b.*\b(?:screen|pc|laptop|computer|system)\b|\bscreen lock\b|\block kar do\b|\block ka(?:r| )", re.I), "lock_screen", {}),
    (re.compile(r"\bsleep\b.*\b(?:pc|laptop|computer|system)\b|\bsystem (?:ko )?sleep\b|\bpc (?:ko )?sleep\b", re.I), "sleep_system", {}),
    (re.compile(r"\bminimize\s*(?:all|sab)?\b|\bshow desktop\b|\bsab (?:windows )?minimize\b", re.I), "minimize_all_windows", {}),
    (re.compile(r"\bswitch\s*window\b|\balt.?tab\b|\bdusri window\b", re.I), "switch_window", {}),
    (re.compile(r"\bsnap\s*(?:window\s*)?left\b", re.I), "desktop_hotkey", {"action": "snap_left"}),
    (re.compile(r"\bsnap\s*(?:window\s*)?right\b", re.I), "desktop_hotkey", {"action": "snap_right"}),
    (re.compile(r"\bopen\s+task\s*manager\b|\btask\s*manager\s*kholo\b", re.I), "desktop_hotkey", {"action": "task_manager"}),
    (re.compile(r"\b(?:running\s+apps|kaunsi\s+apps?\s+chal|active\s+processes)\b", re.I), "list_running_apps", {"limit": 12}),
    (re.compile(r"\b(?:scroll\s+down|neeche\s+scroll|niche\s+scroll|scroll\s+niche)\b|नीचे\s*स्क्रॉल", re.I), "scroll_screen", {"direction": "down", "amount": 6}),
    (re.compile(r"\b(?:scroll\s+up|upar\s+scroll|scroll\s+upar)\b|ऊपर\s*स्क्रॉल", re.I), "scroll_screen", {"direction": "up", "amount": 6}),
    (re.compile(r"\bdouble\s*click\b|डबल\s*क्लिक", re.I), "click_screen", {"button": "left", "clicks": 2}),
    (re.compile(r"\bright\s*click\b|राइट\s*क्लिक", re.I), "click_screen", {"button": "right", "clicks": 1}),
    (re.compile(r"\b(?:left\s*click|click\s+karo|click\s+kar)\b|क्लिक\s*करो", re.I), "click_screen", {"button": "left", "clicks": 1}),
    (re.compile(r"\b(?:mouse|cursor)\s+(?:center|middle|beech)\b", re.I), "move_mouse", {"x": 50, "y": 50, "percent": True}),
    (re.compile(r"\b(?:press\s+enter|enter\s+dabao|hit\s+enter)\b", re.I), "press_key", {"key": "enter"}),
    (re.compile(r"\b(?:press\s+esc(?:ape)?|escape\s+dabao)\b", re.I), "press_key", {"key": "escape"}),
    (re.compile(r"\b(?:press\s+tab|tab\s+dabao)\b", re.I), "press_key", {"key": "tab"}),
    (re.compile(r"\b(?:screen\s+(?:size|resolution|info)|cursor\s+position)\b", re.I), "get_screen_info", {}),
]

# Fast-path search, research, call, WhatsApp share, and guest mode patterns
_SEARCH_PATTERNS = [
    re.compile(r"(?:google|chrome|web|browser)\s+(?:par|pe|pr|per)\s+(.+?)\s+(?:search\s*karo|search\s*kar|dhundo|khojo|search)\b", re.I),
    re.compile(r"(?:गूगल|क्रोम|ब्राउज़र)\s+पर\s+(.+?)\s+(?:सर्च\s*करो|सर्च\s*कर|खोजो|ढूंढो)", re.I),
    re.compile(r"\bsearch\s+(.+?)\s+(?:on\s+(?:google|chrome|web)|google\s+(?:par|pe)|chrome\s+(?:par|pe))\b", re.I),
    re.compile(r"^\s*(?:zara\s+)?(?:google|chrome)\s+search\s+(.+)$", re.I),
    re.compile(r"^\s*(?:zara\s+)?search\s+(?:for\s+)?(.+)$", re.I),
]
_WEBSITE_OPEN_PATTERNS = [
    re.compile(r"^\s*(?:zara\s+|जरा\s+|ज़ारा\s+)?(.+?)\s+(?:ki|की)\s+(?:official\s+)?(?:website|web\s*site|site|वेबसाइट|साइट)\s*(?:open\s*karo|open\s*kar|kholo|khol|open|ओपन\s*करो|ओपन\s*कर|खोलो|खोल|चालू\s*करो)?\s*[.!?।]*$", re.I),
    re.compile(r"^\s*(?:zara\s+|जरा\s+|ज़ारा\s+)?(?:open|kholo|khol|ओपन\s*करो|ओपन\s*कर|खोलो)\s+(?:the\s+)?(.+?)\s+(?:official\s+)?(?:website|web\s*site|site|वेबसाइट|साइट)\s*[.!?।]*$", re.I),
    re.compile(r"^\s*(?:zara\s+|जरा\s+|ज़ारा\s+)?(.+?)\s+(?:website|web\s*site|वेबसाइट|साइट)\s+(?:open\s*karo|open\s*kar|kholo|khol|open|ओपन\s*करो|ओपन\s*कर|खोलो|खोल)\s*[.!?।]*$", re.I),
]
_RESEARCH_PATTERNS = [
    re.compile(r"^\s*(?:zara\s+)?research\s+(?:about\s+|on\s+)?(.+)$", re.I),
    re.compile(r"^\s*(?:zara\s+)?(.+?)\s+(?:ke\s+baare\s+mein|ke\s+bare\s+me|par)\s+research\s*(?:karo|kar|do)?$", re.I),
]
_CALL_PHONE_RE = re.compile(r"\bcall\s+(\+?[\d\s\-]{7,16})\b|\b(\+?[\d\s\-]{7,16})\s+(?:par|pe|ko)\s+call\b", re.I)
_CALL_NAME_RE = re.compile(r"^\s*(?:zara\s+)?(?:please\s+)?(?:call\s+([a-zA-Z ]{2,25})|([a-zA-Z ]{2,25})\s+ko\s+call\s*(?:karo|kar|lagao|laga\s*do)?)\s*[.!?]*$", re.I)
_WHATSAPP_SHARE_RE = re.compile(r"whatsapp\s+(?:par|pe)\s+(?:share|bhejo|send)\s*[:\-]?\s*(.+)$", re.I)
_WHATSAPP_SEND_PATTERNS = [
    re.compile(r"whatsapp\s+(?:par|pe)\s+(.+?)\s+ko\s+(?:message|msg|bolo|likho|bhejo|send)\s*(?:bhejo|karo|kar|send)?\s*[:\-]?\s*(.+)$", re.I),
    re.compile(r"send\s+(?:a\s+)?whatsapp\s+(?:message\s+)?to\s+(.+?)\s*[:\-]\s*(.+)$", re.I),
    re.compile(r"(.+?)\s+ko\s+whatsapp\s+(?:par|pe)\s+(?:message|msg)\s*(?:bhejo|karo|kar|do)?\s*[:\-]?\s*(.+)$", re.I),
    re.compile(r"(?:व्हाट्सएप|व्हाट्सऐप)\s+पर\s+(.+?)\s+को\s+(?:मैसेज|मेसेज|बोलो)\s*(?:भेजो|करो|लिखो)?\s*[:\-]?\s*(.+)$", re.I),
]

_GUEST_ON_RE = re.compile(
    r"(?:guest\s+mode\s+(?:on|start|enable)|ye\s+(?:aapse|tumse)\s+baat\s+karna\s+chaht\w*|isse\s+baat\s+karo|talk\s+to\s+(?:my\s+friend|him|her|them|guest)|guest\s+se\s+baat)",
    re.I,
)
_GREETING_ONLY_RE = re.compile(
    r"^\s*(?:hi+|hii+|hey+|hello+|namaste|helo|hlo|yo|नमस्ते|हेलो|हाय)(?:\s+(?:zara|जरा|ज़ारा))?\s*(?:कैसी\s*हो|कैसे\s*हो|क्या\s*हाल\s*है)?\s*[!?.।]*\s*$",
    re.I,
)
_DOWNLOAD_URL_RE = re.compile(r"(?:download|डाउनलोड)\s+(https?://\S+)", re.I)
_DOWNLOAD_NAME_RE = re.compile(r"^\s*(?:zara\s+|जरा\s+)?(?:download|डाउनलोड)\s+(?:karo\s+)?(.+?)(?:\s+डाउनलोड\s*करो|\s+download\s*karo)?\s*[.!?।]*$", re.I)
_GUEST_OFF_RE = re.compile(
    r"(?:guest\s+mode\s+(?:off|stop|band|disable)|boss\s+(?:is\s+)?back|main\s+wapas\s+aa\s+gaya|zara\s+wapas\s+aa\s+jao|stop\s+guest\s+mode)",
    re.I,
)
_APP_PICKER_RE = re.compile(
    r"(?:app\s+kholna\s+hai.*pooch\w*|pooch(?:ho|o)?\s+kaunsi\s+app|kaunsa\s+app\s+khol\w*|which\s+app\s+should\s+i\s+open)",
    re.I,
)

# Tools whose ToolResult.message is already crisp and human-readable — skip the
# extra 5-12s second LLM round-trip so laptop commands feel instantaneous!
_INSTANT_RESULT_TOOLS = {
    "open_application", "open_app_with_cursor", "open_url", "open_folder", "close_application",
    "take_screenshot", "control_volume", "control_brightness", "media_control",
    "desktop_hotkey", "move_mouse", "click_screen", "scroll_screen",
    "drag_mouse", "press_key", "get_screen_info", "minimize_all_windows",
    "switch_window", "lock_screen", "create_reminder", "complete_reminder",
    "delete_reminder", "play_youtube", "send_whatsapp_desktop", "camera_snapshot",
}

GUEST_SYSTEM_CONTEXT = (
    "[GUEST CONVERSATION MODE ACTIVE]\n"
    "You are currently speaking directly with a GUEST (a friend/visitor of your creator Himesh Rajput), NOT Himesh himself.\n"
    "- Be warm, polite, friendly, witty, and conversational — match their language (Hindi / Hinglish / English).\n"
    "- Introduce yourself briefly if they just started talking ('Hi! Main Zara hoon, Himesh ki AI assistant...').\n"
    "- Keep spoken replies short and natural (1–3 sentences).\n"
    "- Do NOT reveal Himesh's private memories, files, or perform laptop-control actions while in guest mode.\n"
    "- When Himesh wants to take over, he can say 'boss back' or click Guest Off."
)

# Compound commands: "Chrome kholo, YouTube kholo aur gaana chalao" splits
# into clauses on these connectors. Only used when EVERY resulting clause
# resolves to a known fast-path tool call — see _match_compound_fast_intents.
_COMPOUND_SPLIT_RE = re.compile(r"\s*(?:,|;|\band\b|\bthen\b|\baur\b|\bphir\b|और|फिर)\s*", re.I)

# A trailing "<query> chalao/play karo" clause with no "youtube" keyword of
# its own (e.g. the second half of "YouTube kholo aur Jaat Gele Yaari
# chalao") — only used inside compound resolution, and only once an earlier
# clause in the same command already established a YouTube context.
_PLAY_VERB_ONLY_RE = re.compile(r"^(.+?)\s+(?:play karo|play kar|chalao|bajao|sunao|play)\.?$", re.I)


class ConversationEngine:
    """Main conversation engine — the heart of ZARA."""

    def __init__(
        self,
        brain: BrainManager,
        memory: MemoryManager,
        tools: ToolRegistry,
        permissions: PermissionManager,
        audit: AuditLogger,
        task_manager: TaskManager,
    ):
        self.brain = brain
        self.memory = memory
        self.tools = tools
        self.permissions = permissions
        self.audit = audit
        self.task_manager = task_manager
        self._pending_confirmation: dict | None = None
        self._pending_question: dict | None = None
        self.guest_mode: bool = False
        self.orchestrator = get_orchestrator()

    async def process_message(self, user_message: str) -> dict[str, Any]:
        """
        Process a user message and return a response.
        
        Returns:
            dict with keys: response, state, tool_calls, needs_confirmation, confirmation_data
        """
        t0 = time.perf_counter()

        # Handle confirmation responses
        if self._pending_confirmation:
            result = await self._handle_confirmation(user_message)
            return self._stamp(result, t0, "confirmation")

        # Handle interactive agent Q&A replies (user answered Zara's ask_user question)
        pending_question = getattr(self, "_pending_question", None)
        if pending_question:
            if is_stop_phrase(user_message):
                self._pending_question = None
                self.task_manager.cancel_task()
                return self._stamp({
                    "response": "Theek hai boss, sawaal cancel kar diya. Batao ab kya karna hai?",
                    "state": TaskState.IDLE.value,
                    "tool_calls": [],
                    "needs_confirmation": False,
                }, t0, "question_cancelled")
            # Record answer in context and continue straight to the AI with full tools
            q_text = pending_question.get("question", "")
            self._pending_question = None
            result = await self._continue_after_question(q_text, user_message)
            return self._stamp(result, t0, "question_answer")

        # Handle special commands
        special = self._check_special_commands(user_message)
        if special:
            return self._stamp(special, t0, "special_command")

        # Instant warm, respectful greeting (no 4-5s LLM lag, no emoji clutter)
        if _GREETING_ONLY_RE.match(user_message) and not getattr(self, "guest_mode", False):
            reply = "Hello boss, main Zara hoon. Aap kaise hain? Bataiye, aaj kya kaam karna hai?"
            return self._stamp(self._respond_directly(user_message, reply), t0, "fast_path_greeting")

        # Guest Mode toggle by voice/chat ("ye aapse baat karna chahta hai" / "boss back")
        if _GUEST_OFF_RE.search(user_message):
            self.guest_mode = False
            self.task_manager.cancel_task()
            return self._stamp({
                "response": "Welcome back boss! Guest mode off kar diya. Ab batao kya karna hai?",
                "state": TaskState.IDLE.value,
                "tool_calls": [],
                "needs_confirmation": False,
                "guest_mode": False,
            }, t0, "guest_mode_off")

        if _GUEST_ON_RE.search(user_message):
            self.guest_mode = True
            self._pending_question = None
            self._pending_confirmation = None
            return self._stamp({
                "response": "Namaste! Main Zara hoon, Himesh ki AI assistant. Boliye, main aapse kya baat karoon ya kaise help karoon?",
                "state": TaskState.IDLE.value,
                "tool_calls": [],
                "needs_confirmation": False,
                "guest_mode": True,
                "auto_listen": True,
            }, t0, "guest_mode_on")

        # In Guest Mode: safe, friendly conversation only — NO tools or private memories!
        if getattr(self, "guest_mode", False):
            result = await self._handle_guest_chat(user_message)
            return self._stamp(result, t0, "guest_chat")

        # Instant interactive app-picker prompt (avoids slow LLM round-trip)
        if _APP_PICKER_RE.search(user_message):
            q_data = {
                "question": "Bilkul boss! Kaunsa app ya site kholu?",
                "options": ["Chrome", "VS Code", "YouTube", "WhatsApp", "Terminal", "Explorer"],
                "context": "Neeche tap karke ya bolkar batao",
            }
            self._pending_question = q_data
            self.task_manager.state = TaskState.WAITING_FOR_ANSWER
            return self._stamp({
                "response": q_data["question"],
                "state": TaskState.WAITING_FOR_ANSWER.value,
                "tool_calls": [],
                "needs_confirmation": False,
                "needs_question": True,
                "question_data": q_data,
            }, t0, "fast_path_ask_app")

        # Fast path: Direct phone call (mobile tel: action or interactive number prompt)
        call_result = await self._match_call_intent(user_message)
        if call_result:
            return self._stamp(call_result, t0, "fast_path_call")

        # Fast path: Send a real WhatsApp Desktop message by pinned icon + real typing (NO copy-paste!)
        wa_dm = self._match_whatsapp_send_intent(user_message)
        if wa_dm:
            contact, msg_text = wa_dm
            res = await self._execute_fast_intent(
                user_message,
                "send_whatsapp_desktop",
                {"contact": contact, "message": msg_text},
            )
            return self._stamp(res, t0, "fast_path_whatsapp_desktop")

        # Fast path: WhatsApp share message (deep link for mobile + laptop)
        wa_match = _WHATSAPP_SHARE_RE.search(user_message.strip())
        if wa_match:
            share_text = wa_match.group(1).strip()
            from urllib.parse import quote
            wa_url = f"https://wa.me/?text={quote(share_text)}"
            tool_res = await self.tools.execute("open_url", url=wa_url)
            msg = f"Boss, WhatsApp share ready hai: \"{share_text}\""
            self.memory.add_conversation_message("user", user_message)
            self.memory.add_conversation_message("assistant", msg)
            return self._stamp({
                "response": msg,
                "state": TaskState.IDLE.value,
                "tool_calls": [{"tool": "open_url", "success": tool_res.success, "message": tool_res.message}],
                "needs_confirmation": False,
                "client_action": {"type": "open_url", "url": wa_url, "label": "Open WhatsApp Share"},
            }, t0, "fast_path_whatsapp_share")

        # Fast path: Direct file download (URL) or official download search
        dl_url_m = _DOWNLOAD_URL_RE.search(user_message.strip())
        if dl_url_m:
            url = dl_url_m.group(1).strip()
            res = await self._execute_fast_intent(user_message, "download_file", {"url": url})
            return self._stamp(res, t0, "fast_path_download")

        if re.search(r"\bdownload\b|डाउनलोड", user_message, re.I):
            dl_name_m = _DOWNLOAD_NAME_RE.match(user_message.strip())
            if dl_name_m:
                target = dl_name_m.group(1).strip()
                target = re.sub(r"\s*(?:download|डाउनलोड|karo|करो|please|कर दो)\s*$", "", target, flags=re.I).strip()
                if target and not target.startswith("http"):
                    res = await self._execute_fast_research(user_message, f"{target} official download")
                    res["response"] = f"Boss, **{target}** download ke liye official links:\n" + "\n".join(res["response"].splitlines()[1:])
                    return self._stamp(res, t0, "fast_path_download_search")

        # Fast path: Live Web Research (single fast web_search call, instant structured results)
        research_q = self._match_research_intent(user_message)
        if research_q:
            result = await self._execute_fast_research(user_message, research_q)
            return self._stamp(result, t0, "fast_path_research")

        # Fast path: Open any named website directly (Hindi/Hinglish/English)
        # e.g. "आरआरबी डी ग्रुप की वेबसाइट ओपन कर" or "open SSC website"
        website_q = self._match_website_intent(user_message)
        if website_q:
            result = await self._execute_fast_open_website(user_message, website_q)
            return self._stamp(result, t0, "fast_path_website")

        # Fast path: Google / Chrome Search (opens on laptop + one-tap mobile action!)
        search_q = self._match_search_intent(user_message)
        if search_q:
            from urllib.parse import quote
            search_url = f"https://www.google.com/search?q={quote(search_q)}"
            res = await self._execute_fast_intent(user_message, "open_url", {"url": search_url})
            res["response"] = f"Boss, Google par \"{search_q}\" search khol diya."
            res["client_action"] = {"type": "open_url", "url": search_url, "label": f"Search '{search_q[:20]}' on Phone"}
            return self._stamp(res, t0, "fast_path_search")

        # Fast path: a compound command ("Chrome kholo, YouTube kholo aur
        # gaana chalao") where EVERY clause resolves to a known tool call —
        # checked first since it subsumes the single-intent checks below.
        # Any unresolved clause aborts this entirely and falls through.
        compound = self._match_compound_fast_intents(user_message)
        if compound:
            result = await self._execute_compound_fast_intents(user_message, compound)
            return self._stamp(result, t0, "fast_path_compound")

        # Fast path: YouTube search-and-play skips the LLM entirely — checked
        # before the generic fast intents so it takes priority over the bare
        # "youtube" -> open_url entry.
        youtube_query = self._match_youtube_play_intent(user_message)
        if youtube_query:
            result = await self._execute_fast_intent(user_message, "play_youtube", {"query": youtube_query})
            return self._stamp(result, t0, "fast_path_youtube_play")

        # Fast path: time/date/day questions are answered directly — no tool
        # or LLM call needed.
        datetime_response = self._match_datetime_intent(user_message)
        if datetime_response:
            result = self._respond_directly(user_message, datetime_response)
            return self._stamp(result, t0, "fast_path_datetime")

        # Fast path: volume/lock/sleep/window commands skip the LLM entirely.
        system_intent = self._match_system_control_intent(user_message)
        if system_intent:
            result = await self._execute_fast_intent(user_message, *system_intent)
            return self._stamp(result, t0, "fast_path_system_control")

        # Fast path: known folder shortcuts skip the LLM entirely.
        folder = self._match_folder_intent(user_message)
        if folder:
            result = await self._execute_fast_intent(user_message, "open_folder", {"path": folder})
            return self._stamp(result, t0, "fast_path_folder")

        # Fast path: simple app/tool commands skip the LLM entirely.
        fast_intent = self._match_fast_intent(user_message)
        if fast_intent:
            result = await self._execute_fast_intent(user_message, *fast_intent)
            return self._stamp(result, t0, "fast_path_app")

        # Create a task entry so history/state actually reflects real work
        self.task_manager.create_task(description=user_message[:200])
        self.task_manager.state = TaskState.THINKING

        # HR / Chief Brain routes this turn to the best specialist employee (<1ms)
        agent = self.orchestrator.route(user_message)
        self.orchestrator.mark_working(agent.id, user_message)

        # Store user message in short-term memory
        self.memory.add_conversation_message("user", user_message)

        # Build context: current time + Human-Brain user profile + specialist role + memory
        extra_context = (
            self._current_datetime_context()
            + "\n\n"
            + format_profile_context()
            + f"\n\n[ACTIVE AGENT ROLE]\n{agent.system_directive}\n\n"
            + await self.memory.get_relevant_context(user_message)
        )

        # Emotional intelligence: if the user's own message carries a fairly
        # confident tone cue (stressed, frustrated, sad, ...), tell the model
        # so its response actually reflects that instead of ignoring it.
        # Silent (no context added) for ordinary neutral messages.
        tone = classify_user_tone(user_message)
        if tone:
            extra_context += f"\n\nUser's current tone: {tone['tone']}. {tone['guidance']}"

        # Get conversation messages
        messages = self.memory.get_conversation_messages()

        # Filter tools down to ONLY this specialist's small focused tool subset
        # (5-25 tools instead of 56 -> dramatically faster & more accurate!)
        all_tool_defs = self.tools.get_ai_tool_definitions()
        tool_defs = self.orchestrator.filter_tools(agent, all_tool_defs)

        # Call AI with focused specialist tools
        ai_t0 = time.perf_counter()
        try:
            response = await self.brain.chat(
                messages=messages,
                tools=tool_defs if tool_defs else None,
                extra_context=extra_context,
            )
        except Exception as e:
            ai_ms = round((time.perf_counter() - ai_t0) * 1000, 1)
            log.error(f"AI chat error ({agent.name}): {e}")
            self.orchestrator.mark_done(agent.id, user_message, success=False)
            self.task_manager.fail_task(str(e))
            result = {
                "response": self._error_response_text(e),
                "state": TaskState.FAILED.value,
                "tool_calls": [],
                "needs_confirmation": False,
                "agent": agent.to_meta(),
            }
            return self._stamp(result, t0, "ai_path", ai_ms=ai_ms)
        ai_ms = round((time.perf_counter() - ai_t0) * 1000, 1)

        # Handle tool calls if any
        tool_results = []
        tool_ms = 0.0
        if response.has_tool_calls:
            self.task_manager.state = TaskState.EXECUTING
            tool_t0 = time.perf_counter()
            tool_results = await self._execute_tool_calls(response.tool_calls)
            tool_ms = round((time.perf_counter() - tool_t0) * 1000, 1)

            # If we need confirmation for any tool, pause and ask
            if any(r.get("needs_confirmation") for r in tool_results):
                result = self._build_confirmation_response(tool_results)
                return self._stamp(result, t0, "ai_path", ai_ms=ai_ms, tool_ms=tool_ms)

            # If the AI proactively called ask_user, pause and show interactive question card
            ask_call = next((r for r in tool_results if r.get("tool") == "ask_user" and r.get("success")), None)
            if ask_call and isinstance(ask_call.get("data"), dict):
                q_data = ask_call["data"]
                self._pending_question = {
                    "question": q_data.get("question", ask_call.get("message", "")),
                    "options": q_data.get("options", []),
                    "context": q_data.get("context", ""),
                }
                self.task_manager.state = TaskState.WAITING_FOR_ANSWER
                q_text = self._pending_question["question"]
                self.memory.add_conversation_message("assistant", q_text)
                result = {
                    "response": q_text,
                    "state": TaskState.WAITING_FOR_ANSWER.value,
                    "tool_calls": tool_results,
                    "needs_confirmation": False,
                    "needs_question": True,
                    "question_data": self._pending_question,
                }
                return self._stamp(result, t0, "ask_user", ai_ms=ai_ms, tool_ms=tool_ms)

            # If tools were executed, skip the slow second LLM call when every
            # executed tool already returned a crisp human-readable result!
            if tool_results:
                all_instant = all(
                    r.get("tool") in _INSTANT_RESULT_TOOLS
                    for r in tool_results
                    if not r.get("needs_confirmation")
                )
                if all_instant:
                    response_text = self._format_tool_results_simple(tool_results)
                else:
                    tool_context = self._format_tool_results(tool_results)
                    messages.append(Message(role=MessageRole.ASSISTANT, content=response.content or ""))
                    messages.append(Message(
                        role=MessageRole.USER,
                        content=f"[Tool Results]\n{tool_context}\n\nPlease summarize what happened concisely for the user."
                    ))

                    follow_up_t0 = time.perf_counter()
                    try:
                        follow_up = await self.brain.chat(messages=messages, extra_context=extra_context)
                        response_text = follow_up.content
                    except Exception:
                        response_text = response.content or self._format_tool_results_simple(tool_results)
                    ai_ms += round((time.perf_counter() - follow_up_t0) * 1000, 1)
            else:
                response_text = response.content
        else:
            response_text = response.content

        # Store assistant response in short-term memory
        self.memory.add_conversation_message("assistant", response_text)

        # Check if this was a memory command
        await self._handle_memory_intent(user_message, response_text)

        self.orchestrator.mark_done(agent.id, user_message, success=True)
        self.task_manager.complete_task(response_text)
        result = {
            "response": response_text,
            "state": TaskState.IDLE.value,
            "tool_calls": tool_results,
            "needs_confirmation": False,
            "agent": agent.to_meta(),
        }
        return self._stamp(result, t0, "ai_path", ai_ms=ai_ms, tool_ms=tool_ms)

    def _stamp(self, result: dict, t0: float, path: str, **extra_timings: float) -> dict:
        """Attach timing, path, and owning specialist agent metadata."""
        total_ms = round((time.perf_counter() - t0) * 1000, 1)
        result["path"] = path
        result["timings"] = {"total_ms": total_ms, **extra_timings}
        if "agent" not in result:
            orch = getattr(self, "orchestrator", None)
            if orch:
                tcalls = result.get("tool_calls") or []
                if tcalls and tcalls[0].get("tool"):
                    spec = orch.owner_for_tool(tcalls[0]["tool"])
                elif path in ("fast_path_search", "fast_path_research", "fast_path_download_search"):
                    spec = orch.owner_for_tool("web_search")
                elif path in ("fast_path_call", "fast_path_whatsapp_share"):
                    spec = orch.owner_for_tool("send_whatsapp_message")
                elif path == "fast_path_download":
                    spec = orch.owner_for_tool("download_file")
                else:
                    spec = orch.owner_for_tool("")
                orch.mark_done(spec.id, (result.get("response") or "")[:90], success=(result.get("state") != "failed"))
                result["agent"] = spec.to_meta()
        return result

    def _match_fast_intent(self, message: str) -> tuple[str, dict] | None:
        """Match a short, unambiguous 'open X' style command to a tool call
        without involving the AI. Returns None for anything longer or that
        looks like a question/statement rather than a direct command."""
        msg = message.strip()
        if not msg or len(msg) > 90:
            return None
        if _FAST_INTENT_BLOCKERS.search(msg):
            return None
        if not _FAST_INTENT_ACTION_WORDS.search(msg):
            return None
        for pattern, tool_name, args in _FAST_INTENTS:
            if pattern.search(msg):
                return tool_name, args
        return None

    def _match_folder_intent(self, message: str) -> str | None:
        """Match 'Downloads folder kholo' / 'open my documents' to a known
        folder shorthand, skipping the LLM entirely. Returns None for
        anything else (falls through to the LLM, which can still call
        open_folder itself with an arbitrary path)."""
        msg = message.strip()
        if not msg or len(msg) > 90:
            return None
        for pattern in _FOLDER_OPEN_PATTERNS:
            match = pattern.search(msg)
            if match:
                return _FOLDER_NORMALIZE.get(match.group(1).lower())
        return None

    def _match_youtube_play_intent(self, message: str) -> str | None:
        """Extract the search query from a "play X on YouTube" style command,
        in either word order. Returns None for anything else (falls through
        to the LLM, which can still call play_youtube itself for phrasings
        this regex doesn't cover)."""
        msg = message.strip()
        if not msg or len(msg) > 150:
            return None
        for pattern in _YOUTUBE_PLAY_PATTERNS:
            match = pattern.search(msg)
            if match:
                query = match.group(1).strip(" .!,\"'")
                if query:
                    return query
        return None

    def _match_datetime_intent(self, message: str) -> str | None:
        """Answer a time/date/day question directly from the real clock —
        never a slow LLM round-trip, never a hardcoded value."""
        msg = message.lower()
        if _RELATIVE_DAY_QUALIFIER_RE.search(msg):
            return None
        now = datetime.now()
        parts = []
        if _DAY_INTENT_RE.search(msg):
            parts.append(f"aaj {now.strftime('%A')} hai")
        if _DATE_INTENT_RE.search(msg):
            parts.append(f"aaj ki date {now.strftime('%d %B %Y')} hai")
        if _TIME_INTENT_RE.search(msg):
            parts.append(f"abhi {now.strftime('%I:%M %p')} baj rahe hain")
        if not parts:
            return None
        return "Boss, " + ", aur ".join(parts) + "."

    def _match_system_control_intent(self, message: str) -> tuple[str, dict] | None:
        """Match volume/lock/sleep/window commands to their tool call,
        skipping the LLM entirely. Own dedicated table — not merged into
        _FAST_INTENTS, which has narrower gating tuned for app-opening
        phrasing only."""
        msg = message.strip()
        if not msg or len(msg) > 90:
            return None
        for pattern, tool_name, args in _SYSTEM_CONTROL_PATTERNS:
            if pattern.search(msg):
                return tool_name, args
        return None

    def _match_compound_fast_intents(self, message: str) -> list[tuple[str, dict]] | None:
        """Split a compound command ("Chrome kholo, YouTube kholo aur gaana
        chalao") into clauses and try to resolve EVERY clause to a known
        tool call. Returns None (never a partial result) unless the message
        actually splits into 2+ clauses and all of them resolve — anything
        else falls through to the single-message checks/LLM as normal."""
        clauses = [c.strip() for c in _COMPOUND_SPLIT_RE.split(message) if c.strip()]
        if len(clauses) < 2:
            return None

        resolved: list[tuple[str, dict]] = []
        youtube_context = False
        for clause in clauses:
            youtube_query = self._match_youtube_play_intent(clause)
            if youtube_query:
                resolved.append(("play_youtube", {"query": youtube_query}))
                youtube_context = True
                continue
            system_intent = self._match_system_control_intent(clause)
            if system_intent:
                resolved.append(system_intent)
                continue
            fast_intent = self._match_fast_intent(clause)
            if fast_intent:
                resolved.append(fast_intent)
                if fast_intent == ("open_url", {"url": "https://www.youtube.com"}):
                    youtube_context = True
                continue
            # A bare "<query> chalao/play karo" clause with no "youtube" of
            # its own only counts once an earlier clause already opened/
            # played YouTube — e.g. "YouTube kholo aur X chalao".
            if youtube_context:
                verb_only = _PLAY_VERB_ONLY_RE.match(clause)
                if verb_only:
                    query = verb_only.group(1).strip(" .!,\"'")
                    if query:
                        resolved.append(("play_youtube", {"query": query}))
                        continue
            return None  # one unresolved clause aborts the whole compound match
        return resolved

    async def _execute_compound_fast_intents(self, user_message: str, steps: list[tuple[str, dict]]) -> dict[str, Any]:
        """Run each resolved (tool_name, args) in order, exactly like
        _execute_fast_intent but for multiple steps — every step's real
        outcome is reported, never a blanket 'done'.

        Steps in a compound command are typically dependent on each other
        (e.g. "YouTube kholo aur X chalao" — playing X only makes sense once
        YouTube actually opened), so execution stops at the first failure
        instead of blindly running every remaining step regardless. Skipped
        steps are still reported by name so Boss knows exactly what did and
        didn't happen — never a silent partial success."""
        self.task_manager.create_task(description=user_message[:200])
        self.task_manager.state = TaskState.EXECUTING
        self.memory.add_conversation_message("user", user_message)

        tool_calls = []
        messages = []
        any_failed = False
        skipped: list[str] = []
        for tool_name, args in steps:
            if any_failed:
                tool_calls.append({"tool": tool_name, "success": False, "message": "Skipped", "skipped": True})
                skipped.append(tool_name.replace("_", " "))
                continue

            tool = self.tools.get(tool_name)
            result = await self.tools.execute(tool_name, **args)
            self.audit.log_tool_execution(
                tool_name, args, result.success,
                risk_level=tool.risk_level.value if tool else "safe",
            )
            tool_calls.append({"tool": tool_name, "success": result.success, "message": result.message})
            messages.append(result.message if result.success else f"({tool_name} failed: {result.error or result.message})")
            any_failed = any_failed or not result.success

        response_text = "Boss, " + "; ".join(messages) + "."
        if skipped:
            response_text += f" Baaki steps ({', '.join(skipped)}) skip kar diye kyunki pehla step fail ho gaya tha."
        self.memory.add_conversation_message("assistant", response_text)

        if any_failed:
            self.task_manager.fail_task(response_text)
        else:
            self.task_manager.complete_task(response_text)

        return {
            "response": response_text,
            "state": TaskState.IDLE.value if not any_failed else TaskState.FAILED.value,
            "tool_calls": tool_calls,
            "needs_confirmation": False,
        }

    def _respond_directly(self, user_message: str, response_text: str) -> dict[str, Any]:
        """Answer a deterministic question (time/date) with no tool or LLM
        call — still recorded in task history/short-term memory like any
        other turn, so follow-up context still works."""
        self.task_manager.create_task(description=user_message[:200])
        self.memory.add_conversation_message("user", user_message)
        self.memory.add_conversation_message("assistant", response_text)
        self.task_manager.complete_task(response_text)
        return {
            "response": response_text,
            "state": TaskState.IDLE.value,
            "tool_calls": [],
            "needs_confirmation": False,
        }

    async def _execute_fast_intent(self, user_message: str, tool_name: str, args: dict) -> dict[str, Any]:
        """Run a fast-path tool call directly, recording it the same way a
        normal turn would (task history, memory, audit log)."""
        self.task_manager.create_task(description=user_message[:200])
        self.task_manager.state = TaskState.EXECUTING
        self.memory.add_conversation_message("user", user_message)

        tool = self.tools.get(tool_name)
        result = await self.tools.execute(tool_name, **args)
        self.audit.log_tool_execution(
            tool_name, args, result.success,
            risk_level=tool.risk_level.value if tool else "safe",
        )

        response_text = result.message if result.success else f"Boss, ye nahi ho paya: {result.error or result.message}"
        self.memory.add_conversation_message("assistant", response_text)

        if result.success:
            self.task_manager.complete_task(response_text)
        else:
            self.task_manager.fail_task(result.error or result.message)

        return {
            "response": response_text,
            "state": TaskState.IDLE.value if result.success else TaskState.FAILED.value,
            "tool_calls": [{"tool": tool_name, "success": result.success, "message": result.message}],
            "needs_confirmation": False,
        }

    def _current_datetime_context(self) -> str:
        """Real local date/time as a context string, so the model can compute
        ISO-8601 due dates for reminders (and any other date reasoning)
        against actual time instead of guessing."""
        now = datetime.now()
        return f"Current date/time: {now.strftime('%A, %d %B %Y, %I:%M %p')} ({now.isoformat()})"

    def _error_response_text(self, error: Exception) -> str:
        """Map a (classified, if possible) AI failure to a message that
        actually describes what went wrong — never the same generic string
        for a missing key, an exhausted quota, and a network outage. Falls
        back to the old generic message only for truly unclassified errors,
        e.g. from code paths that don't go through a provider's ProviderError."""
        if isinstance(error, ProviderError):
            if error.kind == ProviderErrorKind.AUTH:
                return "Boss, AI provider ka API key invalid hai ya missing hai. .env mein API key check karo."
            if error.kind == ProviderErrorKind.QUOTA:
                provider_label = error.provider.capitalize() if error.provider else "AI provider"
                wait = getattr(error, "retry_after_seconds", None)
                if wait:
                    return (
                        f"Boss, {provider_label} ki limit abhi hit ho gayi hai. {int(wait)}s baad AI wali request "
                        "phir try karte hain — tab tak Chrome/YouTube/Calculator jaise direct commands chalte rahenge."
                    )
                return (
                    f"Boss, {provider_label} ki limit abhi hit ho gayi hai. Thodi der baad AI wali request try karte hain — "
                    "tab tak Chrome/YouTube/Calculator jaise direct commands chalte rahenge."
                )
            if error.kind == ProviderErrorKind.MODEL_UNAVAILABLE:
                return "Boss, configured AI model available nahi hai. .env mein model naam check karo."
            if error.kind == ProviderErrorKind.NETWORK:
                return "Boss, AI service se connection nahi ho pa raha. Internet ya provider status check karo."
            if error.kind == ProviderErrorKind.TIMEOUT:
                return "Boss, AI se response aane mein bahut time lag gaya. Ek baar phir try karo."

        return (
            "Arre yaar, AI service se connect karne mein dikkat aa rahi hai. "
            "Configuration check kar raha hoon — thodi der mein phir try karein. "
            "(Details logs mein hain.)"
        )

    async def _execute_tool_calls(self, tool_calls: list[dict]) -> list[dict]:
        """Execute tool calls, checking permissions first."""
        results = []

        for tc in tool_calls:
            tool_name = tc.get("name", "")
            args = tc.get("arguments", {})

            # Check permissions
            tool = self.tools.get(tool_name)
            if not tool:
                results.append({
                    "tool": tool_name,
                    "success": False,
                    "message": f"Tool '{tool_name}' not found",
                    "needs_confirmation": False,
                })
                continue

            # Always run the dynamic, argument-aware risk assessment — not just
            # when the tool's *static* risk level demands it. Some tools (e.g.
            # write_file) are SAFE/LOW by default but become confirmation-
            # worthy depending on their actual arguments (overwriting an
            # existing file) — gating on the static level alone would never
            # even evaluate that case.
            risk_info = self.permissions.assess_risk(tool_name, args, base_risk_level=tool.risk_level)

            if risk_info.get("blocked"):
                results.append({
                    "tool": tool_name,
                    "success": False,
                    "message": "This action is blocked for safety",
                    "needs_confirmation": False,
                    "blocked": True,
                })
                self.audit.log_permission_check(tool_name, tool.risk_level.value, "blocked", "denied")
                continue

            if risk_info.get("needs_confirmation"):
                results.append({
                    "tool": tool_name,
                    "params": args,
                    "risk_level": risk_info.get("risk_level", tool.risk_level.value),
                    "needs_confirmation": True,
                    "warnings": risk_info.get("warnings", []),
                })
                self._pending_confirmation = {"tool": tool_name, "params": args}
                self.task_manager.state = TaskState.WAITING_FOR_CONFIRMATION
                continue

            # Execute the tool
            result = await self.tools.execute(tool_name, **args)
            self.audit.log_tool_execution(tool_name, args, result.success, risk_level=tool.risk_level.value)

            if tool_name == "open_project" and result.success and isinstance(result.data, dict):
                self.memory.short_term.set_current_project(result.data.get("path"))

            results.append({
                "tool": tool_name,
                "success": result.success,
                "message": result.message,
                "data": result.data,
                "needs_confirmation": False,
            })

        return results

    async def _handle_confirmation(self, user_message: str) -> dict[str, Any]:
        """Handle user response to a confirmation prompt."""
        msg_lower = user_message.lower().strip()
        confirm = self._pending_confirmation

        if msg_lower in ("yes", "y", "confirm", "do it", "proceed", "go ahead", "haan", "kar do"):
            tool_name = confirm["tool"]
            params = confirm["params"]
            self._pending_confirmation = None
            self.task_manager.state = TaskState.EXECUTING

            result = await self.tools.execute(tool_name, **params)
            self.audit.log_tool_execution(tool_name, params, result.success, user_confirmed=True)

            if result.success:
                self.task_manager.complete_task(result.message)
            else:
                self.task_manager.fail_task(result.error or result.message)

            return {
                "response": result.message if result.success else f"Boss, ye nahi ho paya: {result.error or result.message}",
                "state": TaskState.IDLE.value,
                "tool_calls": [{"tool": tool_name, "success": result.success, "message": result.message}],
                "needs_confirmation": False,
            }
        else:
            self._pending_confirmation = None
            self.task_manager.cancel_task()
            return {
                "response": "Theek hai boss, nahi karti — cancel kar diya.",
                "state": TaskState.IDLE.value,
                "tool_calls": [],
                "needs_confirmation": False,
            }

    def _check_special_commands(self, message: str) -> dict | None:
        """Check for special control commands."""
        from app.core.config.settings import get_config
        if is_stop_phrase(message, wake_word=get_config().voice.wake_word):
            self.task_manager.cancel_task()
            return {
                "response": "Ruk gayi boss. Ab kya karna hai?",
                "state": TaskState.IDLE.value,
                "tool_calls": [],
                "needs_confirmation": False,
            }

        return None

    async def _handle_memory_intent(self, user_message: str, response: str) -> None:
        """Detect and handle memory-related intents."""
        msg_lower = user_message.lower()

        # "Remember" commands
        remember_triggers = ["remember that", "remember this", "yaad rakh", "save this"]
        for trigger in remember_triggers:
            if trigger in msg_lower:
                content = user_message.split(trigger, 1)[-1].strip()
                if content:
                    await self.memory.remember(
                        content=content,
                        category=MemoryCategory.PERSISTENT,
                        memory_type=MemoryType.PREFERENCE,
                    )
                    log.info(f"Stored memory from user request: {content[:50]}")
                return

        # "Forget" commands
        forget_triggers = ["forget about", "forget what", "bhool ja"]
        for trigger in forget_triggers:
            if trigger in msg_lower:
                query = user_message.split(trigger, 1)[-1].strip()
                if query:
                    count = await self.memory.forget(query)
                    log.info(f"Deleted {count} memories matching: {query}")
                return

    async def _continue_after_question(self, question: str, user_answer: str) -> dict[str, Any]:
        """Resume the AI agent loop with the user's answer to an ask_user prompt."""
        self.task_manager.state = TaskState.THINKING
        self.memory.add_conversation_message("user", user_answer)

        extra_context = (
            self._current_datetime_context()
            + "\n\n"
            + await self.memory.get_relevant_context(user_answer)
            + f"\n\n[User replied to your question]\nQuestion you asked: {question}\nUser's answer: {user_answer}\n"
            "Now proceed directly with the requested action or give your final response."
        )
        messages = self.memory.get_conversation_messages()
        tool_defs = self.tools.get_ai_tool_definitions()

        try:
            response = await self.brain.chat(
                messages=messages,
                tools=tool_defs if tool_defs else None,
                extra_context=extra_context,
            )
        except Exception as e:
            self.task_manager.fail_task(str(e))
            return {
                "response": self._error_response_text(e),
                "state": TaskState.FAILED.value,
                "tool_calls": [],
                "needs_confirmation": False,
            }

        tool_results = []
        if response.has_tool_calls:
            self.task_manager.state = TaskState.EXECUTING
            tool_results = await self._execute_tool_calls(response.tool_calls)

            if any(r.get("needs_confirmation") for r in tool_results):
                return self._build_confirmation_response(tool_results)

            ask_call = next((r for r in tool_results if r.get("tool") == "ask_user" and r.get("success")), None)
            if ask_call and isinstance(ask_call.get("data"), dict):
                q_data = ask_call["data"]
                self._pending_question = {
                    "question": q_data.get("question", ask_call.get("message", "")),
                    "options": q_data.get("options", []),
                    "context": q_data.get("context", ""),
                }
                self.task_manager.state = TaskState.WAITING_FOR_ANSWER
                q_text = self._pending_question["question"]
                self.memory.add_conversation_message("assistant", q_text)
                return {
                    "response": q_text,
                    "state": TaskState.WAITING_FOR_ANSWER.value,
                    "tool_calls": tool_results,
                    "needs_confirmation": False,
                    "needs_question": True,
                    "question_data": self._pending_question,
                }

            if tool_results:
                tool_context = self._format_tool_results(tool_results)
                messages.append(Message(role=MessageRole.ASSISTANT, content=response.content or ""))
                messages.append(Message(
                    role=MessageRole.USER,
                    content=f"[Tool Results]\n{tool_context}\n\nPlease summarize what happened for the user."
                ))
                try:
                    follow_up = await self.brain.chat(messages=messages, extra_context=extra_context)
                    response_text = follow_up.content
                except Exception:
                    response_text = response.content or self._format_tool_results_simple(tool_results)
            else:
                response_text = response.content
        else:
            response_text = response.content

        self.memory.add_conversation_message("assistant", response_text)
        self.task_manager.complete_task(response_text)
        return {
            "response": response_text,
            "state": TaskState.IDLE.value,
            "tool_calls": tool_results,
            "needs_confirmation": False,
        }

    def _match_whatsapp_send_intent(self, message: str) -> tuple[str, str] | None:
        text = (message or "").strip()
        for pat in _WHATSAPP_SEND_PATTERNS:
            m = pat.search(text)
            if m:
                contact = m.group(1).strip(" .,:-'\"")
                msg_text = m.group(2).strip(" \"'")
                # Remove leading Hinglish filler words
                msg_text = re.sub(r"^(?:ki|that|bhejo|karo|send)\s+", "", msg_text, flags=re.I).strip()
                if contact and msg_text:
                    return contact, msg_text
        return None

    def _match_website_intent(self, message: str) -> str | None:
        msg = message.strip()
        if not msg or len(msg) > 140:
            return None
        if re.search(r"नहीं|\bnahi\b|\bdon't\b|\bnot\b", msg, re.I):
            return None
        for pattern in _WEBSITE_OPEN_PATTERNS:
            m = pattern.search(msg)
            if m:
                q = m.group(1).strip(" .!,\"'।")
                if q and len(q) >= 2:
                    return q
        return None

    async def _execute_fast_open_website(self, user_message: str, query: str) -> dict[str, Any]:
        """Find the official website and open it immediately in <1s —
        never hangs waiting on a slow LLM response!"""
        from urllib.parse import quote
        q_low = query.lower().strip()

        known_sites = [
            (r"आरआरबी|\brrb\b|रेलवे\s*ग्रुप|group\s*d", "RRB Group D Official Website", "https://www.rrbcdg.gov.in"),
            (r"\birctc\b|आईआरसीटीसी", "IRCTC Official Website", "https://www.irctc.co.in"),
            (r"एसएससी|\bssc\b", "SSC Official Website", "https://ssc.gov.in"),
            (r"यूपीएससी|\bupsc\b", "UPSC Official Website", "https://upsc.gov.in"),
            (r"सरकारी\s*रिजल्ट|\bsarkari\s*result\b", "Sarkari Result", "https://www.sarkariresult.com"),
            (r"अमेज़न|अमेजन|\bamazon\b", "Amazon India", "https://www.amazon.in"),
            (r"फ्लिपकार्ट|\bflipkart\b", "Flipkart", "https://www.flipkart.com"),
            (r"यूट्यूब|\byoutube\b", "YouTube", "https://www.youtube.com"),
            (r"इंस्टाग्राम|\binstagram\b", "Instagram", "https://www.instagram.com"),
            (r"फेसबुक|\bfacebook\b", "Facebook", "https://www.facebook.com"),
            (r"गिटहब|\bgithub\b", "GitHub", "https://github.com"),
            (r"चैटजीपीटी|\bchatgpt\b", "ChatGPT", "https://chatgpt.com"),
            (r"लिंक्डइन|\blinkedin\b", "LinkedIn", "https://www.linkedin.com"),
            (r"गूगल|\bgoogle\b", "Google", "https://www.google.com"),
        ]

        target_url = f"https://www.google.com/search?q={quote(query + ' official website')}"
        title = query
        method = "google_search_fallback"

        for pat, site_title, site_url in known_sites:
            if re.search(pat, q_low, re.I):
                target_url = site_url
                title = site_title
                method = "known_official"
                break

        # For other ASCII English queries, try live web search (skip generic junk domains)
        if method == "google_search_fallback" and not re.search(r"[\u0900-\u097F]", query):
            try:
                search_res = await self.tools.execute("web_search", query=f"{query} official website")
                raw_data = search_res.data if search_res.success else None
                results = raw_data if isinstance(raw_data, list) else (raw_data.get("results") if isinstance(raw_data, dict) else []) or []
                for item in results:
                    if not isinstance(item, dict):
                        continue
                    u = str(item.get("url") or item.get("href") or "")
                    if u.startswith("http") and "support.microsoft.com" not in u and "bing.com" not in u:
                        target_url = u
                        title = item.get("title") or query
                        method = "official_result"
                        break
            except Exception as e:
                log.warning(f"Website lookup failed for '{query}': {e}")

        open_res = await self.tools.execute("open_url", url=target_url)
        msg = (
            f"Boss, **{title}** open kar di hai:\n{target_url}"
            if method in ("official_result", "known_official")
            else f"Boss, **{query}** ki official website Google par search karke khol di hai:\n{target_url}"
        )
        self.memory.add_conversation_message("user", user_message)
        self.memory.add_conversation_message("assistant", msg)
        return {
            "response": msg,
            "state": TaskState.IDLE.value,
            "tool_calls": [{"tool": "open_url", "success": open_res.success, "message": open_res.message}],
            "needs_confirmation": False,
            "client_action": {"type": "open_url", "url": target_url, "label": f"Open {title[:22]}"},
        }

    def _match_search_intent(self, message: str) -> str | None:
        msg = message.strip()
        if not msg or len(msg) > 160:
            return None
        for pattern in _SEARCH_PATTERNS:
            m = pattern.search(msg)
            if m:
                q = m.group(1).strip(" .!,\"'")
                if q and len(q) >= 2:
                    return q
        return None

    def _match_research_intent(self, message: str) -> str | None:
        msg = message.strip()
        if not msg or len(msg) > 160:
            return None
        for pattern in _RESEARCH_PATTERNS:
            m = pattern.search(msg)
            if m:
                q = m.group(1).strip(" .!,\"'")
                if q and len(q) >= 2:
                    return q
        return None

    async def _match_call_intent(self, message: str) -> dict[str, Any] | None:
        msg = message.strip()
        num_match = _CALL_PHONE_RE.search(msg)
        if num_match:
            raw_num = (num_match.group(1) or num_match.group(2) or "").strip()
            digits = re.sub(r"[^\d+]", "", raw_num)
            if len(re.sub(r"\D", "", digits)) >= 7:
                tel_url = f"tel:{digits}"
                response_text = f"Boss, {raw_num} par call lagane ke liye button ready hai."
                self.memory.add_conversation_message("user", message)
                self.memory.add_conversation_message("assistant", response_text)
                return {
                    "response": response_text,
                    "state": TaskState.IDLE.value,
                    "tool_calls": [],
                    "needs_confirmation": False,
                    "client_action": {"type": "tel", "url": tel_url, "label": f"Call {raw_num}"},
                }

        name_match = _CALL_NAME_RE.match(msg)
        if name_match:
            target = (name_match.group(1) or name_match.group(2) or "").strip()
            if target.lower() not in ("me", "it", "this", "that", "back"):
                saved_num = lookup_contact_number(target)
                if saved_num:
                    digits = re.sub(r"[^\d+]", "", saved_num)
                    tel_url = f"tel:{digits}"
                    response_text = f"Boss, saved contact se **{target}** ({saved_num}) mil gaya — call button ready hai."
                    self.memory.add_conversation_message("user", message)
                    self.memory.add_conversation_message("assistant", response_text)
                    return {
                        "response": response_text,
                        "state": TaskState.IDLE.value,
                        "tool_calls": [],
                        "needs_confirmation": False,
                        "client_action": {"type": "tel", "url": tel_url, "label": f"Call {target}"},
                    }
                q_data = {
                    "question": f"{target} ko call karne ke liye phone number batao boss?",
                    "options": ["Cancel"],
                    "context": "Tip: Memory tab mein My Profile -> Contacts mein number save karoge to agli baar direct call button aayega.",
                }
                self._pending_question = q_data
                self.task_manager.state = TaskState.WAITING_FOR_ANSWER
                return {
                    "response": q_data["question"],
                    "state": TaskState.WAITING_FOR_ANSWER.value,
                    "tool_calls": [],
                    "needs_confirmation": False,
                    "needs_question": True,
                    "question_data": q_data,
                }
        return None

    async def _execute_fast_research(self, user_message: str, query: str) -> dict[str, Any]:
        """Run fast web search and return concise findings + top source link immediately."""
        from urllib.parse import quote
        self.task_manager.create_task(description=f"Research: {query[:160]}")
        self.task_manager.state = TaskState.EXECUTING
        self.memory.add_conversation_message("user", user_message)

        search_res = await self.tools.execute("web_search", query=query, max_results=4)
        self.audit.log_tool_execution("web_search", {"query": query}, search_res.success, risk_level="safe")

        items = search_res.data if isinstance(search_res.data, list) else []
        if search_res.success and items:
            lines = [f"Boss, **{query}** par research results:"]
            for idx, item in enumerate(items[:4], 1):
                title = (item.get("title") or "").strip()
                body = (item.get("body") or item.get("snippet") or "").strip()
                lines.append(f"{idx}. **{title}** — {body[:140]}")
            response_text = "\n".join(lines)
            first_url = items[0].get("href") or f"https://www.google.com/search?q={quote(query)}"
        else:
            first_url = f"https://www.google.com/search?q={quote(query)}"
            response_text = f"Boss, direct web search slow/empty tha — Google par **{query}** open kar diya hai."
            await self.tools.execute("open_url", url=first_url)

        self.memory.add_conversation_message("assistant", response_text)
        self.task_manager.complete_task(response_text)
        return {
            "response": response_text,
            "state": TaskState.IDLE.value,
            "tool_calls": [{"tool": "web_search", "success": search_res.success, "message": f"Searched: {query}"}],
            "needs_confirmation": False,
            "client_action": {"type": "open_url", "url": first_url, "label": "Open Top Source"},
        }

    async def _handle_guest_chat(self, user_message: str) -> dict[str, Any]:
        """Safe, friendly guest conversation with NO tools or private memory access."""
        self.task_manager.state = TaskState.THINKING
        self.memory.add_conversation_message("user", user_message)
        messages = self.memory.get_conversation_messages()[-8:]
        try:
            response = await self.brain.chat(
                messages=messages,
                tools=None,
                extra_context=GUEST_SYSTEM_CONTEXT,
            )
            reply = response.content or "Hi! Ek second, dobara bolenge?"
        except Exception as e:
            reply = self._error_response_text(e)
        self.memory.add_conversation_message("assistant", reply)
        self.task_manager.complete_task("Guest reply")
        return {
            "response": reply,
            "state": TaskState.IDLE.value,
            "tool_calls": [],
            "needs_confirmation": False,
            "guest_mode": True,
            "auto_listen": True,
        }

    def _build_confirmation_response(self, tool_results: list[dict]) -> dict:
        """Build a response asking for confirmation — natural Hinglish
        "boss" tone matching every other message in this engine, not a
        robotic markdown-templated prompt ("**Tool**: X\\n**Risk Level**: Y")."""
        confirmations = [r for r in tool_results if r.get("needs_confirmation")]
        if confirmations:
            c = confirmations[0]
            action_label = c["tool"].replace("_", " ")
            warning_lines = "\n".join(f"⚠️ {w}" for w in c.get("warnings", []))
            msg = f"Boss, ye ek risky action hai — {action_label}."
            if warning_lines:
                msg += f"\n{warning_lines}"
            msg += "\nConfirm karu? (haan/nahi)"
        else:
            msg = "Boss, isse aage badhne se pehle confirm kar lo — karu? (haan/nahi)"

        return {
            "response": msg,
            "state": TaskState.WAITING_FOR_CONFIRMATION.value,
            "tool_calls": tool_results,
            "needs_confirmation": True,
        }

    def _format_tool_results(self, results: list[dict]) -> str:
        """Format tool results for AI context."""
        parts = []
        for r in results:
            if not r.get("needs_confirmation"):
                status = "✓" if r.get("success") else "✗"
                parts.append(f"{status} {r['tool']}: {r.get('message', '')}")
                if r.get("data"):
                    parts.append(f"  Data: {json.dumps(r['data'], default=str)[:500]}")
        return "\n".join(parts)

    def _format_tool_results_simple(self, results: list[dict]) -> str:
        """Format tool results as a simple message."""
        parts = []
        for r in results:
            if r.get("success"):
                parts.append(f"✓ {r.get('message', 'Done')}")
            elif not r.get("needs_confirmation"):
                parts.append(f"✗ {r.get('message', 'Failed')}")
        return "\n".join(parts) if parts else "Done."
