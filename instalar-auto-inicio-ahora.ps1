# Script para instalar la sincronización permanente en auto-inicio
# Requiere ejecutarse como Administrador

$ErrorActionPreference = "Stop"

Write-Host "========================================" -ForegroundColor Cyan
Write-Host "INSTALANDO SINCRONIZACION PERMANENTE" -ForegroundColor Cyan
Write-Host "========================================" -ForegroundColor Cyan
Write-Host ""

# Verificar si se ejecuta como Administrador
$isAdmin = ([Security.Principal.WindowsPrincipal] [Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)

if (-not $isAdmin) {
    Write-Host "⚠️  Este script requiere permisos de Administrador" -ForegroundColor Yellow
    Write-Host "   Solicitando permisos..." -ForegroundColor Yellow
    Write-Host ""
    
    # Relanzar como administrador
    $scriptPath = $MyInvocation.MyCommand.Path
    Start-Process powershell -Verb RunAs -ArgumentList "-NoProfile -ExecutionPolicy Bypass -File `"$scriptPath`"" -Wait
    exit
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
    Start-Sleep -Seconds 1
}

try {
    # Crear la acción (ejecutar el script VBS)
    $action = New-ScheduledTaskAction -Execute "wscript.exe" -Argument "`"$vbsPath`""
    
    # Crear el trigger (al iniciar sesión)
    $trigger = New-ScheduledTaskTrigger -AtLogOn
    
    # Configurar las opciones de la tarea
    $settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable
    
    # Crear el principal (ejecutar con los privilegios del usuario actual)
    $principal = New-ScheduledTaskPrincipal -UserId $env:USERNAME -LogonType Interactive -RunLevel Highest
    
    # Crear la tarea programada
    Register-ScheduledTask -TaskName "SincronizacionGoogleCloud" -Action $action -Trigger $trigger -Settings $settings -Principal $principal -Description "Sincronización permanente de Google Cloud Storage con C:\Extraccion_excel_Validadas" | Out-Null
    
    Write-Host ""
    Write-Host "========================================" -ForegroundColor Green
    Write-Host "✅ INSTALACION COMPLETADA" -ForegroundColor Green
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
    
    # Verificar que la tarea se creó correctamente
    $verificarTarea = Get-ScheduledTask -TaskName "SincronizacionGoogleCloud" -ErrorAction SilentlyContinue
    if ($verificarTarea) {
        Write-Host "✅ Tarea verificada y lista para ejecutarse" -ForegroundColor Green
        Write-Host ""
    }
    
} catch {
    Write-Host ""
    Write-Host "========================================" -ForegroundColor Red
    Write-Host "❌ ERROR EN LA INSTALACION" -ForegroundColor Red
    Write-Host "========================================" -ForegroundColor Red
    Write-Host ""
    Write-Host "❌ No se pudo crear la tarea programada:" -ForegroundColor Red
    Write-Host "   $($_.Exception.Message)" -ForegroundColor Red
    Write-Host ""
    Write-Host "Detalles técnicos:" -ForegroundColor Yellow
    Write-Host $_.Exception | Format-List -Force
    Write-Host ""
}

Write-Host "Presiona cualquier tecla para salir..."
$null = $Host.UI.RawUI.ReadKey("NoEcho,IncludeKeyDown")
