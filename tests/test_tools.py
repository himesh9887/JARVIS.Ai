"""Tests for ZARA tool system."""

import pytest
from app.tools.base import BaseTool, ToolResult, ToolRegistry, RiskLevel


class MockTool(BaseTool):
    name = "mock_tool"
    description = "A mock tool for testing"
    parameters = {"type": "object", "properties": {"input": {"type": "string"}}}
    risk_level = RiskLevel.SAFE

    async def execute(self, input: str = "", **kwargs) -> ToolResult:
        return ToolResult(success=True, message=f"Mock executed with: {input}")


class FailingTool(BaseTool):
    name = "failing_tool"
    description = "A tool that always fails"
    parameters = {"type": "object", "properties": {}}
    risk_level = RiskLevel.SAFE

    async def execute(self, **kwargs) -> ToolResult:
        raise ValueError("Intentional failure")


class HighRiskTool(BaseTool):
    name = "high_risk_tool"
    description = "A high-risk tool"
    parameters = {"type": "object", "properties": {}}
    risk_level = RiskLevel.HIGH

    async def execute(self, **kwargs) -> ToolResult:
        return ToolResult(success=True, message="Executed")


class TestToolRegistry:
    def test_register_tool(self):
        registry = ToolRegistry()
        tool = MockTool()
        registry.register(tool)

        assert registry.count == 1
        assert registry.get("mock_tool") is tool

    def test_list_tools(self):
        registry = ToolRegistry()
        registry.register(MockTool())
        tools = registry.list_tools()

        assert len(tools) == 1
        assert tools[0]["name"] == "mock_tool"

    @pytest.mark.asyncio
    async def test_execute_tool(self):
        registry = ToolRegistry()
        registry.register(MockTool())

        result = await registry.execute("mock_tool", input="hello")
        assert result.success
        assert "hello" in result.message

    @pytest.mark.asyncio
    async def test_execute_unknown_tool(self):
        registry = ToolRegistry()
        result = await registry.execute("nonexistent")
        assert not result.success

    @pytest.mark.asyncio
    async def test_execute_failing_tool(self):
        registry = ToolRegistry()
        registry.register(FailingTool())

        result = await registry.execute("failing_tool")
        assert not result.success

    def test_get_tools_by_risk(self):
        registry = ToolRegistry()
        registry.register(MockTool())
        registry.register(HighRiskTool())

        safe_tools = registry.get_tools_by_risk(RiskLevel.SAFE)
        assert len(safe_tools) == 1

        high_risk = registry.get_tools_by_risk(RiskLevel.HIGH)
        assert len(high_risk) == 1


class TestToolResult:
    def test_success_result(self):
        result = ToolResult(success=True, message="Done")
        d = result.to_dict()
        assert d["success"] is True
        assert d["message"] == "Done"

    def test_error_result(self):
        result = ToolResult(success=False, message="Failed", error="ERR001")
        d = result.to_dict()
        assert d["success"] is False
        assert d["error"] == "ERR001"

    def test_json_serialization(self):
        result = ToolResult(success=True, message="OK", data={"count": 5})
        json_str = result.to_json()
        assert "count" in json_str
