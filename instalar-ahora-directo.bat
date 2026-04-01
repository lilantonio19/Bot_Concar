@echo off
echo ========================================
echo INSTALANDO SINCRONIZACION PERMANENTE
echo ========================================
echo.

cd /d "%~dp0"

echo Verificando archivos...
if not exist "iniciar-sincronizacion-permanente-fondo.vbs" (
    echo ERROR: No se encontro el archivo iniciar-sincronizacion-permanente-fondo.vbs
    pause
    exit /b 1
)

echo.
echo Eliminando tarea anterior si existe...
schtasks /Delete /TN "SincronizacionGoogleCloud" /F >nul 2>&1

echo.
echo Creando tarea programada...
echo.

set "VBS_PATH=%~dp0iniciar-sincronizacion-permanente-fondo.vbs"
set "VBS_PATH=%VBS_PATH:\=\\%"

schtasks /Create /TN "SincronizacionGoogleCloud" /TR "wscript.exe \"%~dp0iniciar-sincronizacion-permanente-fondo.vbs\"" /SC ONLOGON /F

if %ERRORLEVEL% EQU 0 (
    echo.
    echo ========================================
    echo INSTALACION COMPLETADA
    echo ========================================
    echo.
    echo La sincronizacion se ejecutara automaticamente
    echo cada vez que inicies Windows.
    echo.
    echo Para desinstalar, ejecuta:
    echo desinstalar-sincronizacion-auto-inicio.bat
    echo.
    
    echo Verificando tarea...
    schtasks /Query /TN "SincronizacionGoogleCloud" >nul 2>&1
    if %ERRORLEVEL% EQU 0 (
        echo Tarea verificada y lista para ejecutarse.
        echo.
    )
) else (
    echo.
    echo ========================================
    echo ERROR EN LA INSTALACION
    echo ========================================
    echo.
    echo No se pudo crear la tarea programada.
    echo.
    echo IMPORTANTE: Ejecuta este script como Administrador.
    echo Clic derecho en el archivo -^> Ejecutar como administrador
    echo.
)

pause
