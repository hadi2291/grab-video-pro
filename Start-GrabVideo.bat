@echo off
title GrabVideo Pro - Windows Download Manager
echo ========================================================
echo    GrabVideo PRO - Windows Video Grabber ^& Manager
echo ========================================================
echo.

cd /d "%~dp0app"

set MODE=production
if /i "%~1"=="debug" set MODE=debug

echo Menyiapkan engine [%MODE%]...
netstat -aon | findstr ":54321" | findstr "LISTENING" >nul 2>&1
if %errorlevel%==0 (
    echo [1/2] Engine GrabVideo sudah aktif di latar belakang.
) else (
    if "%MODE%"=="debug" (
        echo [1/2] Mode DEBUG: Membuka Live Diagnostic Logs...
        set NODE_ENV=debug
        start "GrabVideo Engine - Live Diagnostic Logs" run-engine.bat
    ) else (
        echo [1/2] Mode PRODUKSI: Menjalankan engine secara senyap di latar belakang...
        powershell -NoProfile -WindowStyle Hidden -Command "$env:NODE_ENV='production'; Start-Process -FilePath 'node' -ArgumentList 'server.js' -WorkingDirectory '%CD%' -WindowStyle Hidden"
    )
    timeout /t 2 /nobreak >nul
)

echo [2/2] Membuka Antarmuka Desktop...

if exist "C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe" (
    start "" "C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe" --app=http://127.0.0.1:54321 --window-size=1200,820
) else if exist "C:\Program Files\Google\Chrome\Application\chrome.exe" (
    start "" "C:\Program Files\Google\Chrome\Application\chrome.exe" --app=http://127.0.0.1:54321 --window-size=1200,820
) else (
    start http://127.0.0.1:54321
)

echo.
echo Aplikasi GrabVideo berhasil dijalankan [%MODE%]!
if "%MODE%"=="debug" (
    echo Untuk menutup engine, tutup jendela 'GrabVideo Engine - Live Diagnostic Logs' di taskbar.
) else (
    echo Untuk menutup engine latar belakang, jalankan Stop-GrabVideo.bat.
)
echo.
timeout /t 3 >nul
exit
