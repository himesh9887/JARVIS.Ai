"""Tests for ZARA's YouTube search-and-play tool. Mocks the network call and
webbrowser.open so this never hits the real internet or opens a real browser."""

import pytest

from app.tools.media.tools import PlayYoutubeTool


FAKE_RESULTS_HTML = (
    'var ytInitialData = {"contents":{"videoRenderer":{"videoId":"abc123XYZ_",'
    '"title":{"runs":[{"text":"Test Song (Official Video)"}]}}}};'
)


class _FakeResponse:
    def __init__(self, text):
        self.text = text

    def raise_for_status(self):
        pass


class _FakeAsyncClient:
    def __init__(self, *args, **kwargs):
        pass

    async def __aenter__(self):
        return self

    async def __aexit__(self, *args):
        return False

    async def get(self, url, headers=None):
        return _FakeResponse(FAKE_RESULTS_HTML)


class TestPlayYoutubeTool:
    @pytest.mark.asyncio
    async def test_finds_and_opens_top_result(self, monkeypatch):
        monkeypatch.setattr("app.tools.media.tools.httpx.AsyncClient", _FakeAsyncClient)
        opened_urls = []
        monkeypatch.setattr("app.tools.media.tools.webbrowser.open", lambda url: opened_urls.append(url))

        result = await PlayYoutubeTool().execute(query="test song")

        assert result.success
        assert result.data["video_id"] == "abc123XYZ_"
        assert result.data["title"] == "Test Song (Official Video)"
        assert opened_urls == [result.data["url"]]
        assert "abc123XYZ_" in opened_urls[0]

    @pytest.mark.asyncio
    async def test_empty_query_rejected(self):
        result = await PlayYoutubeTool().execute(query="   ")
        assert not result.success
        assert result.error == "QUERY_REQUIRED"

    @pytest.mark.asyncio
    async def test_no_results_found(self, monkeypatch):
        class _EmptyClient(_FakeAsyncClient):
            async def get(self, url, headers=None):
                return _FakeResponse("no video renderer here at all")

        monkeypatch.setattr("app.tools.media.tools.httpx.AsyncClient", _EmptyClient)

        result = await PlayYoutubeTool().execute(query="asdkjaslkdj")
        assert not result.success
        assert result.error == "NO_RESULTS"

    @pytest.mark.asyncio
    async def test_network_failure_reported_honestly(self, monkeypatch):
        class _FailingClient(_FakeAsyncClient):
            async def get(self, url, headers=None):
                raise ConnectionError("no network")

        monkeypatch.setattr("app.tools.media.tools.httpx.AsyncClient", _FailingClient)

        result = await PlayYoutubeTool().execute(query="test song")
        assert not result.success
        assert "Couldn't reach YouTube" in result.message
