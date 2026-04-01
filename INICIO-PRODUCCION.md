# Inicio en producción (sync + lotes)

## 1. Variables en `.env` (carpeta `C:\BOTCONCAR`)

| Variable | Valor |
|----------|--------|
| `SINCRONIZACION_AUTOMATICA` | **`1`** (activa espejo Cloud y disparo del bot por lote) |

## 2. Arrancar la sincronización

- **Opción A:** doble clic en **`iniciar-sincronizacion-permanente.bat`** (deje la ventana abierta).
- **Opción B:** si usa watchdog / tarea programada, el script que ya tenga instalado (`iniciar-watchdog-fondo.vbs`, etc.).

## 3. Comportamiento esperado

1. Cloud → `C:\Extraccion_excel_Validadas` (espejo).
2. Con **2 Excels pendientes** (no clasificados en cloud), se lanza **un** `node index.js` con `BOT_ARCHIVOS_OBJETIVO`.
3. Al terminar bien el lote: **`resultado-lote-automatico.json`** y **`resultado-ultima-ejecucion.json`**.

## 4. Si algo no corre

- `detener-sincronizacion.bat` → luego vuelva a abrir la sync.
- `detener-bot-concar.bat` → si quedó un `index.js` colgado.
