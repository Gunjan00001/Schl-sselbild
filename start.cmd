@echo off
rem Schlüsselbild — Mixed Reality Link edition
rem Starts the local server and opens the app in Edge (app mode) on Windows 11.
setlocal
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo.
  echo   Node.js 18 or newer is required to run the local server.
  echo   Install it from https://nodejs.org and run start.cmd again.
  echo.
  pause
  exit /b 1
)
node server\server.mjs --open
