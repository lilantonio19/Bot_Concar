# Script para desinstalar AVG Antivirus
Write-Host "Buscando AVG Antivirus..."

# Buscar AVG en el registro
$avg = Get-ItemProperty HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall\* | Where-Object { $_.DisplayName -like '*AVG*' } | Select-Object -First 1

if ($avg) {
    Write-Host "AVG encontrado: $($avg.DisplayName)"
    Write-Host "Ruta de desinstalación: $($avg.UninstallString)"
    
    # Intentar desinstalar
    if ($avg.UninstallString) {
        Write-Host "Iniciando desinstalación..."
        $uninstallString = $avg.UninstallString
        
        # Si el UninstallString contiene /S (silent), usarlo, sino agregarlo
        if ($uninstallString -notmatch '/S') {
            $uninstallString = $uninstallString + " /S"
        }
        
        # Ejecutar el desinstalador
        Start-Process -FilePath $uninstallString -Wait -NoNewWindow
        Write-Host "Desinstalación completada"
    } else {
        Write-Host "No se encontró el desinstalador"
    }
} else {
    Write-Host "AVG no encontrado en el sistema"
    
    # Intentar buscar en Program Files
    $avgPath = "C:\Program Files\AVG"
    if (Test-Path $avgPath) {
        Write-Host "AVG encontrado en: $avgPath"
        $uninstaller = Get-ChildItem -Path $avgPath -Recurse -Filter "*uninstall*.exe" | Select-Object -First 1
        if ($uninstaller) {
            Write-Host "Ejecutando desinstalador: $($uninstaller.FullName)"
            Start-Process -FilePath $uninstaller.FullName -ArgumentList "/S" -Wait
            Write-Host "Desinstalación completada"
        }
    }
}

