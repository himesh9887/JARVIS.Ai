"""Tests for ZARA's application control tools — CloseApplicationTool and
OpenFolderTool. Every OS-touching call is mocked; this suite must never
actually terminate a real process or rely on paths outside pytest's
tmp_path."""

import pytest

from app.tools.applications.tools import CloseApplicationTool, OpenFolderTool
from app.tools.base import RiskLevel


class _FakeProcess:
    def __init__(self, name):
        self._name = name
        self.terminated = False

    @property
    def info(self):
        return {"name": self._name}

    def terminate(self):
        self.terminated = True


class TestCloseApplicationTool:
    def test_is_medium_risk_requires_confirmation(self):
        """Terminating a process can lose unsaved work — must never be
        silent/fast-pathed, unlike opening an app."""
        assert CloseApplicationTool().risk_level == RiskLevel.MEDIUM

    @pytest.mark.asyncio
    async def test_closes_matching_process_by_friendly_name(self, monkeypatch):
        procs = [_FakeProcess("chrome.exe"), _FakeProcess("notepad.exe")]
        monkeypatch.setattr("app.tools.applications.tools.psutil.process_iter", lambda attrs=None: procs)

        result = await CloseApplicationTool().execute(application="chrome")

        assert result.success
        assert procs[0].terminated is True
        assert procs[1].terminated is False
        assert result.data["closed_processes"] == ["chrome.exe"]

    @pytest.mark.asyncio
    async def test_not_running_is_honest_not_faked(self, monkeypatch):
        monkeypatch.setattr("app.tools.applications.tools.psutil.process_iter", lambda attrs=None: [])
        result = await CloseApplicationTool().execute(application="chrome")
        assert not result.success
        assert result.error == "NOT_RUNNING"

    @pytest.mark.asyncio
    async def test_unknown_app_falls_back_to_literal_process_name(self, monkeypatch):
        procs = [_FakeProcess("MyCustomApp.exe")]
        monkeypatch.setattr("app.tools.applications.tools.psutil.process_iter", lambda attrs=None: procs)
        result = await CloseApplicationTool().execute(application="MyCustomApp")
        assert result.success
        assert procs[0].terminated is True


class TestOpenFolderTool:
    @pytest.mark.asyncio
    async def test_opens_a_real_path(self, monkeypatch, tmp_path):
        started = {}
        monkeypatch.setattr("os.startfile", lambda p: started.setdefault("path", p), raising=False)
        result = await OpenFolderTool().execute(path=str(tmp_path))
        assert result.success
        assert started["path"] == str(tmp_path.resolve())

    @pytest.mark.asyncio
    async def test_spoken_message_does_not_leak_the_raw_filesystem_path(self, monkeypatch, tmp_path):
        """The message is what gets spoken/shown in chat — must never read
        out a raw Windows path. The full path still lives in `data` for a
        written dashboard/debug view that wants it."""
        monkeypatch.setattr("os.startfile", lambda p: None, raising=False)
        result = await OpenFolderTool().execute(path=str(tmp_path))
        assert result.success
        assert str(tmp_path) not in result.message
        assert result.message == f"Opened folder: {tmp_path.name}"
        assert result.data["path"] == str(tmp_path.resolve())

    @pytest.mark.asyncio
    async def test_missing_folder_is_honest(self):
        result = await OpenFolderTool().execute(path="Z:\\definitely\\not\\a\\real\\path\\xyz")
        assert not result.success
        assert result.error == "NOT_FOUND"

    @pytest.mark.asyncio
    async def test_shortcut_resolves_to_home_folder(self, monkeypatch, tmp_path):
        # Point Path.home() at a temp dir with a real "Downloads" subfolder
        # so shortcut resolution is verified without touching the real
        # user's actual Downloads folder.
        (tmp_path / "Downloads").mkdir()
        monkeypatch.setattr("pathlib.Path.home", classmethod(lambda cls: tmp_path))

        started = {}
        monkeypatch.setattr("os.startfile", lambda p: started.setdefault("path", p), raising=False)

        result = await OpenFolderTool().execute(path="downloads")
        assert result.success
        assert started["path"] == str((tmp_path / "Downloads").resolve())
