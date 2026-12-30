"""
ZARA Agent Interaction Tools.

Lets ZARA proactively ask the user clarifying questions with optional
quick-reply choices so she can pause, gather input, and continue executing
multi-step tasks naturally — via click, text, or voice.
"""

from app.tools.base import BaseTool, ToolResult, RiskLevel


class AskUserTool(BaseTool):
    name = "ask_user"
    description = (
        "Ask the user a clarifying question when a request is ambiguous, "
        "missing a detail (like which file/app/contact/option), or when you "
        "want user preference before proceeding. Provide 2-5 short clickable "
        "options when helpful. After calling this, wait for the user's reply."
    )
    parameters = {
        "type": "object",
        "properties": {
            "question": {
                "type": "string",
                "description": "The natural question to ask the user (match the user's language/Hinglish).",
            },
            "options": {
                "type": "array",
                "items": {"type": "string"},
                "description": "Optional 2-5 short quick-reply options the user can tap or say.",
            },
            "context": {
                "type": "string",
                "description": "Brief optional reason why you're asking (1 short line).",
            },
        },
        "required": ["question"],
    }
    risk_level = RiskLevel.SAFE

    async def execute(
        self,
        question: str,
        options: list[str] | None = None,
        context: str = "",
        **kwargs,
    ) -> ToolResult:
        clean_question = (question or "").strip()
        if not clean_question:
            return ToolResult(success=False, message="Question text is required", error="EMPTY_QUESTION")

        clean_options = [str(opt).strip() for opt in (options or []) if str(opt).strip()][:6]
        return ToolResult(
            success=True,
            message=clean_question,
            data={
                "question": clean_question,
                "options": clean_options,
                "context": (context or "").strip(),
                "awaiting_user_reply": True,
            },
        )


class DownloadFileTool(BaseTool):
    name = "download_file"
    description = (
        "Download a file from a direct HTTP/HTTPS URL directly into the user's Downloads folder. "
        "Verifies HTTP status, sanitizes filename, and enforces a 200MB safety limit."
    )
    parameters = {
        "type": "object",
        "properties": {
            "url": {"type": "string", "description": "Direct HTTP/HTTPS URL of the file to download"},
            "filename": {"type": "string", "description": "Optional filename to save as inside Downloads"},
        },
        "required": ["url"],
    }
    risk_level = RiskLevel.LOW

    async def execute(self, url: str, filename: str = "", **kwargs) -> ToolResult:
        import re
        from pathlib import Path
        from urllib.parse import urlparse, unquote
        import httpx

        clean_url = (url or "").strip()
        if not clean_url.startswith(("http://", "https://")):
            return ToolResult(success=False, message="Only HTTP/HTTPS URLs can be downloaded", error="INVALID_URL")

        parsed = urlparse(clean_url)
        raw_name = (filename or "").strip() or Path(unquote(parsed.path)).name or "downloaded_file"
        safe_name = re.sub(r'[<>:"/\\|?*\x00-\x1f]', "_", raw_name).strip(" .") or "downloaded_file"

        downloads_dir = Path.home() / "Downloads"
        downloads_dir.mkdir(parents=True, exist_ok=True)
        dest = downloads_dir / safe_name

        # Avoid overwriting an existing file silently
        if dest.exists():
            stem, suffix = dest.stem, dest.suffix
            idx = 1
            while (downloads_dir / f"{stem}_{idx}{suffix}").exists():
                idx += 1
            dest = downloads_dir / f"{stem}_{idx}{suffix}"

        max_bytes = 200 * 1024 * 1024
        downloaded = 0
        try:
            async with httpx.AsyncClient(follow_redirects=True, timeout=60.0) as client:
                async with client.stream("GET", clean_url) as resp:
                    if resp.status_code >= 400:
                        return ToolResult(
                            success=False,
                            message=f"Download failed (HTTP {resp.status_code})",
                            error=f"HTTP_{resp.status_code}",
                        )
                    with open(dest, "wb") as f:
                        async for chunk in resp.aiter_bytes(chunk_size=65536):
                            downloaded += len(chunk)
                            if downloaded > max_bytes:
                                dest.unlink(missing_ok=True)
                                return ToolResult(success=False, message="File exceeds 200MB safety limit", error="TOO_LARGE")
                            f.write(chunk)

            mb = round(downloaded / (1024 * 1024), 2)
            return ToolResult(
                success=True,
                message=f"Downloaded '{dest.name}' ({mb} MB) to Downloads folder.",
                data={"path": str(dest), "filename": dest.name, "size_bytes": downloaded},
            )
        except Exception as e:
            dest.unlink(missing_ok=True)
            return ToolResult(success=False, message=f"Download failed: {e}", error=str(e))


AGENT_TOOLS = [AskUserTool(), DownloadFileTool()]
