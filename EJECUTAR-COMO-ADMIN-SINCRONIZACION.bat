@echo off
:: Verificar si se ejecuta como administrador
net session >nul 2>&1
if %errorLevel% neq 0 (
    echo ================================================================
    echo REQUIERE PERMISOS DE ADMINISTRADOR
    echo ================================================================
    echo.
    echo Este script necesita ejecutarse como Administrador.
    echo Se abrira una nueva ventana con permisos elevados.
    echo.
    pause
    
    :: Ejecutar como administrador
    powershell -Command "Start-Process -FilePath '%~f0' -Verb RunAs"
    exit /b
)

echo ================================================================
echo CONFIGURANDO SINCRONIZACION PERMANENTE
echo ================================================================
echo.

cd /d "%~dp0"

echo [1/3] Configurando tarea programada para auto-inicio...
powershell -ExecutionPolicy Bypass -File "configurar-auto-inicio.ps1"

echo.
echo [2/3] Verificando si la sincronizacion esta ejecutandose...
tasklist /FI "IMAGENAME eq node.exe" 2>NUL | find /I "node.exe" >NUL
if %ERRORLEVEL% == 0 (
    echo La sincronizacion ya esta ejecutandose.
) else (
    echo [3/3] Iniciando sincronizacion...
    start /B node sincronizacion-tiempo-real.js
    echo Sincronizacion iniciada.
)

echo.
echo ================================================================
echo CONFIGURACION COMPLETADA
echo ================================================================
echo.
echo La sincronizacion esta configurada para ejecutarse
echo automaticamente al iniciar Windows.
echo.
echo Para detener la sincronizacion:
echo    detener-sincronizacion.bat
echo.
echo Para verificar el estado:
echo    verificar-sincronizacion.bat
echo.
pause

