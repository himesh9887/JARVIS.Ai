"""
ZARA Tool Registry — Auto-discovers and registers all tools.
"""

from app.tools.base import ToolRegistry
from app.utils.logger import get_logger

log = get_logger("tools.registry")


def create_tool_registry() -> ToolRegistry:
    """Create and populate the tool registry with all available tools."""
    registry = ToolRegistry()

    # File system tools
    from app.tools.filesystem.tools import FILESYSTEM_TOOLS
    for tool in FILESYSTEM_TOOLS:
        registry.register(tool)

    # Terminal tool
    from app.tools.terminal.tools import TERMINAL_TOOLS
    for tool in TERMINAL_TOOLS:
        registry.register(tool)

    # Application tools
    from app.tools.applications.tools import APPLICATION_TOOLS
    for tool in APPLICATION_TOOLS:
        registry.register(tool)

    # Web search tools
    from app.tools.web_search.tools import WEB_SEARCH_TOOLS
    for tool in WEB_SEARCH_TOOLS:
        registry.register(tool)

    # Git tools
    from app.tools.git.tools import GIT_TOOLS
    for tool in GIT_TOOLS:
        registry.register(tool)

    # System tools
    from app.tools.system.tools import SYSTEM_TOOLS
    for tool in SYSTEM_TOOLS:
        registry.register(tool)

    # Project tools
    from app.tools.project.tools import PROJECT_TOOLS
    for tool in PROJECT_TOOLS:
        registry.register(tool)

    # Reminder tools
    from app.tools.reminders.tools import REMINDER_TOOLS
    for tool in REMINDER_TOOLS:
        registry.register(tool)

    # Media tools
    from app.tools.media.tools import MEDIA_TOOLS
    for tool in MEDIA_TOOLS:
        registry.register(tool)

    # Browser automation tools
    from app.tools.browser.tools import BROWSER_TOOLS
    for tool in BROWSER_TOOLS:
        registry.register(tool)

    # WhatsApp automation tools (drives the same browser_* Playwright session)
    from app.tools.whatsapp.tools import WHATSAPP_TOOLS
    for tool in WHATSAPP_TOOLS:
        registry.register(tool)

    # Agent interactive Q&A tools
    from app.tools.agent.tools import AGENT_TOOLS
    for tool in AGENT_TOOLS:
        registry.register(tool)

    # Autonomous mouse, cursor & screen control tools
    from app.tools.screen_control.tools import SCREEN_CONTROL_TOOLS
    for tool in SCREEN_CONTROL_TOOLS:
        registry.register(tool)

    log.info(f"Tool registry initialized with {registry.count} tools")
    return registry
