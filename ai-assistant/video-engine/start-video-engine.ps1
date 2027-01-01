# Start JARVIS Local Video Processing Engine on http://127.0.0.1:4720
$EngineDir = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $EngineDir
.\.venv\Scripts\python.exe app.py
