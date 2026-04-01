@echo off
echo ========================================
echo Configurando Auto-Inicio
echo Sincronizacion Extraccion Excel
echo ========================================
echo.
echo Este script configurara la sincronizacion
echo para que se ejecute automaticamente al
echo iniciar Windows.
echo.
echo IMPORTANTE: Debes ejecutar esto como
echo Administrador (clic derecho - Ejecutar
echo como administrador)
echo.
pause

powershell -ExecutionPolicy Bypass -File "%~dp0configurar-auto-inicio.ps1"

pause

