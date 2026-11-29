@echo off
title ACADEX — Institution Management System (Production)
cd /d "%~dp0"
set NODE_ENV=production
echo ===================================================
echo     ACADEX — Institution Management System
echo           Developed by The Digital Studio
echo ===================================================
echo.
echo Starting Production Server on http://localhost:3000 ...
echo.
echo Default Super Admin Login:
echo   Username: admin
echo   Password: Admin@1234
echo ===================================================
echo.
start "" "http://localhost:3000"
"C:\Program Files\nodejs\node.exe" node_modules\tsx\dist\cli.mjs server.ts
pause
