$base = Split-Path -Parent $MyInvocation.MyCommand.Path
Remove-Item -LiteralPath (Join-Path $base '.sincronizacion.lock') -Force -ErrorAction SilentlyContinue
Remove-Item -LiteralPath (Join-Path $base '.bot-concar-lote.lock') -Force -ErrorAction SilentlyContinue

$procs = Get-CimInstance Win32_Process -Filter "name='node.exe'" -ErrorAction SilentlyContinue | Where-Object {
  $cmd = $_.CommandLine
  if (-not $cmd) { return $false }
  if ($cmd -match 'sincronizacion-permanente|watchdog-sincronizacion') { return $true }
  if ($cmd -match 'index\.js' -and $cmd -like "*${base}*") { return $true }
  $false
}

foreach ($p in $procs) {
  Write-Host "Deteniendo PID $($p.ProcessId)..."
  Stop-Process -Id $p.ProcessId -Force -ErrorAction SilentlyContinue
}

Write-Host 'Listo: sincronizacion, watchdog y bot (index.js) detenidos si estaban activos.'
