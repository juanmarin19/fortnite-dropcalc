@echo off
rem ============================================================================
rem  Inicia la calculadora en local (http://127.0.0.1:8099) y abre el navegador.
rem  No hace falta tener Node instalado: usa el Node que trae DeepSeek Harness
rem  si no encuentra uno en el PATH.
rem
rem  Uso:  doble clic, o desde una consola:  start.cmd
rem        start.cmd --no-open    (no abre el navegador)
rem        set PORT=9000 & start.cmd   (otro puerto)
rem ============================================================================
setlocal
cd /d "%~dp0"

set "NODE_BIN=%USERPROFILE%\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\node\bin\node.exe"
set "NODE_RUN="

where node >nul 2>nul
if not errorlevel 1 set "NODE_RUN=node"

if not defined NODE_RUN if exist "%NODE_BIN%" set "NODE_RUN=%NODE_BIN%"

if not defined NODE_RUN (
  echo.
  echo  [ERROR] No encontre Node.js.
  echo  Instalalo desde https://nodejs.org  o revisa esta ruta:
  echo    %NODE_BIN%
  echo.
  pause
  exit /b 1
)

set "URL=http://127.0.0.1:8099"
if defined PORT set "URL=http://127.0.0.1:%PORT%"

echo.
echo  Iniciando la calculadora...
echo   - Servidor: %URL%
echo   - Para cortar: Ctrl+C
echo.
if /i not "%~1"=="--no-open" start "" "%URL%"
"%NODE_RUN%" serve.cjs
pause
