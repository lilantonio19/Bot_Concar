@echo off
cd /d "%~dp0"
schtasks /Create /TN "SincronizacionGoogleCloud" /TR "wscript.exe \"%~dp0iniciar-sincronizacion-permanente-fondo.vbs\"" /SC ONLOGON /F
if %ERRORLEVEL% EQU 0 (
    echo.
    echo ========================================
    echo AUTO-INICIO INSTALADO CORRECTAMENTE
    echo ========================================
    echo.
    echo La sincronizacion se ejecutara automaticamente
    echo cada vez que inicies Windows.
    echo.
) else (
    echo.
    echo ========================================
    echo ERROR EN LA INSTALACION
    echo ========================================
    echo.
    echo Ejecuta este script como Administrador.
    echo.
)
pause
