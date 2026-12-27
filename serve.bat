@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"

set "PORT=%~1"
if "%PORT%"=="" set "PORT=8000"

where php >nul 2>nul
if errorlevel 1 (
    echo [AuctionTheVali] Không tìm thấy PHP trong PATH.
    echo Hãy cài PHP 8.1+ rồi chạy lại, hoặc chạy thủ công:
    echo     php -S 127.0.0.1:%PORT% router.php
    pause
    exit /b 1
)

echo [AuctionTheVali] Đang chạy tại http://127.0.0.1:%PORT% ...
echo Nhấn Ctrl+C để dừng máy chủ.
php -S 127.0.0.1:%PORT% router.php
