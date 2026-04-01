@echo off
echo ===============================================================
echo ESTABLECIENDO CONEXION CON CARPETA C:\Extraccion_excel_Validadas
echo ===============================================================
echo.

node establecer-conexion-carpeta.js

if %ERRORLEVEL% EQU 0 (
    echo.
    echo ===============================================================
    echo CONEXION ESTABLECIDA CORRECTAMENTE
    echo El bot puede usar la carpeta C:\Extraccion_excel_Validadas
    echo ===============================================================
) else (
    echo.
    echo ===============================================================
    echo ERROR AL ESTABLECER CONEXION
    echo ===============================================================
)

pause

