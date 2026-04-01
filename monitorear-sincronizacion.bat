@echo off
echo ================================================================
echo MONITOREANDO SINCRONIZACION EN TIEMPO REAL
echo ================================================================
echo.
echo Este script monitoreara la carpeta C:\Extraccion_excel_Validadas
echo y mostrara cuando aparezcan archivos nuevos.
echo.
echo Presiona Ctrl+C para detener el monitoreo.
echo.
echo ================================================================
echo.

cd /d "%~dp0"

:monitoreo
set CANTIDAD_ANTES=0
for %%f in ("C:\Extraccion_excel_Validadas\*.xlsx") do (
    set /a CANTIDAD_ANTES+=1
)

timeout /t 5 /nobreak >NUL

set CANTIDAD_DESPUES=0
for %%f in ("C:\Extraccion_excel_Validadas\*.xlsx") do (
    set /a CANTIDAD_DESPUES+=1
)

if %CANTIDAD_DESPUES% GTR %CANTIDAD_ANTES% (
    echo [%TIME%] ✓ NUEVO ARCHIVO DETECTADO!
    echo    Archivos antes: %CANTIDAD_ANTES%
    echo    Archivos ahora: %CANTIDAD_DESPUES%
    echo.
    dir /B "C:\Extraccion_excel_Validadas\*.xlsx" | findstr /V /C:"factura_E001"
    echo.
)

echo [%TIME%] Monitoreando... (Archivos: %CANTIDAD_DESPUES%)
goto :monitoreo

