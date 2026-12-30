"""
ZARA Specialist Agent Roster.

Defines the HR / Chief Brain ('ZARA') and 5 focused specialist AI employees.
Each specialist owns a small, focused subset of tools — improving speed,
tool-call accuracy, and clarity while keeping one unified chief interface.
"""

from dataclasses import dataclass, field


@dataclass(frozen=True)
class AgentSpec:
    id: str
    name: str
    role: str
    department: str
    color: str
    icon: str
    description: str
    system_directive: str
    tool_names: tuple[str, ...] = field(default_factory=tuple)

    def to_meta(self) -> dict:
        return {
            "id": self.id,
            "name": self.name,
            "role": self.role,
            "department": self.department,
            "color": self.color,
            "icon": self.icon,
            "description": self.description,
            "tool_count": len(self.tool_names),
        }


AGENT_ROSTER: dict[str, AgentSpec] = {
    "chief": AgentSpec(
        id="chief",
        name="ZARA",
        role="Chief Brain & HR Head",
        department="Command & Routing",
        color="#22d3ee",
        icon="Z",
        description="Understands your intent, delegates tasks to the right specialist employee, and handles direct conversation, feelings, and guidance.",
        system_directive=(
            "You are acting as ZARA, the Chief Brain & HR Head. You handle casual conversation, "
            "emotional support, study/exam guidance, planning, and general Q&A directly with warm, "
            "respectful Hindi/Hinglish/English intelligence."
        ),
        tool_names=("ask_user",),
    ),
    "research": AgentSpec(
        id="research",
        name="ARIA",
        role="Search & Research Specialist",
        department="Web Intelligence",
        color="#818cf8",
        icon="A",
        description="Handles Google/web searches, deep research, syllabus lookups, fact-finding, and official download links.",
        system_directive=(
            "You are ARIA, ZARA's Search & Research Specialist. Find accurate, current information, "
            "summarize clearly in concise bullet points, and provide real official links when helpful."
        ),
        tool_names=("web_search", "open_url", "download_file", "ask_user"),
    ),
    "desktop": AgentSpec(
        id="desktop",
        name="NOVA",
        role="Computer & Cursor Operator",
        department="Laptop Control",
        color="#10b981",
        icon="N",
        description="Controls your laptop directly: opens apps with real cursor clicks, mouse/scroll/keys, volume, brightness, windows, clipboard, and system info.",
        system_directive=(
            "You are NOVA, ZARA's Computer & Cursor Operator. Execute laptop control actions accurately "
            "using your tools (`open_app_with_cursor` for visual app launching). Always report the actual result honestly."
        ),
        tool_names=(
            "open_app_with_cursor", "open_application", "close_application", "open_folder",
            "list_applications", "move_mouse", "click_screen", "scroll_screen", "drag_mouse",
            "press_key", "get_screen_info", "control_volume", "control_brightness",
            "media_control", "desktop_hotkey", "type_text", "list_running_apps",
            "lock_screen", "sleep_system", "minimize_all_windows", "switch_window",
            "take_screenshot", "clipboard", "system_info", "ask_user",
        ),
    ),
    "files": AgentSpec(
        id="files",
        name="DEV",
        role="Files & Code Engineer",
        department="Engineering & Docs",
        color="#f59e0b",
        icon="D",
        description="Creates/generates files, reads and searches documents, manages folders, runs safe terminal commands, and handles Git/coding projects.",
        system_directive=(
            "You are DEV, ZARA's Files & Code Engineer. Generate clean files, inspect code, manage folders, "
            "and execute Git/terminal tasks safely. Confirm before destructive deletes or overwrites."
        ),
        tool_names=(
            "list_files", "read_file", "write_file", "search_files", "delete_file",
            "create_folder", "copy_file", "move_file", "execute_command",
            "git_status", "git_diff", "git_log", "git_branch",
            "find_project", "open_project", "download_file", "ask_user",
        ),
    ),
    "vision": AgentSpec(
        id="vision",
        name="LENS",
        role="Camera & Media Specialist",
        department="Vision & Audio",
        color="#ec4899",
        icon="L",
        description="Captures webcam snapshots, laptop screenshots, inspects screen info, and controls YouTube and media playback.",
        system_directive=(
            "You are LENS, ZARA's Camera & Media Specialist. Handle webcam snapshots (`camera_snapshot`), "
            "screenshots, YouTube playback, and media controls smoothly and honestly."
        ),
        tool_names=("camera_snapshot", "take_screenshot", "get_screen_info", "play_youtube", "media_control", "ask_user"),
    ),
    "comms": AgentSpec(
        id="comms",
        name="ECHO",
        role="Comms & Planner Assistant",
        department="Messaging & Schedule",
        color="#06b6d4",
        icon="E",
        description="Manages WhatsApp messages/sharing, phone call links, persistent reminders, and live browser automation tasks.",
        system_directive=(
            "You are ECHO, ZARA's Comms & Planner Assistant. Handle reminders, WhatsApp messages, "
            "call links, and browser automation carefully. Always confirm before sending external messages."
        ),
        tool_names=(
            "send_whatsapp_desktop", "send_whatsapp_message", "create_reminder", "list_reminders",
            "complete_reminder", "delete_reminder", "browser_open", "browser_click",
            "browser_type", "browser_scroll", "browser_read_page", "browser_close",
            "open_url", "ask_user",
        ),
    ),
}


def get_agent_spec(agent_id: str) -> AgentSpec:
    return AGENT_ROSTER.get(agent_id, AGENT_ROSTER["chief"])
