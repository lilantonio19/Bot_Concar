@echo off
echo ========================================
echo Sincronizacion en Tiempo Real
echo Extraccion_excel_Validadas
echo ========================================
echo.
echo Iniciando sincronizacion automatica...
echo Presiona Ctrl+C para detener
echo.

cd /d "%~dp0"
node sincronizacion-tiempo-real.js

pause

