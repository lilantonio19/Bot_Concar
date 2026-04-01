@echo off
cd /d "%~dp0"
echo.
echo Sincronizando Cloud (Extraccion_excel_Validadas) -^> C:\Extraccion_excel_Validadas
echo.
node sincronizar-espejo-exacto.js
echo.
pause
