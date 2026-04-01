@echo off
setlocal enabledelayedexpansion
title ACTIVAR TODO - Sincronizacion Completa

:: Ejecutar como admin para tarea programada: ACTIVAR-TODO.bat admin
net session 1>nul 2>&1
if errorlevel 1 (
    echo [INFO] Para crear tarea de auto-inicio, ejecuta como Administrador.
    echo        Clic derecho en este archivo - Ejecutar como administrador
    echo.
)
echo ############################################################
echo #  ACTIVAR TODO - Sincronizacion Google Cloud COMPLETA
echo ############################################################
echo.
echo  Este script activa TODO:
echo   - Sincronizacion permanente (espejo exacto Cloud = Local)
echo   - Auto-inicio al encender Windows
echo   - Watchdog (reinicio automatico si falla)
echo   - Sincronizacion inmediata AHORA
echo.
echo ############################################################
echo.

cd /d "%~dp0"

echo [1/6] Deteniendo sincronizacion anterior...
del /q "%~dp0.sincronizacion.lock" 2>nul
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0_detener-procesos-sync.ps1"
powershell -NoProfile -Command "Start-Sleep -Seconds 2"
echo       Listo.
echo.

echo [2/6] Sincronizando AHORA (espejo exacto)...
node sincronizar-espejo-exacto.js
echo.

echo [3/6] Configurando auto-inicio (siempre activo al encender Windows)...
schtasks /Delete /TN "SincronizacionGoogleCloud" /F 1>nul 2>&1
schtasks /Delete /TN "WatchdogSincronizacion" /F 1>nul 2>&1
powershell -NoProfile -Command "Start-Sleep -Seconds 1"
schtasks /Create /TN "WatchdogSincronizacion" /TR "wscript.exe \"%~dp0iniciar-watchdog-fondo.vbs\"" /SC ONLOGON /RU "%USERNAME%" /F
if %ERRORLEVEL% EQU 0 (
    echo       Tarea programada creada - se ejecutara al iniciar Windows
    schtasks /Change /TN "WatchdogSincronizacion" /ENABLE 1>nul 2>&1
    schtasks /Change /TN "WatchdogSincronizacion" /RL HIGHEST 1>nul 2>&1
) else (
    echo       Tarea programada: Error (ejecuta como Admin para auto-inicio)
    echo       Agregando a carpeta Inicio como alternativa...
    powershell -NoProfile -Command "$s = New-Object -ComObject WScript.Shell; $w = $s.CreateShortcut([Environment]::GetFolderPath('Startup') + '\Sincronizacion-Cloud.lnk'); $w.TargetPath = 'wscript.exe'; $w.Arguments = '\"%~dp0iniciar-watchdog-fondo.vbs\"'; $w.WorkingDirectory = '%~dp0'; $w.Save()"
    if exist "%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup\Sincronizacion-Cloud.lnk" (
        echo       Acceso directo en Inicio: se ejecutara al iniciar sesion
    )
)
echo.

echo [4/6] Iniciando Watchdog (monitor + sincronizacion)...
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0_iniciar-watchdog.ps1"
powershell -NoProfile -Command "Start-Sleep -Seconds 5"
echo.

echo [5/6] Verificando que todo este activo...
set ENCONTRADO=0
for /f %%i in ('powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0_verificar-procesos.ps1" 2^>nul') do (
    echo       Proceso Node activo - PID: %%i
    set ENCONTRADO=1
)
if %ENCONTRADO% == 0 (
    echo       Iniciando sincronizacion directa...
    powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0_iniciar-sincronizacion.ps1"
    powershell -NoProfile -Command "Start-Sleep -Seconds 3"
)
echo.

echo [6/6] Estado final...
schtasks /Query /TN "WatchdogSincronizacion" /FO LIST 2>nul | findstr /I "Status" 2>nul
echo.

echo ############################################################
echo #  TODO ACTIVADO - SINCRONIZACION PERMANENTE
echo ############################################################
echo.
echo  REGLA: Cloud = fuente de verdad
echo    - Subes a Cloud  = APARECE en C:\Extraccion_excel_Validadas
echo    - Borras de Cloud = DESAPARECE de C:\Extraccion_excel_Validadas
echo.
echo  Sincronizacion: ACTIVA (cada 3 segundos)
echo  Auto-inicio:   ACTIVO (al encender Windows)
echo  Watchdog:      ACTIVO (reinicia si falla)
echo.
echo  Para verificar: verificar-sincronizacion.bat
echo  Para detener:   detener-sincronizacion.bat
echo.
echo ############################################################
echo.
if "%~1"=="" pause
