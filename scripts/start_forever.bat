@echo off
title ZARA AI Agent — Always-On Desktop Server
cd /d "%~dp0.."
echo ==========================================================
echo   ZARA AI Agent — Always-On Mode (Full Laptop Control)
echo   Keep this window minimized while using ZARA.
echo   Close this window to stop ZARA.
echo ==========================================================
echo.

:: Open dashboard once on initial start (after brief startup delay)
start "" cmd /c "timeout /t 4 /nobreak >nul && start http://127.0.0.1:5000"

:loop
echo [%date% %time%] Starting ZARA server on http://0.0.0.0:5000 ...
python -m uvicorn app.main:app --host 0.0.0.0 --port 5000
echo.
echo [%date% %time%] ZARA stopped unexpectedly. Restarting in 2 seconds...
timeout /t 2 /nobreak >nul
goto loop
