# Script de PowerShell para instalar la sincronización permanente en auto-inicio
# Ejecutar como Administrador

Write-Host "========================================" -ForegroundColor Cyan
Write-Host "INSTALAR SINCRONIZACION EN AUTO-INICIO" -ForegroundColor Cyan
Write-Host "========================================" -ForegroundColor Cyan
Write-Host ""

# Verificar si se ejecuta como Administrador
$isAdmin = ([Security.Principal.WindowsPrincipal] [Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)

if (-not $isAdmin) {
    Write-Host "⚠️  Este script requiere permisos de Administrador" -ForegroundColor Yellow
    Write-Host "   Por favor, ejecuta este script como Administrador" -ForegroundColor Yellow
    Write-Host ""
    Write-Host "Presiona cualquier tecla para salir..."
    $null = $Host.UI.RawUI.ReadKey("NoEcho,IncludeKeyDown")
    exit 1
}

# Obtener la ruta del script actual
$scriptPath = Split-Path -Parent $MyInvocation.MyCommand.Path
$vbsPath = Join-Path $scriptPath "iniciar-sincronizacion-permanente-fondo.vbs"

# Verificar que el archivo VBS existe
if (-not (Test-Path $vbsPath)) {
    Write-Host "❌ Error: No se encontró el archivo:" -ForegroundColor Red
    Write-Host "   $vbsPath" -ForegroundColor Red
    Write-Host ""
    Write-Host "Presiona cualquier tecla para salir..."
    $null = $Host.UI.RawUI.ReadKey("NoEcho,IncludeKeyDown")
    exit 1
}

Write-Host "📁 Ruta del script: $vbsPath" -ForegroundColor Green
Write-Host ""
Write-Host "Creando tarea programada..." -ForegroundColor Yellow
Write-Host ""

# Eliminar la tarea si ya existe
$taskExists = Get-ScheduledTask -TaskName "SincronizacionGoogleCloud" -ErrorAction SilentlyContinue
if ($taskExists) {
    Write-Host "⚠️  La tarea ya existe. Eliminando versión anterior..." -ForegroundColor Yellow
    Unregister-ScheduledTask -TaskName "SincronizacionGoogleCloud" -Confirm:$false -ErrorAction SilentlyContinue
}

# Crear la acción (ejecutar el script VBS)
$action = New-ScheduledTaskAction -Execute "wscript.exe" -Argument "`"$vbsPath`""

# Crear el trigger (al iniciar sesión)
$trigger = New-ScheduledTaskTrigger -AtLogOn

# Configurar las opciones de la tarea
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -RunOnlyIfNetworkAvailable

# Crear la tarea programada
try {
    Register-ScheduledTask -TaskName "SincronizacionGoogleCloud" -Action $action -Trigger $trigger -Settings $settings -Description "Sincronización permanente de Google Cloud Storage con C:\Extraccion_excel_Validadas" -RunLevel Highest
    
    Write-Host ""
    Write-Host "========================================" -ForegroundColor Green
    Write-Host "INSTALACION COMPLETADA" -ForegroundColor Green
    Write-Host "========================================" -ForegroundColor Green
    Write-Host ""
    Write-Host "✅ La sincronización se ejecutará automáticamente" -ForegroundColor Green
    Write-Host "   cada vez que inicies Windows." -ForegroundColor Green
    Write-Host ""
    Write-Host "📝 Para desinstalar, ejecuta:" -ForegroundColor Cyan
    Write-Host "   desinstalar-sincronizacion-auto-inicio.bat" -ForegroundColor Cyan
    Write-Host ""
    Write-Host "🔄 La sincronización comenzará en el próximo inicio de sesión." -ForegroundColor Yellow
    Write-Host "   Para iniciarla ahora, ejecuta:" -ForegroundColor Yellow
    Write-Host "   iniciar-sincronizacion-permanente-fondo.vbs" -ForegroundColor Yellow
    Write-Host ""
} catch {
    Write-Host ""
    Write-Host "========================================" -ForegroundColor Red
    Write-Host "ERROR EN LA INSTALACION" -ForegroundColor Red
    Write-Host "========================================" -ForegroundColor Red
    Write-Host ""
    Write-Host "❌ No se pudo crear la tarea programada:" -ForegroundColor Red
    Write-Host "   $($_.Exception.Message)" -ForegroundColor Red
    Write-Host ""
}

Write-Host "Presiona cualquier tecla para salir..."
$null = $Host.UI.RawUI.ReadKey("NoEcho,IncludeKeyDown")
