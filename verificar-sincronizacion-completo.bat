@echo off
echo ========================================
echo VERIFICACION DE SINCRONIZACION
echo ========================================
echo.

echo [1/4] Verificando procesos activos...
tasklist | findstr /i "node wscript" >nul
if %ERRORLEVEL% EQU 0 (
    echo [OK] Procesos de sincronizacion activos
    tasklist | findstr /i "node wscript"
) else (
    echo [ADVERTENCIA] No se encontraron procesos activos
)
echo.

echo [2/4] Verificando tarea programada...
schtasks /Query /TN SincronizacionGoogleCloud >nul 2>&1
if %ERRORLEVEL% EQU 0 (
    echo [OK] Tarea programada instalada
    schtasks /Query /TN SincronizacionGoogleCloud /FO LIST | findstr /C:"Estado" /C:"Habilitado"
) else (
    echo [ERROR] Tarea programada NO encontrada
)
echo.

echo [3/4] Verificando carpeta local...
if exist "C:\Extraccion_excel_Validadas" (
    echo [OK] Carpeta local existe
    dir "C:\Extraccion_excel_Validadas" /b 2>nul | find /c /v "" >nul
    if %ERRORLEVEL% EQU 0 (
        for /f %%a in ('dir "C:\Extraccion_excel_Validadas" /b 2^>nul ^| find /c /v ""') do set TOTAL=%%a
        echo [OK] Total de archivos: %TOTAL%
    ) else (
        echo [INFO] Carpeta vacia
    )
) else (
    echo [ADVERTENCIA] Carpeta local no existe
)
echo.

echo [4/4] Verificando log de sincronizacion...
if exist "C:\BOTCONCAR\sincronizacion-permanente.log" (
    echo [OK] Log existe
    echo.
    echo Ultimas 10 lineas del log:
    echo ----------------------------------------
    powershell -Command "Get-Content 'C:\BOTCONCAR\sincronizacion-permanente.log' -Tail 10"
    echo ----------------------------------------
) else (
    echo [ADVERTENCIA] Log no encontrado
)
echo.

echo ========================================
echo VERIFICACION COMPLETADA
echo ========================================
pause
