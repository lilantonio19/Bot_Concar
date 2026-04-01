@echo off
echo ========================================
echo INSTALACION COMPLETA - SINCRONIZACION PERMANENTE
echo ========================================
echo.
echo Este script instalara:
echo 1. Sincronizacion permanente con auto-recuperacion
echo 2. Watchdog para monitoreo continuo
echo 3. Tarea programada para auto-inicio en Windows
echo.
echo Presiona cualquier tecla para continuar...
pause > nul

cd /d "%~dp0"

echo.
echo ========================================
echo PASO 1: Eliminando tarea anterior (si existe)
echo ========================================
schtasks /Delete /TN "SincronizacionGoogleCloud" /F >nul 2>&1
schtasks /Delete /TN "WatchdogSincronizacion" /F >nul 2>&1
timeout /t 2 /nobreak >nul

echo.
echo ========================================
echo PASO 2: Creando tarea programada principal
echo ========================================
echo.

REM Crear tarea para el watchdog (que monitorea la sincronizacion)
schtasks /Create /TN "WatchdogSincronizacion" /TR "wscript.exe \"%~dp0iniciar-watchdog-fondo.vbs\"" /SC ONLOGON /RU "%USERNAME%" /F

if %ERRORLEVEL% EQU 0 (
    echo ✅ Tarea Watchdog creada exitosamente
) else (
    echo ❌ Error al crear tarea Watchdog
    echo Asegurate de ejecutar como Administrador
    pause
    exit /b 1
)

echo.
echo ========================================
echo PASO 3: Configurando propiedades de la tarea
echo ========================================
echo.

REM Configurar para que se ejecute incluso si el usuario no está conectado
schtasks /Change /TN "WatchdogSincronizacion" /ENABLE
schtasks /Change /TN "WatchdogSincronizacion" /RL HIGHEST

echo.
echo ========================================
echo INSTALACION COMPLETADA
echo ========================================
echo.
echo ✅ La sincronizacion permanente esta instalada y configurada.
echo.
echo CARACTERISTICAS:
echo - Auto-inicio al iniciar Windows
echo - Auto-recuperacion ante errores
echo - Watchdog que monitorea continuamente
echo - Reinicio automatico si el proceso se cierra
echo.
echo La sincronizacion se ejecutara automaticamente
echo cada vez que inicies Windows y se mantendra activa
echo de manera permanente.
echo.
echo Para verificar el estado:
echo - Logs: sincronizacion-permanente.log
echo - Watchdog: watchdog-sincronizacion.log
echo.
echo Para desinstalar, ejecuta:
echo desinstalar-sincronizacion-permanente-completo.bat
echo.
pause
