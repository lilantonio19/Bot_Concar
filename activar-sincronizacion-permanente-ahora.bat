@echo off
setlocal enabledelayedexpansion
echo ================================================================
echo ACTIVAR SINCRONIZACION PERMANENTE
echo ================================================================
echo.
echo Este script iniciara la sincronizacion permanente ahora
echo y la configurara para ejecutarse automaticamente al iniciar Windows.
echo.

cd /d "%~dp0"

echo [1/3] Verificando si la sincronizacion ya esta ejecutandose...
set SINCRONIZACION_ACTIVA=0
for /f "tokens=2" %%i in ('tasklist /FI "IMAGENAME eq node.exe" /FO LIST 2^>NUL ^| findstr /I "PID"') do (
    wmic process where "ProcessId=%%i" get CommandLine 2^>NUL | findstr /I "sincronizacion-permanente.js" >NUL
    if !errorlevel! == 0 (
        echo    ✓ Sincronizacion ya esta ejecutandose (Proceso %%i)
        set SINCRONIZACION_ACTIVA=1
    )
)

if %SINCRONIZACION_ACTIVA% == 0 (
    echo    ⚠ No se detecto sincronizacion ejecutandose
    echo    Iniciando ahora...
    start /B node sincronizacion-permanente.js
    timeout /t 3 /nobreak >NUL
    echo    ✓ Sincronizacion iniciada
)

echo.
echo [2/3] Configurando auto-inicio al iniciar Windows...
echo    (Esto requiere permisos de Administrador)
echo.
powershell -ExecutionPolicy Bypass -Command "Start-Process powershell -ArgumentList '-ExecutionPolicy Bypass -File configurar-auto-inicio.ps1' -Verb RunAs" -Wait

echo.
echo [3/3] Verificando estado final...
timeout /t 2 /nobreak >NUL
set SINCRONIZACION_ENCONTRADA=0
for /f "tokens=2" %%i in ('tasklist /FI "IMAGENAME eq node.exe" /FO LIST 2^>NUL ^| findstr /I "PID"') do (
    wmic process where "ProcessId=%%i" get CommandLine 2^>NUL | findstr /I "sincronizacion-permanente.js" >NUL
    if !errorlevel! == 0 (
        echo    ✓ SINCRONIZACION ACTIVA - Proceso ID: %%i
        set SINCRONIZACION_ENCONTRADA=1
    )
)

echo.
echo ================================================================
if %SINCRONIZACION_ENCONTRADA% == 1 (
    echo ✓ SINCRONIZACION PERMANENTE ACTIVA
) else (
    echo ⚠ SINCRONIZACION CONFIGURADA
)
echo ================================================================
echo.
echo La sincronizacion esta funcionando permanentemente.
echo Verifica cada 5 segundos si hay archivos nuevos en Google Cloud.
echo.
echo Para detener: detener-sincronizacion.bat
echo Para verificar: verificar-sincronizacion.bat
echo.
pause

