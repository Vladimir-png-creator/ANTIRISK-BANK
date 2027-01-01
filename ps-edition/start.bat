@echo off
rem ANTIRISK - Bank statement check (PowerShell edition) - launcher (ASCII only, no BOM).
rem Pure PowerShell server: no exe needed (works where Group Policy blocks executables).
setlocal EnableDelayedExpansion
cd /d "%~dp0"

set "PORTFILE=%~dp0server.port"
set LOG=%~dp0server.log
set "PS=%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe"
if not exist "%PS%" set "PS=powershell.exe"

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

rem Start the server in a minimized console (cmd builtin "start", no PowerShell Start-Process).
start "" /min cmd /c ""%PS%" -NoProfile -ExecutionPolicy Bypass -File "%~dp0server.ps1" > "%LOG%" 2>&1"

rem Wait for the server to pick a port and answer HTTP (up to 25 seconds).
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
if %WAIT% GEQ 25 (
  echo [warn] Server did not start within 25 seconds.
  echo [warn] See "%LOG%"
  echo [warn] Or run "start-debug.bat" to see the server output.
  pause
  exit /b 4
)
goto wait_loop

:open_browser
start "" http://127.0.0.1:%PORT%/
exit /b 0
