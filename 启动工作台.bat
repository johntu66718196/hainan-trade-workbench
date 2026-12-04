@echo off
chcp 65001 > nul
cd /d "%~dp0"
set "HOST=127.0.0.1"
set "PORT=8765"
echo 工作台地址 http://127.0.0.1:8765/
start "" http://127.0.0.1:8765/
python server.py
pause
