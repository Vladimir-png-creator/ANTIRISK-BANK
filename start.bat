@echo off
rem Bank Analyzer - launcher (ASCII only, no BOM).
setlocal EnableDelayedExpansion
cd /d "%~dp0"

set PORT=8090
set RUNTIME=C:\Users\User\AppData\Local\Programs\MultiTool\resources\skill-runtime\multitool-node.cmd
set APPNODE=C:\Users\User\AppData\Local\Programs\MultiTool\MultiTool.exe

if not exist "%RUNTIME%" (
  echo [warn] multitool-node not found: "%RUNTIME%"
  echo [warn] MultiTool may have been reinstalled/updated.
  echo [warn] Try: "%RUNTIME%" server\server.cjs
  echo.
  pause
  exit /b 2
)

rem When launched from Explorer, GIGATOOL_NODE/MULTITOOL_NODE are not set and
rem there may be no system node. Point the launcher at the MultiTool runtime.
if not defined GIGATOOL_NODE if not defined MULTITOOL_NODE (
  if exist "%APPNODE%" set "GIGATOOL_NODE=%APPNODE%"
)
if not defined GIGATOOL_NODE if not defined MULTITOOL_NODE (
  where node >nul 2>nul && set "GIGATOOL_NODE=node"
)
if not defined GIGATOOL_NODE if not defined MULTITOOL_NODE (
  echo [warn] JavaScript runtime not found: "%APPNODE%" missing and no node on PATH.
  echo [warn] Install/reinstall MultiTool or install Node.js.
  pause
  exit /b 2
)

rem Port check: if already in use, just open the browser.
netstat -ano | findstr ":%PORT% " | findstr "LISTENING" > nul
if not errorlevel 1 (
  start "" http://127.0.0.1:%PORT%/
  exit /b 3
)

rem Spawn the server detached (hidden), so it survives this window closing.
powershell.exe -NoProfile -WindowStyle Hidden -Command "Start-Process -FilePath '%RUNTIME%' -ArgumentList 'server\server.cjs' -WorkingDirectory '%cd%' -WindowStyle Hidden"

rem Wait for the server to answer HTTP (up to 20 seconds).
set /a WAIT=0
:wait_loop
ping -n 2 127.0.0.1 >nul
powershell.exe -NoProfile -Command "try { $r = Invoke-WebRequest -Uri 'http://127.0.0.1:%PORT%/api/formats' -UseBasicParsing -TimeoutSec 1; if ($r.StatusCode -eq 200) { exit 0 } } catch { exit 1 }; exit 1" >nul 2>&1
if not errorlevel 1 goto open_browser
set /a WAIT+=1
if %WAIT% GEQ 20 (
  echo [warn] Server did not open port %PORT% within 20 seconds.
  echo [warn] Run manually: "%RUNTIME%" server\server.cjs
  pause
  exit /b 4
)
goto wait_loop

:open_browser
start "" http://127.0.0.1:%PORT%/
exit /b 0