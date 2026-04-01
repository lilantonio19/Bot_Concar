# Script para subir el proyecto BOTCONCAR a GitHub
# Repositorio: https://github.com/cifra-peru/cifra_agente-contable_duoc-documentation.git
# Carpeta destino: Fase2/Sistema

Write-Host "========================================" -ForegroundColor Cyan
Write-Host "  SUBIR PROYECTO A GITHUB" -ForegroundColor Cyan
Write-Host "========================================" -ForegroundColor Cyan
Write-Host ""

# Verificar si git está instalado
try {
    $gitVersion = git --version 2>&1
    Write-Host "✅ Git encontrado: $gitVersion" -ForegroundColor Green
} catch {
    Write-Host "❌ Git no está instalado o no está en el PATH" -ForegroundColor Red
    Write-Host ""
    Write-Host "Por favor, instala Git desde: https://git-scm.com/download/win" -ForegroundColor Yellow
    Write-Host "O agrega Git al PATH del sistema" -ForegroundColor Yellow
    Write-Host ""
    Write-Host "Presiona cualquier tecla para salir..."
    $null = $Host.UI.RawUI.ReadKey("NoEcho,IncludeKeyDown")
    exit 1
}

# URL del repositorio
$repoUrl = "https://github.com/cifra-peru/cifra_agente-contable_duoc-documentation.git"
$repoName = "cifra_agente-contable_duoc-documentation"
$destinoCarpeta = "Fase2\Sistema"

# Directorio temporal para clonar
$tempDir = Join-Path $env:TEMP "github-upload-$(Get-Date -Format 'yyyyMMddHHmmss')"

Write-Host "📁 Directorio temporal: $tempDir" -ForegroundColor Yellow
Write-Host ""

# Crear directorio temporal
New-Item -ItemType Directory -Path $tempDir -Force | Out-Null

try {
    # Clonar el repositorio
    Write-Host "📥 Clonando repositorio..." -ForegroundColor Cyan
    Set-Location $tempDir
    git clone $repoUrl 2>&1 | Out-Host
    
    if (-not (Test-Path $repoName)) {
        Write-Host "❌ Error al clonar el repositorio" -ForegroundColor Red
        exit 1
    }
    
    Set-Location $repoName
    
    # Crear estructura de carpetas si no existe
    Write-Host "📂 Creando estructura de carpetas..." -ForegroundColor Cyan
    $fase2Path = "Fase2"
    $sistemaPath = Join-Path $fase2Path "Sistema"
    
    if (-not (Test-Path $fase2Path)) {
        New-Item -ItemType Directory -Path $fase2Path -Force | Out-Null
    }
    
    if (-not (Test-Path $sistemaPath)) {
        New-Item -ItemType Directory -Path $sistemaPath -Force | Out-Null
    }
    
    # Lista de archivos a copiar (excluyendo node_modules y otros)
    $archivosExcluir = @(
        "node_modules",
        ".git",
        "screenshots",
        "tests",
        "Error.log",
        "ESTADO-SINCRONIZACION.txt",
        "*.bat",
        "*.ps1",
        "*.vbs",
        "*.log"
    )
    
    Write-Host "📋 Copiando archivos del proyecto..." -ForegroundColor Cyan
    
    # Archivos principales a copiar
    $archivosCopiar = @(
        "bot.js",
        "config.js",
        "gcs-storage.js",
        "index.js",
        "package.json",
        "package-lock.json",
        "README.md",
        "README-SINCRONIZACION.md",
        "README-SINCRONIZACION-ACTIVA.md",
        "establecer-conexion-carpeta.js",
        "monitor-extraccion-excel.js",
        "sincronizacion-servicio.js",
        "sincronizacion-tiempo-real.js",
        "sincronizar-ahora.js",
        "sincronizar-extraccion-excel.js",
        "verificar-conexion.js",
        "test-bot.js",
        "test-conexion-carpeta.js"
    )
    
    $origen = "C:\BOTCONCAR"
    $destino = $sistemaPath
    
    foreach ($archivo in $archivosCopiar) {
        $rutaOrigen = Join-Path $origen $archivo
        if (Test-Path $rutaOrigen) {
            Copy-Item -Path $rutaOrigen -Destination $destino -Force
            Write-Host "   ✅ $archivo" -ForegroundColor Green
        }
    }
    
    # Crear .gitignore si no existe
    $gitignorePath = Join-Path $destino ".gitignore"
    if (-not (Test-Path $gitignorePath)) {
        $gitignoreContent = @"
node_modules/
*.log
Error.log
ESTADO-SINCRONIZACION.txt
screenshots/
tests/
*.bat
*.ps1
*.vbs
.DS_Store
Thumbs.db
"@
        Set-Content -Path $gitignorePath -Value $gitignoreContent
        Write-Host "   ✅ .gitignore creado" -ForegroundColor Green
    }
    
    Write-Host ""
    Write-Host "✅ Archivos copiados exitosamente" -ForegroundColor Green
    Write-Host ""
    
    # Verificar estado de git
    Write-Host "📊 Estado del repositorio:" -ForegroundColor Cyan
    git status --short | Out-Host
    
    Write-Host ""
    Write-Host "========================================" -ForegroundColor Cyan
    Write-Host "  SIGUIENTE PASO: HACER COMMIT Y PUSH" -ForegroundColor Cyan
    Write-Host "========================================" -ForegroundColor Cyan
    Write-Host ""
    Write-Host "Para completar la subida, ejecuta estos comandos:" -ForegroundColor Yellow
    Write-Host ""
    Write-Host "  cd $tempDir\$repoName" -ForegroundColor White
    Write-Host "  git add Fase2/Sistema/" -ForegroundColor White
    Write-Host "  git commit -m 'Agregar proyecto BOTCONCAR en Fase2/Sistema'" -ForegroundColor White
    Write-Host "  git push origin main" -ForegroundColor White
    Write-Host ""
    Write-Host "O si prefieres hacerlo manualmente:" -ForegroundColor Yellow
    Write-Host "  1. Ve a: $tempDir\$repoName" -ForegroundColor White
    Write-Host "  2. Revisa los cambios con: git status" -ForegroundColor White
    Write-Host "  3. Agrega los archivos: git add Fase2/Sistema/" -ForegroundColor White
    Write-Host "  4. Haz commit: git commit -m 'Mensaje descriptivo'" -ForegroundColor White
    Write-Host "  5. Sube los cambios: git push origin main" -ForegroundColor White
    Write-Host ""
    
    # Preguntar si quiere hacer commit y push ahora
    $respuesta = Read-Host "¿Deseas hacer commit y push ahora? (S/N)"
    
    if ($respuesta -eq "S" -or $respuesta -eq "s") {
        Write-Host ""
        Write-Host "📝 Agregando archivos..." -ForegroundColor Cyan
        git add "Fase2/Sistema/" 2>&1 | Out-Host
        
        Write-Host "💾 Haciendo commit..." -ForegroundColor Cyan
        $commitMessage = "Agregar proyecto BOTCONCAR en Fase2/Sistema"
        git commit -m $commitMessage 2>&1 | Out-Host
        
        Write-Host "⬆️  Subiendo cambios a GitHub..." -ForegroundColor Cyan
        git push origin main 2>&1 | Out-Host
        
        Write-Host ""
        Write-Host "✅ ¡Proyecto subido exitosamente a GitHub!" -ForegroundColor Green
        Write-Host "   Repositorio: $repoUrl" -ForegroundColor Cyan
        Write-Host "   Carpeta: Fase2/Sistema" -ForegroundColor Cyan
    } else {
        Write-Host ""
        Write-Host "📁 Los archivos están listos en: $tempDir\$repoName" -ForegroundColor Yellow
        Write-Host "   Puedes hacer commit y push manualmente cuando estés listo" -ForegroundColor Yellow
    }
    
} catch {
    Write-Host ""
    Write-Host "❌ Error: $($_.Exception.Message)" -ForegroundColor Red
    Write-Host "Stack: $($_.ScriptStackTrace)" -ForegroundColor Red
} finally {
    Write-Host ""
    Write-Host "Presiona cualquier tecla para salir..."
    $null = $Host.UI.RawUI.ReadKey("NoEcho,IncludeKeyDown")
}

