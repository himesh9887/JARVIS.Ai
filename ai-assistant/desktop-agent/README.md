# JARVIS Local Desktop Agent

A secure, restricted, **loopback-only (`127.0.0.1:4717`)** local agent that gives AURA AI's JARVIS Mode controlled, permission-gated access to your computer.

## Security Guarantees
- Binds strictly to `127.0.0.1` (never exposed to the LAN or internet).
- Generates a random pairing token on first boot in `.agent-token` (required on every HTTP call via `Authorization: Bearer <token>`).
- **All permissions default to `false`**. Copy `permissions.example.json` to `permissions.json` to opt in only to what you allow.
- **No unrestricted shell execution endpoint** exists. Only explicitly allowlisted apps and dev tasks can run.
- File read/search/organize/delete operations are strictly confined to `authorizedRoots` (path-traversal hardened).
- File deletion requires `confirmed: true`.
- File organization defaults to `dryRun: true` preview mode.
- Screen capture **never runs silently** — it requires both `permissions.screenCapture: true` AND the request header `x-user-consent: true`.
- `POST /emergency-stop` immediately kills all agent-started dev servers and resets all permissions to `false`.

## Start
```bash
cd ai-assistant/desktop-agent
npm start
```
The backend (`ai-assistant/backend`) automatically detects `.agent-token` on the same machine, or you can set `JARVIS_AGENT_TOKEN` in `ai-assistant/backend/.env`.
