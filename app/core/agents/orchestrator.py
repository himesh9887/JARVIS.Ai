"""
ZARA HR / Chief Orchestrator.

Instantly routes every incoming command (<2ms, deterministic — zero extra LLM call)
to the best specialist employee agent, tracks live status and delegation history,
and filters tool definitions down to that specialist's focused set for speed.
"""

from collections import deque
from datetime import datetime
import re
from typing import Any

from app.core.agents.roster import AGENT_ROSTER, AgentSpec, get_agent_spec
from app.core.brain.base import ToolDefinition
from app.utils.logger import get_logger

log = get_logger("agents.orchestrator")

# Ordered intent signals supporting English, Roman Hinglish, and Devanagari Hindi
_AGENT_RULES: list[tuple[str, re.Pattern]] = [
    ("vision", re.compile(
        r"\b(camera|webcam|selfie|photo\s*(?:lo|click|khicho|le)|snapshot|youtube|song|gaana|music|play\s+video|media|pause|next\s+song|previous\s+song|screenshot)\b|"
        r"कैमरा|वेबकैम|फोटो|सेल्फी|स्क्रीनशॉट|गाना|यूट्यूब|वीडियो",
        re.I,
    )),
    ("comms", re.compile(
        r"\b(whatsapp|message|msg|bhejo|call|dial|phone|remind|reminder|yaad\s*dila|schedule|browser_open|instagram|login)\b|"
        r"व्हाट्सएप|व्हाट्सऐप|मैसेज|कॉल|फोन|रिमाइंडर|याद\s*दिला",
        re.I,
    )),
    ("files", re.compile(
        r"\b(file|folder|create\s+file|write\s+file|generate\s+file|code|script|html|css|python|json|pdf|note|read\s+file|delete\s+file|move\s+file|copy\s+file|git|commit|branch|diff|terminal|command|project|repo|run\s+command|npm|pip)\b|"
        r"फाइल|फोल्डर|कोड|स्क्रिप्ट|नोट|प्रोजेक्ट|गिट|टर्मिनल|कमांड",
        re.I,
    )),
    ("desktop", re.compile(
        r"\b(cursor|mouse|click|double\s*click|right\s*click|scroll|drag|hotkey|type\s+|volume|awaaz|mute|brightness|lock\s+screen|sleep|minimize|switch\s+window|snap|task\s*manager|running\s+apps|system\s+info|cpu|ram|battery|wifi|clipboard|open\s+(?:chrome|vs\s*code|vscode|notepad|calc|calculator|explorer|terminal|edge|settings|paint|spotify)|(?:chrome|vs\s*code|vscode|notepad|calc|explorer|terminal)\s*(?:khol|open|start|launch))\b|"
        r"कर्सर|माउस|क्लिक|स्क्रॉल|वॉल्यूम|आवाज|ब्राइटनेस|लॉक|क्रोम|नोटपैड|कैलकुलेटर|एक्सप्लोरर|लैपटॉप\s*कंट्रोल|बैटरी",
        re.I,
    )),
    ("research", re.compile(
        r"\b(search|google|research|syllabus|news|latest|find\s+out|download|who\s+is|what\s+is\s+the\s+price|weather|score|link|official\s+site|compare|top\s+\d+|best\s+way)\b|"
        r"सर्च|गूगल|रिसर्च|सिलेबस|डाउनलोड|खोजो|ढूंढो|ताजा\s*खबर",
        re.I,
    )),
]

# Fast-path tool name -> owning agent mapping so even direct fast-paths get the right badge
_TOOL_OWNER: dict[str, str] = {}
for _aid, _spec in AGENT_ROSTER.items():
    if _aid == "chief":
        continue
    for _tname in _spec.tool_names:
        if _tname != "ask_user" and _tname not in _TOOL_OWNER:
            _TOOL_OWNER[_tname] = _aid


class AgentOrchestrator:
    """Chief Brain / HR Head that delegates work across specialist agents."""

    def __init__(self):
        self._counts: dict[str, int] = {aid: 0 for aid in AGENT_ROSTER}
        self._status: dict[str, str] = {aid: "idle" for aid in AGENT_ROSTER}
        self._last_task: dict[str, str] = {aid: "" for aid in AGENT_ROSTER}
        self._last_active: dict[str, str | None] = {aid: None for aid in AGENT_ROSTER}
        self._delegations: deque[dict[str, Any]] = deque(maxlen=25)

    def route(self, user_message: str) -> AgentSpec:
        """Pick the right specialist employee for a message in <1ms."""
        text = (user_message or "").strip()
        if not text:
            return AGENT_ROSTER["chief"]

        for agent_id, pattern in _AGENT_RULES:
            if pattern.search(text):
                spec = get_agent_spec(agent_id)
                log.info(f"[HR Router] Delegated -> {spec.name} ({spec.role})")
                return spec

        return AGENT_ROSTER["chief"]

    def owner_for_tool(self, tool_name: str) -> AgentSpec:
        return get_agent_spec(_TOOL_OWNER.get(tool_name, "chief"))

    def filter_tools(self, agent: AgentSpec, all_tools: list[ToolDefinition]) -> list[ToolDefinition]:
        """Return only the focused tool subset belonging to this specialist."""
        if not all_tools:
            return []
        allowed = set(agent.tool_names)
        if not allowed:
            return []
        return [t for t in all_tools if t.name in allowed]

    def mark_working(self, agent_id: str, task_preview: str) -> None:
        if agent_id not in AGENT_ROSTER:
            agent_id = "chief"
        now = datetime.now().isoformat()
        self._status[agent_id] = "working"
        self._last_task[agent_id] = (task_preview or "")[:120]
        self._last_active[agent_id] = now

    def mark_done(self, agent_id: str, task_preview: str = "", success: bool = True) -> None:
        if agent_id not in AGENT_ROSTER:
            agent_id = "chief"
        now = datetime.now().isoformat()
        self._status[agent_id] = "idle"
        self._counts[agent_id] = self._counts.get(agent_id, 0) + 1
        if task_preview:
            self._last_task[agent_id] = task_preview[:120]
        self._last_active[agent_id] = now
        spec = get_agent_spec(agent_id)
        self._delegations.appendleft({
            "from": "ZARA (Chief)",
            "to_id": spec.id,
            "to_name": spec.name,
            "to_role": spec.role,
            "color": spec.color,
            "task": (task_preview or self._last_task.get(agent_id) or "")[:100],
            "success": success,
            "at": now,
        })

    def get_snapshot(self) -> dict[str, Any]:
        agents = []
        for aid, spec in AGENT_ROSTER.items():
            meta = spec.to_meta()
            meta.update({
                "status": self._status.get(aid, "idle"),
                "tasks_handled": self._counts.get(aid, 0),
                "last_task": self._last_task.get(aid, ""),
                "last_active_at": self._last_active.get(aid),
            })
            agents.append(meta)
        return {
            "agents": agents,
            "total_delegations": sum(self._counts.values()),
            "recent_delegations": list(self._delegations),
        }


_orchestrator: AgentOrchestrator | None = None


def get_orchestrator() -> AgentOrchestrator:
    global _orchestrator
    if _orchestrator is None:
        _orchestrator = AgentOrchestrator()
    return _orchestrator
