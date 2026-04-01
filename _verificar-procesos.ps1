Get-CimInstance Win32_Process -Filter "name='node.exe'" -ErrorAction SilentlyContinue |
  Where-Object { $_.CommandLine -match 'sincronizacion|watchdog' } |
  Select-Object -ExpandProperty ProcessId
