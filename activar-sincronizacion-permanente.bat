@echo off
setlocal enabledelayedexpansion
echo ================================================================
echo ACTIVAR SINCRONIZACION PERMANENTE
echo ================================================================
echo.
echo Este script configurara la sincronizacion para ejecutarse
echo automaticamente al iniciar Windows y la iniciara ahora.
echo.
echo IMPORTANTE: Se abrira una ventana de Administrador
echo.

cd /d "%~dp0"

REM Verificar si ya hay sincronizacion ejecutandose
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
    echo    Se iniciara ahora...
)

echo.
echo [2/3] Configurando tarea programada (requiere Administrador)...
powershell -ExecutionPolicy Bypass -Command "Start-Process powershell -ArgumentList '-ExecutionPolicy Bypass -File configurar-auto-inicio.ps1' -Verb RunAs -Wait"

echo.
echo [3/3] Iniciando sincronizacion ahora...
start /B node sincronizacion-permanente.js

timeout /t 3 /nobreak >NUL

echo.
echo Verificando estado...
for /f "tokens=2" %%i in ('tasklist /FI "IMAGENAME eq node.exe" /FO LIST ^| findstr /I "PID"') do (
    wmic process where "ProcessId=%%i" get CommandLine 2>NUL | findstr /I "sincronizacion-permanente.js" >NUL
    if !errorlevel! == 0 (
        echo    ✓ SINCRONIZACION ACTIVA - Proceso ID: %%i
        set SINCRONIZACION_ENCONTRADA=1
    )
)

if not defined SINCRONIZACION_ENCONTRADA (
    echo    ⚠ No se pudo verificar la sincronizacion
    echo    Pero se configuro para ejecutarse automaticamente al iniciar Windows
)

echo.
echo ================================================================
echo CONFIGURACION COMPLETADA
echo ================================================================
echo.
echo La sincronizacion esta configurada para:
echo   • Ejecutarse automaticamente al iniciar Windows
echo   • Reiniciarse automaticamente si falla
echo   • Mantenerse activa permanentemente
echo.
echo Carpeta local: C:\Extraccion_excel_Validadas
echo Carpeta cloud: gs://stage_cifra_agente-contabl/Extraccion_excel_Validadas
echo.
echo Para verificar el estado, ejecuta: verificar-sincronizacion.bat
echo Para detener, ejecuta: detener-sincronizacion.bat
echo.
pause
