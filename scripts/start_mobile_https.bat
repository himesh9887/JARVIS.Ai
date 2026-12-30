@echo off
cd /d "%~dp0.."
echo Starting ZARA Mobile HTTPS Server (port 5443)...
python scripts\start_mobile_https.py
pause
