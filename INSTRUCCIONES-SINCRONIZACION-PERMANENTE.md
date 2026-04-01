# 🔄 SINCRONIZACIÓN PERMANENTE - Google Cloud Storage

## ⚠️ Carpeta actual: Extraccion_excel_Validadas

La sincronización usa la carpeta **Extraccion_excel_Validadas** en Google Cloud y **C:\Extraccion_excel_Validadas** en el disco. Si tenía antes la sincronización con `Extraccion_excel`, **detenga los procesos actuales** antes de iniciar la nueva:

1. Ejecute (PowerShell o CMD en la carpeta del proyecto):  
   `powershell -ExecutionPolicy Bypass -File _detener-procesos-sync.ps1`
2. Luego inicie de nuevo la sincronización (o el watchdog). La nueva sincronización usará ya `Extraccion_excel_Validadas`.

Véase también: `CAMBIO-A-EXTRACCION_EXCEL_VALIDADAS.md`

## 📋 Descripción

Este sistema mantiene la carpeta `C:\Extraccion_excel_Validadas` **siempre sincronizada** con Google Cloud Storage. La sincronización:

- ✅ **Descarga automáticamente** archivos nuevos que se suban a Google Cloud
- ✅ **Elimina automáticamente** archivos locales cuando se borran en Google Cloud
- ✅ Se ejecuta **cada 5 segundos** para mantener la sincronización en tiempo real
- ✅ Se **reinicia automáticamente** si hay errores
- ✅ Registra todas las operaciones en un archivo de log

## 🚀 Cómo Activar la Sincronización Permanente

### Opción 1: Ejecutar Manualmente (Una Vez)

1. **Doble clic** en `iniciar-sincronizacion-permanente.bat`
2. La sincronización se ejecutará en una ventana visible
3. **Mantén la ventana abierta** para que la sincronización continúe activa

### Opción 2: Ejecutar en Segundo Plano (Sin Ventana)

1. **Doble clic** en `iniciar-sincronizacion-permanente-fondo.vbs`
2. La sincronización se ejecutará en segundo plano (sin ventana visible)
3. Puedes cerrar la ventana y la sincronización seguirá activa

### Opción 3: Auto-Inicio con Windows (Recomendado)

1. **Ejecuta como Administrador**: Haz clic derecho en `instalar-sincronizacion-auto-inicio.bat` → **Ejecutar como administrador**
2. La sincronización se instalará para ejecutarse automáticamente cada vez que inicies Windows
3. **No necesitas hacer nada más** - la sincronización estará siempre activa

## 🛑 Cómo Detener la Sincronización

### Si está ejecutándose manualmente:
- Cierra la ventana de la sincronización
- O presiona `Ctrl+C` en la ventana

### Si está en auto-inicio:
1. Ejecuta `desinstalar-sincronizacion-auto-inicio.bat` (como Administrador)
2. Esto detendrá la ejecución automática

## 📊 Ver el Estado de la Sincronización

### Archivo de Log

Todas las operaciones se registran en:
```
sincronizacion-permanente.log
```

Puedes abrir este archivo para ver:
- ✅ Archivos descargados
- 🗑️ Archivos eliminados
- ❌ Errores (si los hay)
- 🔄 Estado de la sincronización

### Ver el Log en Tiempo Real

Abre una terminal y ejecuta:
```bash
powershell Get-Content sincronizacion-permanente.log -Wait -Tail 50
```

## ⚙️ Configuración

La sincronización está configurada para:

- **Intervalo de verificación**: 5 segundos
- **Carpeta local**: `C:\Extraccion_excel_Validadas`
- **Carpeta cloud**: `gs://stage_cifra_agente-contabl/Extraccion_excel_Validadas`
- **Reintentos automáticos**: Hasta 5 veces en caso de error

## 🔍 Cómo Funciona

1. **Cada 5 segundos**, el sistema:
   - Obtiene la lista de archivos en Google Cloud
   - Obtiene la lista de archivos en `C:\Extraccion_excel_Validadas`
   - Compara ambas listas

2. **Si hay archivos nuevos en Cloud**:
   - Los descarga automáticamente a `C:\Extraccion_excel_Validadas`

3. **Si hay archivos eliminados en Cloud**:
   - Los elimina automáticamente de `C:\Extraccion_excel_Validadas`

4. **Si hay errores**:
   - El sistema intenta reinicializar la conexión
   - Si falla, espera 10 segundos y reintenta

## ⚠️ Importante

- La sincronización **siempre elimina** archivos locales que ya no están en Google Cloud
- Si borras un archivo en Google Cloud, **se borrará automáticamente** de `C:\Extraccion_excel_Validadas`
- La sincronización es **unidireccional**: Cloud → Local (descarga y elimina según Cloud)

## 🐛 Solución de Problemas

### La sincronización no funciona

1. Verifica que Node.js esté instalado:
   ```bash
   node --version
   ```

2. Verifica la conexión con Google Cloud:
   ```bash
   node verificar-conexion.js
   ```

3. Revisa el archivo de log:
   ```
   sincronizacion-permanente.log
   ```

### Los archivos no se eliminan

- Asegúrate de que la sincronización esté ejecutándose
- Verifica el archivo de log para ver si hay errores
- Verifica que los archivos realmente se hayan borrado en Google Cloud

### La sincronización se detiene

- Si está en auto-inicio, reinicia Windows
- Si está ejecutándose manualmente, vuelve a ejecutar el script
- Revisa el log para ver si hay errores

## 📝 Notas

- La sincronización es **permanente** y se ejecuta continuamente
- No necesitas ejecutar nada manualmente una vez que esté activa
- El archivo de log crecerá con el tiempo - puedes borrarlo periódicamente si es necesario
