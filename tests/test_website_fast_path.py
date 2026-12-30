import pytest
from unittest.mock import AsyncMock, MagicMock

from app.core.conversation.engine import ConversationEngine


def test_match_website_intent_hindi_hinglish_english():
    eng = ConversationEngine.__new__(ConversationEngine)
    assert eng._match_website_intent("आरआरबी डी ग्रुप की वेबसाइट ओपन कर") == "आरआरबी डी ग्रुप"
    assert eng._match_website_intent("RRB D group ki website open kar") == "RRB D group"
    assert eng._match_website_intent("open SSC official website") == "SSC"
    assert eng._match_website_intent("sarkari result website kholo") == "sarkari result"
    # Negative phrase must NOT trigger open
    assert eng._match_website_intent("वेबसाइट ओपन नहीं करनी है") is None


@pytest.mark.asyncio
async def test_execute_fast_open_website_uses_top_search_result():
    eng = ConversationEngine.__new__(ConversationEngine)
    eng.memory = MagicMock()
    eng.tools = MagicMock()
    eng.tools.execute = AsyncMock(side_effect=[
        MagicMock(success=True, data={"results": [{"title": "RRB Official", "url": "https://www.rrbcdg.gov.in"}]}),
        MagicMock(success=True, message="Opened https://www.rrbcdg.gov.in in browser"),
    ])

    res = await eng._execute_fast_open_website("आरआरबी डी ग्रुप की वेबसाइट ओपन कर", "आरआरबी डी ग्रुप")
    assert res["client_action"]["url"] == "https://www.rrbcdg.gov.in"
    assert "rrbcdg.gov.in" in res["response"]
    assert res["tool_calls"][0]["success"] is True
