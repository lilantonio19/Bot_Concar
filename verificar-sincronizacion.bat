@echo off
echo ================================================================
echo VERIFICAR ESTADO DE SINCRONIZACION
echo ================================================================
echo.

cd /d "%~dp0"

echo [1] Verificando procesos de Node.js ejecutandose...
echo.
tasklist /FI "IMAGENAME eq node.exe" /FO TABLE 2>NUL | find /I "node.exe" >NUL
if %ERRORLEVEL% == 0 (
    echo ✓ Hay procesos de Node.js ejecutandose
    echo.
    tasklist /FI "IMAGENAME eq node.exe" /FO TABLE
) else (
    echo ✗ No hay procesos de Node.js ejecutandose
    echo   La sincronizacion NO esta activa
)

echo.
echo [2] Verificando tarea programada...
echo.
powershell -Command "Get-ScheduledTask | Where-Object {$_.TaskName -like '*Sincronizacion*' -or $_.TaskName -like '*Extraccion*'} | Select-Object TaskName, State, LastRunTime | Format-Table -AutoSize"

echo.
echo [3] Verificando carpeta local...
echo.
if exist "C:\Extraccion_excel_Validadas" (
    echo ✓ Carpeta local existe: C:\Extraccion_excel_Validadas
    dir "C:\Extraccion_excel_Validadas" /B 2>NUL | find /C /V "" > temp_count.txt
    set /p file_count=<temp_count.txt
    del temp_count.txt
    echo   Archivos encontrados: %file_count%
) else (
    echo ✗ Carpeta local NO existe: C:\Extraccion_excel_Validadas
)

echo.
echo [4] Verificando archivo de log...
echo.
if exist "sincronizacion-permanente.log" (
    echo ✓ Archivo de log existe: sincronizacion-permanente.log
    echo   Ultimas lineas del log:
    echo   ----------------------------------------
    powershell -Command "Get-Content sincronizacion-permanente.log -Tail 10"
    echo   ----------------------------------------
) else if exist "sincronizacion.log" (
    echo ✓ Archivo de log existe: sincronizacion.log
    powershell -Command "Get-Content sincronizacion.log -Tail 5"
) else (
    echo ⚠ Archivo de log no encontrado (puede ser normal si no se ha ejecutado la sincronizacion)
)

echo.
echo ================================================================
echo VERIFICACION COMPLETADA
echo ================================================================
echo.
echo Para diagnostico detallado (cloud vs local): diagnostico-sincronizacion.bat
echo.
pause

