@echo off
echo ========================================
echo SINCRONIZACION PERMANENTE ACTIVA
echo ========================================
echo.
echo Iniciando sincronizacion permanente...
echo La sincronizacion se ejecutara en segundo plano.
echo.
echo Para detener la sincronizacion, cierra esta ventana
echo o presiona Ctrl+C
echo.
echo ========================================
echo.

cd /d "%~dp0"

node sincronizacion-permanente.js

pause
