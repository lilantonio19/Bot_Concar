@echo off
echo ================================================================
echo DESINSTALAR AVG ANTIVIRUS
echo ================================================================
echo.

REM Buscar y desinstalar AVG usando wmic
echo Buscando AVG Antivirus...
wmic product where "name like '%%AVG%%'" get name,version

echo.
echo Intentando desinstalar AVG...
wmic product where "name like '%%AVG%%'" call uninstall /nointeractive

echo.
echo ================================================================
echo Si AVG no se desinstalo automaticamente, puedes desinstalarlo
echo manualmente desde Panel de Control - Programas y caracteristicas
echo ================================================================
pause

