# Cuenta de Google Cloud (definitiva)

## Correo definitivo

**tonycifraperu@gmail.com**

## Recursos (igual que el enlace de consola)

- **Proyecto:** pioneering-rex-471016-m3  
- **Bucket:** stage_cifra_agente-contabl  
- **Carpeta en Cloud:** Extraccion_excel_Validadas  
- **Carpeta en disco:** C:\Extraccion_excel_Validadas  

## Consola de Storage

https://console.cloud.google.com/storage/browser/stage_cifra_agente-contabl/Extraccion_excel_Validadas?project=pioneering-rex-471016-m3  

## Cómo usar esta cuenta en el PC

El correo no está en el código; la sincronización usa la cuenta con la que esté iniciada sesión en el SDK de Google Cloud en este equipo.

Para que todo use **tonycifraperu@gmail.com**:

1. Abre **símbolo del sistema** o **PowerShell**.
2. Ejecuta:
   ```bash
   gcloud auth login
   ```
3. Inicia sesión con **tonycifraperu@gmail.com** cuando se abra el navegador.
4. (Opcional) Fijar esta cuenta como activa:
   ```bash
   gcloud config set account tonycifraperu@gmail.com
   ```

Para comprobar qué cuenta está activa:

```bash
gcloud auth list
```

El asterisco (*) indica la cuenta que se usa para la sincronización.
