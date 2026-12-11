@echo off
rem Sea - start the local server and open the browser.
rem ASCII only on purpose: non-ASCII bytes in a .cmd break cmd.exe parsing on some Windows codepages.
cd /d "%~dp0"
set "PORT=8765"
set "URL=http://127.0.0.1:%PORT%/"

where python >nul 2>nul
if errorlevel 1 (
    echo [ERROR] python not found. Please install Python 3 first.
    pause
    exit /b 1
)

netstat -ano | findstr /r /c:"127\.0\.0\.1:%PORT% .*LISTENING" >nul
if errorlevel 1 (
    echo Starting local server: %URL%
    start "Sea local server" cmd /k python -m http.server %PORT% --bind 127.0.0.1
    timeout /t 2 /nobreak >nul
) else (
    echo Server already running: %URL%
)

start "" "%URL%"
echo.
echo Browser opened: %URL%
echo To stop the server, close the "Sea local server" window.
pause
