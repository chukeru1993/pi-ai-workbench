@echo off
setlocal
cd /d "%~dp0app\apps\web"
set "NODE_ENV=production"
set "PORT=3000"
set "HOSTNAME=0.0.0.0"
"..\..\..\node\node.exe" server.js
