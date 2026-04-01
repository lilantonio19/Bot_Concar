@echo off
echo ========================================
echo INSTALAR SINCRONIZACION EN AUTO-INICIO
echo ========================================
echo.
echo Este script instalara la sincronizacion permanente
echo para que se ejecute automaticamente al iniciar Windows.
echo.
echo Presiona cualquier tecla para continuar...
pause > nul

cd /d "%~dp0"

echo.
echo Creando tarea programada...
echo.

REM Crear una tarea programada que se ejecute al iniciar Windows
schtasks /Create /TN "SincronizacionGoogleCloud" /TR "%~dp0iniciar-sincronizacion-permanente-fondo.vbs" /SC ONLOGON /RU SYSTEM /F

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
) else (
    echo.
    echo ========================================
    echo ERROR EN LA INSTALACION
    echo ========================================
    echo.
    echo No se pudo crear la tarea programada.
    echo Asegurate de ejecutar este script como Administrador.
    echo.
)

pause
