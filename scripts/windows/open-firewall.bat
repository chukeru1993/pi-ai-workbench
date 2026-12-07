@echo off
setlocal
set "PORT=%~1"
if "%PORT%"=="" set "PORT=3000"
net session >nul 2>&1
if errorlevel 1 (
  echo [ERROR] Please run this script as Administrator.
  pause
  exit /b 1
)
netsh advfirewall firewall add rule name="Pi AI Workbench Web %PORT%" dir=in action=allow protocol=TCP localport=%PORT%
echo Firewall rule added for TCP %PORT%.
pause
