@echo off
setlocal
start "Pi AI Workbench API" /min cmd /c "%~dp0start-server.bat"
start "Pi AI Workbench Web" /min cmd /c "%~dp0start-web.bat"
echo Started.
echo Open http://SERVER_IP:3000 in a browser.
