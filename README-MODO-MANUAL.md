# Modo manual (pausar la sync automática)

**Estado recomendado para producción:** en `.env` use **`SINCRONIZACION_AUTOMATICA=1`** y ejecute la sincronización (`iniciar-sincronizacion-permanente.bat` o similar).

**Importante:** no se eliminó la lógica del lote ni las indicaciones en código. Solo hay un **interruptor** en `.env` que hace que los procesos de sincronización **terminen al inicio** sin entrar al bucle cuando está en **0**.

Dónde sigue todo:

| Qué | Dónde está (intacto) |
|-----|----------------------|
| Espejo Cloud → `C:\Extraccion_excel_Validadas`, rsync, coherencia | `sincronizacion-permanente.js` (después del bloque de “pausa”) |
| Regla de 2 Excels, candado global, `BOT_ARCHIVOS_OBJETIVO`, post-lote | Mismo archivo |
| Bot y reporte `resultado-lote-automatico.json` | `index.js`, `bot.js` |

Con **`SINCRONIZACION_AUTOMATICA=0`** en `.env`:

- **`node sincronizacion-permanente.js`** → sale al instante (pausa); el archivo **sigue teniendo** todo el código debajo.
- **`watchdog-sincronizacion.js`** y **`sincronizacion-tiempo-real.js`** → igual, pausa al inicio.

**Un solo bot a la vez:** `index.js` crea `.bot-concar-index.lock`. Si intenta abrir **dos** consolas con `node index.js`, la segunda **se rechaza**. Si la sync automática está en `1`, **no disparará** otro bot mientras haya un `index.js` manual en curso.

- Para cerrar procesos colgados: **`detener-bot-concar.bat`** (cierra `node` que ejecuta `index.js`).

**Prueba manual:** copie o sincronice archivos a `C:\Extraccion_excel_Validadas` y ejecute:

```bash
cd C:\BOTCONCAR
node index.js
```

**Reactivar** sync + disparo automático de lotes como antes:

```env
SINCRONIZACION_AUTOMATICA=1
```

Luego ejecute otra vez `sincronizacion-permanente.bat`, watchdog, etc.

Si tenía **tareas programadas** o **inicio automático**, y quiere que dejen de abrir procesos en vano mientras prueba en manual, use `detener-sincronizacion.bat` o desinstale la tarea; eso no borra el proyecto.
