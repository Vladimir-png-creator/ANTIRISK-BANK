@echo off
rem Downloads portable Node.js (win-x64) into .\node if it is missing.
rem Needed only when node\node.exe was not shipped with the archive.
setlocal
cd /d "%~dp0"
if exist "node\node.exe" (
  echo node\node.exe already present.
  exit /b 0
)
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0get-node.ps1"
if errorlevel 1 (
  echo [warn] Node download failed. Check the internet connection and try again.
  pause
  exit /b 1
)
echo Done. Now run start.bat
exit /b 0
