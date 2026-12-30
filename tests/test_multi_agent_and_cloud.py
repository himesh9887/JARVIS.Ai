"""Tests for ZARA's Multi-Agent HR Orchestrator, Human-Brain Profile,
saved contact lookup, camera tool registration, and Render/Vercel API endpoints."""

import pytest
from fastapi.testclient import TestClient

from app.core.agents.orchestrator import AgentOrchestrator
from app.core.agents.roster import AGENT_ROSTER
from app.core.brain.base import ToolDefinition
from app.memory.profile import format_profile_context, load_profile, lookup_contact_number, save_profile


class TestAgentOrchestrator:
    def test_roster_has_chief_and_five_specialists(self):
        assert set(AGENT_ROSTER.keys()) == {"chief", "research", "desktop", "files", "vision", "comms"}

    def test_routes_english_hinglish_and_hindi_commands(self):
        orch = AgentOrchestrator()
        assert orch.route("Research FastAPI best practices").id == "research"
        assert orch.route("गूगल पर AI न्यूज़ सर्च करो").id == "research"
        assert orch.route("Open Chrome and move cursor center").id == "desktop"
        assert orch.route("वॉल्यूम बढ़ाओ और स्क्रीन लॉक करो").id == "desktop"
        assert orch.route("Create a Python file for my project").id == "files"
        assert orch.route("Take a camera selfie snapshot").id == "vision"
        assert orch.route("कैमरा से फोटो लो").id == "vision"
        assert orch.route("Remind me tomorrow at 6pm").id == "comms"
        assert orch.route("Hello, how are you?").id == "chief"

    def test_filters_tools_to_focused_specialist_subset(self):
        orch = AgentOrchestrator()
        all_defs = [
            ToolDefinition(name="web_search", description="", parameters={}),
            ToolDefinition(name="move_mouse", description="", parameters={}),
            ToolDefinition(name="write_file", description="", parameters={}),
            ToolDefinition(name="camera_snapshot", description="", parameters={}),
            ToolDefinition(name="ask_user", description="", parameters={}),
        ]
        aria_tools = {t.name for t in orch.filter_tools(AGENT_ROSTER["research"], all_defs)}
        assert aria_tools == {"web_search", "ask_user"}

        nova_tools = {t.name for t in orch.filter_tools(AGENT_ROSTER["desktop"], all_defs)}
        assert nova_tools == {"move_mouse", "ask_user"}

    def test_delegation_log_tracks_counts(self):
        orch = AgentOrchestrator()
        orch.mark_working("research", "Search AI")
        orch.mark_done("research", "Search AI", success=True)
        snap = orch.get_snapshot()
        assert snap["total_delegations"] == 1
        assert snap["recent_delegations"][0]["to_name"] == "ARIA"


class TestProfileAndCloudEndpoints:
    def test_profile_context_and_contact_lookup(self, tmp_path, monkeypatch):
        from app.memory import profile as prof_mod
        monkeypatch.setattr(prof_mod, "_profile_path", lambda: tmp_path / "profile.json")
        save_profile({
            "name": "Himesh Rajput",
            "preferred_address": "boss",
            "contacts": {"Rahul": "9876543210"},
        })
        p = load_profile()
        assert p["name"] == "Himesh Rajput"
        assert lookup_contact_number("rahul") == "9876543210"
        assert "Himesh Rajput" in format_profile_context()

    def test_health_agents_and_profile_endpoints(self, tmp_path, monkeypatch):
        from app.memory import profile as prof_mod
        monkeypatch.setattr(prof_mod, "_profile_path", lambda: tmp_path / "profile.json")
        from app.main import app
        client = TestClient(app, client=("127.0.0.1", 50000))

        h = client.get("/health")
        assert h.status_code == 200
        assert h.json()["status"] == "ok"

        a = client.get("/api/agents")
        assert a.status_code == 200
        assert len(a.json()["agents"]) == 6

        p_post = client.post("/api/profile", json={"bio": "AI builder", "contacts": {"Mom": "9811122233"}})
        assert p_post.status_code == 200
        p_get = client.get("/api/profile")
        assert p_get.status_code == 200
        assert p_get.json()["profile"]["bio"] == "AI builder"
