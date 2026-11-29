@echo off
title ACADEX — Institution Management System
cd /d "%~dp0"
set NODE_ENV=production
echo ===================================================
echo     ACADEX — Institution Management System
echo           Developed by The Digital Studio
echo ===================================================
echo.
echo Starting ACADEX Application...
echo.
echo Default Super Admin Login:
echo   Username: nizamit450@gmail.com (or admin)
echo   Password: Admin@1234
echo ===================================================
echo.
start "" wscript.exe "%~dp0launch-app.vbs"
