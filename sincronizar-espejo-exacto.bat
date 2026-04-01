@echo off
cd /d "%~dp0"
echo.
echo Sincronizando C:\Extraccion_excel_Validadas para que sea IGUAL a Google Cloud...
echo.
node sincronizar-espejo-exacto.js
echo.
pause
