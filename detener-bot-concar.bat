@echo off
chcp 65001 >nul
echo Cierra procesos Node que estan ejecutando index.js (Bot CONCAR).
echo No afecta a sincronizacion-permanente.js salvo que use el mismo node con index.js en la linea de comandos.
echo.
powershell -NoProfile -Command ^
  "$p = Get-CimInstance Win32_Process -Filter \"name='node.exe'\" -ErrorAction SilentlyContinue | Where-Object { $_.CommandLine -match '[\\\\/]index\.js' -or $_.CommandLine -match ' index\.js' }; if (-not $p) { Write-Host 'No se encontro node index.js en ejecucion.'; exit 0 }; foreach ($x in $p) { Write-Host ('Deteniendo PID ' + $x.ProcessId + '...'); Stop-Process -Id $x.ProcessId -Force -ErrorAction SilentlyContinue }"
echo.
echo Listo. Puede volver a ejecutar: node index.js
pause
