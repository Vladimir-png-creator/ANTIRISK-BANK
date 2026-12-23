@echo off
rem ANTIRISK - Bank statement check - launcher (ASCII only, no BOM).
setlocal EnableDelayedExpansion
cd /d "%~dp0"

set PORT=8090

rem --- JavaScript runtime: bundled node.exe first, then system/MultiTool ---
set "RUNTIME="
if exist "%~dp0node\node.exe" set "RUNTIME=%~dp0node\node.exe"
if not defined RUNTIME (
  where node >nul 2>nul
  if not errorlevel 1 set "RUNTIME=node"
)
if not defined RUNTIME if defined GIGATOOL_NODE set "RUNTIME=%GIGATOOL_NODE%"
if not defined RUNTIME if defined MULTITOOL_NODE set "RUNTIME=%MULTITOOL_NODE%"
if not defined RUNTIME if exist "%LOCALAPPDATA%\Programs\MultiTool\resources\skill-runtime\multitool-node.cmd" (
  set "RUNTIME=%LOCALAPPDATA%\Programs\MultiTool\resources\skill-runtime\multitool-node.cmd"
)
if not defined RUNTIME (
  echo [warn] JavaScript runtime not found.
  echo [warn] Expected: "%~dp0node\node.exe" ^(bundled^) or node on PATH.
  pause
  exit /b 2
)

rem MultiTool runtime is Electron-as-Node: needs ELECTRON_RUN_AS_NODE.
if /i "!RUNTIME:~-4!"==".exe" if "!RUNTIME:MultiTool=!" neq "!RUNTIME!" set "ELECTRON_RUN_AS_NODE=1"

rem Port check: if already in use, just open the browser.
netstat -ano | findstr ":%PORT% " | findstr "LISTENING" > nul
if not errorlevel 1 (
  start "" http://127.0.0.1:%PORT%/
  exit /b 3
)

rem Spawn the server detached (hidden), so it survives this window closing.
powershell.exe -NoProfile -WindowStyle Hidden -Command "Start-Process -FilePath '!RUNTIME!' -ArgumentList 'server\server.cjs' -WorkingDirectory '%cd%' -WindowStyle Hidden"

rem Wait for the server to answer HTTP (up to 20 seconds).
set /a WAIT=0
:wait_loop
ping -n 2 127.0.0.1 >nul
powershell.exe -NoProfile -Command "try { $r = Invoke-WebRequest -Uri 'http://127.0.0.1:%PORT%/api/formats' -UseBasicParsing -TimeoutSec 1; if ($r.StatusCode -eq 200) { exit 0 } } catch { exit 1 }; exit 1" >nul 2>&1
if not errorlevel 1 goto open_browser
set /a WAIT+=1
if %WAIT% GEQ 20 (
  echo [warn] Server did not open port %PORT% within 20 seconds.
  echo [warn] Run manually: "!RUNTIME!" server\server.cjs
  pause
  exit /b 4
)
goto wait_loop

:open_browser
start "" http://127.0.0.1:%PORT%/
exit /b 0
