@echo off
setlocal
cd /d "%~dp0"
where go >nul 2>nul
if errorlevel 1 (
  echo Necesitas Go instalado: https://go.dev/dl/
  pause
  exit /b 1
)

rem La libreria de Steamworks carga steam_api64.dll al arrancar. La buscamos
rem en la instalacion de GGST, la copiamos aqui y anadimos la carpeta al PATH,
rem porque "go run" compila en una carpeta temporal donde no la encuentra.
call :find_dll
if not exist steam_api64.dll (
  echo No encontre steam_api64.dll automaticamente.
  echo Copia a mano ese archivo desde la carpeta de GGST, por ejemplo:
  echo   C:\Program Files (x86)\Steam\steamapps\common\GUILTY GEAR STRIVE\steam_api64.dll
  echo a esta carpeta y vuelve a ejecutar el bat.
  pause
  exit /b 1
)
set "PATH=%~dp0;%PATH%"

go mod tidy
go run .
pause
exit /b 0

:find_dll
if exist steam_api64.dll goto :eof
set "GGSTDIR="
if exist "%ProgramFiles(x86)%\Steam\steamapps\common\GUILTY GEAR STRIVE\steam_api64.dll" set "GGSTDIR=%ProgramFiles(x86)%\Steam\steamapps\common\GUILTY GEAR STRIVE"
if not defined GGSTDIR if exist "C:\Program Files (x86)\Steam\steamapps\common\GUILTY GEAR STRIVE\steam_api64.dll" set "GGSTDIR=C:\Program Files (x86)\Steam\steamapps\common\GUILTY GEAR STRIVE"
if not defined GGSTDIR if exist "D:\SteamLibrary\steamapps\common\GUILTY GEAR STRIVE\steam_api64.dll" set "GGSTDIR=D:\SteamLibrary\steamapps\common\GUILTY GEAR STRIVE"
if not defined GGSTDIR if exist "E:\SteamLibrary\steamapps\common\GUILTY GEAR STRIVE\steam_api64.dll" set "GGSTDIR=E:\SteamLibrary\steamapps\common\GUILTY GEAR STRIVE"
if not defined GGSTDIR if exist "D:\Steam\steamapps\common\GUILTY GEAR STRIVE\steam_api64.dll" set "GGSTDIR=D:\Steam\steamapps\common\GUILTY GEAR STRIVE"
if defined GGSTDIR copy /y "%GGSTDIR%\steam_api64.dll" . >nul
if defined GGSTDIR goto :eof
for /f "tokens=2*" %%A in ('reg query "HKCU\Software\Valve\Steam" /v SteamPath 2^>nul ^| findstr /i "SteamPath"') do set "STEAMROOT=%%B"
if not defined STEAMROOT goto :eof
set "STEAMROOT=%STEAMROOT:/=\%"
if exist "%STEAMROOT%\steamapps\common\GUILTY GEAR STRIVE\steam_api64.dll" set "GGSTDIR=%STEAMROOT%\steamapps\common\GUILTY GEAR STRIVE"
if defined GGSTDIR copy /y "%GGSTDIR%\steam_api64.dll" . >nul
goto :eof
