"""
ZARA Web Search Tool.

Uses DuckDuckGo for free web search capability.
"""

from typing import Any

from app.tools.base import BaseTool, ToolResult, RiskLevel
from app.utils.logger import get_logger

log = get_logger("tools.web_search")


class WebSearchTool(BaseTool):
    name = "web_search"
    description = "Search the web for current information using DuckDuckGo"
    parameters = {
        "type": "object",
        "properties": {
            "query": {"type": "string", "description": "Search query"},
            "max_results": {"type": "integer", "description": "Number of results", "default": 5},
        },
        "required": ["query"],
    }
    risk_level = RiskLevel.SAFE

    async def execute(self, query: str, max_results: int = 5, **kwargs) -> ToolResult:
        try:
            from duckduckgo_search import DDGS

            results = []
            with DDGS() as ddgs:
                for r in ddgs.text(query, max_results=max_results):
                    results.append({
                        "title": r.get("title", ""),
                        "url": r.get("href", ""),
                        "snippet": r.get("body", ""),
                    })

            if results:
                return ToolResult(
                    success=True,
                    message=f"Found {len(results)} results for '{query}'",
                    data=results,
                )
            else:
                return ToolResult(
                    success=True,
                    message=f"No results found for '{query}'",
                    data=[],
                )

        except ImportError:
            return ToolResult(
                success=False,
                message="Web search module not available. Install: pip install duckduckgo-search",
                error="MODULE_NOT_FOUND",
            )
        except Exception as e:
            log.error(f"Web search error: {e}")
            return ToolResult(success=False, message=f"Search failed: {str(e)}", error=str(e))


WEB_SEARCH_TOOLS = [WebSearchTool()]
