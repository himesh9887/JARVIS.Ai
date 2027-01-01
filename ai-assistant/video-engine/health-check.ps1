# Dependency & Hardware Health Check for JARVIS Video Engine
$EngineDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$env:Path = [System.Environment]::GetEnvironmentVariable("Path","Machine") + ";" + [System.Environment]::GetEnvironmentVariable("Path","User")

Write-Host "=== JARVIS Video Engine Health Check ===" -ForegroundColor Cyan
python --version
ffmpeg -version | Select-Object -First 1
ffprobe -version | Select-Object -First 1

& "$EngineDir\.venv\Scripts\python.exe" -c "import cv2, whisper, scenedetect, fastapi, pydantic, psutil; from config import detect_hardware; import json; print('Video dependencies ready'); print(json.dumps(detect_hardware(), indent=2))"
