@echo off
title The One Solutions - AcademyOS
cd /d "%~dp0"
set NODE_ENV=production
echo ===================================================
echo     The One Solutions - AcademyOS
echo ===================================================
echo.
echo Starting AcademyOS Desktop App...
echo.
echo Default Super Admin Login:
echo   Username: nizamit450@gmail.com (or admin)
echo   Password: Admin@1234
echo ===================================================
echo.
start "" wscript.exe "%~dp0launch-app.vbs"
