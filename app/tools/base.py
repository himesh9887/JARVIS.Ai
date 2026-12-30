"""
ZARA Tool System — Base Classes & Registry.

Every tool extends BaseTool. The registry auto-discovers and manages tools.
"""

from abc import ABC, abstractmethod
from dataclasses import dataclass, field
from enum import Enum
from typing import Any
import json

from app.utils.logger import get_logger

log = get_logger("tools")


class RiskLevel(str, Enum):
    SAFE = "safe"           # No confirmation needed
    LOW = "low"             # No confirmation needed
    MEDIUM = "medium"       # Confirmation if configured
    HIGH = "high"           # Always requires confirmation
    CRITICAL = "critical"   # Always requires confirmation + warning


@dataclass
class ToolResult:
    """Standardized result from tool execution."""
    success: bool
    message: str
    data: Any = None
    error: str | None = None

    def to_dict(self) -> dict:
        d = {"success": self.success, "message": self.message}
        if self.data is not None:
            d["data"] = self.data
        if self.error:
            d["error"] = self.error
        return d

    def to_json(self) -> str:
        return json.dumps(self.to_dict(), default=str)


class BaseTool(ABC):
    """Abstract base class for all ZARA tools."""

    @property
    @abstractmethod
    def name(self) -> str:
        """Unique tool name (e.g. 'open_application')."""
        ...

    @property
    @abstractmethod
    def description(self) -> str:
        """Human-readable description of what this tool does."""
        ...

    @property
    @abstractmethod
    def parameters(self) -> dict[str, Any]:
        """JSON Schema defining the input parameters."""
        ...

    @property
    def risk_level(self) -> RiskLevel:
        """Risk level — determines if confirmation is needed."""
        return RiskLevel.SAFE

    @abstractmethod
    async def execute(self, **kwargs) -> ToolResult:
        """Execute the tool with given parameters."""
        ...

    def get_definition(self) -> dict[str, Any]:
        """Get tool definition for AI model registration."""
        return {
            "name": self.name,
            "description": self.description,
            "parameters": self.parameters,
            "risk_level": self.risk_level.value,
        }


class ToolRegistry:
    """Central registry for all ZARA tools."""

    def __init__(self):
        self._tools: dict[str, BaseTool] = {}

    def register(self, tool: BaseTool) -> None:
        """Register a tool."""
        self._tools[tool.name] = tool
        log.info(f"Registered tool: {tool.name} (risk: {tool.risk_level.value})")

    def get(self, name: str) -> BaseTool | None:
        """Get a tool by name."""
        return self._tools.get(name)

    def list_tools(self) -> list[dict[str, Any]]:
        """List all registered tools with their definitions."""
        return [tool.get_definition() for tool in self._tools.values()]

    def get_ai_tool_definitions(self) -> list:
        """Get tool definitions in the format needed by AI providers."""
        from app.core.brain.base import ToolDefinition
        return [
            ToolDefinition(
                name=tool.name,
                description=tool.description,
                parameters=tool.parameters,
            )
            for tool in self._tools.values()
        ]

    async def execute(self, name: str, **kwargs) -> ToolResult:
        """Execute a tool by name."""
        tool = self._tools.get(name)
        if not tool:
            return ToolResult(success=False, message=f"Tool '{name}' not found", error="TOOL_NOT_FOUND")

        try:
            log.info(f"Executing tool: {name}")
            result = await tool.execute(**kwargs)
            log.info(f"Tool {name} completed: success={result.success}")
            return result
        except Exception as e:
            log.error(f"Tool {name} failed: {e}")
            return ToolResult(success=False, message=f"Tool execution failed: {str(e)}", error=str(e))

    @property
    def count(self) -> int:
        return len(self._tools)

    def get_tools_by_risk(self, risk: RiskLevel) -> list[BaseTool]:
        """Get all tools with a specific risk level."""
        return [t for t in self._tools.values() if t.risk_level == risk]
