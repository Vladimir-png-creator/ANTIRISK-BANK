@echo off
rem ANTIRISK - Bank statement check - start without waiting/browser (ASCII only, no BOM).
rem Runs the server in the current console (Ctrl+C to stop). Useful when
rem start.bat is blocked or when you need to see the server log.
setlocal
cd /d "%~dp0"

if exist "%~dp0node\node.exe" (
  "%~dp0node\node.exe" server\server.cjs
) else (
  node server\server.cjs
)
