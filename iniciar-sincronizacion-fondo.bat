@echo off
setlocal enabledelayedexpansion
echo ================================================================
echo INICIANDO SINCRONIZACION PERMANENTE
echo ================================================================
echo.

cd /d "%~dp0"

REM Verificar si ya hay una instancia ejecutandose
echo [1/2] Verificando si la sincronizacion ya esta ejecutandose...
for /f "tokens=2" %%i in ('tasklist /FI "IMAGENAME eq node.exe" /FO LIST 2^>NUL ^| findstr /I "PID"') do (
    wmic process where "ProcessId=%%i" get CommandLine 2>NUL | findstr /I "sincronizacion-permanente.js" >NUL
    if !errorlevel! == 0 (
        echo    ✓ Sincronizacion ya esta ejecutandose (Proceso %%i)
        echo    No se iniciara otra instancia.
        echo.
        goto :verificar
    )
)

REM Iniciar en segundo plano
echo [2/2] Iniciando sincronizacion permanente en segundo plano...
start /B node sincronizacion-permanente.js

timeout /t 2 /nobreak >NUL

:verificar
echo Verificando estado...
for /f "tokens=2" %%i in ('tasklist /FI "IMAGENAME eq node.exe" /FO LIST 2^>NUL ^| findstr /I "PID"') do (
    wmic process where "ProcessId=%%i" get CommandLine 2>NUL | findstr /I "sincronizacion-permanente.js" >NUL
    if !errorlevel! == 0 (
        echo    ✓ SINCRONIZACION ACTIVA - Proceso ID: %%i
        echo.
        echo ================================================================
        echo ✓ SINCRONIZACION PERMANENTE ACTIVA
        echo ================================================================
        echo.
        echo La sincronizacion esta funcionando en segundo plano.
        echo Verifica cada 10 segundos si hay archivos nuevos en Google Cloud.
        echo.
        echo Para detener: detener-sincronizacion.bat
        echo Para verificar: verificar-sincronizacion.bat
        echo.
        goto :fin
    )
)

echo    ⚠ No se pudo verificar la sincronizacion
echo    Pero deberia estar ejecutandose en segundo plano.
echo.

:fin
pause

