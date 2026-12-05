@echo off
chcp 65001 > nul
cd /d "%~dp0"
set "HOST=127.0.0.1"
set "PORT=8770"
if not defined APP_DATA_DIR (
  if exist "%LOCALAPPDATA%\HainanTrade\site-local\" (
    set "APP_DATA_DIR=%LOCALAPPDATA%\HainanTrade\site-local"
  ) else (
    for %%V in (1.18.13 1.18.12 1.18.11 1.18.10 1.18.9) do (
      if not defined APP_DATA_DIR if exist "%LOCALAPPDATA%\HainanTrade\site-local-v%%V-preview\" set "APP_DATA_DIR=%LOCALAPPDATA%\HainanTrade\site-local-v%%V-preview"
    )
    if not defined APP_DATA_DIR set "APP_DATA_DIR=%LOCALAPPDATA%\HainanTrade\site-local"
  )
)
set "HAINAN_STUDIO_CLOUD_MIRROR=0"
set "POLICY_REFRESH_HOURS=0"
echo 工作台地址 http://127.0.0.1:8770/
start "" http://127.0.0.1:8770/
python server.py
pause
