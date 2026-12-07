@echo off
setlocal
taskkill /FI "WINDOWTITLE eq Pi AI Workbench API*" /T /F >nul 2>&1
taskkill /FI "WINDOWTITLE eq Pi AI Workbench Web*" /T /F >nul 2>&1
echo Stopped.
