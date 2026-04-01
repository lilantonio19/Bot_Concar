@echo off
REM Este script debe ejecutarse como Administrador
REM Clic derecho -> Ejecutar como administrador

echo ========================================
echo Configurando Tarea Programada
echo Sincronizacion Extraccion Excel
echo ========================================
echo.

set "TASK_NAME=Sincronizacion Extraccion Excel"
set "SCRIPT_PATH=%~dp0sincronizacion-tiempo-real.js"
set "NODE_PATH=C:\Program Files\nodejs\node.exe"

echo Verificando Node.js...
if not exist "%NODE_PATH%" (
    echo ERROR: Node.js no encontrado en %NODE_PATH%
    echo Por favor instala Node.js primero.
    pause
    exit /b 1
)

echo OK: Node.js encontrado
echo.

echo Verificando script...
if not exist "%SCRIPT_PATH%" (
    echo ERROR: Script no encontrado: %SCRIPT_PATH%
    pause
    exit /b 1
)

echo OK: Script encontrado
echo.

echo Eliminando tarea existente si existe...
schtasks /Delete /TN "%TASK_NAME%" /F >nul 2>&1

echo Creando tarea programada...
schtasks /Create /TN "%TASK_NAME%" /TR "\"%NODE_PATH%\" \"%SCRIPT_PATH%\"" /SC ONLOGON /RL HIGHEST /F

if %ERRORLEVEL% EQU 0 (
    echo.
    echo ========================================
    echo OK: Tarea creada exitosamente!
    echo ========================================
    echo.
    echo La sincronizacion se iniciara automaticamente al iniciar Windows
    echo.
    echo Para iniciar ahora, ejecuta:
    echo   schtasks /Run /TN "%TASK_NAME%"
    echo.
    echo Para ver el estado:
    echo   schtasks /Query /TN "%TASK_NAME%"
    echo.
) else (
    echo.
    echo ========================================
    echo ERROR: No se pudo crear la tarea
    echo ========================================
    echo.
    echo Asegurate de ejecutar este script como Administrador
    echo Clic derecho -^> Ejecutar como administrador
    echo.
)

pause

