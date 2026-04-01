@echo off
echo ========================================
echo DESINSTALAR SINCRONIZACION PERMANENTE
echo ========================================
echo.
echo Este script eliminara:
echo 1. Tareas programadas de sincronizacion
echo 2. Procesos activos de sincronizacion
echo.
echo Presiona cualquier tecla para continuar...
pause > nul

cd /d "%~dp0"

echo.
echo Deteniendo procesos activos...
taskkill /F /IM node.exe /FI "WINDOWTITLE eq sincronizacion*" >nul 2>&1
timeout /t 2 /nobreak >nul

echo.
echo Eliminando tareas programadas...
schtasks /Delete /TN "SincronizacionGoogleCloud" /F >nul 2>&1
schtasks /Delete /TN "WatchdogSincronizacion" /F >nul 2>&1

echo.
echo ========================================
echo DESINSTALACION COMPLETADA
echo ========================================
echo.
echo Las tareas programadas han sido eliminadas.
echo Los procesos activos han sido detenidos.
echo.
pause
