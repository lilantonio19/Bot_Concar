@echo off
setlocal enabledelayedexpansion
echo ================================================================
echo DETENER SINCRONIZACION
echo ================================================================
echo.

cd /d "%~dp0"

echo [1/2] Deteniendo procesos de sincronizacion...
del /q "%~dp0.sincronizacion.lock" 2>nul
del /q "%~dp0.bot-concar-lote.lock" 2>nul
echo.

REM Buscar y detener procesos de Node.js (sincronizacion y watchdog)
powershell -NoProfile -Command "$procs = Get-CimInstance Win32_Process -Filter \"name='node.exe'\" -ErrorAction SilentlyContinue | Where-Object { $_.CommandLine -match 'sincronizacion|watchdog' }; foreach ($p in $procs) { Write-Host ('Deteniendo proceso ' + $p.ProcessId + '...'); Stop-Process -Id $p.ProcessId -Force -ErrorAction SilentlyContinue; Write-Host '  OK' }"

echo.
echo [2/2] Deteniendo tarea programada (si existe)...
powershell -Command "Get-ScheduledTask | Where-Object {$_.TaskName -match 'Sincronizacion|Watchdog|Extraccion'} | ForEach-Object { Stop-ScheduledTask -TaskName $_.TaskName -ErrorAction SilentlyContinue; Write-Host ('  ✓ Tarea detenida: ' + $_.TaskName) }; Write-Host '  ✓ Tareas programadas verificadas'"

echo.
echo ================================================================
echo SINCRONIZACION DETENIDA
echo ================================================================
echo.
echo Para iniciarla nuevamente, ejecuta:
echo    iniciar-sincronizacion.bat
echo    o
echo    iniciar-sincronizacion-fondo.bat
echo.
pause

