@echo off
rem ANTIRISK - Bank statement check - launcher (ASCII only, no BOM).
rem Starts the server WITHOUT PowerShell Start-Process: on locked-down PCs
rem Start-Process may be blocked by Group Policy (error 0x800704EC).
rem Server is launched by cmd "start /min" -> own console, survives this window.
setlocal EnableDelayedExpansion
cd /d "%~dp0"

set "PORTFILE=%~dp0server.port"
set LOG=%~dp0server.log

rem --- JavaScript runtime: bundled node.exe first, then system/MultiTool ---
set "RUNTIME="
if exist "%~dp0node\node.exe" set "RUNTIME=%~dp0node\node.exe"
if not defined RUNTIME (
  where node >nul 2>nul
  if not errorlevel 1 set "RUNTIME=node"
)
if not defined RUNTIME if defined GIGATOOL_NODE set "RUNTIME=%GIGATOOL_NODE%"
if not defined RUNTIME if defined MULTITOOL_NODE set "RUNTIME=%MULTITOOL_NODE%"
if not defined RUNTIME (
  echo [warn] JavaScript runtime not found.
  echo [warn] Expected: "%~dp0node\node.exe" ^(bundled^) or node on PATH.
  pause
  exit /b 2
)

rem The server itself picks a free port (8090..8109) and writes it to server.port.
rem If a server from a previous launch is still answering, just open it.

set "PORT="
if exist "%PORTFILE%" for /f "usebackq delims=" %%v in ("%PORTFILE%") do set "PORT=%%v"
if not defined PORT goto start_new
where curl.exe >nul 2>nul
if errorlevel 1 goto probe_ps
curl.exe -f -s -o nul --max-time 1 "http://127.0.0.1:%PORT%/api/formats"
if not errorlevel 1 goto open_browser
goto start_new
:probe_ps
powershell.exe -NoProfile -Command "try { $r = Invoke-WebRequest -Uri 'http://127.0.0.1:%PORT%/api/formats' -UseBasicParsing -TimeoutSec 1; if ($r.StatusCode -eq 200) { exit 0 } } catch { exit 1 }; exit 1" >nul 2>&1
if not errorlevel 1 goto open_browser

:start_new
if exist "%PORTFILE%" del "%PORTFILE%" >nul 2>nul
set "PORT="

rem Start the server in a minimized console (cmd builtin "start", no PowerShell).
start "" /min cmd /c ""%RUNTIME%" server\server.cjs > "%LOG%" 2>&1"

rem Wait for the server to pick a port and answer HTTP (up to 20 seconds).
rem Uses curl.exe (built into Windows 10 1803+) when available, otherwise PowerShell.
set /a WAIT=0
set HAVE_CURL=0
where curl.exe >nul 2>nul
if not errorlevel 1 set HAVE_CURL=1
:wait_loop
ping -n 2 127.0.0.1 >nul
set "PORT="
if exist "%PORTFILE%" for /f "usebackq delims=" %%v in ("%PORTFILE%") do set "PORT=%%v"
if not defined PORT goto wait_next
if %HAVE_CURL%==1 (
  curl.exe -f -s -o nul --max-time 1 "http://127.0.0.1:%PORT%/api/formats"
  if not errorlevel 1 goto open_browser
) else (
  powershell.exe -NoProfile -Command "try { $r = Invoke-WebRequest -Uri 'http://127.0.0.1:%PORT%/api/formats' -UseBasicParsing -TimeoutSec 1; if ($r.StatusCode -eq 200) { exit 0 } } catch { exit 1 }; exit 1" >nul 2>&1
  if not errorlevel 1 goto open_browser
)
:wait_next
set /a WAIT+=1
if %WAIT% GEQ 20 (
  echo [warn] Server did not start within 20 seconds.
  echo [warn] See "%LOG%"
  echo [warn] Or run "start-foreground.bat" to see the server output.
  pause
  exit /b 4
)
goto wait_loop

:open_browser
start "" http://127.0.0.1:%PORT%/
exit /b 0
