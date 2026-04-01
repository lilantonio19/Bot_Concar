# Script de PowerShell para desinstalar la sincronización permanente del auto-inicio
# Ejecutar como Administrador

Write-Host "========================================" -ForegroundColor Cyan
Write-Host "DESINSTALAR SINCRONIZACION AUTO-INICIO" -ForegroundColor Cyan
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

Write-Host "Eliminando tarea programada..." -ForegroundColor Yellow
Write-Host ""

try {
    # Verificar si la tarea existe
    $taskExists = Get-ScheduledTask -TaskName "SincronizacionGoogleCloud" -ErrorAction SilentlyContinue
    
    if ($taskExists) {
        # Eliminar la tarea
        Unregister-ScheduledTask -TaskName "SincronizacionGoogleCloud" -Confirm:$false
        
        Write-Host ""
        Write-Host "========================================" -ForegroundColor Green
        Write-Host "DESINSTALACION COMPLETADA" -ForegroundColor Green
        Write-Host "========================================" -ForegroundColor Green
        Write-Host ""
        Write-Host "✅ La sincronización ya no se ejecutará" -ForegroundColor Green
        Write-Host "   automáticamente al iniciar Windows." -ForegroundColor Green
        Write-Host ""
    } else {
        Write-Host ""
        Write-Host "⚠️  La tarea programada no existe." -ForegroundColor Yellow
        Write-Host "   No hay nada que desinstalar." -ForegroundColor Yellow
        Write-Host ""
    }
} catch {
    Write-Host ""
    Write-Host "========================================" -ForegroundColor Red
    Write-Host "ERROR EN LA DESINSTALACION" -ForegroundColor Red
    Write-Host "========================================" -ForegroundColor Red
    Write-Host ""
    Write-Host "❌ No se pudo eliminar la tarea programada:" -ForegroundColor Red
    Write-Host "   $($_.Exception.Message)" -ForegroundColor Red
    Write-Host ""
}

Write-Host "Presiona cualquier tecla para salir..."
$null = $Host.UI.RawUI.ReadKey("NoEcho,IncludeKeyDown")
