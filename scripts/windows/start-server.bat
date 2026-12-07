@echo off
setlocal
cd /d "%~dp0app"
if not exist ".env" (
  echo [ERROR] app\.env not found.
  echo Copy app\.env.example to app\.env and fill in WORKBENCH_MODEL_PROVIDER, WORKBENCH_MODEL_ID and the API key.
  pause
  exit /b 1
)
set "NODE_ENV=production"
"..\node\node.exe" --env-file-if-exists=".env" "apps\server\dist\index.js"
