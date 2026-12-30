"""
ZARA Media Tools — YouTube search-and-play.

No YouTube Data API key is configured (or assumed) for this project, so this
resolves a query the same unauthenticated way app/tools/web_search/tools.py
already does for general search: fetch YouTube's own search results page and
pull the first real result out of its embedded JSON, no scraping library or
API key required.
"""

import re
import webbrowser
from urllib.parse import quote_plus

import httpx

from app.tools.base import BaseTool, ToolResult, RiskLevel
from app.utils.logger import get_logger

log = get_logger("tools.media")

_SEARCH_URL = "https://www.youtube.com/results?search_query={query}"
_WATCH_URL = "https://www.youtube.com/watch?v={video_id}&autoplay=1"
_HEADERS = {"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36"}

# Matches the first videoRenderer entry in YouTube's embedded ytInitialData
# JSON (real search results, not ads/shelves) and, best-effort, its title —
# verified against a live response; if YouTube changes this structure the
# title capture may simply miss and the tool falls back to the query text.
_VIDEO_RE = re.compile(
    r'"videoRenderer":\{"videoId":"([^"]+)"(?:.{0,400}?"title":\{"runs":\[\{"text":"([^"]+)"\}?)?',
    re.DOTALL,
)


class PlayYoutubeTool(BaseTool):
    name = "play_youtube"
    description = (
        "Search YouTube for a song/video and open the top result so it plays — use this "
        "(not open_url or web_search) whenever the user wants something played/chalao'd/bajao'd on YouTube."
    )
    parameters = {
        "type": "object",
        "properties": {
            "query": {"type": "string", "description": "What to search for and play, e.g. a song or video name"},
        },
        "required": ["query"],
    }
    risk_level = RiskLevel.SAFE

    async def execute(self, query: str, **kwargs) -> ToolResult:
        query = query.strip()
        if not query:
            return ToolResult(success=False, message="Need something to search for on YouTube", error="QUERY_REQUIRED")

        search_url = _SEARCH_URL.format(query=quote_plus(query))
        try:
            async with httpx.AsyncClient(timeout=10, follow_redirects=True) as client:
                resp = await client.get(search_url, headers=_HEADERS)
                resp.raise_for_status()
        except Exception as e:
            log.error(f"YouTube search request failed: {e}")
            return ToolResult(
                success=False,
                message=f"Couldn't reach YouTube to search for '{query}'",
                error=str(e),
            )

        match = _VIDEO_RE.search(resp.text)
        if not match:
            return ToolResult(
                success=False,
                message=f"No playable result found on YouTube for '{query}'",
                error="NO_RESULTS",
            )

        video_id, title = match.group(1), match.group(2)
        watch_url = _WATCH_URL.format(video_id=video_id)

        try:
            webbrowser.open(watch_url)
        except Exception as e:
            return ToolResult(success=False, message=f"Found '{title or query}' but couldn't open it: {e}", error=str(e))

        display_title = title or query
        return ToolResult(
            success=True,
            message=f"Playing on YouTube: {display_title}",
            data={"video_id": video_id, "title": display_title, "url": watch_url},
        )


MEDIA_TOOLS = [PlayYoutubeTool()]
