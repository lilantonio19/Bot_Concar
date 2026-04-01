# Bot CONCAR

Bot de automatización para **CONCAR** (sistema de contabilidad). Realiza de forma automática el inicio de sesión, la selección de compañía y ejercicio, y la navegación hasta la pantalla de importación de archivos Excel, procesando todos los archivos ubicados en la carpeta designada.

---

## Características

- **Inicio de sesión automático** en la ventana de CONCAR (usuario y contraseña configurables).
- **Selección de compañía y año** (ejercicio fiscal) mediante la interfaz de la aplicación.
- **Navegación a Utilitarios** hasta la opción de Movimiento de Datos / importación.
- **Importación masiva** de archivos Excel desde una carpeta fija (`C:\Extraccion_excel_Validadas`).
- **Manejo de diálogos** (Continuar, Importar, Validación) y detección de errores de validación.
- **Compatible con Windows**: utiliza PowerShell, UI Automation y envío de teclas.

---

## Requisitos

- **Windows** (entorno donde se ejecuta CONCAR).
- **Node.js** 14 o superior.
- **PowerShell** disponible y sin bloqueos (antivirus o políticas que impidan la ejecución de scripts).
- **CONCAR** instalado y accesible (ruta del ejecutable configurable).
- Carpeta **`C:\Extraccion_excel_Validadas`** (se crea automáticamente si no existe) para colocar los archivos Excel a importar.

---

## Instalación

1. Clonar o copiar el proyecto en el equipo donde se ejecutará CONCAR.

2. Instalar dependencias:

   ```bash
   npm install
   ```

3. Configurar el archivo `config.js` (ruta de CONCAR, año de ejercicio, usuario y contraseña). Ver sección [Configuración](#configuración).

4. Asegurarse de que la carpeta `C:\Extraccion_excel_Validadas` exista y tenga permisos de lectura/escritura (el bot puede crearla si tiene permisos).

---

## Configuración

Edite `config.js` según su entorno:

| Parámetro | Descripción |
|-----------|-------------|
| `rutaAplicacion` | Ruta completa del ejecutable de CONCAR (ej: `C:\Concar80\CTMENUW.exe`). |
| `ejercicioAnio` | Año del ejercicio fiscal a seleccionar en la ventana de compañía. |
| `login.tituloVentana` | Título de la ventana de CONCAR (por defecto: "Contabilidad Concar"). |
| `login.usuario` | Usuario de CONCAR. |
| `login.password` | Contraseña de CONCAR. |
| `login.timeout` | Tiempo máximo de espera para el login (ms). |

**Recomendación:** En entornos compartidos o comerciales, evite dejar credenciales en texto plano; puede usar variables de entorno o un archivo `.env` no versionado y leerlas desde `config.js`.

---

## Uso

1. Coloque los archivos Excel a importar en **`C:\Extraccion_excel_Validadas`**.
2. Ejecute el bot:

   ```bash
   npm start
   ```

   o:

   ```bash
   node index.js
   ```

3. El bot abrirá CONCAR (si no está abierto), realizará el login, seleccionará compañía y año, navegará a Utilitarios y procesará los archivos de la carpeta. Siga los mensajes en consola.
4. Para detener: **Ctrl+C**.

---

## Estructura del proyecto

```
.
├── index.js         # Punto de entrada; inicia el bot y el flujo principal
├── bot.js           # Lógica del bot (login, navegación, importación, UI Automation)
├── config.js        # Configuración (ruta CONCAR, credenciales, año)
├── gcs-storage.js   # (Opcional) Integración con Google Cloud Storage
├── package.json
└── README.md
```

Los archivos de análisis de errores y resultados de validación (por ejemplo `analisis-errores-*.json`, `resultado-validacion-ok-*.json`) se generan durante la ejecución y pueden ignorarse en el control de versiones (véase `.gitignore`).

---

## Solución de problemas

- **PowerShell no disponible o bloqueado:** Compruebe que PowerShell esté instalado y que el antivirus o las políticas de grupo no bloqueen la ejecución de scripts. Ejecute el bot desde una consola con permisos suficientes.
- **No se encuentra la ventana de CONCAR:** Verifique que el título en `config.js` coincida con el de la ventana (incluidos acentos y espacios).
- **No se importan archivos:** Confirme que los archivos estén en `C:\Extraccion_excel_Validadas`, que CONCAR tenga la opción de importación accesible y que los menús no hayan cambiado (en `bot.js` se pueden ajustar constantes como `CONFIG_MENU` si la estructura del menú es distinta).

---

## Licencia

ISC (según `package.json`). Para uso comercial, asegúrese de cumplir con los términos de licencia de CONCAR y de cualquier componente de terceros.
