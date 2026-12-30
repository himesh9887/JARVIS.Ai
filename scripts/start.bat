@echo off
setlocal enabledelayedexpansion
echo ============================================
echo   ZARA — Personal AI Assistant
echo ============================================
echo.

:: Check Python
python --version >nul 2>&1
if errorlevel 1 (
    echo [ERROR] Python is not installed or not in PATH.
    pause
    exit /b 1
)

:: Check if .env exists
if not exist .env (
    echo [SETUP] Creating .env from .env.example...
    copy .env.example .env
    echo.
    echo [IMPORTANT] Edit .env and add your AI provider API key.
    echo   - For Google Gemini: set GEMINI_API_KEY=your_key_here
    echo   - For OpenAI: set OPENAI_API_KEY=your_key_here and AI_PROVIDER=openai
    echo.
    notepad .env
    echo.
)

:: Create data directories
if not exist data\memory mkdir data\memory
if not exist data\conversations mkdir data\conversations
if not exist data\tasks mkdir data\tasks
if not exist data\logs mkdir data\logs

:: Stop any previous Zara server — identified by its exact command line, so
:: this only ever touches processes actually running this project's uvicorn,
:: never other python.exe processes on the system.
echo [INFO] Checking for an existing Zara server process...
for /f "usebackq delims=" %%P in (`powershell -NoProfile -Command "(Get-CimInstance Win32_Process | Where-Object { $_.Name -eq 'python.exe' -and $_.CommandLine -like '*uvicorn*app.main:app*' }).ProcessId" 2^>nul`) do (
    echo [INFO] Stopping previous Zara server ^(PID %%P^)...
    taskkill /PID %%P /F >nul 2>&1
)
timeout /t 1 /nobreak >nul

:: Read PORT from .env (default 5000)
set BASE_PORT=5000
for /f "tokens=1,2 delims==" %%a in (.env) do (
    if "%%a"=="PORT" set BASE_PORT=%%b
)

:: Try the configured port, then safe fallbacks. Each attempt actually starts
:: the server and waits for a real response — if a port is reserved/blocked
:: at the OS level (e.g. WinError 10013) netstat alone won't catch that, but
:: a failed readiness check will, and we move on to the next candidate.
set STARTED=0
for %%p in (%BASE_PORT% 5051 5151 8090 8899) do (
    if !STARTED! == 0 (
        call :try_port %%p
    )
)

if !STARTED! == 0 (
    echo.
    echo [ERROR] Could not start Zara on any candidate port ^(%BASE_PORT%, 5051, 5151, 8090, 8899^).
    echo         If you're seeing "WinError 10013", check for a reserved port range:
    echo           netsh interface ipv4 show excludedportrange protocol=tcp
    echo         and set PORT in .env to a value outside any listed range.
    pause
    exit /b 1
)

echo.
echo Zara is running in a separate minimized window titled "Zara Server".
echo Close that window ^(or press Ctrl+C in it^) to stop the assistant.
pause
exit /b 0

:try_port
set TRY_PORT=%~1
echo.
echo [STARTING] Trying port %TRY_PORT%...
start "Zara Server" /min cmd /c "python -m uvicorn app.main:app --host 0.0.0.0 --port %TRY_PORT%"

set READY=0
for /l %%i in (1,1,12) do (
    if !READY! == 0 (
        curl -s -o nul -w "%%{http_code}" http://127.0.0.1:%TRY_PORT%/api/status > "%TEMP%\zara_status.txt" 2>nul
        set /p STATUS_CODE=<"%TEMP%\zara_status.txt"
        if "!STATUS_CODE!"=="200" (
            set READY=1
        ) else (
            timeout /t 1 /nobreak >nul
        )
    )
)
del "%TEMP%\zara_status.txt" >nul 2>&1

if !READY! == 1 (
    echo [READY] Zara is up on port %TRY_PORT%.
    echo [INFO] Dashboard: http://127.0.0.1:%TRY_PORT%
    start http://127.0.0.1:%TRY_PORT%
    set STARTED=1
) else (
    echo [WARNING] Port %TRY_PORT% didn't come up ^(possibly blocked/reserved^) — trying the next port...
    for /f "usebackq delims=" %%Q in (`powershell -NoProfile -Command "(Get-CimInstance Win32_Process | Where-Object { $_.Name -eq 'python.exe' -and $_.CommandLine -like '*uvicorn*app.main:app*%TRY_PORT%*' }).ProcessId" 2^>nul`) do (
        taskkill /PID %%Q /F >nul 2>&1
    )
)
exit /b 0
