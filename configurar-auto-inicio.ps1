# Script para configurar la sincronizacion automatica al inicio de Windows
# Ejecutar como administrador

$scriptPath = Join-Path $PSScriptRoot "sincronizacion-permanente.js"
$nodePath = (Get-Command node).Source
$taskName = "SincronizacionGoogleCloud"
$description = "Sincronizacion automatica en tiempo real entre Google Cloud Storage y C:\Extraccion_excel_Validadas"

Write-Host "========================================" -ForegroundColor Cyan
Write-Host "Configurando Auto-Inicio" -ForegroundColor Cyan
Write-Host "========================================" -ForegroundColor Cyan
Write-Host ""

# Verificar que Node.js esta instalado
if (-not $nodePath) {
    Write-Host "ERROR: Node.js no encontrado. Por favor instala Node.js primero." -ForegroundColor Red
    exit 1
}

Write-Host "OK: Node.js encontrado: $nodePath" -ForegroundColor Green

# Verificar que el script existe
if (-not (Test-Path $scriptPath)) {
    Write-Host "ERROR: Script no encontrado: $scriptPath" -ForegroundColor Red
    exit 1
}

Write-Host "OK: Script encontrado: $scriptPath" -ForegroundColor Green
Write-Host ""

# Eliminar tarea existente si existe
$existingTask = Get-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue
if ($existingTask) {
    Write-Host "ADVERTENCIA: Tarea existente encontrada. Eliminando..." -ForegroundColor Yellow
    Unregister-ScheduledTask -TaskName $taskName -Confirm:$false -ErrorAction SilentlyContinue
}

# Crear la accion - usar VBS para ejecutar en segundo plano sin ventana
$vbsPath = Join-Path $PSScriptRoot "iniciar-sincronizacion-permanente-fondo.vbs"
if (Test-Path $vbsPath) {
    $action = New-ScheduledTaskAction -Execute "wscript.exe" -Argument "`"$vbsPath`"" -WorkingDirectory $PSScriptRoot
} else {
    $action = New-ScheduledTaskAction -Execute $nodePath -Argument "`"$scriptPath`"" -WorkingDirectory $PSScriptRoot
}

# Crear el trigger (al inicio de sesion)
$trigger = New-ScheduledTaskTrigger -AtLogOn

# Configurar para que se ejecute aunque el usuario no este conectado
$principal = New-ScheduledTaskPrincipal -UserId "$env:USERDOMAIN\$env:USERNAME" -LogonType Interactive -RunLevel Highest

# Configurar para que se reinicie si falla
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 1)

# Registrar la tarea
try {
    Register-ScheduledTask -TaskName $taskName -Description $description -Action $action -Trigger $trigger -Principal $principal -Settings $settings -Force
    
    Write-Host "OK: Tarea programada creada exitosamente!" -ForegroundColor Green
    Write-Host ""
    Write-Host "Detalles de la tarea:" -ForegroundColor Cyan
    Write-Host "   Nombre: $taskName" -ForegroundColor White
    Write-Host "   Se ejecuta: Al iniciar sesion" -ForegroundColor White
    Write-Host "   Estado: Activa" -ForegroundColor White
    Write-Host ""
    Write-Host "La sincronizacion se iniciara automaticamente al iniciar Windows" -ForegroundColor Green
    Write-Host ""
    Write-Host "Para iniciar ahora, ejecuta:" -ForegroundColor Yellow
    Write-Host "   Start-ScheduledTask -TaskName '$taskName'" -ForegroundColor Cyan
    Write-Host ""
    Write-Host "Para detener, ejecuta:" -ForegroundColor Yellow
    Write-Host "   Stop-ScheduledTask -TaskName '$taskName'" -ForegroundColor Cyan
    Write-Host ""
    Write-Host "Para eliminar la tarea, ejecuta:" -ForegroundColor Yellow
    Write-Host "   Unregister-ScheduledTask -TaskName '$taskName' -Confirm:`$false" -ForegroundColor Cyan
    Write-Host ""
    
} catch {
    Write-Host "ERROR al crear la tarea: $_" -ForegroundColor Red
    Write-Host ""
    Write-Host "Asegurate de ejecutar este script como Administrador" -ForegroundColor Yellow
    exit 1
}
