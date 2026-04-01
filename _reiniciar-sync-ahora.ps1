$base = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $base
Remove-Item -LiteralPath (Join-Path $base '.sincronizacion.lock') -Force -ErrorAction SilentlyContinue

$procs = Get-CimInstance Win32_Process -Filter "name='node.exe'" -ErrorAction SilentlyContinue | Where-Object {
  $_.CommandLine -match 'sincronizacion-permanente|watchdog-sincronizacion'
}
foreach ($p in $procs) {
  Write-Host "Deteniendo PID $($p.ProcessId)..."
  Stop-Process -Id $p.ProcessId -Force -ErrorAction SilentlyContinue
}
Start-Sleep -Seconds 2

Start-Process -FilePath 'node' -ArgumentList 'watchdog-sincronizacion.js' -WorkingDirectory $base -WindowStyle Hidden
Start-Sleep -Seconds 5

$sync = Get-CimInstance Win32_Process -Filter "name='node.exe'" -ErrorAction SilentlyContinue | Where-Object { $_.CommandLine -match 'sincronizacion-permanente' }
$wd = Get-CimInstance Win32_Process -Filter "name='node.exe'" -ErrorAction SilentlyContinue | Where-Object { $_.CommandLine -match 'watchdog-sincronizacion' }
if ($sync) { Write-Host "OK: sincronizacion-permanente activa (PID $($sync.ProcessId))." }
else { Write-Host "ADVERTENCIA: sincronizacion-permanente no detectada." }
if ($wd) { Write-Host "OK: watchdog activo (PID $($wd.ProcessId))." }
else { Write-Host "ADVERTENCIA: watchdog no detectado." }
