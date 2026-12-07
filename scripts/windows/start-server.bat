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
rem Pi grep/find need rg/fd binaries shipped in the package-level bin\ directory.
set "PATH=%~dp0bin;%PATH%"
rem Offline package: never attempt runtime downloads; fail fast if a tool is missing.
set "PI_OFFLINE=1"
"..\node\node.exe" --env-file-if-exists=".env" "apps\server\dist\index.js"
