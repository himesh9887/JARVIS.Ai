"""Tests for ZARA security system."""

import pytest
from app.security.permissions import PermissionManager
from app.tools.base import RiskLevel


class TestPermissionManager:
    @pytest.fixture
    def pm(self):
        return PermissionManager()

    def test_safe_no_confirmation(self, pm):
        assert not pm.needs_confirmation(RiskLevel.SAFE)

    def test_low_no_confirmation(self, pm):
        assert not pm.needs_confirmation(RiskLevel.LOW)

    def test_high_needs_confirmation(self, pm):
        assert pm.needs_confirmation(RiskLevel.HIGH)

    def test_critical_needs_confirmation(self, pm):
        assert pm.needs_confirmation(RiskLevel.CRITICAL)

    def test_blocked_commands(self, pm):
        assert pm.is_command_blocked("format C:")
        assert pm.is_command_blocked("rm -rf /")
        assert pm.is_command_blocked("del /s something")
        assert not pm.is_command_blocked("git status")
        assert not pm.is_command_blocked("npm install")

    def test_risk_assessment(self, pm):
        # Delete file should be high risk
        risk = pm.assess_risk("delete_file", {"path": "/tmp/file.txt"})
        assert risk["risk_level"] == "high"
        assert risk["needs_confirmation"] is True

        # Execute command should check for blocked
        risk = pm.assess_risk("execute_command", {"command": "format C:"})
        assert risk["blocked"] is True

    def test_path_allowed_no_restrictions(self, pm):
        """When no allowed dirs configured, all paths are allowed."""
        assert pm.is_path_allowed("C:\\Users\\test\\file.txt")
        assert pm.is_path_allowed("/home/user/file.txt")

    def test_write_file_new_file_no_confirmation(self, pm, tmp_path):
        """Creating a brand-new file is safe and must never need confirmation."""
        target = tmp_path / "does-not-exist-yet.txt"
        risk = pm.assess_risk("write_file", {"path": str(target)}, base_risk_level=RiskLevel.LOW)
        assert risk["needs_confirmation"] is False
        assert risk["risk_level"] == "low"

    def test_write_file_overwrite_always_needs_confirmation(self, pm, tmp_path):
        """Overwriting an existing file is destructive and must ALWAYS need
        confirmation, regardless of write_file's static LOW risk level —
        this is the actual bug: the static level alone can never express
        'depends on whether the target already exists'."""
        target = tmp_path / "existing.txt"
        target.write_text("original content")

        risk = pm.assess_risk("write_file", {"path": str(target)}, base_risk_level=RiskLevel.LOW)
        assert risk["needs_confirmation"] is True
        assert risk["risk_level"] == "medium"
        assert "overwrite" in risk["warnings"][0].lower()

    def test_base_risk_level_used_for_unhandled_tools(self, pm):
        """Tools with no special-cased branch fall back to their static risk
        level (e.g. a SAFE tool never needs confirmation)."""
        risk = pm.assess_risk("open_url", {"url": "https://example.com"}, base_risk_level=RiskLevel.SAFE)
        assert risk["needs_confirmation"] is False

        risk = pm.assess_risk("some_high_risk_tool", {}, base_risk_level=RiskLevel.HIGH)
        assert risk["needs_confirmation"] is True
