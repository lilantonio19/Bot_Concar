# Cambio de carpeta de sincronización: Extraccion_excel → Extraccion_excel_Validadas

## Resumen

A partir de ahora:

- **Carpeta en Google Cloud:** `Extraccion_excel_Validadas`
- **Carpeta en disco (C:):** `C:\Extraccion_excel_Validadas`
- El bot CONCAR lee e importa los archivos desde `C:\Extraccion_excel_Validadas`.

La sincronización anterior con `Extraccion_excel` / `C:\Extraccion_excel` queda **desconectada**: el código ya no la usa.

---

## Desconectar la sincronización actual (antes de usar la nueva)

Para dejar de sincronizar con la carpeta antigua y evitar conflictos:

1. **Detener procesos de sincronización y watchdog**
   - Abra PowerShell o CMD en la carpeta del proyecto (donde está `_detener-procesos-sync.ps1`).
   - Ejecute:
     ```powershell
     powershell -ExecutionPolicy Bypass -File _detener-procesos-sync.ps1
     ```
   - Esto cierra los procesos de Node que ejecutan `sincronizacion-permanente.js` y `watchdog-sincronizacion.js`.

2. **(Opcional)** Si la sincronización está instalada como tarea programada al inicio de Windows, puede desinstalarla y volver a instalar para que use la nueva carpeta:
   - Ejecute como administrador: `desinstalar-sincronizacion-permanente-completo.bat`
   - Luego, si desea auto-inicio de nuevo: `instalar-sincronizacion-permanente-completo.bat` (como administrador).

---

## Iniciar la nueva sincronización (Extraccion_excel_Validadas)

Después de detener los procesos anteriores:

- **Manual:** ejecute `iniciar-sincronizacion-permanente-fondo.vbs` o `iniciar-sincronizacion-permanente.bat`.
- **Con watchdog:** ejecute el script que inicia el watchdog (por ejemplo `iniciar-watchdog-fondo.vbs` si existe).
- **Auto-inicio:** use `instalar-sincronizacion-permanente-completo.bat` (como administrador).

La sincronización leerá desde la carpeta **Extraccion_excel_Validadas** del bucket y escribirá en **C:\Extraccion_excel_Validadas**.

---

## Verificación en Google Cloud

En la consola de Google Cloud Storage, la carpeta a usar es:

`gs://stage_cifra_agente-contabl/Extraccion_excel_Validadas`

Enlace directo (ajuste el proyecto si es necesario):

https://console.cloud.google.com/storage/browser/stage_cifra_agente-contabl/Extraccion_excel_Validadas?project=pioneering-rex-471016-m3
