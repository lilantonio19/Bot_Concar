# Script para configurar directamente sin problemas de ejecucion
# Este script se ejecuta con -ExecutionPolicy Bypass

$scriptPath = Join-Path $PSScriptRoot "sincronizacion-tiempo-real.js"
$nodePath = (Get-Command node).Source
$taskName = "Sincronizacion Extraccion Excel"
$description = "Sincronizacion automatica en tiempo real entre Google Cloud Storage y C:\Extraccion_excel_Validadas"

Write-Host "Configurando Auto-Inicio..." -ForegroundColor Cyan
Write-Host ""

# Verificar Node.js
if (-not $nodePath) {
    Write-Host "ERROR: Node.js no encontrado" -ForegroundColor Red
    exit 1
}

Write-Host "OK: Node.js encontrado" -ForegroundColor Green

# Verificar script
if (-not (Test-Path $scriptPath)) {
    Write-Host "ERROR: Script no encontrado" -ForegroundColor Red
    exit 1
}

Write-Host "OK: Script encontrado" -ForegroundColor Green
Write-Host ""

# Eliminar tarea existente
$existingTask = Get-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue
if ($existingTask) {
    Write-Host "Eliminando tarea existente..." -ForegroundColor Yellow
    Unregister-ScheduledTask -TaskName $taskName -Confirm:$false -ErrorAction SilentlyContinue
}

# Crear accion
$action = New-ScheduledTaskAction -Execute $nodePath -Argument "`"$scriptPath`"" -WorkingDirectory $PSScriptRoot

# Crear trigger
$trigger = New-ScheduledTaskTrigger -AtLogOn

# Crear principal
$principal = New-ScheduledTaskPrincipal -UserId "$env:USERDOMAIN\$env:USERNAME" -LogonType Interactive -RunLevel Highest

# Crear configuracion
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 1)

# Registrar tarea
try {
    Register-ScheduledTask -TaskName $taskName -Description $description -Action $action -Trigger $trigger -Principal $principal -Settings $settings -Force
    
    Write-Host "OK: Tarea creada exitosamente!" -ForegroundColor Green
    Write-Host ""
    Write-Host "La sincronizacion se iniciara automaticamente al iniciar Windows" -ForegroundColor Green
    Write-Host ""
    
    # Intentar iniciar ahora
    try {
        Start-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue
        Write-Host "OK: Sincronizacion iniciada ahora" -ForegroundColor Green
    } catch {
        Write-Host "INFO: La tarea se iniciara al reiniciar" -ForegroundColor Yellow
    }
    
} catch {
    Write-Host "ERROR: $_" -ForegroundColor Red
    Write-Host ""
    Write-Host "Necesitas ejecutar esto como Administrador" -ForegroundColor Yellow
    Write-Host "Clic derecho en PowerShell -> Ejecutar como administrador" -ForegroundColor Yellow
    exit 1
}

