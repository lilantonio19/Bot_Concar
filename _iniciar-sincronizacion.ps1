$dir = Split-Path -Parent $MyInvocation.MyCommand.Path
Start-Process -FilePath "wscript.exe" -ArgumentList "`"$dir\iniciar-sincronizacion-permanente-fondo.vbs`"" -WindowStyle Hidden -WorkingDirectory $dir
