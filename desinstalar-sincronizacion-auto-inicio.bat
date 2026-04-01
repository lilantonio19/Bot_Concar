@echo off
echo ========================================
echo DESINSTALAR SINCRONIZACION AUTO-INICIO
echo ========================================
echo.
echo Este script desinstalara la sincronizacion
echo del auto-inicio de Windows.
echo.
echo Presiona cualquier tecla para continuar...
pause > nul

echo.
echo Eliminando tarea programada...
echo.

schtasks /Delete /TN "SincronizacionGoogleCloud" /F

if %ERRORLEVEL% EQU 0 (
    echo.
    echo ========================================
    echo DESINSTALACION COMPLETADA
    echo ========================================
    echo.
    echo La sincronizacion ya no se ejecutara
    echo automaticamente al iniciar Windows.
    echo.
) else (
    echo.
    echo ========================================
    echo ERROR EN LA DESINSTALACION
    echo ========================================
    echo.
    echo No se pudo eliminar la tarea programada.
    echo Es posible que la tarea no exista.
    echo.
)

pause
