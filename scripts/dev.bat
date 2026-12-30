@echo off
setlocal enabledelayedexpansion
echo ============================================
echo   ZARA — Dev Mode (auto-reload)
echo ============================================
echo.
echo [INFO] This runs Zara in the foreground with --reload for development.
echo        For normal day-to-day use, prefer scripts\start.bat instead —
echo        the reloader restarts the process (and wipes in-memory session
echo        state) whenever a source file changes, which is undesirable for
echo        an always-on assistant but convenient while editing code.
echo.

python --version >nul 2>&1
if errorlevel 1 (
    echo [ERROR] Python is not installed or not in PATH.
    pause
    exit /b 1
)

if not exist .env (
    echo [ERROR] .env not found. Run scripts\start.bat once first to create it.
    pause
    exit /b 1
)

set DEV_PORT=5000
for /f "tokens=1,2 delims==" %%a in (.env) do (
    if "%%a"=="PORT" set DEV_PORT=%%b
)

echo [INFO] Starting on port %DEV_PORT% with --reload...
python -m uvicorn app.main:app --host 127.0.0.1 --port %DEV_PORT% --reload

pause
