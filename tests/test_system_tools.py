"""Tests for ZARA's expanded system control tools. Every OS-touching call is
mocked — this suite must never actually lock the screen, sleep the machine,
or send real key presses while running."""

import pytest

from app.tools.system.tools import (
    SystemInfoTool, VolumeControlTool, LockScreenTool, SleepSystemTool,
    MinimizeAllWindowsTool, SwitchWindowTool, _battery_info, _wifi_info,
)


class _FakeBattery:
    def __init__(self, percent, power_plugged):
        self.percent = percent
        self.power_plugged = power_plugged


class TestBatteryInfo:
    def test_battery_present(self, monkeypatch):
        monkeypatch.setattr("app.tools.system.tools.psutil.sensors_battery", lambda: _FakeBattery(72.3, True))
        info = _battery_info()
        assert info == {"battery_present": True, "battery_percent": 72.3, "battery_plugged": True}

    def test_no_battery_on_desktop(self, monkeypatch):
        monkeypatch.setattr("app.tools.system.tools.psutil.sensors_battery", lambda: None)
        info = _battery_info()
        assert info == {"battery_present": False, "battery_percent": None, "battery_plugged": None}


class TestWifiInfo:
    def test_connected(self, monkeypatch):
        class _Result:
            stdout = "    Name                   : Wi-Fi\n    State                  : connected\n    SSID                   : HomeNetwork\n"

        monkeypatch.setattr("app.tools.system.tools.subprocess.run", lambda *a, **k: _Result())
        info = _wifi_info()
        assert info == {"wifi_connected": True, "wifi_ssid": "HomeNetwork"}

    def test_disconnected(self, monkeypatch):
        class _Result:
            stdout = "    State                  : disconnected\n"

        monkeypatch.setattr("app.tools.system.tools.subprocess.run", lambda *a, **k: _Result())
        info = _wifi_info()
        assert info == {"wifi_connected": False, "wifi_ssid": None}

    def test_no_adapter_or_command_failure(self, monkeypatch):
        def _raise(*a, **k):
            raise FileNotFoundError("netsh not found")

        monkeypatch.setattr("app.tools.system.tools.subprocess.run", _raise)
        info = _wifi_info()
        assert info == {"wifi_connected": False, "wifi_ssid": None}


class TestSystemInfoTool:
    @pytest.mark.asyncio
    async def test_includes_battery_and_wifi(self, monkeypatch):
        monkeypatch.setattr("app.tools.system.tools._battery_info", lambda: {"battery_present": False, "battery_percent": None, "battery_plugged": None})
        monkeypatch.setattr("app.tools.system.tools._wifi_info", lambda: {"wifi_connected": True, "wifi_ssid": "Test"})

        result = await SystemInfoTool().execute()
        assert result.success
        assert result.data["battery_present"] is False
        assert result.data["wifi_ssid"] == "Test"


class TestVolumeControlTool:
    @pytest.mark.asyncio
    async def test_volume_up_presses_correct_key(self, monkeypatch):
        pressed = []
        monkeypatch.setattr("pyautogui.press", lambda key: pressed.append(key))

        result = await VolumeControlTool().execute(action="up")
        assert result.success
        assert pressed == ["volumeup"]

    @pytest.mark.asyncio
    async def test_unknown_action_rejected(self):
        result = await VolumeControlTool().execute(action="sideways")
        assert not result.success


class TestLockScreenTool:
    @pytest.mark.asyncio
    async def test_calls_lock_workstation(self, monkeypatch):
        import sys
        import types

        called = []
        fake_ctypes = types.SimpleNamespace(
            windll=types.SimpleNamespace(user32=types.SimpleNamespace(LockWorkStation=lambda: called.append(True)))
        )
        monkeypatch.setitem(sys.modules, "ctypes", fake_ctypes)

        result = await LockScreenTool().execute()
        assert result.success
        assert called == [True]


class TestSleepSystemTool:
    @pytest.mark.asyncio
    async def test_calls_suspend_state(self, monkeypatch):
        calls = []
        monkeypatch.setattr("app.tools.system.tools.subprocess.run", lambda *a, **k: calls.append(a))

        result = await SleepSystemTool().execute()
        assert result.success
        assert calls  # subprocess.run was actually invoked, not skipped


class TestWindowTools:
    @pytest.mark.asyncio
    async def test_minimize_all(self, monkeypatch):
        hotkeys = []
        monkeypatch.setattr("pyautogui.hotkey", lambda *keys: hotkeys.append(keys))

        result = await MinimizeAllWindowsTool().execute()
        assert result.success
        assert hotkeys == [("win", "d")]

    @pytest.mark.asyncio
    async def test_switch_window(self, monkeypatch):
        hotkeys = []
        monkeypatch.setattr("pyautogui.hotkey", lambda *keys: hotkeys.append(keys))

        result = await SwitchWindowTool().execute()
        assert result.success
        assert hotkeys == [("alt", "tab")]
