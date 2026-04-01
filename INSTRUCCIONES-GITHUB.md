# Instrucciones para Subir el Proyecto a GitHub

## Repositorio Destino
- **URL**: https://github.com/cifra-peru/cifra_agente-contable_duoc-documentation.git
- **Carpeta destino**: `Fase2/Sistema`

## Método 1: Usar el Script Automático (Recomendado)

1. **Ejecutar el script PowerShell:**
   ```powershell
   .\subir-a-github.ps1
   ```

2. El script:
   - Verificará si Git está instalado
   - Clonará el repositorio
   - Creará la estructura de carpetas `Fase2/Sistema`
   - Copiará los archivos del proyecto
   - Te preguntará si quieres hacer commit y push automáticamente

## Método 2: Manual

### Paso 1: Instalar Git (si no está instalado)
1. Descargar Git desde: https://git-scm.com/download/win
2. Instalar con las opciones por defecto
3. Reiniciar PowerShell/Terminal

### Paso 2: Clonar el Repositorio
```bash
cd C:\
git clone https://github.com/cifra-peru/cifra_agente-contable_duoc-documentation.git
cd cifra_agente-contable_duoc-documentation
```

### Paso 3: Crear Estructura de Carpetas
```bash
mkdir Fase2
mkdir Fase2\Sistema
```

### Paso 4: Copiar Archivos
Copia los siguientes archivos desde `C:\BOTCONCAR` a `Fase2\Sistema`:

**Archivos principales:**
- `bot.js`
- `config.js`
- `gcs-storage.js`
- `index.js`
- `package.json`
- `package-lock.json`
- `README.md`
- `README-SINCRONIZACION.md`
- `README-SINCRONIZACION-ACTIVA.md`

**Archivos adicionales:**
- `establecer-conexion-carpeta.js`
- `monitor-extraccion-excel.js`
- `sincronizacion-servicio.js`
- `sincronizacion-tiempo-real.js`
- `sincronizar-ahora.js`
- `sincronizar-extraccion-excel.js`
- `verificar-conexion.js`
- `test-bot.js`
- `test-conexion-carpeta.js`

**NO copiar:**
- `node_modules/` (se instala con `npm install`)
- `screenshots/`
- `tests/`
- `*.bat`, `*.ps1`, `*.vbs`
- `*.log`
- `Error.log`
- `ESTADO-SINCRONIZACION.txt`

### Paso 5: Crear .gitignore
Crea un archivo `.gitignore` en `Fase2\Sistema\` con este contenido:

```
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
```

### Paso 6: Hacer Commit y Push
```bash
# Agregar los archivos
git add Fase2/Sistema/

# Hacer commit
git commit -m "Agregar proyecto BOTCONCAR en Fase2/Sistema"

# Subir a GitHub
git push origin main
```

## Verificar la Subida

1. Ve a: https://github.com/cifra-peru/cifra_agente-contable_duoc-documentation
2. Navega a: `Fase2` → `Sistema`
3. Verifica que todos los archivos estén presentes

## Notas Importantes

- **Autenticación**: Si es la primera vez que usas Git, necesitarás configurar tu usuario:
  ```bash
  git config --global user.name "Tu Nombre"
  git config --global user.email "tu.email@ejemplo.com"
  ```

- **Permisos**: Asegúrate de tener permisos de escritura en el repositorio.

- **Token de Acceso**: Si GitHub te pide autenticación, usa un Personal Access Token:
  1. Ve a: https://github.com/settings/tokens
  2. Genera un nuevo token con permisos de `repo`
  3. Úsalo como contraseña cuando Git lo solicite

## Solución de Problemas

### Error: "git no se reconoce"
- Instala Git desde: https://git-scm.com/download/win
- Reinicia PowerShell/Terminal después de instalar

### Error: "Permission denied"
- Verifica que tengas permisos de escritura en el repositorio
- Usa un Personal Access Token si es necesario

### Error: "Repository not found"
- Verifica que la URL del repositorio sea correcta
- Asegúrate de tener acceso al repositorio

