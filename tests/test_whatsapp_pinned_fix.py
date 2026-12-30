import pytest
from unittest.mock import patch, MagicMock

from app.tools.applications.tools import OpenApplicationTool, _find_executable, _is_uri_or_shell
from app.tools.screen_control.tools import OpenAppWithCursorTool
from app.core.conversation.engine import ConversationEngine


def test_whatsapp_uri_recognized_as_executable():
    assert _is_uri_or_shell("whatsapp:") is True
    assert _is_uri_or_shell("shell:AppsFolder\\5319275A.WhatsAppDesktop_cv1g1gvanyjgm!App") is True
    assert _find_executable("whatsapp") == "whatsapp:"


@pytest.mark.asyncio
async def test_open_app_with_cursor_missing_arg_never_crashes():
    tool = OpenAppWithCursorTool()
    res = await tool.execute()
    assert res.success is False
    assert res.error == "MISSING_ARGS"


@pytest.mark.asyncio
async def test_open_app_with_cursor_whatsapp_never_hijacks_to_browser():
    tool = OpenAppWithCursorTool()
    with patch("app.tools.screen_control.tools._find_taskbar_target", return_value=None), \
         patch("app.tools.applications.tools.OpenApplicationTool.execute") as mock_native, \
         patch("app.tools.applications.tools.OpenUrlTool.execute") as mock_url:
        mock_native.return_value = MagicMock(success=True, data={"method": "protocol_uri"})
        res = await tool.execute(application="whatsapp")
        assert res.success is True
        mock_native.assert_awaited_once_with(application="whatsapp")
        mock_url.assert_not_called()


def test_hindi_compound_browser_and_pinned_whatsapp_fast_intents():
    eng = ConversationEngine.__new__(ConversationEngine)
    # Single negative sentence must NOT trigger browser open
    assert eng._match_fast_intent("वेब ब्राउज़र में ओपन नहीं करना है") is None
    # Compound positive request opens Chrome AND pinned WhatsApp
    intents = eng._match_compound_fast_intents("मुझे वेब ब्राउज़र ओपन करना है और पिन किया हुआ WhatsApp ओपन करना है")
    assert intents == [
        ("open_app_with_cursor", {"application": "chrome"}),
        ("open_app_with_cursor", {"application": "whatsapp"}),
    ]
