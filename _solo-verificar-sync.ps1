$base = Split-Path -Parent $MyInvocation.MyCommand.Path
$procs = Get-CimInstance Win32_Process -Filter "name='node.exe'" -ErrorAction SilentlyContinue | Where-Object {
  $_.CommandLine -match 'sincronizacion-permanente|watchdog-sincronizacion'
}
if (-not $procs) {
  Write-Host 'NO: no hay sincronizacion-permanente ni watchdog activos.'
  exit 1
}
foreach ($p in $procs) {
  if ($p.CommandLine -match 'watchdog-sincronizacion') {
    Write-Host "SI: watchdog activo (PID $($p.ProcessId))"
  } elseif ($p.CommandLine -match 'sincronizacion-permanente') {
    Write-Host "SI: sincronizacion-permanente activa (PID $($p.ProcessId))"
  }
}
exit 0
