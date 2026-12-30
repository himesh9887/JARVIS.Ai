"""Tests for ZARA configuration system."""

import os
import pytest
from app.core.config.settings import ZaraConfig, AIConfig, ServerConfig


class TestConfig:
    def test_default_config_creation(self):
        """Config should create with sensible defaults."""
        config = ZaraConfig()
        assert config.server.host == "127.0.0.1"
        assert config.server.port == 5000
        assert config.ai.provider in ("gemini", "openai", "ollama", "openrouter")

    def test_ai_config_defaults(self):
        """AI config should have provider defaults."""
        ai = AIConfig()
        assert ai.gemini_model == "gemini-3.6-flash"
        assert ai.openai_model == "gpt-4o"
        assert ai.ollama_model == "llama3"

    def test_server_config(self):
        """Server config should have correct defaults."""
        server = ServerConfig()
        assert server.host == "127.0.0.1"
        assert server.port == 5000
        assert server.debug is False

    def test_validation_no_api_key(self):
        """Validation should warn when no API key is set."""
        config = ZaraConfig()
        # Clear keys for test
        config.ai.openai_api_key = ""
        config.ai.gemini_api_key = ""
        config.ai.provider = "openai"

        result = config.validate()
        assert len(result["errors"]) > 0

    def test_data_path_creation(self, tmp_path):
        """get_data_path should create directories."""
        config = ZaraConfig()
        config.project_root = tmp_path

        path = config.get_data_path("test", "subdir", "file.db")
        assert path.parent.exists()
