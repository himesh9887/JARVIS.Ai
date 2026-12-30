# ZARA — Personal AI Voice Assistant

> An intelligent, voice-enabled, memory-powered personal AI assistant with a futuristic web interface.

![ZARA Status](https://img.shields.io/badge/status-ready-brightgreen) ![Python 3.14](https://img.shields.io/badge/python-3.14-blue) ![License: MIT](https://img.shields.io/badge/license-MIT-purple)

---

## 🚀 Quick Start

### 1. Install Dependencies
```bash
pip install -r requirements.txt
```

### 2. Configure API Key
```bash
# Copy the example environment file
cp .env.example .env

# Edit .env and add your API key:
# For Google Gemini (default):
GEMINI_API_KEY=your_key_here

# For OpenAI:
OPENAI_API_KEY=your_key_here
AI_PROVIDER=openai
```

### 3. Start ZARA
```bash
# Option A — Direct
python -m uvicorn app.main:app --host 127.0.0.1 --port 5000

# Option B — Startup script (Windows)
scripts\start.bat
```

### 4. Open the Interface
Navigate to **http://127.0.0.1:5000** in your browser (opens automatically if you used `scripts\start.bat`).

---

## 🏗️ Architecture

```
ZARA
├── AI Brain          — Multi-provider AI (Gemini/OpenAI/Ollama)
├── Conversation      — Natural multi-turn conversation engine
├── Memory            — Short-term + Long-term (SQLite) memory
├── Voice             — Browser-based STT/TTS with wake word
├── Tools (17)        — File system, terminal, apps, git, search, etc.
├── Security          — Permission system, audit logging
├── Task Manager      — State management, multi-step tasks
├── Frontend          — Futuristic dark UI with glassmorphism
└── Tests (39)        — Full test suite
```

## 📁 Project Structure

```
zara/
├── app/
│   ├── core/
│   │   ├── brain/          # AI provider abstraction (Gemini, OpenAI, Ollama)
│   │   ├── conversation/   # Conversation engine with context management
│   │   ├── config/         # Central configuration system
│   │   ├── planner/        # Multi-step task planner
│   │   └── router/         # Intent routing
│   ├── memory/
│   │   ├── short_term.py   # Conversation context window
│   │   ├── long_term.py    # SQLite persistent memory with FTS
│   │   └── models.py       # Memory data models
│   ├── tools/
│   │   ├── filesystem/     # File operations (list, read, write, search, delete)
│   │   ├── terminal/       # Safe command execution
│   │   ├── applications/   # App launching (Chrome, VS Code, etc.)
│   │   ├── web_search/     # DuckDuckGo web search
│   │   ├── git/            # Git status, diff, log, branches
│   │   ├── system/         # System info, screenshots, clipboard
│   │   └── browser/        # Browser automation (future)
│   ├── security/
│   │   ├── permissions.py  # Risk-based permission checks
│   │   └── audit.py        # JSONL audit logging
│   ├── tasks/
│   │   ├── manager.py      # Task lifecycle & state machine
│   │   └── models.py       # Task & step models
│   └── utils/
│       └── logger.py       # Structured logging with sensitive data masking
├── frontend/
│   ├── index.html          # Main HTML shell
│   └── src/
│       ├── main.js         # Application orchestrator
│       ├── websocket.js    # WebSocket client with auto-reconnect
│       ├── voice.js        # Voice system (STT/TTS/wake word)
│       └── styles/         # CSS design system
├── tests/                  # 39 unit tests (all passing)
├── scripts/
│   └── start.bat           # Windows startup script
├── data/                   # Runtime data (gitignored)
├── .env.example            # Environment variable template
├── requirements.txt        # Python dependencies
└── pyproject.toml          # Pytest configuration
```

---

## 🎤 Voice Features

| Feature | Status |
|---------|--------|
| Speech-to-Text (Web Speech API) | ✅ |
| Text-to-Speech (SpeechSynthesis) | ✅ |
| Wake word ("Zara") | ✅ |
| Continuous conversation mode | ✅ |
| Interruption (stop/cancel) | ✅ |
| Language support (EN/HI/Hinglish) | ✅ |
| Configurable speech rate | ✅ |

---

## 🛠️ Available Tools (17)

| Tool | Risk | Description |
|------|------|-------------|
| `list_files` | Safe | List directory contents |
| `read_file` | Safe | Read text files |
| `write_file` | Low | Create/write files |
| `search_files` | Safe | Search by filename pattern |
| `copy_file` | Low | Copy files/directories |
| `move_file` | Medium | Move/rename files |
| `delete_file` | **High** | Delete files (requires confirmation) |
| `execute_command` | Medium | Run shell commands |
| `open_application` | Safe | Launch apps (Chrome, VS Code, etc.) |
| `open_url` | Safe | Open URL in browser |
| `list_applications` | Safe | List available applications |
| `web_search` | Safe | DuckDuckGo web search |
| `git_status` | Safe | Git repository status |
| `git_diff` | Safe | Show file differences |
| `git_log` | Safe | Recent commit history |
| `git_branch` | Safe | List branches |
| `system_info` | Safe | CPU, memory, disk info |
| `take_screenshot` | Safe | Capture screen |
| `clipboard` | Low | Read/write clipboard |

---

## 🧠 Memory System

**Short-Term Memory**: Sliding window of recent conversation (configurable, default 20 messages).

**Long-Term Memory**: SQLite database with full-text search (FTS5).

### Memory Commands
- `"Remember that I prefer dark themes"` — stores a preference
- `"What do you remember?"` — lists stored memories
- `"Forget about X"` — deletes matching memories

### Memory Categories
- `TEMPORARY` — auto-expires
- `IMPORTANT` — kept until explicitly deleted
- `PERSISTENT` — never auto-deleted
- `SENSITIVE` — blocked from storage by default

---

## 🔒 Security

- **Risk-level permissions**: Safe, Low, Medium, High, Critical
- **Confirmation prompts**: High-risk actions require explicit user approval
- **Command blocklist**: Dangerous commands (format, rm -rf, etc.) are blocked
- **Audit logging**: All tool executions recorded in JSONL
- **Secret masking**: API keys and tokens redacted from logs
- **No credential storage**: Sensitive memory is blocked by default

---

## ⚙️ Configuration

All config is via `.env`:

| Variable | Default | Description |
|----------|---------|-------------|
| `AI_PROVIDER` | `gemini` | AI provider (gemini/openai/ollama) |
| `GEMINI_API_KEY` | — | Google Gemini API key |
| `OPENAI_API_KEY` | — | OpenAI API key |
| `VOICE_ENABLED` | `true` | Enable voice features |
| `WAKE_WORD` | `zara` | Wake word for voice activation |
| `MAX_CONTEXT_MESSAGES` | `20` | Conversation history window size |
| `LOG_LEVEL` | `INFO` | Logging level |
| `REQUIRE_CONFIRMATION_HIGH_RISK` | `true` | Require confirmation for high-risk ops |

See `.env.example` for all options.

---

## 🧪 Testing

```bash
# Run all tests
python -m pytest tests/ -v

# Run specific test file
python -m pytest tests/test_memory.py -v
```

**Current status**: 39 tests, all passing ✅

---

## 🎨 UI

The interface features:
- **Central ZARA orb** with animated rings and state-specific colors
- **State-driven animations** (idle, listening, thinking, executing, speaking)
- **Glassmorphism** dark theme with subtle grid background
- **Real-time chat** with markdown formatting
- **Tool activity** feed
- **Memory indicator**
- **Settings panel** with voice, theme, and permission controls
- **Three themes**: Dark (default), Midnight Blue, Emerald

---

## 🔧 Adding a New Tool

1. Create a file in `app/tools/your_tool/tools.py`
2. Extend `BaseTool`:

```python
from app.tools.base import BaseTool, ToolResult, RiskLevel

class MyTool(BaseTool):
    name = "my_tool"
    description = "What it does"
    parameters = {
        "type": "object",
        "properties": {
            "input": {"type": "string", "description": "..."},
        },
        "required": ["input"],
    }
    risk_level = RiskLevel.SAFE

    async def execute(self, input: str, **kwargs) -> ToolResult:
        # Your logic here
        return ToolResult(success=True, message="Done", data={})

MY_TOOLS = [MyTool()]
```

3. Register in `app/tools/registry.py`:
```python
from app.tools.your_tool.tools import MY_TOOLS
for tool in MY_TOOLS:
    registry.register(tool)
```

That's it — the tool is now available to the AI automatically.

---

## 🌐 Personality & Language

ZARA responds naturally:
- **English**: Full support
- **Hindi**: Full support
- **Hinglish**: Adapts automatically when the user speaks Hinglish

The personality is calm, intelligent, slightly witty, and never robotic.

---

## 📋 Task States

| State | Description | Orb Color |
|-------|-------------|-----------|
| IDLE | Waiting for input | Cyan |
| LISTENING | Microphone active | Green |
| THINKING | Processing query | Purple |
| PLANNING | Creating task plan | Purple |
| EXECUTING | Running tools | Amber |
| WAITING_FOR_CONFIRMATION | Needs user approval | Pulsing amber |
| SPEAKING | TTS active | Bright cyan |
| COMPLETED | Task done | Cyan |
| FAILED | Error occurred | Red |

---

## 🔮 Future Roadmap

- [ ] Gmail integration
- [ ] Calendar integration
- [ ] GitHub API tools
- [ ] Scheduled tasks
- [ ] Proactive notifications
- [ ] Browser automation (Playwright)
- [ ] Semantic/vector memory
- [ ] Smart home integration
- [ ] Mobile-responsive UI

---

## 📄 License

MIT License
