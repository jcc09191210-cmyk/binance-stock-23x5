@echo off
REM C2: One-click Windows launcher for local PC and same-Wi-Fi mobile access.
cd /d "%~dp0"
start "" "http://localhost:3880"
node src\server.js
pause
