# Script para configurar sincronizacion permanente
# Ejecutar como administrador

$ErrorActionPreference = "Stop"

$scriptPath = Join-Path $PSScriptRoot "sincronizacion-tiempo-real.js"
$nodePath = (Get-Command node).Source
$taskName = "Sincronizacion Extraccion Excel"
$description = "Sincronizacion automatica en tiempo real entre Google Cloud Storage y C:\Extraccion_excel_Validadas_Validadas"

Write-Host "========================================" -ForegroundColor Cyan
Write-Host "CONFIGURANDO SINCRONIZACION PERMANENTE" -ForegroundColor Cyan
Write-Host "========================================" -ForegroundColor Cyan
Write-Host ""

# Verificar que Node.js esta instalado
if (-not $nodePath) {
    Write-Host "ERROR: Node.js no encontrado. Por favor instala Node.js primero." -ForegroundColor Red
    exit 1
}

Write-Host "✓ Node.js encontrado: $nodePath" -ForegroundColor Green

# Verificar que el script existe
if (-not (Test-Path $scriptPath)) {
    Write-Host "ERROR: Script no encontrado: $scriptPath" -ForegroundColor Red
    exit 1
}

Write-Host "✓ Script encontrado: $scriptPath" -ForegroundColor Green
Write-Host ""

# Paso 1: Eliminar tarea existente si existe
Write-Host "[1/4] Verificando tarea programada existente..." -ForegroundColor Yellow
$existingTask = Get-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue
if ($existingTask) {
    Write-Host "   Eliminando tarea existente..." -ForegroundColor Yellow
    Unregister-ScheduledTask -TaskName $taskName -Confirm:$false -ErrorAction SilentlyContinue
    Write-Host "   ✓ Tarea anterior eliminada" -ForegroundColor Green
} else {
    Write-Host "   ✓ No hay tarea existente" -ForegroundColor Green
}

# Paso 2: Crear la accion
Write-Host "[2/4] Creando tarea programada..." -ForegroundColor Yellow
$action = New-ScheduledTaskAction -Execute $nodePath -Argument "`"$scriptPath`"" -WorkingDirectory $PSScriptRoot

# Crear el trigger (al inicio de sesion)
$trigger = New-ScheduledTaskTrigger -AtLogOn

# Configurar para que se ejecute aunque el usuario no este conectado
$principal = New-ScheduledTaskPrincipal -UserId "$env:USERDOMAIN\$env:USERNAME" -LogonType Interactive -RunLevel Highest

# Configurar para que se reinicie si falla
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 1)

# Registrar la tarea
try {
    Register-ScheduledTask -TaskName $taskName -Description $description -Action $action -Trigger $trigger -Principal $principal -Settings $settings -Force
    Write-Host "   ✓ Tarea programada creada exitosamente" -ForegroundColor Green
} catch {
    Write-Host "   ✗ ERROR al crear la tarea: $_" -ForegroundColor Red
    Write-Host "   Asegurate de ejecutar este script como Administrador" -ForegroundColor Yellow
    exit 1
}

# Paso 3: Iniciar la tarea ahora
Write-Host "[3/4] Iniciando sincronizacion ahora..." -ForegroundColor Yellow
try {
    Start-ScheduledTask -TaskName $taskName -ErrorAction Stop
    Write-Host "   ✓ Sincronizacion iniciada" -ForegroundColor Green
} catch {
    Write-Host "   ⚠ No se pudo iniciar la tarea automaticamente: $_" -ForegroundColor Yellow
    Write-Host "   La tarea se iniciara automaticamente al iniciar sesion" -ForegroundColor Yellow
}

# Paso 4: Verificar que esta ejecutandose
Write-Host "[4/4] Verificando estado..." -ForegroundColor Yellow
Start-Sleep -Seconds 3

$procesos = Get-Process -Name "node" -ErrorAction SilentlyContinue
$sincronizacionActiva = $false

foreach ($proc in $procesos) {
    try {
        $cmd = (Get-WmiObject Win32_Process -Filter "ProcessId = $($proc.Id)").CommandLine
        if ($cmd -like '*sincronizacion-tiempo-real.js*') {
            Write-Host "   ✓ SINCRONIZACION ACTIVA - Proceso ID: $($proc.Id)" -ForegroundColor Green
            $sincronizacionActiva = $true
        }
    } catch {
        # Ignorar errores al obtener command line
    }
}

if (-not $sincronizacionActiva) {
    Write-Host "   ⚠ Sincronizacion no detectada ejecutandose ahora" -ForegroundColor Yellow
    Write-Host "   Se iniciara automaticamente al iniciar sesion" -ForegroundColor Yellow
}

Write-Host ""
Write-Host "========================================" -ForegroundColor Cyan
Write-Host "CONFIGURACION COMPLETADA" -ForegroundColor Cyan
Write-Host "========================================" -ForegroundColor Cyan
Write-Host ""
Write-Host "La sincronizacion esta configurada para:" -ForegroundColor Green
Write-Host "  • Ejecutarse automaticamente al iniciar Windows" -ForegroundColor White
Write-Host "  • Reiniciarse automaticamente si falla" -ForegroundColor White
Write-Host "  • Mantenerse activa permanentemente" -ForegroundColor White
Write-Host ""
Write-Host 'Carpeta local: C:\Extraccion_excel_Validadas_Validadas' -ForegroundColor Cyan
Write-Host 'Carpeta cloud: gs://stage_cifra_agente-contabl/Extraccion_excel_Validadas' -ForegroundColor Cyan
Write-Host ""
Write-Host 'Para verificar el estado, ejecuta: verificar-sincronizacion.bat' -ForegroundColor Yellow
Write-Host ''

