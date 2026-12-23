@echo off
rem ANTIRISK - Bank statement check (PowerShell edition) - debug launcher (shows console).
setlocal
cd /d "%~dp0"
"%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -ExecutionPolicy Bypass -File "%~dp0server.ps1"
pause