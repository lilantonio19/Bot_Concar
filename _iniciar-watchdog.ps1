$dir = Split-Path -Parent $MyInvocation.MyCommand.Path
Start-Process -FilePath "wscript.exe" -ArgumentList "`"$dir\iniciar-watchdog-fondo.vbs`"" -WindowStyle Hidden -WorkingDirectory $dir
