@echo off
rem ANTIRISK - Bank statement check - debug launcher (ASCII only, no BOM).
rem Shows the server console window so errors are visible.
setlocal
cd /d "%~dp0"

if exist "%~dp0node\node.exe" (
  "%~dp0node\node.exe" server\server.cjs
) else (
  node server\server.cjs
)
pause
