# INSTRUCCIONES - SINCRONIZACION PERMANENTE CON WATCHDOG
# ========================================================

## SISTEMA INSTALADO

Tu sistema de sincronización ahora tiene **TRES CAPAS DE PROTECCIÓN**:

### 1. **Sincronización Permanente** (`sincronizacion-permanente.js`)
   - Sincroniza archivos cada 5 segundos
   - Auto-recuperación ante errores
   - Reinicio automático si falla

### 2. **Watchdog** (`watchdog-sincronizacion.js`)
   - Monitorea el proceso de sincronización cada 30 segundos
   - Reinicia automáticamente si el proceso se cierra
   - Reintentos infinitos

### 3. **Tarea Programada de Windows**
   - Se ejecuta automáticamente al iniciar Windows
   - Inicia el watchdog que a su vez inicia la sincronización

## ARCHIVOS IMPORTANTES

- `sincronizacion-permanente.js` - Script principal de sincronización
- `watchdog-sincronizacion.js` - Monitor y reinicio automático
- `iniciar-watchdog-fondo.vbs` - Inicia el watchdog sin ventana
- `iniciar-sincronizacion-permanente-fondo.vbs` - Inicia la sincronización sin ventana
- `instalar-sincronizacion-permanente-completo.bat` - Instala todo el sistema
- `desinstalar-sincronizacion-permanente-completo.bat` - Desinstala todo

## LOGS

- `sincronizacion-permanente.log` - Log de la sincronización
- `watchdog-sincronizacion.log` - Log del watchdog

## INSTALACIÓN COMPLETA

Para instalar el sistema completo con auto-inicio:

1. Ejecuta como Administrador:
   ```
   instalar-sincronizacion-permanente-completo.bat
   ```

2. Esto instalará:
   - Tarea programada para auto-inicio
   - Watchdog para monitoreo continuo
   - Sistema de auto-recuperación

## VERIFICAR ESTADO

Para verificar que todo está funcionando:

```powershell
# Ver procesos activos
Get-Process node

# Ver logs de sincronización
Get-Content sincronizacion-permanente.log -Tail 10

# Ver logs del watchdog
Get-Content watchdog-sincronizacion.log -Tail 10

# Verificar tarea programada
schtasks /Query /TN "WatchdogSincronizacion"
```

## CARACTERÍSTICAS DE PROTECCIÓN

✅ **Auto-inicio**: Se ejecuta automáticamente al iniciar Windows
✅ **Auto-recuperación**: Se reinicia automáticamente ante errores
✅ **Watchdog**: Monitorea y reinicia si el proceso se cierra
✅ **Reintentos infinitos**: Nunca se da por vencido
✅ **Logs detallados**: Registra todo para diagnóstico

## DESINSTALACIÓN

Para desinstalar completamente:

```
desinstalar-sincronizacion-permanente-completo.bat
```

Esto detendrá todos los procesos y eliminará las tareas programadas.

## NOTAS IMPORTANTES

- El sistema está diseñado para funcionar **permanentemente**
- Si un proceso falla, se reinicia automáticamente
- Los logs te permiten diagnosticar cualquier problema
- El watchdog verifica cada 30 segundos que todo esté funcionando
- La sincronización verifica cambios cada 5 segundos

¡Tu sincronización está ahora completamente protegida y funcionará de manera permanente!
