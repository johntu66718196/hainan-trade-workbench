@echo off
chcp 65001 > nul
cd /d "%~dp0"
set "HOST=127.0.0.1"
set "PORT=8769"
set "APP_DATA_DIR=%LOCALAPPDATA%\HainanTrade\site-local-v1.18.8-preview"
set "HAINAN_STUDIO_CLOUD_MIRROR=0"
set "POLICY_REFRESH_HOURS=0"
echo 工作台地址 http://127.0.0.1:8769/
start "" http://127.0.0.1:8769/
python server.py
pause
