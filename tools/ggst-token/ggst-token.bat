@echo off
cd /d "%~dp0"
where go >nul 2>nul
if errorlevel 1 (
  echo Necesitas Go instalado: https://go.dev/dl/
  pause
  exit /b 1
)
go mod tidy
go run .
pause