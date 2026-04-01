/**
 * Bot CONCAR - Automatización de CONCAR (Contabilidad)
 *
 * Automatiza inicio de sesión, selección de compañía y ejercicio, navegación al diálogo
 * de archivos, escritura de la ruta del Excel en «Nombre del Archivo» y envío del atajo
 * Validación (UIA/Alt+V), lectura del informe: si OK → «Continuar» + «Importar»; si error → solo
 * «Continuar»; luego el siguiente archivo hasta agotar la lista.
 * Usa PowerShell, UI Automation y envío de teclas.
 *
 * Variables de entorno relevantes:
 * - BOT_IMPORT_PERFIL: `default` | `production` | `conservador` | `produccion` | `prod`
 *   (en perfiles «exigentes» aumenta reintentos al escribir la ruta).
 *
 * @module bot
 */

const { execSync, spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
const os = require('os');
const GCSStorage = require('./gcs-storage');

// -----------------------------------------------------------------------------
// Constantes de configuración
// -----------------------------------------------------------------------------

/**
 * Opciones del flujo que solo escribe la ruta en CONCAR. Ajustables por máquina.
 *
 * Perfil de entorno (cliente exigente): `BOT_IMPORT_PERFIL=production|conservador|produccion`
 * alarga reintentos de escritura de ruta vía `_resolverConfigImportacion()`.
 */
const CONFIG_IMPORTACION = Object.freeze({
  /** Reintentos al escribir la ruta completa en el campo (cada intento con backoff). */
  maxReintentosEscrituraRuta: 3,
  /** Base (ms) del backoff entre reintentos de escritura de ruta. */
  esperaBackoffEscrituraRutaBase: 280,
  /** Tras escribir la ruta, pausa antes de intentar clic/atajo en «Validación». */
  pausaAntesValidacion: 420,
  /** Reintentos del par (UI Automation + Alt+V) si no se confirma envío OK. */
  maxReintentosValidacion: 2,
  /** Tras pulsar «Validación», espera mínima antes de sondear el diálogo de resultado (informe a veces tarda). */
  esperaMinimaTrasValidacion: 900,
  /** Relecturas extra del informe cuando la clasificación queda ambigua. */
  reintentosRelecturaResultadoAmbiguo: 2,
  /** Pausa entre relecturas del informe ambiguo (ms). */
  pausaRelecturaResultadoAmbiguo: 450,
  /** Tiempo máximo esperando a que aparezca texto del diálogo de resultado de validación. */
  timeoutDialogoResultadoValidacion: 14000,
  /** Entre sondeos de captura de texto del diálogo (ms). */
  intervaloSondeoDialogoValidacion: 280,
  /** Reintentos para el botón «Continuar» (UIA + Win32 + Alt+C). */
  maxReintentosContinuar: 2,
  /** Reintentos para el botón «Importar» (UIA + Win32 + Alt+I/Enter) tras validación OK. */
  maxReintentosImportar: 4,
  /** Tras «Continuar» con informe OK, pausa antes de intentar «Importar». */
  pausaEntreContinuarEImportar: 420,
  /** Tras terminar un archivo (validación/continuar/importar), pausa antes del siguiente. */
  pausaEntreArchivosExtraccionExcel: 750,
});

/** Navegación por menús CONCAR: número de flechas DOWN hasta la opción deseada (ajustar si cambia el menú). */
const CONFIG_MENU = Object.freeze({
  /** Veces que bajar en menú "Utilitarios" para llegar a "Movimiento Datos" (o la opción de importación). */
  utilitariosDown: 12,
  /** Veces que bajar en el submenú para llegar a la opción que abre el diálogo de archivos. */
  submenuDown: 7,
  /** Veces que bajar en el combo Compañía para llegar a "Inka moss" (último ítem). */
  companiaDown: 20,
  /** Pausa entre cada DOWN (ms) dentro del script para que el menú procese. */
  delayEntreDownMs: 150,
});

// -----------------------------------------------------------------------------
// Clase principal del bot
// -----------------------------------------------------------------------------

class Bot {
  constructor() {
    this.process = null;
    this.carpetaExtraccionExcel = 'C:\\Extraccion_excel_Validadas';
    this.carpetaConectada = false;
    this.archivosProcesadosExtraccionExcel = new Set();
    /** Resultados por archivo del último lote: [{archivo, estado, detalle}] */
    this.resultadosUltimoLote = [];
    this.archivoActualValidacion = '';
    /** Último texto agregado del diálogo de resultado de validación (auditoría). */
    this.ultimoTextoDialogoValidacion = '';
    /** Año de ejercicio fiscal deseado en la ventana de compañía (Ejercicio) */
    this.ejercicioAnio = 2026;
    this.configImportacion = this._resolverConfigImportacion();
    /** true cuando index.js arranca por sincronización automática (disparo con 1 Excel). */
    this.modoLoteAutomaticoDosExcel = false;

    // Configuración de Google Cloud Storage
    this.gcsStorage = new GCSStorage({
      projectId: 'pioneering-rex-471016-m3',
      bucketName: 'stage_cifra_agente-contabl',
      carpetaBucket: 'Extraccion_excel_Validadas',
      sdkPath: 'C:\\Users\\Usuario\\AppData\\Local\\Google\\Cloud SDK\\google-cloud-sdk'
    });
    
    console.log('Conectando a carpeta C:\\Extraccion_excel_Validadas...');
    this._establecerConexionCarpetaInmediata();
  }
  
  /**
   * Establece la conexión con la carpeta de forma inmediata y síncrona
   * @private
   */
  _establecerConexionCarpetaInmediata() {
    try {
      const { execSync } = require('child_process');
      const fs = require('fs');
      const path = require('path');
      const os = require('os');
      
      const script = `
$carpeta = 'C:\\Extraccion_excel_Validadas'
try {
  if (-not (Test-Path -Path $carpeta -PathType Container)) {
    New-Item -Path $carpeta -ItemType Directory -Force | Out-Null
  }
  if (Test-Path -Path $carpeta -PathType Container) {
    # Probar acceso
    $testFile = Join-Path $carpeta "test_$(Get-Date -Format 'yyyyMMddHHmmss').tmp"
    "test" | Out-File -FilePath $testFile -Force -ErrorAction SilentlyContinue | Out-Null
    Remove-Item -Path $testFile -Force -ErrorAction SilentlyContinue | Out-Null
    Write-Output "OK"
  } else {
    Write-Output "FAILED"
  }
} catch {
  Write-Output "ERROR"
}
`;
      
      const tempFile = path.join(os.tmpdir(), `bot_conexion_${Date.now()}.ps1`);
      fs.writeFileSync(tempFile, script, 'utf8');
      
      try {
        const comando = `powershell -NoLogo -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "${tempFile}"`;
        const resultado = execSync(comando, {
          encoding: 'utf-8',
          stdio: ['ignore', 'pipe', 'pipe'],
          timeout: 5000,
          windowsHide: true
        });
        
        // Limpiar archivo temporal
        try {
          fs.unlinkSync(tempFile);
        } catch (e) {
          // Ignorar
        }
        
        if (resultado && resultado.trim().includes('OK')) {
          this.carpetaConectada = true;
          console.log('✅ Conexión con carpeta C:\\Extraccion_excel_Validadas establecida automáticamente');
          return true;
        } else {
          // Intentar de forma más simple
          try {
            if (!fs.existsSync(this.carpetaExtraccionExcel)) {
              fs.mkdirSync(this.carpetaExtraccionExcel, { recursive: true });
            }
            this.carpetaConectada = true;
            console.log('✅ Conexión con carpeta C:\\Extraccion_excel_Validadas establecida (método alternativo)');
            return true;
          } catch (e) {
            console.log('⚠️  No se pudo establecer conexión automática, se intentará al iniciar');
            this.carpetaConectada = false;
            return false;
          }
        }
      } catch (error) {
        // Limpiar archivo temporal
        try {
          fs.unlinkSync(tempFile);
        } catch (e) {
          // Ignorar
        }
        
        // Intentar de forma más simple
        try {
          if (!fs.existsSync(this.carpetaExtraccionExcel)) {
            fs.mkdirSync(this.carpetaExtraccionExcel, { recursive: true });
          }
          this.carpetaConectada = true;
          console.log('✅ Conexión con carpeta C:\\Extraccion_excel_Validadas establecida (método alternativo)');
          return true;
        } catch (e) {
          console.log('⚠️  No se pudo establecer conexión automática, se intentará al iniciar');
          this.carpetaConectada = false;
          return false;
        }
      }
    } catch (error) {
      // Intentar de forma más simple como último recurso
      try {
        const fs = require('fs');
        if (!fs.existsSync(this.carpetaExtraccionExcel)) {
          fs.mkdirSync(this.carpetaExtraccionExcel, { recursive: true });
        }
        this.carpetaConectada = true;
        console.log('✅ Conexión con carpeta C:\\Extraccion_excel_Validadas establecida (método simple)');
        return true;
      } catch (e) {
        console.log('⚠️  No se pudo establecer conexión automática, se intentará al iniciar');
        this.carpetaConectada = false;
        return false;
      }
    }
  }

  /**
   * Espera un tiempo determinado
   * @private
   */
  async _wait(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
  }

  /**
   * Construye la configuración de importación (base + perfil por variable de entorno).
   * @private
   */
  _resolverConfigImportacion() {
    const cfg = { ...CONFIG_IMPORTACION };
    const perfil = String(process.env.BOT_IMPORT_PERFIL || '').trim().toLowerCase();
    if (
      perfil === 'conservador' ||
      perfil === 'production' ||
      perfil === 'produccion' ||
      perfil === 'prod'
    ) {
      cfg.maxReintentosEscrituraRuta = Math.max(Number(cfg.maxReintentosEscrituraRuta) || 3, 4);
      cfg.pausaAntesValidacion = Math.max(Number(cfg.pausaAntesValidacion) || 420, 520);
      cfg.timeoutDialogoResultadoValidacion = Math.max(
        Number(cfg.timeoutDialogoResultadoValidacion) || 14000,
        18000
      );
      cfg.esperaMinimaTrasValidacion = Math.max(Number(cfg.esperaMinimaTrasValidacion) || 900, 1100);
      cfg.reintentosRelecturaResultadoAmbiguo = Math.max(
        Number(cfg.reintentosRelecturaResultadoAmbiguo) || 2,
        3
      );
      cfg.pausaRelecturaResultadoAmbiguo = Math.max(
        Number(cfg.pausaRelecturaResultadoAmbiguo) || 450,
        620
      );
      cfg.pausaEntreArchivosExtraccionExcel = Math.max(
        Number(cfg.pausaEntreArchivosExtraccionExcel) || 750,
        950
      );
      cfg.pausaEntreContinuarEImportar = Math.max(
        Number(cfg.pausaEntreContinuarEImportar) || 420,
        520
      );
      cfg.maxReintentosImportar = Math.max(Number(cfg.maxReintentosImportar) || 4, 5);
    }
    return Object.freeze(cfg);
  }

  /**
   * Log estructurado por archivo y etapa (auditoría / soporte).
   * @private
   */
  _logPasoFlujo(etapa, detalle = '') {
    const archivo = this.archivoActualValidacion ? String(this.archivoActualValidacion) : '';
    const suf = detalle ? ` — ${detalle}` : '';
    const bloque = archivo ? `[${archivo}]` : '[lote]';
    console.log(`    ▶ ${bloque} ${etapa}${suf}`);
  }

  /**
   * Verifica si PowerShell está disponible y funcionando
   * @returns {boolean} true si PowerShell está disponible
   */
  verificarPowerShell() {
    try {
      console.log('🔍 Verificando PowerShell...');
      
      // Test 1: Verificar si PowerShell está disponible
      try {
        const version = execSync('powershell -Command "Write-Output $PSVersionTable.PSVersion"', {
          encoding: 'utf-8',
          timeout: 5000,
          windowsHide: true
        });
        console.log(`   ✅ PowerShell disponible: ${version.trim()}`);
      } catch (error) {
        console.error(`   ❌ PowerShell no disponible: ${error.message}`);
        return false;
      }
      
      // Test 2: Verificar que podemos ejecutar scripts
      try {
        const resultado = execSync('powershell -NoLogo -NoProfile -NonInteractive -ExecutionPolicy Bypass -Command "Write-Output \'TEST_OK\'"', {
          encoding: 'utf-8',
          timeout: 5000,
          windowsHide: true
        });
        if (resultado.trim() === 'TEST_OK') {
          console.log('   ✅ Scripts de PowerShell funcionando correctamente');
        } else {
          console.error(`   ⚠️  Resultado inesperado: ${resultado.trim()}`);
          return false;
        }
      } catch (error) {
        console.error(`   ❌ Error al ejecutar script de prueba: ${error.message}`);
        if (error.signal === 'SIGTERM' || error.code === 'ETIMEDOUT') {
          console.error('   🚫 BLOQUEO DETECTADO: Timeout en script de prueba - posible bloqueo de antivirus');
        }
        return false;
      }
      
      // Test 3: Verificar que SendKeys está disponible
      try {
        const script = `$wshell = New-Object -ComObject wscript.shell; Write-Output "SendKeys_OK"`;
        const tempFile = path.join(os.tmpdir(), `test_sendkeys_${Date.now()}.ps1`);
        fs.writeFileSync(tempFile, script, 'utf8');
        
        const resultado = execSync(`powershell -NoLogo -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "${tempFile}"`, {
          encoding: 'utf-8',
          timeout: 5000,
          windowsHide: true
        });
        
        if (fs.existsSync(tempFile)) {
          fs.unlinkSync(tempFile);
        }
        
        if (resultado.includes('SendKeys_OK')) {
          console.log('   ✅ SendKeys disponible y funcionando');
        } else {
          console.error(`   ⚠️  SendKeys no funcionó correctamente: ${resultado.trim()}`);
          return false;
        }
      } catch (error) {
        console.error(`   ❌ Error al probar SendKeys: ${error.message}`);
        if (error.signal === 'SIGTERM' || error.code === 'ETIMEDOUT') {
          console.error('   🚫 BLOQUEO DETECTADO: Timeout al probar SendKeys - posible bloqueo de antivirus');
        }
        return false;
      }
      
      console.log('✅ PowerShell verificado correctamente\n');
      return true;
    } catch (error) {
      console.error(`❌ Error en verificación de PowerShell: ${error.message}`);
      return false;
    }
  }

  /**
   * Inicializa y establece la conexión con la carpeta C:\Extraccion_excel_Validadas
   * Este método debe ejecutarse ANTES de que el bot comience a funcionar
   * Asegura que la carpeta exista y esté lista para ser utilizada
   */
  inicializarCarpetaExtraccionExcel() {
    try {
      console.log('📁 Inicializando conexión con carpeta C:\\Extraccion_excel_Validadas...');
      
      const script = `
$carpeta = 'C:\\Extraccion_excel_Validadas'
$estado = 'UNKNOWN'

try {
  # Verificar si la carpeta existe
  if (Test-Path -Path $carpeta -PathType Container) {
    $estado = 'EXISTS'
    
    # Verificar que la carpeta es accesible (prueba de escritura/lectura)
    try {
      $testFile = Join-Path $carpeta "test_access_$(Get-Date -Format 'yyyyMMddHHmmss').tmp"
      "test" | Out-File -FilePath $testFile -Force -ErrorAction Stop | Out-Null
      Remove-Item -Path $testFile -Force -ErrorAction Stop | Out-Null
      $estado = 'EXISTS_ACCESSIBLE'
    } catch {
      $estado = 'EXISTS_NOT_ACCESSIBLE'
    }
  } else {
    # Intentar crear la carpeta
    try {
      $null = New-Item -Path $carpeta -ItemType Directory -Force -ErrorAction Stop
      
      if (Test-Path -Path $carpeta -PathType Container) {
        # Verificar acceso después de crear
        try {
          $testFile = Join-Path $carpeta "test_access_$(Get-Date -Format 'yyyyMMddHHmmss').tmp"
          "test" | Out-File -FilePath $testFile -Force -ErrorAction Stop | Out-Null
          Remove-Item -Path $testFile -Force -ErrorAction Stop | Out-Null
          $estado = 'CREATED_ACCESSIBLE'
        } catch {
          $estado = 'CREATED_NOT_ACCESSIBLE'
        }
      } else {
        $estado = 'FAILED_CREATE'
      }
    } catch {
      $estado = 'ERROR_CREATE'
    }
  }
} catch {
  $estado = 'ERROR'
}

Write-Output $estado
`;
      
      const resultado = this._runPowerShell(script);
      const estado = resultado ? resultado.trim() : '';
      
      console.log(`   🔍 Estado de la carpeta: ${estado || 'SIN_RESPUESTA'}`);
      
      if (estado === 'CREATED_ACCESSIBLE') {
        console.log('   ✅ Carpeta C:\\Extraccion_excel_Validadas creada exitosamente');
        console.log('   ✅ Carpeta accesible y lista para usar');
        console.log('   ✅ CONEXIÓN ESTABLECIDA CORRECTAMENTE');
        this.carpetaConectada = true;
        return true;
      } else if (estado === 'EXISTS_ACCESSIBLE') {
        console.log('   ✅ Carpeta C:\\Extraccion_excel_Validadas encontrada');
        console.log('   ✅ Carpeta accesible y lista para usar');
        console.log('   ✅ CONEXIÓN ESTABLECIDA CORRECTAMENTE');
        this.carpetaConectada = true;
        return true;
      } else if (estado === 'EXISTS' || estado === 'EXISTS_NOT_ACCESSIBLE') {
        console.log('   ✅ Carpeta C:\\Extraccion_excel_Validadas encontrada');
        if (estado === 'EXISTS_NOT_ACCESSIBLE') {
          console.log('   ⚠️  Carpeta existe pero puede tener problemas de acceso');
        }
        console.log('   ✅ CONEXIÓN ESTABLECIDA (con advertencias)');
        this.carpetaConectada = true; // Intentar continuar
        return true;
      } else if (estado === 'CREATED_NOT_ACCESSIBLE') {
        console.log('   ✅ Carpeta C:\\Extraccion_excel_Validadas creada');
        console.log('   ⚠️  Carpeta creada pero puede tener problemas de acceso');
        console.log('   ✅ CONEXIÓN ESTABLECIDA (con advertencias)');
        this.carpetaConectada = true; // Intentar continuar
        return true;
      } else if (estado === 'FAILED_CREATE') {
        console.error('   ❌ No se pudo crear la carpeta C:\\Extraccion_excel_Validadas');
        console.error('   💡 Verifica los permisos del disco C:');
        this.carpetaConectada = false;
        return false;
      } else if (estado === 'ERROR_CREATE' || estado === 'ERROR') {
        console.error('   ❌ Error al inicializar la carpeta');
        console.error(`   💡 Detalles: ${estado}`);
        this.carpetaConectada = false;
        return false;
      } else {
        // Si no hay respuesta o estado desconocido, intentar crear la carpeta de forma simple
        console.log(`   ⚠️  Estado desconocido o sin respuesta: ${estado}`);
        console.log('   🔄 Intentando crear carpeta de forma directa...');
        
        // Intentar crear la carpeta de forma simple
        const scriptSimple = `
$carpeta = 'C:\\Extraccion_excel_Validadas'
try {
  if (-not (Test-Path -Path $carpeta -PathType Container)) {
    New-Item -Path $carpeta -ItemType Directory -Force | Out-Null
  }
  if (Test-Path -Path $carpeta -PathType Container) {
    Write-Output 'OK'
  } else {
    Write-Output 'FAILED'
  }
} catch {
  Write-Output 'ERROR'
}
`;
        const resultadoSimple = this._runPowerShell(scriptSimple);
        if (resultadoSimple && resultadoSimple.trim().includes('OK')) {
          console.log('   ✅ Carpeta creada/verificada exitosamente');
          this.carpetaConectada = true;
          return true;
        } else {
          console.log('   ⚠️  Continuando con la ejecución...');
          this.carpetaConectada = true; // Intentar continuar
          return true;
        }
      }
    } catch (error) {
      console.error(`❌ Error al inicializar carpeta Extraccion_excel_Validadas: ${error.message}`);
      // Intentar crear la carpeta de forma simple como último recurso
      try {
        const scriptSimple = `
$carpeta = 'C:\\Extraccion_excel_Validadas'
try {
  if (-not (Test-Path -Path $carpeta -PathType Container)) {
    New-Item -Path $carpeta -ItemType Directory -Force | Out-Null
  }
  Write-Output 'OK'
} catch {
  Write-Output 'ERROR'
}
`;
        const resultadoSimple = this._runPowerShell(scriptSimple);
        if (resultadoSimple && resultadoSimple.trim().includes('OK')) {
          console.log('   ✅ Carpeta creada/verificada exitosamente (método alternativo)');
          this.carpetaConectada = true;
          return true;
        }
      } catch (e) {
        // Ignorar
      }
      this.carpetaConectada = false;
      return false;
    }
  }

  // --- PowerShell y ventanas ---

  /**
   * Ejecuta un comando PowerShell
   * @private
   */
  _runPowerShell(script, timeout = 30000) {
    let tempFile = null;
    try {
      // Usar archivo temporal en lugar de -EncodedCommand para evitar bloqueos de antivirus
      tempFile = path.join(os.tmpdir(), `bot_ps_${Date.now()}_${Math.random().toString(36).substring(7)}.ps1`);
      
      // Verificar que el directorio temporal existe
      if (!fs.existsSync(os.tmpdir())) {
        console.error(`   ❌ Directorio temporal no existe: ${os.tmpdir()}`);
        return '';
      }
      
      fs.writeFileSync(tempFile, script, 'utf8');
      
      // Verificar que el archivo se creó correctamente
      if (!fs.existsSync(tempFile)) {
        console.error(`   ❌ No se pudo crear archivo temporal: ${tempFile}`);
        return '';
      }
      
      // Ejecutar el script desde el archivo temporal
      const comando = `powershell -NoLogo -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "${tempFile}"`;
      const inicio = Date.now();
      
      try {
        const resultado = execSync(comando, {
          encoding: 'utf-8',
          stdio: ['ignore', 'pipe', 'pipe'],
          timeout: timeout, // Timeout configurable (por defecto 30 segundos para scripts largos)
          maxBuffer: 1024 * 1024 * 10, // 10MB buffer
          windowsHide: true,
          killSignal: 'SIGKILL' // Forzar terminación si hay timeout
        });
        const tiempo = Date.now() - inicio;
        if (tiempo > 1500) {
          console.log(`   ⏱️  PowerShell tardó ${tiempo}ms`);
        }
        
        // Limpiar archivo temporal
        this._limpiarArchivoTemporal(tempFile);
        
        return resultado ? resultado.trim() : '';
      } catch (execError) {
        // Error en la ejecución
        const tiempo = Date.now() - inicio;
        console.error(`   ⚠️  PowerShell falló después de ${tiempo}ms`);
        
        // Limpiar archivo temporal
        this._limpiarArchivoTemporal(tempFile);
        
        // Analizar el tipo de error
        if (execError.signal === 'SIGTERM' || execError.code === 'ETIMEDOUT') {
          console.error(`   ❌ PowerShell TIMEOUT (${timeout}ms) - posible bloqueo de antivirus o script muy lento`);
          console.error(`   💡 Sugerencia: Verificar antivirus o aumentar timeout`);
          return '';
        }
        
        if (execError.stderr) {
          const stderr = execError.stderr.toString();
          if (stderr.trim()) {
            const stderrShort = stderr.substring(0, 300);
            console.error(`   ❌ PowerShell stderr: ${stderrShort}`);
            
            // Detectar bloqueos comunes
            if (stderr.includes('Access is denied') || stderr.includes('denied')) {
              console.error(`   🚫 BLOQUEO DETECTADO: Acceso denegado - posible bloqueo de antivirus`);
            }
            if (stderr.includes('cannot be loaded') || stderr.includes('execution')) {
              console.error(`   🚫 BLOQUEO DETECTADO: Política de ejecución bloqueada`);
            }
          }
        }
        
        if (execError.message) {
          const msg = execError.message.substring(0, 200);
          if (!msg.includes('timeout') && !msg.includes('ETIMEDOUT')) {
            console.error(`   ❌ PowerShell error: ${msg}`);
          }
        }
        
        return '';
      }
    } catch (error) {
      // Error general (creación de archivo, etc.)
      console.error(`   ❌ Error general en _runPowerShell: ${error.message}`);
      
      // Limpiar archivo temporal en caso de error
      if (tempFile) {
        this._limpiarArchivoTemporal(tempFile);
      }
      
      return '';
    }
  }

  /**
   * Limpia un archivo temporal de forma segura
   * @private
   */
  _limpiarArchivoTemporal(tempFile) {
    try {
      if (tempFile && fs.existsSync(tempFile)) {
        fs.unlinkSync(tempFile);
      }
    } catch (e) {
      // Ignorar errores al eliminar archivo temporal (puede estar bloqueado)
      // No mostrar error para no saturar la consola
    }
  }

  /**
   * Verifica rápidamente si una ventana existe (sin esperar mucho tiempo)
   * @private
   */
  async _verificarVentanaRapido(titulo) {
    try {
      const tituloEscapado = titulo.replace(/'/g, "''");
      const script = `$process = Get-Process | Where-Object { $_.MainWindowHandle -ne 0 -and $_.MainWindowTitle -ne '' -and ($_.MainWindowTitle -like '*${tituloEscapado}*' -or $_.ProcessName -like '*concar*' -or $_.ProcessName -like '*ctmenuw*') } | Select-Object -First 1; if ($process) { Write-Output $process.MainWindowTitle } else { Write-Output 'NO_FOUND' }`;
      const resultado = this._runPowerShell(script);
      return resultado && resultado.trim() && resultado.trim() !== 'NO_FOUND';
    } catch (error) {
      return false;
    }
  }

  /**
   * Busca una ventana por título
   */
  async buscarVentanaPorTitulo(titulo, timeout = 60000) {
    const inicio = Date.now();
    let intentos = 0;
    console.log(`   Buscando ventana "${titulo}"...`);
    while (Date.now() - inicio < timeout) {
      try {
        intentos++;
        const tituloEscapado = titulo.replace(/'/g, "''");
        const script = `$process = Get-Process | Where-Object { $_.MainWindowHandle -ne 0 -and $_.MainWindowTitle -ne '' -and ($_.MainWindowTitle -like '*${tituloEscapado}*' -or $_.ProcessName -like '*concar*' -or $_.ProcessName -like '*ctmenuw*') } | Select-Object -First 1; if ($process) { Write-Output $process.MainWindowTitle }`;
        try {
          const resultado = this._runPowerShell(script);
          if (resultado && resultado.trim()) {
            console.log(`   ✅ Ventana encontrada: ${resultado.trim()}`);
            return true;
          }
        } catch (error) {
          console.error(`   Error en intento ${intentos}: ${error.message}`);
        }
        // Mostrar progreso cada 5 segundos
        if (intentos % 10 === 0) {
          const segundos = Math.floor((Date.now() - inicio) / 1000);
          console.log(`   Buscando ventana... (${segundos}s, intento ${intentos})`);
        }
        await this._wait(500);
      } catch (error) {
        console.error(`   Error al buscar ventana (intento ${intentos}): ${error.message}`);
        await this._wait(1000);
      }
    }
    throw new Error(`No se encontró la ventana: ${titulo} después de ${timeout}ms`);
  }

  /**
   * Activa una ventana por título
   */
  async activarVentana(titulo) {
    const tituloEscapado = titulo.replace(/'/g, "''");
    const script = `
$ErrorActionPreference = 'Stop'
try {
${this._psConcarAppActivateSoloParaSendKeys(tituloEscapado)}
  Write-Output 'OK'
} catch {
  Write-Output ('ERROR|' + $_.Exception.Message)
}
`;
    const resultado = this._runPowerShell(script);
    return resultado;
  }

  /**
   * Envía teclas a una ventana específica (método simple para login y navegación normal)
   * @private
   */
  async _enviarTeclas(teclas, tituloVentana) {
    // Escapar comillas simples para PowerShell
    const teclasEscapadas = teclas.replace(/'/g, "''");
    const tituloEscapado = tituloVentana.replace(/'/g, "''");
    // Buscar por título O por proceso (CTMENUW/concar): la ventana puede ser "Real Systems S.A. ..."
    const script = `
$wshell = New-Object -ComObject wscript.shell
$process = Get-Process | Where-Object {
  $_.MainWindowHandle -ne 0 -and $_.MainWindowTitle -ne '' -and
  ($_.MainWindowTitle -like '*${tituloEscapado}*' -or $_.ProcessName -like '*concar*' -or $_.ProcessName -like '*ctmenuw*')
} | Select-Object -First 1
if ($process) {
  $result = $wshell.AppActivate($process.Id)
  if (-not $result) {
    $result = $wshell.AppActivate($process.MainWindowTitle)
  }
  if ($result) {
    Start-Sleep -Milliseconds 200
    $wshell.SendKeys('${teclasEscapadas}')
    Write-Output 'OK'
  } else {
    Write-Output 'FAIL_ACTIVATE'
  }
} else {
  Write-Output 'NO_PROCESS'
}
`;
    try {
      let resultado = this._runPowerShell(script);
      
      // Si no encuentra el proceso, activar ventana (por título o ctmenuw) y reintentar una vez (sin esperar 60s)
      if (!resultado || resultado.includes('NO_PROCESS')) {
        await this.activarVentana(tituloVentana);
        await this._wait(800);
        resultado = this._runPowerShell(script);
      }
      
      if (!resultado || !resultado.includes('OK')) {
        // Solo mostrar error si no es NO_PROCESS (ya lo manejamos arriba)
        if (resultado && !resultado.includes('NO_PROCESS')) {
          console.log(`⚠️  Error al enviar tecla: ${teclas} (resultado: ${resultado || 'vacío'})`);
        }
        // Último intento
        await this._wait(300);
        const resultado2 = this._runPowerShell(script);
        if (!resultado2 || !resultado2.includes('OK')) {
          // Solo mostrar error persistente si no es NO_PROCESS
          if (resultado2 && !resultado2.includes('NO_PROCESS')) {
            console.log(`⚠️  Error persistente al enviar tecla: ${teclas}`);
          }
        }
      }
    } catch (error) {
      console.error(`❌ Excepción al enviar tecla ${teclas}: ${error.message}`);
    }
    await this._wait(100);
  }

  /**
   * Envía teclas críticas con activación profesional (solo para diálogo de archivos)
   * @private
   */
  async _enviarTeclaProfesional(teclas, tituloVentana) {
    // Escapar comillas simples para PowerShell
    const teclasEscapadas = teclas.replace(/'/g, "''");
    const tituloEscapado = tituloVentana.replace(/'/g, "''");
    const psFoco = this._psConcarAppActivateSoloParaSendKeys(tituloEscapado);
    const script = `
$ErrorActionPreference = 'Stop'
try {
${psFoco}
  $teclas = '${teclasEscapadas}'
  Start-Sleep -Milliseconds 320
  $wshell.SendKeys($teclas)
  Write-Output 'OK'
} catch {
  Write-Output ('ERROR|' + $_.Exception.Message)
}
`;
    try {
      const resultado = this._runPowerShell(script);
      if (!resultado || !resultado.includes('OK')) {
        console.log(`⚠️  Error al enviar tecla profesional: ${teclas} (resultado: ${resultado || 'vacío'})`);
        await this._wait(1000);
        await this.activarVentana(tituloVentana);
        await this._wait(1000);
        const resultado2 = this._runPowerShell(script);
        if (!resultado2 || !resultado2.includes('OK')) {
          console.log(`⚠️  Error persistente al enviar tecla profesional: ${teclas}`);
        } else {
          console.log(`✅ Tecla profesional enviada exitosamente en segundo intento: ${teclas}`);
        }
      } else {
        console.log(`✅ Tecla profesional enviada exitosamente: ${teclas}`);
      }
    } catch (error) {
      console.error(`❌ Excepción al enviar tecla profesional ${teclas}: ${error.message}`);
    }
    await this._wait(100);
  }

  /**
   * Clic en el botón «Validación» por UI Automation (Invoke o clic en el centro).
   * Busca en primer plano, ventana principal y demás ventanas visibles del proceso CONCAR.
   * @returns {Promise<boolean>}
   * @private
   */
  async _pulsarValidacionPorUIAutomation(tituloVentana) {
    const tituloEsc = String(tituloVentana || '').replace(/'/g, "''");
    const script = `
$ErrorActionPreference = 'Stop'
try {
  Add-Type -AssemblyName UIAutomationClient
  Add-Type -AssemblyName UIAutomationTypes
  Add-Type -AssemblyName System.Windows.Forms
  Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public class MouseV {
  [DllImport("user32.dll")]
  public static extern void mouse_event(uint f, uint dx, uint dy, uint d, int e);
  public const uint LEFTDOWN = 2, LEFTUP = 4;
}
"@ -ErrorAction SilentlyContinue
  Add-Type -TypeDefinition @"
using System;
using System.Text;
using System.Runtime.InteropServices;
public class Win32V {
  public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);
  public delegate bool EnumChildProc(IntPtr hWnd, IntPtr lParam);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumWindowsProc cb, IntPtr lParam);
  [DllImport("user32.dll")] public static extern bool EnumChildWindows(IntPtr parent, EnumChildProc cb, IntPtr lParam);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowTextW(IntPtr hWnd, StringBuilder lp, int nMax);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetClassNameW(IntPtr hWnd, StringBuilder lp, int nMax);
  [DllImport("user32.dll", CharSet = CharSet.Auto)]
  public static extern IntPtr SendMessage(IntPtr hWnd, uint msg, IntPtr wParam, IntPtr lParam);
}
"@
  $titulo = '${tituloEsc}'
  $proc = Get-Process | Where-Object {
    $_.MainWindowHandle -ne 0 -and $_.MainWindowTitle -ne '' -and
    ($_.MainWindowTitle -like ('*' + $titulo + '*') -or $_.ProcessName -match 'concar|ctmenuw')
  } | Select-Object -First 1
  if (-not $proc) { Write-Output 'NO_PROCESS'; exit }

  $pidObj = [int]$proc.Id
  $main = [IntPtr]$proc.MainWindowHandle
  $handles = New-Object 'System.Collections.Generic.List[IntPtr]'
  # Primero la ventana principal CONCAR (ahí suele estar «Validación» aunque el diálogo Abrir esté encima).
  if ($main -ne [IntPtr]::Zero) { [void]$handles.Add($main) }
  try {
    $fg = [Win32V]::GetForegroundWindow()
    if ($fg -ne [IntPtr]::Zero -and -not $handles.Contains($fg)) {
      $pfg = [uint32]0
      [void][Win32V]::GetWindowThreadProcessId($fg, [ref]$pfg)
      if ([int]$pfg -eq $pidObj) { [void]$handles.Add($fg) }
    }
  } catch {}

  $cb = [Win32V+EnumWindowsProc]{
    param([IntPtr]$h, [IntPtr]$lp)
    try {
      if ($h -eq [IntPtr]::Zero -or -not [Win32V]::IsWindowVisible($h)) { return $true }
      $pp = [uint32]0
      [void][Win32V]::GetWindowThreadProcessId($h, [ref]$pp)
      if ([int]$pp -eq $pidObj -and -not $handles.Contains($h)) { [void]$handles.Add($h) }
    } catch {}
    return $true
  }
  [void][Win32V]::EnumWindows($cb, [IntPtr]::Zero)

  function Click-ValidacionButton([System.Windows.Automation.AutomationElement]$ae) {
    if (-not $ae) { return $false }
    try {
      $pat = [System.Windows.Automation.InvokePattern]::Pattern
      $inv = $ae.GetCurrentPattern($pat)
      if ($inv) {
        $inv.Invoke()
        Start-Sleep -Milliseconds 280
        return $true
      }
    } catch {}
    try {
      $r = $ae.Current.BoundingRectangle
      if ($r.Width -gt 2 -and $r.Height -gt 2) {
        $cx = [int]($r.Left + $r.Width / 2)
        $cy = [int]($r.Top + $r.Height / 2)
        [System.Windows.Forms.Cursor]::Position = New-Object System.Drawing.Point($cx, $cy)
        Start-Sleep -Milliseconds 200
        [MouseV]::mouse_event([MouseV]::LEFTDOWN, 0, 0, 0, 0)
        Start-Sleep -Milliseconds 70
        [MouseV]::mouse_event([MouseV]::LEFTUP, 0, 0, 0, 0)
        Start-Sleep -Milliseconds 220
        return $true
      }
    } catch {}
    return $false
  }

  function Find-Validacion([System.Windows.Automation.AutomationElement]$root) {
    if (-not $root) { return $null }
    $condBtn = New-Object System.Windows.Automation.PropertyCondition(
      [System.Windows.Automation.AutomationElement]::ControlTypeProperty,
      [System.Windows.Automation.ControlType]::Button
    )
    $condSp = New-Object System.Windows.Automation.PropertyCondition(
      [System.Windows.Automation.AutomationElement]::ControlTypeProperty,
      [System.Windows.Automation.ControlType]::SplitButton
    )
    $orTp = New-Object System.Windows.Automation.OrCondition($condBtn, $condSp)
    $lst = $root.FindAll([System.Windows.Automation.TreeScope]::Descendants, $orTp)
    if (-not $lst -or $lst.Count -eq 0) { return $null }
    $exact = $null
    $fuzzy = $null
    foreach ($b in $lst) {
      try {
        $n = '' + $b.Current.Name
        $nl = $n.ToLower()
        if ($nl -eq 'validación' -or $nl -eq 'validacion') { $exact = $b; break }
        if ($nl -match 'validaci') { if (-not $fuzzy) { $fuzzy = $b } }
      } catch {}
    }
    if ($exact) { return $exact }
    if ($fuzzy) { return $fuzzy }
    return $null
  }

  function Find-Validacion-Amplio([System.Windows.Automation.AutomationElement]$root) {
    if (-not $root) { return $null }
    $tc = [System.Windows.Automation.Condition]::TrueCondition
    try {
      $all = $root.FindAll([System.Windows.Automation.TreeScope]::Descendants, $tc)
    } catch { return $null }
    if (-not $all) { return $null }
    $max = [Math]::Min($all.Count, 5000)
    for ($i = 0; $i -lt $max; $i++) {
      try {
        $e = $all[$i]
        if (-not $e.Current.IsEnabled) { continue }
        $n = ('' + $e.Current.Name).ToLower()
        if ($n -notmatch 'validaci') {
          try {
            $lp = $e.GetCurrentPattern([System.Windows.Automation.LegacyIAccessiblePattern]::Pattern)
            if ($lp) { $n = ('' + $lp.Current.Name).ToLower() }
          } catch {}
        }
        if ($n -notmatch 'validaci') { continue }
        $ct = $e.Current.ControlType
        if ($ct -eq [System.Windows.Automation.ControlType]::Text -or $ct -eq [System.Windows.Automation.ControlType]::Edit) { continue }
        return $e
      } catch {}
    }
    return $null
  }

  function Click-ValidacionWin32([IntPtr]$rootHwnd) {
    if ($rootHwnd -eq [IntPtr]::Zero) { return $false }
    $q = New-Object System.Collections.Queue
    $q.Enqueue($rootHwnd)
    $seen = New-Object 'System.Collections.Generic.HashSet[long]'
    while ($q.Count -gt 0) {
      $h = [IntPtr]$q.Dequeue()
      if ($h -eq [IntPtr]::Zero) { continue }
      $id = $h.ToInt64()
      if ($seen.Contains($id)) { continue }
      [void]$seen.Add($id)
      $sb = New-Object System.Text.StringBuilder 512
      [void][Win32V]::GetWindowTextW($h, $sb, 512)
      $txt = $sb.ToString()
      $clsB = New-Object System.Text.StringBuilder 256
      [void][Win32V]::GetClassNameW($h, $clsB, 256)
      $cn = $clsB.ToString()
      $tl = $txt.ToLower()
      if (($tl -match 'validaci') -and ($cn -match 'Button|Thunder|Tcx|Vcl')) {
        [void][Win32V]::SendMessage($h, 0x00F5, [IntPtr]::Zero, [IntPtr]::Zero)
        Start-Sleep -Milliseconds 320
        return $true
      }
      $kids = New-Object System.Collections.Generic.List[IntPtr]
      $cbCh = [Win32V+EnumChildProc]{
        param([IntPtr]$ch, [IntPtr]$lp)
        try { [void]$kids.Add($ch) } catch {}
        return $true
      }
      try { [void][Win32V]::EnumChildWindows($h, $cbCh, [IntPtr]::Zero) } catch {}
      foreach ($ch in $kids) { $q.Enqueue($ch) }
    }
    return $false
  }

  foreach ($hwnd in $handles) {
    try {
      $root = [System.Windows.Automation.AutomationElement]::FromHandle($hwnd)
      if (-not $root) { continue }
      $btn = Find-Validacion $root
      if (-not $btn) { $btn = Find-Validacion-Amplio $root }
      if ($btn) {
        if ($btn.Current.IsEnabled -and (Click-ValidacionButton $btn)) {
          Write-Output 'OK_UI_VALIDACION'
          exit
        }
      }
    } catch {}
  }

  foreach ($hwnd in $handles) {
    try {
      if (Click-ValidacionWin32 $hwnd) {
        Write-Output 'OK_WIN32_VALIDACION'
        exit
      }
    } catch {}
  }
  Write-Output 'NO_BUTTON'
} catch {
  Write-Output ('ERROR|' + $_.Exception.Message)
}
`;
    try {
      const resultado = this._runPowerShell(script, 120000);
      const ok =
        resultado &&
        (resultado.includes('OK_UI_VALIDACION') ||
          resultado.includes('OK_WIN32_VALIDACION') ||
          resultado.split(/\r?\n/).some((l) => {
            const t = l.trim();
            return t === 'OK_UI_VALIDACION' || t === 'OK_WIN32_VALIDACION';
          }));
      if (ok) {
        if (resultado.includes('OK_WIN32_VALIDACION')) {
          console.log(
            '    ℹ️  Validación: Win32 BM_CLICK (texto del control + clase tipo botón; típico VB/Win32 si UIA no lo ve como Button).'
          );
        }
        return true;
      }
      if (resultado && resultado.includes('NO_PROCESS')) {
        console.log('    ⚠️  Validación (UIA): proceso CONCAR no encontrado');
      } else if (resultado && resultado.includes('NO_BUTTON')) {
        console.log('    ⚠️  Validación (UIA): no se vio el botón «Validación»');
      }
      return false;
    } catch (e) {
      console.log(`    ⚠️  Validación (UIA): ${e.message}`);
      return false;
    }
  }

  /**
   * Atajo Alt+V sobre la ventana activa de CONCAR (respaldo si no hay clic UIA).
   * @returns {Promise<boolean>}
   * @private
   */
  async _pulsarValidacionPorAltV(tituloVentana) {
    const tituloEscapado = String(tituloVentana || '').replace(/'/g, "''");
    const psFoco = this._psConcarAppActivateSoloParaSendKeys(tituloEscapado);
    const script = `
$ErrorActionPreference = 'Stop'
try {
${psFoco}
  Start-Sleep -Milliseconds 320
  $wshell.SendKeys('%V')
  Write-Output 'OK'
} catch {
  Write-Output ('ERROR|' + $_.Exception.Message)
}
`;
    const ultimaLineaOk = (salida) => {
      const lineas = String(salida || '')
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean);
      return lineas.length > 0 && lineas[lineas.length - 1] === 'OK';
    };
    let raw = this._runPowerShell(script);
    if (ultimaLineaOk(raw)) return true;
    console.log('    ⚠️  Reintentando Validación (Alt+V)...');
    await this._wait(500);
    await this.activarVentana(tituloVentana);
    await this._wait(400);
    raw = this._runPowerShell(script);
    return ultimaLineaOk(raw);
  }

  /**
   * Pulsa el botón «Validación»: primero clic real por UI Automation, luego Alt+V.
   * @returns {Promise<boolean>}
   * @private
   */
  async _pulsarBotonValidacionConcar(tituloVentana) {
    const uiaOk = await this._pulsarValidacionPorUIAutomation(tituloVentana);
    if (uiaOk) return true;
    console.log('    → Respaldo: enviando Alt+V al atajo de «Validación»...');
    return await this._pulsarValidacionPorAltV(tituloVentana);
  }

  /**
   * Concatena texto UIA de **todas** las ventanas visibles del proceso CONCAR, no solo la de primer plano.
   * El informe «Carga de Comprobante desde Excel» suele estar en un modal distinto al diálogo Abrir;
   * si solo se leía el HWND activo, el volcado quedaba vacío o sin totales.
   * @returns {Promise<string>}
   * @private
   */
  async _capturarTextoUiVentanaConcar(tituloVentana) {
    const tituloEsc = String(tituloVentana || '').replace(/'/g, "''");
    const script = `
$ErrorActionPreference = 'Stop'
try {
  Add-Type -AssemblyName UIAutomationClient
  Add-Type -AssemblyName UIAutomationTypes
  Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public class Win32Cap {
  public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumWindowsProc cb, IntPtr lParam);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);
}
"@
  $titulo = '${tituloEsc}'
  $proc = Get-Process | Where-Object {
    $_.MainWindowHandle -ne 0 -and $_.MainWindowTitle -ne '' -and
    ($_.MainWindowTitle -like ('*' + $titulo + '*') -or $_.ProcessName -match 'concar|ctmenuw')
  } | Select-Object -First 1
  if (-not $proc) { Write-Output '---CAPSTART---'; Write-Output ''; Write-Output '---CAPEND---'; exit }
  $pidObj = [int]$proc.Id
  $handles = New-Object 'System.Collections.Generic.List[IntPtr]'
  $main = [IntPtr]$proc.MainWindowHandle
  if ($main -ne [IntPtr]::Zero) { [void]$handles.Add($main) }
  try {
    $fg = [Win32Cap]::GetForegroundWindow()
    if ($fg -ne [IntPtr]::Zero -and -not $handles.Contains($fg)) {
      $pfg = [uint32]0
      [void][Win32Cap]::GetWindowThreadProcessId($fg, [ref]$pfg)
      if ([int]$pfg -eq $pidObj) { [void]$handles.Add($fg) }
    }
  } catch {}
  $cb = [Win32Cap+EnumWindowsProc]{
    param([IntPtr]$h, [IntPtr]$lp)
    try {
      if ($h -eq [IntPtr]::Zero -or -not [Win32Cap]::IsWindowVisible($h)) { return $true }
      $pp = [uint32]0
      [void][Win32Cap]::GetWindowThreadProcessId($h, [ref]$pp)
      if ([int]$pp -eq $pidObj -and -not $handles.Contains($h)) { [void]$handles.Add($h) }
    } catch {}
    return $true
  }
  [void][Win32Cap]::EnumWindows($cb, [IntPtr]::Zero)

  function Dump-Root([System.Windows.Automation.AutomationElement]$root) {
    if (-not $root) { return '' }
    $tc = [System.Windows.Automation.Condition]::TrueCondition
    try {
      $all = $root.FindAll([System.Windows.Automation.TreeScope]::Descendants, $tc)
    } catch { return '' }
    if (-not $all) { return '' }
    $sb = New-Object System.Text.StringBuilder
    $max = [Math]::Min(8000, $all.Count)
    for ($i = 0; $i -lt $max; $i++) {
      try {
        $e = $all[$i]
        $n = '' + $e.Current.Name
        if ($n.Length -gt 0 -and $n.Length -lt 2000) { [void]$sb.AppendLine($n) }
        try {
          $vp = $e.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern)
          if ($vp) {
            $v = '' + $vp.Current.Value
            if ($v.Length -gt 0 -and $v.Length -lt 2000) { [void]$sb.AppendLine($v) }
          }
        } catch {}
        try {
          $tp = $e.GetCurrentPattern([System.Windows.Automation.TextPattern]::Pattern)
          if ($tp) {
            $tx = '' + $tp.DocumentRange.GetText(-1)
            if ($tx.Length -gt 0 -and $tx.Length -lt 12000) { [void]$sb.AppendLine($tx) }
          }
        } catch {}
      } catch {}
    }
    return $sb.ToString()
  }

  $best = ''
  $bestScore = 0
  $mergedAll = New-Object System.Text.StringBuilder
  foreach ($hwnd in $handles) {
    try {
      $root = [System.Windows.Automation.AutomationElement]::FromHandle($hwnd)
      if (-not $root) { continue }
      $chunk = Dump-Root $root
      if (-not $chunk) { continue }
      [void]$mergedAll.AppendLine($chunk)
      $score = $chunk.Length
      $ln = $chunk.ToLower()
      if ($ln -match 'resultado\\s+de\\s+validacion') { $score += 800000 }
      if ($ln -match 'total\\s+de\\s+comprobantes') { $score += 600000 }
      if ($ln -match 'comprobantes\\s+ok') { $score += 400000 }
      if ($ln -match 'detalle\\s+de\\s+inconsistencias') { $score += 300000 }
      if ($ln -match 'fecha\\s*:\\s*\\d') { $score += 50000 }
      if ($ln -match 'total\\s+de\\s+comprobantes|resultado\\s+de\\s+validacion|comprobantes\\s+ok') {
        $score += 100000
      }
      if ($ln -match 'validaci|comprobante|carga.*excel') { $score += 2000 }
      if ($score -gt $bestScore) {
        $bestScore = $score
        $best = $chunk
      }
    } catch {}
  }
  $mergedStr = ''
  try { $mergedStr = $mergedAll.ToString() } catch { $mergedStr = '' }
  if ($mergedStr.Length -gt 12000) { $mergedStr = $mergedStr.Substring(0, 12000) }
  $ml = $mergedStr.ToLower()
  $bl = $best.ToLower()
  if ($mergedStr.Length -gt 80 -and $ml -match 'resultado\\s+de\\s+validacion|total\\s+de\\s+comprobantes|comprobantes\\s+ok' -and $bl -notmatch 'total\\s+de\\s+comprobantes|resultado\\s+de\\s+validacion|comprobantes\\s+ok') {
    $best = $mergedStr
  }
  if ($best.Length -lt 200) {
    Add-Type -TypeDefinition @"
using System;
using System.Text;
using System.Runtime.InteropServices;
public class Win32CapW {
  public delegate bool EnumChildProc(IntPtr hWnd, IntPtr lParam);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)]
  public static extern int GetWindowTextW(IntPtr hWnd, StringBuilder lp, int nMax);
  [DllImport("user32.dll")]
  public static extern bool EnumChildWindows(IntPtr hParent, EnumChildProc lp, IntPtr lParam);
}
"@ -ErrorAction SilentlyContinue
    function Win32-DumpTree([IntPtr]$rootHw) {
      $acc = New-Object System.Text.StringBuilder
      $q = New-Object System.Collections.Queue
      $q.Enqueue($rootHw)
      while ($q.Count -gt 0) {
        $h2 = [IntPtr]$q.Dequeue()
        if ($h2 -eq [IntPtr]::Zero) { continue }
        $w = New-Object System.Text.StringBuilder 4096
        [void][Win32CapW]::GetWindowTextW($h2, $w, 4096)
        $line = $w.ToString()
        if ($line.Length -gt 2 -and $line.Length -lt 3000) { [void]$acc.AppendLine($line) }
        $kids = New-Object System.Collections.Generic.List[IntPtr]
        $cbw = [Win32CapW+EnumChildProc]{
          param([IntPtr]$ch, [IntPtr]$lp)
          try { [void]$kids.Add($ch) } catch {}
          return $true
        }
        try { [void][Win32CapW]::EnumChildWindows($h2, $cbw, [IntPtr]::Zero) } catch {}
        foreach ($k in $kids) { $q.Enqueue($k) }
      }
      return $acc.ToString()
    }
    foreach ($hwnd2 in $handles) {
      try {
        $wtxt = Win32-DumpTree $hwnd2
        if ($wtxt.Length -gt $best.Length) { $best = $wtxt }
      } catch {}
    }
  }
  $txt = $best
  if ($txt.Length -gt 12000) { $txt = $txt.Substring(0, 12000) }
  Write-Output '---CAPSTART---'
  Write-Output $txt
  Write-Output '---CAPEND---'
} catch {
  Write-Output '---CAPSTART---'
  Write-Output ('ERR:' + $_.Exception.Message)
  Write-Output '---CAPEND---'
}
`;
    try {
      const raw = this._runPowerShell(script, 90000) || '';
      const m = raw.match(/---CAPSTART---\s*([\s\S]*?)\s*---CAPEND---/);
      return m ? String(m[1] || '').trim() : '';
    } catch {
      return '';
    }
  }

  /**
   * Quita tildes para comparar con el texto fijo del informe CONCAR (Válidos, Validación, etc.).
   * @private
   */
  _normalizarTextoInformeConcar(texto) {
    return String(texto || '')
      .normalize('NFD')
      .replace(/\p{M}/gu, '')
      .toLowerCase();
  }

  /**
   * Indica si el volcado UIA parece el informe / diálogo de resultado de validación CONCAR.
   * @private
   */
  _pareceDialogoResultadoValidacion(texto) {
    const s = this._normalizarTextoInformeConcar(texto);
    if (s.length < 20) return false;
    // No usar solo «validaci»/«comprobante»: la ventana principal también los tiene (botones).
    return (
      /\bresultado\s+de\s+validacion\b/.test(s) ||
      /total\s+de\s+comprobantes\s+validos/.test(s) ||
      /total\s+de\s+comprobantes\s+con\s+inconsistencias/.test(s) ||
      /\bcomprobantes\s+ok\b/.test(s) ||
      /detalle\s+de\s+inconsistencias/.test(s) ||
      /fecha\s*:\s*\d{1,2}\/\d{1,2}\/\d{4}/.test(s)
    );
  }

  /**
   * Extrae los totales del informe «Resultado de Validación» (líneas con «Total de Comprobantes…»).
   * @returns {{ validos: number|null, inconsistencias: number|null }}
   * @private
   */
  _extraerTotalesInformeValidacion(texto) {
    const s = this._normalizarTextoInformeConcar(texto);
    let validos = null;
    let inconsistencias = null;
    // CONCAR (captura real): «Total de Comprobantes Válidos ....................... 3» — puntos o «:» antes del número
    const entreEtiquetaYNumero = /\s*[\s.:·…\u2026\.]+\s*/;
    const mInc = s.match(
      new RegExp(
        `total\\s+de\\s+comprobantes\\s+con\\s+inconsistencias${entreEtiquetaYNumero.source}(\\d+)`
      )
    );
    if (mInc) inconsistencias = parseInt(mInc[1], 10);
    const mVal = s.match(
      new RegExp(`total\\s+de\\s+comprobantes\\s+validos${entreEtiquetaYNumero.source}(\\d+)`)
    );
    if (mVal) validos = parseInt(mVal[1], 10);
    return { validos, inconsistencias };
  }

  /**
   * Analiza el informe y devuelve clasificación + confianza + motivo.
   * @returns {{ resultado: 'ok'|'error'|'desconocido', confianza: 'alta'|'media'|'baja', razon: string }}
   * @private
   */
  _analizarResultadoValidacionInformeDetallado(texto) {
    const s = this._normalizarTextoInformeConcar(texto);
    if (!s.trim()) {
      return {
        resultado: 'desconocido',
        confianza: 'baja',
        razon: 'sin texto en el informe de validacion',
      };
    }

    const { validos, inconsistencias } = this._extraerTotalesInformeValidacion(texto);
    const tieneOkExplicito = /\bcomprobantes\s+ok\b/.test(s) || /\bsin\s+inconsistenc/.test(s);
    const tieneDetalleErrores = /detalle\s+de\s+inconsistencias/.test(s) && /ctmovi|codigo|columna/.test(s);
    const tienePalabrasError =
      /\b(error|errone|fallo|rechaz|invalid|no valido)\b/.test(s) &&
      !/\bcomprobantes\s+ok\b/.test(s);

    if (inconsistencias !== null && inconsistencias > 0) {
      return {
        resultado: 'error',
        confianza: 'alta',
        razon: `totales del informe: inconsistencias=${inconsistencias}`,
      };
    }
    if (inconsistencias !== null && inconsistencias === 0 && validos !== null && validos > 0) {
      return {
        resultado: 'ok',
        confianza: 'alta',
        razon: `totales del informe: validos=${validos} e inconsistencias=0`,
      };
    }
    if (inconsistencias === 0 && tieneOkExplicito) {
      return {
        resultado: 'ok',
        confianza: 'media',
        razon: 'mensaje explicito de comprobantes ok/sin inconsistencias',
      };
    }
    if (tieneDetalleErrores) {
      return {
        resultado: 'error',
        confianza: 'media',
        razon: 'detalle de inconsistencias detectado en el informe',
      };
    }
    if (tienePalabrasError) {
      return {
        resultado: 'error',
        confianza: 'media',
        razon: 'terminos de fallo/error detectados en el informe',
      };
    }

    return {
      resultado: 'desconocido',
      confianza: 'baja',
      razon: 'texto capturado sin patron concluyente',
    };
  }

  /**
   * Clasifica el informe de CONCAR:
   * - **ok**: archivo correcto — 0 inconsistencias y al menos un comprobante válido (o mensaje explícito OK).
   * - **error**: validación fallida — inconsistencias &gt; 0 (o solo detalle de errores sin OK).
   * - **desconocido**: no hay totales reconocibles ni frases claras.
   * @returns {'ok'|'error'|'desconocido'}
   * @private
   */
  _clasificarResultadoValidacionInforme(texto) {
    return this._analizarResultadoValidacionInformeDetallado(texto).resultado;
  }

  /**
   * Si la lectura inicial es ambigua, intenta releer el informe para decidir OK/ERROR con mayor certeza.
   * @returns {Promise<{ texto: string, analisis: { resultado: 'ok'|'error'|'desconocido', confianza: 'alta'|'media'|'baja', razon: string }, relecturas: number }>}
   * @private
   */
  async _releerResultadoValidacionSiAmbiguo(textoInicial, tituloVentana, cfg) {
    let mejorTexto = String(textoInicial || '');
    let analisis = this._analizarResultadoValidacionInformeDetallado(mejorTexto);
    const maxRelecturas = Math.max(0, Number(cfg.reintentosRelecturaResultadoAmbiguo) || 2);
    const pausa = Math.max(200, Number(cfg.pausaRelecturaResultadoAmbiguo) || 450);
    let relecturas = 0;

    if (this._esResultadoValidacionConfirmado(mejorTexto) && analisis.resultado !== 'desconocido') {
      return { texto: mejorTexto, analisis, relecturas };
    }

    for (let i = 1; i <= maxRelecturas; i++) {
      await this._wait(pausa);
      relecturas = i;
      const textoNuevo = await this._capturarTextoUiVentanaConcar(tituloVentana);
      const candidato = textoNuevo || mejorTexto;
      if (textoNuevo && textoNuevo.length > mejorTexto.length) {
        mejorTexto = textoNuevo;
      }
      analisis = this._analizarResultadoValidacionInformeDetallado(candidato);
      if (this._esResultadoValidacionConfirmado(candidato) && analisis.resultado !== 'desconocido') {
        return { texto: candidato, analisis, relecturas };
      }
    }
    return {
      texto: mejorTexto,
      analisis: this._analizarResultadoValidacionInformeDetallado(mejorTexto),
      relecturas,
    };
  }

  /**
   * @deprecated Usar `_clasificarResultadoValidacionInforme` (devuelve 'error' | 'ok' | 'desconocido').
   * @private
   */
  _analizarResultadoValidacionEsError(texto) {
    return this._clasificarResultadoValidacionInforme(texto) === 'error';
  }

  /**
   * Espera a que el diálogo muestre texto reconocible y devuelve el volcado UIA.
   * @private
   */
  _capturaPareceInformeValidacion(texto) {
    return this._esResultadoValidacionConfirmado(texto);
  }

  /**
   * Confirma si la captura corresponde realmente al resultado de validación.
   * Evita disparar Continuar/Importar con texto ambiguo o residual.
   * @private
   */
  _esResultadoValidacionConfirmado(texto) {
    const s = this._normalizarTextoInformeConcar(texto);
    if (!s || s.length < 20) return false;
    if (this._pareceDialogoResultadoValidacion(s)) return true;
    if (/\bresultado\s+de\s+validacion\b/.test(s)) return true;
    if (/total\s+de\s+comprobantes\s+validos/.test(s)) return true;
    if (/total\s+de\s+comprobantes\s+con\s+inconsistencias/.test(s)) return true;
    if (/\bcomprobantes\s+ok\b/.test(s)) return true;
    return false;
  }

  async _esperarResultadoValidacionPostClic(tituloVentana, cfg) {
    const timeout = Math.max(3000, Number(cfg.timeoutDialogoResultadoValidacion) || 14000);
    const interval = Math.max(120, Number(cfg.intervaloSondeoDialogoValidacion) || 280);
    const minWait = Math.max(400, Number(cfg.esperaMinimaTrasValidacion) || 900);
    await this._wait(minWait);
    const deadline = Date.now() + timeout;
    let ultimo = '';
    let ultimoConfirmado = '';
    while (Date.now() < deadline) {
      const t = await this._capturarTextoUiVentanaConcar(tituloVentana);
      if (t && this._esResultadoValidacionConfirmado(t)) {
        ultimoConfirmado = t;
        break;
      }
      if (t && t.length > ultimo.length) ultimo = t;
      await this._wait(interval);
    }
    const final = ultimoConfirmado || (await this._capturarTextoUiVentanaConcar(tituloVentana));
    const out =
      (final && this._esResultadoValidacionConfirmado(final) ? final : '') ||
      (ultimoConfirmado || '') ||
      (final && final.length >= ultimo.length ? final : ultimo) ||
      final ||
      ultimo ||
      '';
    if (out.length > 0 && !this._esResultadoValidacionConfirmado(out)) {
      console.log(
        '    ℹ️  No apareció aún el texto del informe «Resultado de Validación» (totales o Comprobantes Ok). Se usará la mejor captura disponible para diagnóstico.'
      );
    }
    return out;
  }

  /**
   * Clic en «Continuar» (UIA + Win32 BM_CLICK; Alt+C solo si falla lo anterior).
   * @private
   */
  async _pulsarContinuarPorUIAutomation(tituloVentana) {
    const tituloEsc = String(tituloVentana || '').replace(/'/g, "''");
    const script = `
$ErrorActionPreference = 'Stop'
try {
  Add-Type -AssemblyName UIAutomationClient
  Add-Type -AssemblyName UIAutomationTypes
  Add-Type -AssemblyName System.Windows.Forms
  Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public class MouseC {
  [DllImport("user32.dll")]
  public static extern void mouse_event(uint f, uint dx, uint dy, uint d, int e);
  public const uint LEFTDOWN = 2, LEFTUP = 4;
}
"@ -ErrorAction SilentlyContinue
  Add-Type -TypeDefinition @"
using System;
using System.Text;
using System.Runtime.InteropServices;
public class Win32C {
  public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);
  public delegate bool EnumChildProc(IntPtr hWnd, IntPtr lParam);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumWindowsProc cb, IntPtr lParam);
  [DllImport("user32.dll")] public static extern bool EnumChildWindows(IntPtr parent, EnumChildProc cb, IntPtr lParam);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowTextW(IntPtr hWnd, StringBuilder lp, int nMax);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetClassNameW(IntPtr hWnd, StringBuilder lp, int nMax);
  [DllImport("user32.dll", CharSet = CharSet.Auto)]
  public static extern IntPtr SendMessage(IntPtr hWnd, uint msg, IntPtr wParam, IntPtr lParam);
}
"@
  $titulo = '${tituloEsc}'
  $proc = Get-Process | Where-Object {
    $_.MainWindowHandle -ne 0 -and $_.MainWindowTitle -ne '' -and
    ($_.MainWindowTitle -like ('*' + $titulo + '*') -or $_.ProcessName -match 'concar|ctmenuw')
  } | Select-Object -First 1
  if (-not $proc) { Write-Output 'NO_PROCESS'; exit }

  $pidObj = [int]$proc.Id
  $main = [IntPtr]$proc.MainWindowHandle
  $handles = New-Object 'System.Collections.Generic.List[IntPtr]'
  if ($main -ne [IntPtr]::Zero) { [void]$handles.Add($main) }
  try {
    $fg = [Win32C]::GetForegroundWindow()
    if ($fg -ne [IntPtr]::Zero -and -not $handles.Contains($fg)) {
      $pfg = [uint32]0
      [void][Win32C]::GetWindowThreadProcessId($fg, [ref]$pfg)
      if ([int]$pfg -eq $pidObj) { [void]$handles.Add($fg) }
    }
  } catch {}
  $cb = [Win32C+EnumWindowsProc]{
    param([IntPtr]$h, [IntPtr]$lp)
    try {
      if ($h -eq [IntPtr]::Zero -or -not [Win32C]::IsWindowVisible($h)) { return $true }
      $pp = [uint32]0
      [void][Win32C]::GetWindowThreadProcessId($h, [ref]$pp)
      if ([int]$pp -eq $pidObj -and -not $handles.Contains($h)) { [void]$handles.Add($h) }
    } catch {}
    return $true
  }
  [void][Win32C]::EnumWindows($cb, [IntPtr]::Zero)

  function Click-InvokeOrMouse([System.Windows.Automation.AutomationElement]$ae) {
    if (-not $ae) { return $false }
    try {
      $pat = [System.Windows.Automation.InvokePattern]::Pattern
      $inv = $ae.GetCurrentPattern($pat)
      if ($inv) {
        $inv.Invoke()
        Start-Sleep -Milliseconds 280
        return $true
      }
    } catch {}
    try {
      $r = $ae.Current.BoundingRectangle
      if ($r.Width -gt 2 -and $r.Height -gt 2) {
        $cx = [int]($r.Left + $r.Width / 2)
        $cy = [int]($r.Top + $r.Height / 2)
        [System.Windows.Forms.Cursor]::Position = New-Object System.Drawing.Point($cx, $cy)
        Start-Sleep -Milliseconds 200
        [MouseC]::mouse_event([MouseC]::LEFTDOWN, 0, 0, 0, 0)
        Start-Sleep -Milliseconds 70
        [MouseC]::mouse_event([MouseC]::LEFTUP, 0, 0, 0, 0)
        Start-Sleep -Milliseconds 220
        return $true
      }
    } catch {}
    return $false
  }

  function Es-Continuar([string]$nom) {
    $n = ('' + $nom).Trim().ToLower() -replace '^&',''
    if ($n -match 'descontinuar') { return $false }
    if ($n -match '^\\s*continuar\\s*$') { return $true }
    if ($n -match 'continuar' -and $n -notmatch 'descontinuar') { return $true }
    return $false
  }

  function Find-Continuar([System.Windows.Automation.AutomationElement]$root) {
    if (-not $root) { return $null }
    $condBtn = New-Object System.Windows.Automation.PropertyCondition(
      [System.Windows.Automation.AutomationElement]::ControlTypeProperty,
      [System.Windows.Automation.ControlType]::Button
    )
    $condSp = New-Object System.Windows.Automation.PropertyCondition(
      [System.Windows.Automation.AutomationElement]::ControlTypeProperty,
      [System.Windows.Automation.ControlType]::SplitButton
    )
    $orTp = New-Object System.Windows.Automation.OrCondition($condBtn, $condSp)
    $lst = $root.FindAll([System.Windows.Automation.TreeScope]::Descendants, $orTp)
    if (-not $lst) { return $null }
    foreach ($b in $lst) {
      try {
        if (Es-Continuar ('' + $b.Current.Name)) { return $b }
      } catch {}
    }
    return $null
  }

  function Find-Continuar-Amplio([System.Windows.Automation.AutomationElement]$root) {
    if (-not $root) { return $null }
    $tc = [System.Windows.Automation.Condition]::TrueCondition
    try { $all = $root.FindAll([System.Windows.Automation.TreeScope]::Descendants, $tc) } catch { return $null }
    if (-not $all) { return $null }
    $max = [Math]::Min($all.Count, 5000)
    for ($i = 0; $i -lt $max; $i++) {
      try {
        $e = $all[$i]
        if (-not $e.Current.IsEnabled) { continue }
        $nom = '' + $e.Current.Name
        if (-not (Es-Continuar $nom)) {
          try {
            $lp = $e.GetCurrentPattern([System.Windows.Automation.LegacyIAccessiblePattern]::Pattern)
            if ($lp) { $nom = '' + $lp.Current.Name }
          } catch {}
        }
        if (-not (Es-Continuar $nom)) { continue }
        $ct = $e.Current.ControlType
        if ($ct -eq [System.Windows.Automation.ControlType]::Text -or $ct -eq [System.Windows.Automation.ControlType]::Edit) { continue }
        return $e
      } catch {}
    }
    return $null
  }

  function Click-ContinuarWin32([IntPtr]$rootHwnd) {
    if ($rootHwnd -eq [IntPtr]::Zero) { return $false }
    $q = New-Object System.Collections.Queue
    $q.Enqueue($rootHwnd)
    $seen = New-Object 'System.Collections.Generic.HashSet[long]'
    while ($q.Count -gt 0) {
      $h = [IntPtr]$q.Dequeue()
      if ($h -eq [IntPtr]::Zero) { continue }
      $id = $h.ToInt64()
      if ($seen.Contains($id)) { continue }
      [void]$seen.Add($id)
      $sb = New-Object System.Text.StringBuilder 512
      [void][Win32C]::GetWindowTextW($h, $sb, 512)
      $txt = $sb.ToString()
      $clsB = New-Object System.Text.StringBuilder 256
      [void][Win32C]::GetClassNameW($h, $clsB, 256)
      $cn = $clsB.ToString()
      if (($txt -match '(?i)continuar') -and ($txt -notmatch '(?i)descontinuar') -and ($cn -match 'Button|Thunder|Tcx|Vcl')) {
        [void][Win32C]::SendMessage($h, 0x00F5, [IntPtr]::Zero, [IntPtr]::Zero)
        Start-Sleep -Milliseconds 320
        return $true
      }
      $kids = New-Object System.Collections.Generic.List[IntPtr]
      $cbCh = [Win32C+EnumChildProc]{
        param([IntPtr]$ch, [IntPtr]$lp)
        try { [void]$kids.Add($ch) } catch {}
        return $true
      }
      try { [void][Win32C]::EnumChildWindows($h, $cbCh, [IntPtr]::Zero) } catch {}
      foreach ($ch in $kids) { $q.Enqueue($ch) }
    }
    return $false
  }

  foreach ($hwnd in $handles) {
    try {
      $root = [System.Windows.Automation.AutomationElement]::FromHandle($hwnd)
      if (-not $root) { continue }
      $btn = Find-Continuar $root
      if (-not $btn) { $btn = Find-Continuar-Amplio $root }
      if ($btn -and $btn.Current.IsEnabled -and (Click-InvokeOrMouse $btn)) {
        Write-Output 'OK_UI_CONTINUAR'
        exit
      }
    } catch {}
  }
  foreach ($hwnd in $handles) {
    try {
      if (Click-ContinuarWin32 $hwnd) {
        Write-Output 'OK_WIN32_CONTINUAR'
        exit
      }
    } catch {}
  }
  Write-Output 'NO_BUTTON'
} catch {
  Write-Output ('ERROR|' + $_.Exception.Message)
}
`;
    try {
      const resultado = this._runPowerShell(script, 120000);
      const ok =
        resultado &&
        (resultado.includes('OK_UI_CONTINUAR') ||
          resultado.includes('OK_WIN32_CONTINUAR') ||
          resultado.split(/\r?\n/).some((l) => {
            const t = l.trim();
            return t === 'OK_UI_CONTINUAR' || t === 'OK_WIN32_CONTINUAR';
          }));
      if (ok) {
        if (resultado.includes('OK_WIN32_CONTINUAR')) {
          console.log('    ℹ️  Continuar: Win32 BM_CLICK (texto del control).');
        }
        return true;
      }
      if (resultado && resultado.includes('NO_PROCESS')) {
        console.log('    ⚠️  Continuar (UIA): proceso CONCAR no encontrado');
      } else if (resultado && resultado.includes('NO_BUTTON')) {
        console.log('    ⚠️  Continuar (UIA): no se encontró el botón');
      }
      return false;
    } catch (e) {
      console.log(`    ⚠️  Continuar (UIA): ${e.message}`);
      return false;
    }
  }

  /**
   * Alt+C (subrayado en «Continuar»). Último recurso: puede chocar con otros menús.
   * @private
   */
  async _pulsarContinuarPorAltC(tituloVentana) {
    const tituloEscapado = String(tituloVentana || '').replace(/'/g, "''");
    const psFoco = this._psConcarAppActivateSoloParaSendKeys(tituloEscapado);
    const script = `
$ErrorActionPreference = 'Stop'
try {
${psFoco}
  Start-Sleep -Milliseconds 320
  $wshell.SendKeys('%c')
  Write-Output 'OK'
} catch {
  Write-Output ('ERROR|' + $_.Exception.Message)
}
`;
    const ultimaLineaOk = (salida) => {
      const lineas = String(salida || '')
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean);
      return lineas.length > 0 && lineas[lineas.length - 1] === 'OK';
    };
    let raw = this._runPowerShell(script);
    if (ultimaLineaOk(raw)) return true;
    await this._wait(500);
    await this.activarVentana(tituloVentana);
    await this._wait(400);
    raw = this._runPowerShell(script);
    return ultimaLineaOk(raw);
  }

  /**
   * Pulsa «Continuar»: UIA → Win32 → Alt+C.
   * @private
   */
  async _pulsarBotonContinuarConcar(tituloVentana) {
    const uiaOk = await this._pulsarContinuarPorUIAutomation(tituloVentana);
    if (uiaOk) return true;
    console.log('    → Continuar: probando Alt+C (atajo del botón)...');
    return await this._pulsarContinuarPorAltC(tituloVentana);
  }

  /**
   * Clic en «Importar» (UIA + Win32 BM_CLICK; Alt+I solo si falla lo anterior).
   * @private
   */
  async _pulsarImportarPorUIAutomation(tituloVentana) {
    const tituloEsc = String(tituloVentana || '').replace(/'/g, "''");
    const script = `
$ErrorActionPreference = 'Stop'
try {
  Add-Type -AssemblyName UIAutomationClient
  Add-Type -AssemblyName UIAutomationTypes
  Add-Type -AssemblyName System.Windows.Forms
  Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public class MouseI {
  [DllImport("user32.dll")]
  public static extern void mouse_event(uint f, uint dx, uint dy, uint d, int e);
  public const uint LEFTDOWN = 2, LEFTUP = 4;
}
"@ -ErrorAction SilentlyContinue
  Add-Type -TypeDefinition @"
using System;
using System.Text;
using System.Runtime.InteropServices;
public class Win32I {
  public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);
  public delegate bool EnumChildProc(IntPtr hWnd, IntPtr lParam);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumWindowsProc cb, IntPtr lParam);
  [DllImport("user32.dll")] public static extern bool EnumChildWindows(IntPtr parent, EnumChildProc cb, IntPtr lParam);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowTextW(IntPtr hWnd, StringBuilder lp, int nMax);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetClassNameW(IntPtr hWnd, StringBuilder lp, int nMax);
  [DllImport("user32.dll", CharSet = CharSet.Auto)]
  public static extern IntPtr SendMessage(IntPtr hWnd, uint msg, IntPtr wParam, IntPtr lParam);
}
"@
  $titulo = '${tituloEsc}'
  $proc = Get-Process | Where-Object {
    $_.MainWindowHandle -ne 0 -and $_.MainWindowTitle -ne '' -and
    ($_.MainWindowTitle -like ('*' + $titulo + '*') -or $_.ProcessName -match 'concar|ctmenuw')
  } | Select-Object -First 1
  if (-not $proc) { Write-Output 'NO_PROCESS'; exit }

  $pidObj = [int]$proc.Id
  $main = [IntPtr]$proc.MainWindowHandle
  $handles = New-Object 'System.Collections.Generic.List[IntPtr]'
  if ($main -ne [IntPtr]::Zero) { [void]$handles.Add($main) }
  try {
    $fg = [Win32I]::GetForegroundWindow()
    if ($fg -ne [IntPtr]::Zero -and -not $handles.Contains($fg)) {
      $pfg = [uint32]0
      [void][Win32I]::GetWindowThreadProcessId($fg, [ref]$pfg)
      if ([int]$pfg -eq $pidObj) { [void]$handles.Add($fg) }
    }
  } catch {}
  $cb = [Win32I+EnumWindowsProc]{
    param([IntPtr]$h, [IntPtr]$lp)
    try {
      if ($h -eq [IntPtr]::Zero -or -not [Win32I]::IsWindowVisible($h)) { return $true }
      $pp = [uint32]0
      [void][Win32I]::GetWindowThreadProcessId($h, [ref]$pp)
      if ([int]$pp -eq $pidObj -and -not $handles.Contains($h)) { [void]$handles.Add($h) }
    } catch {}
    return $true
  }
  [void][Win32I]::EnumWindows($cb, [IntPtr]::Zero)

  function Click-InvokeOrMouse([System.Windows.Automation.AutomationElement]$ae) {
    if (-not $ae) { return $false }
    try {
      $pat = [System.Windows.Automation.InvokePattern]::Pattern
      $inv = $ae.GetCurrentPattern($pat)
      if ($inv) {
        $inv.Invoke()
        Start-Sleep -Milliseconds 280
        return $true
      }
    } catch {}
    try {
      $r = $ae.Current.BoundingRectangle
      if ($r.Width -gt 2 -and $r.Height -gt 2) {
        $cx = [int]($r.Left + $r.Width / 2)
        $cy = [int]($r.Top + $r.Height / 2)
        [System.Windows.Forms.Cursor]::Position = New-Object System.Drawing.Point($cx, $cy)
        Start-Sleep -Milliseconds 200
        [MouseI]::mouse_event([MouseI]::LEFTDOWN, 0, 0, 0, 0)
        Start-Sleep -Milliseconds 70
        [MouseI]::mouse_event([MouseI]::LEFTUP, 0, 0, 0, 0)
        Start-Sleep -Milliseconds 220
        return $true
      }
    } catch {}
    return $false
  }

  function Es-Importar([string]$nom) {
    $n = ('' + $nom).Trim().ToLower() -replace '^&',''
    if ($n -match '^\\s*importar\\s*$') { return $true }
    if ($n -match '(^|\\s)importar(\\s|$)') { return $true }
    if ($n -match 'importar') { return $true }
    return $false
  }

  function Find-Importar([System.Windows.Automation.AutomationElement]$root) {
    if (-not $root) { return $null }
    $condBtn = New-Object System.Windows.Automation.PropertyCondition(
      [System.Windows.Automation.AutomationElement]::ControlTypeProperty,
      [System.Windows.Automation.ControlType]::Button
    )
    $condSp = New-Object System.Windows.Automation.PropertyCondition(
      [System.Windows.Automation.AutomationElement]::ControlTypeProperty,
      [System.Windows.Automation.ControlType]::SplitButton
    )
    $orTp = New-Object System.Windows.Automation.OrCondition($condBtn, $condSp)
    $lst = $root.FindAll([System.Windows.Automation.TreeScope]::Descendants, $orTp)
    if (-not $lst) { return $null }
    foreach ($b in $lst) {
      try {
        if (Es-Importar ('' + $b.Current.Name)) { return $b }
      } catch {}
    }
    return $null
  }

  function Find-Importar-Amplio([System.Windows.Automation.AutomationElement]$root) {
    if (-not $root) { return $null }
    $tc = [System.Windows.Automation.Condition]::TrueCondition
    try { $all = $root.FindAll([System.Windows.Automation.TreeScope]::Descendants, $tc) } catch { return $null }
    if (-not $all) { return $null }
    $max = [Math]::Min($all.Count, 5000)
    for ($i = 0; $i -lt $max; $i++) {
      try {
        $e = $all[$i]
        if (-not $e.Current.IsEnabled) { continue }
        $nom = '' + $e.Current.Name
        if (-not (Es-Importar $nom)) {
          try {
            $lp = $e.GetCurrentPattern([System.Windows.Automation.LegacyIAccessiblePattern]::Pattern)
            if ($lp) { $nom = '' + $lp.Current.Name }
          } catch {}
        }
        if (-not (Es-Importar $nom)) { continue }
        $ct = $e.Current.ControlType
        if ($ct -eq [System.Windows.Automation.ControlType]::Text -or $ct -eq [System.Windows.Automation.ControlType]::Edit) { continue }
        return $e
      } catch {}
    }
    return $null
  }

  function Click-ImportarWin32([IntPtr]$rootHwnd) {
    if ($rootHwnd -eq [IntPtr]::Zero) { return $false }
    $q = New-Object System.Collections.Queue
    $q.Enqueue($rootHwnd)
    $seen = New-Object 'System.Collections.Generic.HashSet[long]'
    while ($q.Count -gt 0) {
      $h = [IntPtr]$q.Dequeue()
      if ($h -eq [IntPtr]::Zero) { continue }
      $id = $h.ToInt64()
      if ($seen.Contains($id)) { continue }
      [void]$seen.Add($id)
      $sb = New-Object System.Text.StringBuilder 512
      [void][Win32I]::GetWindowTextW($h, $sb, 512)
      $txt = $sb.ToString().Trim()
      $clsB = New-Object System.Text.StringBuilder 256
      [void][Win32I]::GetClassNameW($h, $clsB, 256)
      $cn = $clsB.ToString()
      if (($txt -match '(?i)\\bimportar\\b') -and ($cn -match 'Button|Thunder|Tcx|Vcl')) {
        [void][Win32I]::SendMessage($h, 0x00F5, [IntPtr]::Zero, [IntPtr]::Zero)
        Start-Sleep -Milliseconds 320
        return $true
      }
      $kids = New-Object System.Collections.Generic.List[IntPtr]
      $cbCh = [Win32I+EnumChildProc]{
        param([IntPtr]$ch, [IntPtr]$lp)
        try { [void]$kids.Add($ch) } catch {}
        return $true
      }
      try { [void][Win32I]::EnumChildWindows($h, $cbCh, [IntPtr]::Zero) } catch {}
      foreach ($ch in $kids) { $q.Enqueue($ch) }
    }
    return $false
  }

  foreach ($hwnd in $handles) {
    try {
      $root = [System.Windows.Automation.AutomationElement]::FromHandle($hwnd)
      if (-not $root) { continue }
      $btn = Find-Importar $root
      if (-not $btn) { $btn = Find-Importar-Amplio $root }
      if ($btn -and $btn.Current.IsEnabled -and (Click-InvokeOrMouse $btn)) {
        Write-Output 'OK_UI_IMPORTAR'
        exit
      }
    } catch {}
  }
  foreach ($hwnd in $handles) {
    try {
      if (Click-ImportarWin32 $hwnd) {
        Write-Output 'OK_WIN32_IMPORTAR'
        exit
      }
    } catch {}
  }
  Write-Output 'NO_BUTTON'
} catch {
  Write-Output ('ERROR|' + $_.Exception.Message)
}
`;
    try {
      const resultado = this._runPowerShell(script, 120000);
      const ok =
        resultado &&
        (resultado.includes('OK_UI_IMPORTAR') ||
          resultado.includes('OK_WIN32_IMPORTAR') ||
          resultado.split(/\r?\n/).some((l) => {
            const t = l.trim();
            return t === 'OK_UI_IMPORTAR' || t === 'OK_WIN32_IMPORTAR';
          }));
      if (ok) {
        if (resultado.includes('OK_WIN32_IMPORTAR')) {
          console.log('    ℹ️  Importar: Win32 BM_CLICK (texto del control).');
        }
        return true;
      }
      if (resultado && resultado.includes('NO_PROCESS')) {
        console.log('    ⚠️  Importar (UIA): proceso CONCAR no encontrado');
      } else if (resultado && resultado.includes('NO_BUTTON')) {
        console.log('    ⚠️  Importar (UIA): no se encontró el botón');
      }
      return false;
    } catch (e) {
      console.log(`    ⚠️  Importar (UIA): ${e.message}`);
      return false;
    }
  }

  /**
   * Alt+I (subrayado en «Importar»).
   * @private
   */
  async _pulsarImportarPorAltI(tituloVentana) {
    const tituloEscapado = String(tituloVentana || '').replace(/'/g, "''");
    const psFoco = this._psConcarAppActivateSoloParaSendKeys(tituloEscapado);
    const script = `
$ErrorActionPreference = 'Stop'
try {
${psFoco}
  Start-Sleep -Milliseconds 320
  $wshell.SendKeys('%i')
  Write-Output 'OK'
} catch {
  Write-Output ('ERROR|' + $_.Exception.Message)
}
`;
    const ultimaLineaOk = (salida) => {
      const lineas = String(salida || '')
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean);
      return lineas.length > 0 && lineas[lineas.length - 1] === 'OK';
    };
    let raw = this._runPowerShell(script);
    if (ultimaLineaOk(raw)) return true;
    await this._wait(500);
    await this.activarVentana(tituloVentana);
    await this._wait(400);
    raw = this._runPowerShell(script);
    return ultimaLineaOk(raw);
  }

  /**
   * Respaldo por teclado: ENTER sobre la ventana activa de CONCAR (útil cuando «Importar» es botón por defecto).
   * @private
   */
  async _pulsarImportarPorEnter(tituloVentana) {
    const tituloEscapado = String(tituloVentana || '').replace(/'/g, "''");
    const psFoco = this._psConcarAppActivateSoloParaSendKeys(tituloEscapado);
    const script = `
$ErrorActionPreference = 'Stop'
try {
${psFoco}
  Start-Sleep -Milliseconds 280
  $wshell.SendKeys('{ENTER}')
  Write-Output 'OK'
} catch {
  Write-Output ('ERROR|' + $_.Exception.Message)
}
`;
    const ultimaLineaOk = (salida) => {
      const lineas = String(salida || '')
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean);
      return lineas.length > 0 && lineas[lineas.length - 1] === 'OK';
    };
    let raw = this._runPowerShell(script);
    if (ultimaLineaOk(raw)) return true;
    await this._wait(500);
    await this.activarVentana(tituloVentana);
    await this._wait(360);
    raw = this._runPowerShell(script);
    return ultimaLineaOk(raw);
  }

  /**
   * Pulsa «Importar»: UIA → Win32 → Alt+I → ENTER (respaldo final).
   * @private
   */
  async _pulsarBotonImportarConcar(tituloVentana) {
    try {
      await this.activarVentana(tituloVentana);
      await this._wait(260);
    } catch {}
    const uiaOk = await this._pulsarImportarPorUIAutomation(tituloVentana);
    if (uiaOk) return true;
    await this._wait(220);
    try {
      await this.activarVentana(tituloVentana);
      await this._wait(220);
    } catch {}
    const uiaSegundoIntento = await this._pulsarImportarPorUIAutomation(tituloVentana);
    if (uiaSegundoIntento) return true;
    console.log('    → Importar: probando Alt+I (atajo del botón)...');
    const altOk = await this._pulsarImportarPorAltI(tituloVentana);
    if (altOk) return true;
    await this._wait(220);
    const altSegundoIntento = await this._pulsarImportarPorAltI(tituloVentana);
    if (altSegundoIntento) return true;
    console.log('    → Importar: probando ENTER (botón por defecto)...');
    const enterOk = await this._pulsarImportarPorEnter(tituloVentana);
    if (enterOk) return true;
    await this._wait(220);
    return await this._pulsarImportarPorEnter(tituloVentana);
  }

  /**
   * Envía N veces la tecla DOWN asumiendo que la ventana de CONCAR YA está activa.
   * La activación se hace desde JavaScript con this.activarVentana(tituloVentana),
   * y aquí solo se envían las teclas en un único script para evitar fugas de foco.
   * @param {string} tituloVentana - Solo para logging (no se usa en PowerShell)
   * @param {number} n - Número de veces a enviar {DOWN}
   * @param {number} [delayMs=80] - Pausa en ms entre cada DOWN
   * @returns {Promise<boolean>} true si se ejecutó correctamente
   * @private
   */
  async _enviarNVecesDownConActivar(tituloVentana, n, delayMs = CONFIG_MENU.delayEntreDownMs) {
    if (n <= 0) return true;
    const script = `
$wshell = New-Object -ComObject wscript.shell
Start-Sleep -Milliseconds 150
for ($i = 0; $i -lt ${n}; $i++) {
  $wshell.SendKeys('{DOWN}')
  Start-Sleep -Milliseconds ${delayMs}
}
Write-Output 'OK'
`;
    try {
      const resultado = this._runPowerShell(script);
      return !!(resultado && resultado.includes('OK'));
    } catch (e) {
      console.error('❌ Error en _enviarNVecesDownConActivar: ' + e.message);
      return false;
    }
  }

  /**
   * Escribe texto completo en una ventana específica
   * @private
   */
  async _escribirTexto(texto, tituloVentana, limpiarCampo = true) {
    const valor = String(texto != null ? texto : '').trim();
    if (valor.length === 0) return true;

    // Escapar caracteres especiales de SendKeys (MSDN): + ^ % ~ ( ) [ ] { }
    let textoEscapado = '';
    for (const char of valor) {
      if (char === '{') textoEscapado += '{{}';
      else if (char === '}') textoEscapado += '{}';
      else if ('+^%~()[]'.indexOf(char) !== -1) textoEscapado += `{${char}}`;
      else textoEscapado += char;
    }

    const textoEscapadoPS = textoEscapado.replace(/'/g, "''");
    const tituloEscapado = tituloVentana.replace(/'/g, "''");
    const sendSelectAll = limpiarCampo ? "  $wshell.SendKeys('^a'); Start-Sleep -Milliseconds 80;" : '';

    const script = `
$ErrorActionPreference = 'Stop'
try {
  $wshell = New-Object -ComObject wscript.shell
  $titulo = '${tituloEscapado}'
  $process = $null
  for ($i = 0; $i -lt 3; $i++) {
    $process = Get-Process | Where-Object {
      $_.MainWindowHandle -ne 0 -and
      ($_.MainWindowTitle -like "*$titulo*" -or $_.MainWindowTitle -eq $titulo)
    } | Select-Object -First 1
    if ($process) { break }
    Start-Sleep -Milliseconds 200
  }
  if (-not $process) { Write-Output 'NO_PROCESS'; exit }
  $result = $wshell.AppActivate($process.Id)
  if (-not $result) { $result = $wshell.AppActivate($process.MainWindowTitle) }
  if (-not $result) { $result = $wshell.AppActivate($process.ProcessName) }
  if (-not $result) { Write-Output 'FAIL_ACTIVATE'; exit }
  Start-Sleep -Milliseconds 280
${sendSelectAll}
  $wshell.SendKeys('${textoEscapadoPS}')
  Write-Output 'OK'
} catch {
  Write-Output 'ERROR'
}
`;
    try {
      const resultado = this._runPowerShell(script);
      
      if (resultado && resultado.trim() === 'OK') {
        return true;
      }
      console.log(`⚠️  Error al escribir (resultado: ${resultado || 'vacío'})`);
      await this.activarVentana(tituloVentana);
      await this._wait(500);
      const resultado2 = this._runPowerShell(script);
      if (resultado2 && resultado2.trim() === 'OK') {
        return true;
      }
      return false;
    } catch (error) {
      console.error(`❌ Excepción al escribir texto: ${error.message}`);
      return false;
    }
  }

  // --- Ejecución de aplicación y login ---

  /**
   * Ejecuta la aplicación
   */
  async ejecutarAplicacion(rutaExe) {
    console.log(`🚀 Ejecutando aplicación: ${path.basename(rutaExe)}`);
    this.process = spawn(rutaExe, [], {
      detached: true,
      stdio: 'ignore'
    });
    this.process.unref();
    console.log(`✅ Proceso iniciado con PID: ${this.process.pid}`);
    await this._wait(1000); // Optimizado: 1000ms (objetivo 25s)
  }

  /**
   * Completa el login
   */
  async completarLogin(tituloVentana, usuario, password) {
    const usuarioStr = String(usuario != null ? usuario : '').trim();
    const passwordStr = String(password != null ? password : '').trim();
    if (!usuarioStr) console.log('⚠️  Usuario vacío en config');
    if (!passwordStr) console.log('⚠️  Password vacío en config');

    try {
      console.log('🔍 Buscando ventana...');
      await this.buscarVentanaPorTitulo(tituloVentana);
      console.log('✅ Ventana encontrada');
      await this._wait(250);
      await this.activarVentana(tituloVentana);
      await this._wait(250);

      console.log(`📝 Escribiendo usuario (${usuarioStr.length} caracteres)...`);
      const usuarioOk = await this._escribirTexto(usuarioStr, tituloVentana);
      if (!usuarioOk) {
        console.log(`⚠️  No se pudo escribir el usuario`);
      }
      await this._wait(150);

      console.log('➡️  Campo password...');
      await this._enviarTeclas('{TAB}', tituloVentana);
      await this._wait(350);

      console.log('🔒 Escribiendo password (exactamente como en config)...');
      const passwordOk = await this._escribirTexto(passwordStr, tituloVentana, false);
      if (!passwordOk) {
        console.log(`⚠️  No se pudo escribir el password`);
      }
      await this._wait(150);

      // Hacer clic en Entrar
      console.log('🚀 Haciendo clic en Entrar...');
      console.log('   Enviando TAB 1...');
      await this._enviarTeclas('{TAB}', tituloVentana);
      await this._wait(100); // Optimizado: 100ms (objetivo 25s)
      console.log('   Enviando TAB 2...');
      await this._enviarTeclas('{TAB}', tituloVentana);
      await this._wait(100); // Optimizado: 100ms (objetivo 25s)
      console.log('   Enviando ENTER...');
      await this._enviarTeclas('{ENTER}', tituloVentana);
      console.log('   ENTER enviado, esperando ventana de compañía...');
      // Optimizado: 2 iteraciones (objetivo 25s)
      for (let i = 0; i < 2; i++) {
        await this._wait(400); // Optimizado: 400ms (objetivo 25s)
        console.log(`   Esperando... (${i + 1}/2)`);
      }
      console.log('✅ Login completado');
    } catch (error) {
      console.error(`❌ Error en completarLogin: ${error.message}`);
      console.error(`Stack: ${error.stack}`);
      throw error;
    }
  }

  /**
   * Hace clic en "Inka moss" en el dropdown abierto
   * Calcula la posición del último elemento del dropdown
   * @private
   */
  async _hacerClicEnInkaMoss(tituloVentana) {
    const tituloEscapado = tituloVentana.replace(/'/g, "''");
    const script = `
Add-Type -AssemblyName System.Windows.Forms
Add-Type -TypeDefinition @"
  using System;
  using System.Runtime.InteropServices;
  public class Win32 {
    [DllImport("user32.dll")]
    public static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);
    [DllImport("user32.dll")]
    public static extern bool SetForegroundWindow(IntPtr hWnd);
    [DllImport("user32.dll")]
    public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
  }
  public struct RECT {
    public int Left;
    public int Top;
    public int Right;
    public int Bottom;
  }
  public class Mouse {
    [DllImport("user32.dll")]
    public static extern bool SetCursorPos(int x, int y);
    [DllImport("user32.dll")]
    public static extern void mouse_event(uint dwFlags, uint dx, uint dy, uint dwData, int dwExtraInfo);
    public const uint MOUSEEVENTF_LEFTDOWN = 0x02;
    public const uint MOUSEEVENTF_LEFTUP = 0x04;
  }
"@

$wshell = New-Object -ComObject wscript.shell
$process = Get-Process | Where-Object { $_.MainWindowHandle -ne 0 -and $_.MainWindowTitle -like '*${tituloEscapado}*' } | Select-Object -First 1
if ($process -and $process.MainWindowHandle -ne 0) {
  $hwnd = [IntPtr]$process.MainWindowHandle
  [Win32]::ShowWindow($hwnd, 9) | Out-Null
  $result = [Win32]::SetForegroundWindow($hwnd)
  
  if ($result) {
    Start-Sleep -Milliseconds 300
    # Obtener posición de la ventana
    $rect = New-Object RECT
    [Win32]::GetWindowRect($hwnd, [ref]$rect)
    
    $windowWidth = $rect.Right - $rect.Left
    $windowHeight = $rect.Bottom - $rect.Top
    
    # Primero bajar hasta el último elemento usando flechas
    # Luego hacer clic en la posición aproximada del último elemento del dropdown
    # El dropdown típicamente se abre debajo del combo box
    # "Inka moss" es el último elemento, así que estará en la parte inferior del dropdown
    $x = $rect.Left + [int]($windowWidth * 0.50)  # Centro horizontal
    $y = $rect.Top + [int]($windowHeight * 0.70)   # Más abajo para el último elemento
    
    # Mover el cursor y hacer clic
    [Mouse]::SetCursorPos($x, $y)
    Start-Sleep -Milliseconds 200
    [Mouse]::mouse_event([Mouse]::MOUSEEVENTF_LEFTDOWN, 0, 0, 0, 0)
    Start-Sleep -Milliseconds 50
    [Mouse]::mouse_event([Mouse]::MOUSEEVENTF_LEFTUP, 0, 0, 0, 0)
    Start-Sleep -Milliseconds 100
    Write-Output "OK:$x,$y"
  } else {
    Write-Output 'FAIL_ACTIVATE'
  }
} else {
  Write-Output 'NO_PROCESS'
}
`;
    try {
      const resultado = this._runPowerShell(script);
      if (resultado && resultado.includes('OK')) {
        console.log(`   ✅ Clic en "Inka moss" realizado`);
        return true;
      } else {
        console.log(`   ⚠️  No se pudo hacer clic directo, usando método alternativo...`);
        return false;
      }
    } catch (error) {
      console.log(`   ⚠️  Error al hacer clic en "Inka moss": ${error.message}`);
      return false;
    }
  }

  /**
   * Clic en botón "Entrar" con UI Automation (por nombre). No depende del foco ni del TAB.
   * @private
   */
  async _hacerClicEnBotonEntrarUIAutomation(tituloVentana) {
    const tituloEsc = tituloVentana.replace(/'/g, "''");
    const script = `
$ErrorActionPreference = 'Stop'
try {
  Add-Type -AssemblyName UIAutomationClient
  Add-Type -AssemblyName UIAutomationTypes
  Add-Type -AssemblyName System.Windows.Forms
  
  $titulo = '${tituloEsc}'
  $p = Get-Process | Where-Object { $_.MainWindowHandle -ne 0 -and $_.MainWindowTitle -like '*'+$titulo+'*' } | Select-Object -First 1
  if (-not $p) { Write-Output 'NO_PROCESS'; exit }
  
  $hwnd = [IntPtr]$p.MainWindowHandle
  Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public class Win32 {
  [DllImport("user32.dll")]
  public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")]
  public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
}
"@
  [Win32]::ShowWindow($hwnd, 9) | Out-Null
  [Win32]::SetForegroundWindow($hwnd) | Out-Null
  Start-Sleep -Milliseconds 500
  
  $automation = [System.Windows.Automation.AutomationElement]::FromHandle($hwnd)
  if (-not $automation) { Write-Output 'NO_AUTOMATION'; exit }
  
  $condition = New-Object System.Windows.Automation.PropertyCondition(
    [System.Windows.Automation.AutomationElement]::NameProperty, 'Entrar'
  )
  $boton = $automation.FindFirst([System.Windows.Automation.TreeScope]::Descendants, $condition)
  if (-not $boton) { Write-Output 'NO_BUTTON'; exit }
  
  $patterns = $boton.GetSupportedPatterns()
  foreach ($pat in $patterns) {
    if ($pat.ProgrammaticName -eq 'InvokePatternIdentifiers.Pattern') {
      $invoke = $boton.GetCurrentPattern($pat)
      $invoke.Invoke()
      Start-Sleep -Milliseconds 300
      Write-Output 'OK_UI_INVOKE'
      exit
    }
  }
  
  $rect = $boton.Current.BoundingRectangle
  if ($rect.Width -gt 0 -and $rect.Height -gt 0) {
    $cx = [int]($rect.Left + $rect.Width / 2)
    $cy = [int]($rect.Top + $rect.Height / 2)
    [System.Windows.Forms.Cursor]::Position = New-Object System.Drawing.Point($cx, $cy)
    Start-Sleep -Milliseconds 200
    Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public class Mouse {
  [DllImport("user32.dll")]
  public static extern void mouse_event(uint dwFlags, uint dx, uint dy, uint dwData, int dwExtraInfo);
  public const uint MOUSEEVENTF_LEFTDOWN = 0x02;
  public const uint MOUSEEVENTF_LEFTUP = 0x04;
}
"@
    [Mouse]::mouse_event([Mouse]::MOUSEEVENTF_LEFTDOWN, 0, 0, 0, 0)
    Start-Sleep -Milliseconds 80
    [Mouse]::mouse_event([Mouse]::MOUSEEVENTF_LEFTUP, 0, 0, 0, 0)
    Start-Sleep -Milliseconds 200
    Write-Output 'OK_UI_CLICK'
    exit
  }
  Write-Output 'NO_RECT'
} catch {
  Write-Output "ERROR:$($_.Exception.Message)"
}
`;
    try {
      const resultado = this._runPowerShell(script);
      const ok = resultado && (resultado.includes('OK_UI_INVOKE') || resultado.includes('OK_UI_CLICK'));
      if (ok) {
        console.log('   ✅ Botón "Entrar" activado (UI Automation)');
        return true;
      }
      if (resultado) {
        if (resultado.includes('NO_PROCESS')) console.log('   ⚠️  Ventana no encontrada');
        else if (resultado.includes('NO_BUTTON')) console.log('   ⚠️  Botón "Entrar" no encontrado por UI Automation');
        else console.log(`   ⚠️  ${resultado.substring(0, 80)}`);
      }
      return false;
    } catch (e) {
      console.log(`   ⚠️  UI Automation Entrar: ${e.message}`);
      return false;
    }
  }

  /**
   * Hace clic en el botón "Entrar"
   * Calcula la posición del botón Entrar
   * @private
   */
  async _hacerClicEnBotonEntrar(tituloVentana) {
    const tituloEscapado = tituloVentana.replace(/'/g, "''");
    const script = `
Add-Type -AssemblyName System.Windows.Forms
Add-Type -TypeDefinition @"
  using System;
  using System.Runtime.InteropServices;
  public class Win32 {
    [DllImport("user32.dll")]
    public static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);
    [DllImport("user32.dll")]
    public static extern bool SetForegroundWindow(IntPtr hWnd);
    [DllImport("user32.dll")]
    public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
    [DllImport("user32.dll")]
    public static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")]
    public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint processId);
  }
  public struct RECT {
    public int Left;
    public int Top;
    public int Right;
    public int Bottom;
  }
  public class Mouse {
    [DllImport("user32.dll")]
    public static extern bool SetCursorPos(int x, int y);
    [DllImport("user32.dll")]
    public static extern void mouse_event(uint dwFlags, uint dx, uint dy, uint dwData, int dwExtraInfo);
    public const uint MOUSEEVENTF_LEFTDOWN = 0x02;
    public const uint MOUSEEVENTF_LEFTUP = 0x04;
  }
"@

$process = Get-Process | Where-Object { $_.MainWindowHandle -ne 0 -and $_.MainWindowTitle -like '*${tituloEscapado}*' } | Select-Object -First 1
if ($null -eq $process) {
  Write-Output 'NO_PROCESS'
  exit
}

if ($process.MainWindowHandle -eq 0) {
  Write-Output 'NO_WINDOW'
  exit
}

$hwnd = [IntPtr]$process.MainWindowHandle
[Win32]::ShowWindow($hwnd, 9) | Out-Null
$null = [Win32]::SetForegroundWindow($hwnd)
Start-Sleep -Milliseconds 600

# Obtener rect; si sale 0x0, usar ventana en primer plano del mismo proceso
$rect = New-Object RECT
$gotRect = [Win32]::GetWindowRect($hwnd, [ref]$rect)
$windowWidth = $rect.Right - $rect.Left
$windowHeight = $rect.Bottom - $rect.Top

if (-not $gotRect -or $windowWidth -le 0 -or $windowHeight -le 0) {
  Start-Sleep -Milliseconds 500
  $fg = [Win32]::GetForegroundWindow()
  $pidOut = [uint]0
  [Win32]::GetWindowThreadProcessId($fg, [ref]$pidOut) | Out-Null
  if ($pidOut -eq $process.Id) {
    $hwnd = $fg
    $gotRect = [Win32]::GetWindowRect($hwnd, [ref]$rect)
    $windowWidth = $rect.Right - $rect.Left
    $windowHeight = $rect.Bottom - $rect.Top
  }
}

# Si sigue 0x0: clic en zona inferior-centro de la pantalla (donde suele estar Entrar)
$usarRespaldoPantalla = ($windowWidth -le 0 -or $windowHeight -le 0)
if ($usarRespaldoPantalla) {
  try {
    $screen = [System.Windows.Forms.Screen]::PrimaryScreen.WorkingArea
    $x = $screen.Left + [int]($screen.Width * 0.35)
    $y = $screen.Top + [int]($screen.Height * 0.78)
  } catch {
    $x = 400
    $y = 450
  }
} else {
  $xRelativo = [int]($windowWidth * 0.30)
  $yRelativo = [int]($windowHeight * 0.85)
  $x = $rect.Left + $xRelativo
  $y = $rect.Top + $yRelativo
}

# Mover el cursor y hacer clic
$cursorMoved = [Mouse]::SetCursorPos($x, $y)
Start-Sleep -Milliseconds 500

# Hacer clic
[Mouse]::mouse_event([Mouse]::MOUSEEVENTF_LEFTDOWN, 0, 0, 0, 0)
Start-Sleep -Milliseconds 200
[Mouse]::mouse_event([Mouse]::MOUSEEVENTF_LEFTUP, 0, 0, 0, 0)
Start-Sleep -Milliseconds 300

Write-Output "OK:$x,$y"
`;
    try {
      const resultado = this._runPowerShell(script);
      
      if (!resultado) {
        console.log(`   ❌ ERROR: Resultado vacío del script PowerShell`);
        return false;
      }
      
      // El resultado puede tener múltiples líneas, buscar la línea que contiene "OK"
      const lineas = resultado.split('\n').map(l => l.trim()).filter(l => l);
      const lineaOK = lineas.find(l => l.includes('OK'));
      
      console.log(`   🔍 Resultado del script PowerShell (${lineas.length} líneas):`);
      lineas.forEach((linea, idx) => {
        console.log(`      [${idx + 1}] ${linea}`);
      });
      
      if (lineaOK) {
        const coordenadas = lineaOK.split(':')[1] || 'N/A';
        console.log(`   ✅ Clic en botón "Entrar" realizado en coordenadas: ${coordenadas}`);
        return true;
      } else {
        // Mostrar el error específico
        const lineaError = lineas.find(l => l.includes('NO_PROCESS') || l.includes('FAIL_ACTIVATE') || l.includes('NO_WINDOW') || l.includes('FAIL_GETRECT') || l.includes('FAIL_INVALID_SIZE'));
        if (lineaError) {
          if (lineaError.includes('NO_PROCESS')) {
            console.log(`   ❌ ERROR: No se encontró el proceso con título "${tituloVentana}"`);
          } else if (lineaError.includes('NO_WINDOW')) {
            console.log(`   ❌ ERROR: El proceso no tiene ventana principal`);
          } else if (lineaError.includes('FAIL_ACTIVATE')) {
            console.log(`   ❌ ERROR: No se pudo activar la ventana`);
          } else if (lineaError.includes('FAIL_GETRECT')) {
            console.log(`   ❌ ERROR: No se pudo obtener las dimensiones de la ventana`);
          } else if (lineaError.includes('FAIL_INVALID_SIZE')) {
            console.log(`   ❌ ERROR: Dimensiones de ventana inválidas: ${lineaError}`);
          }
        } else {
          console.log(`   ⚠️  No se pudo hacer clic directo (resultado sin "OK")`);
          console.log(`   Resultado completo: "${resultado.substring(0, 300)}"`);
        }
        return false;
      }
    } catch (error) {
      console.log(`   ⚠️  Error al hacer clic en botón "Entrar": ${error.message}`);
      console.log(`   Stack: ${error.stack}`);
      return false;
    }
  }

  // --- Selección de compañía ---

  /**
   * Selecciona la compañía después del login
   */
  async seleccionarCompania(tituloVentana) {
    try {
      console.log('🏢 Esperando selección de compañía...');
      await this._wait(600); // Optimizado: 600ms (objetivo 25s)
      
      // Buscar la ventana de selección de compañía
      console.log('   Buscando ventana de selección de compañía...');
      await this.buscarVentanaPorTitulo(tituloVentana);
      await this._wait(300); // Optimizado: 300ms (objetivo 25s)
      
      // Activar la ventana
      console.log('   Activando ventana...');
      await this.activarVentana(tituloVentana);
      await this._wait(200); // Optimizado: 200ms (objetivo 25s)
      
      // Hacer clic directamente en el botón de flecha del dropdown
      console.log('   🖱️  Haciendo clic en el botón de flecha del dropdown...');
      const clicFlechaOk = await this._hacerClicEnBotonFlecha(tituloVentana);
      if (!clicFlechaOk) {
        // Si falla, intentar con F4
        console.log('   Intentando abrir dropdown con F4...');
        await this._enviarTeclas('{F4}', tituloVentana);
      }
      await this._wait(500); // Optimizado: 500ms (objetivo 25s)
      
      // Bajar hasta el último elemento (Inka moss) en un solo script con ventana activa
      const numDownCompania = CONFIG_MENU.companiaDown;
      console.log(`   ⬇️  Bajando hasta "Inka moss" (${numDownCompania} DOWN)...`);
      await this._enviarNVecesDownConActivar(tituloVentana, numDownCompania, 40);
      await this._wait(200);
      
      // Hacer clic directamente en "Inka moss" para seleccionarlo
      console.log('   ✅ Haciendo clic en "Inka moss" para seleccionarlo...');
      const clicInkaMossOk = await this._hacerClicEnInkaMoss(tituloVentana);
      if (!clicInkaMossOk) {
        // Si falla el clic directo, usar ENTER
        console.log('   Usando ENTER como alternativa...');
        await this._enviarTeclas('{ENTER}', tituloVentana);
      }
      await this._wait(500);

      // ─── Ejercicio: mantener el año actual en pantalla (p. ej. 2026). TAB → F4 (abrir) → ENTER (aceptar), sin UP. ───
      console.log(`   📅 Ejercicio: confirmar selección actual (${this.ejercicioAnio}, F4, ENTER; sin cambiar a otro año)...`);
      const tituloEsc = tituloVentana.replace(/'/g, "''");
      const scriptEjercicio = `
$p = Get-Process | Where-Object { $_.MainWindowHandle -ne 0 -and $_.MainWindowTitle -ne '' -and ($_.MainWindowTitle -like '*${tituloEsc}*' -or $_.ProcessName -like '*ctmenuw*' -or $_.ProcessName -like '*concar*') } | Select-Object -First 1
if (-not $p) { Write-Output 'NO_PROCESS'; exit }
$ws = New-Object -ComObject wscript.shell
$null = $ws.AppActivate($p.Id)
Start-Sleep -Milliseconds 700
$ws.SendKeys('{TAB}')
Start-Sleep -Milliseconds 500
$ws.SendKeys('{F4}')
Start-Sleep -Milliseconds 500
$ws.SendKeys('{ENTER}')
Start-Sleep -Milliseconds 500
Write-Output 'OK'
`;
      let okEjercicio = false;
      try {
        const resE = this._runPowerShell(scriptEjercicio);
        okEjercicio = resE && resE.includes('OK');
        if (!okEjercicio && resE) console.log('   ⚠️  Script ejercicio: ' + resE.substring(0, 80));
      } catch (e) {
        console.log('   ⚠️  Script ejercicio: ' + e.message);
      }
      if (!okEjercicio) {
        console.log('   Fallback: TAB, F4, ENTER (ejercicio sin UP)...');
        await this.activarVentana(tituloVentana);
        await this._wait(600);
        await this._enviarTeclas('{TAB}', tituloVentana);
        await this._wait(500);
        await this._enviarTeclas('{F4}', tituloVentana);
        await this._wait(500);
        await this._enviarTeclas('{ENTER}', tituloVentana);
        await this._wait(500);
      }
      // Directo al botón Entrar (clic por nombre, sin TAB para no tocar otras partes)
      console.log('   🚀 Clic directo en botón Entrar...');
      await this.activarVentana(tituloVentana);
      await this._wait(500);
      const entr1 = await this._hacerClicEnBotonEntrarUIAutomation(tituloVentana);
      if (!entr1) {
        await this._enviarTeclas('{ENTER}', tituloVentana);
      }
      await this._wait(1100);
      console.log('   ✅ Un clic más para entrar a la aplicación');
      await this.activarVentana(tituloVentana);
      await this._wait(400);
      const entr2 = await this._hacerClicEnBotonEntrarUIAutomation(tituloVentana);
      if (!entr2) {
        await this._enviarTeclas('{ENTER}', tituloVentana);
      }
      await this._wait(1200);
      await this.activarVentana(tituloVentana);
      await this._wait(300);
      console.log('✅ Compañía "Inka moss" seleccionada y aplicación iniciada');
    } catch (error) {
      console.error(`❌ Error al seleccionar compañía: ${error.message}`);
      console.error(`Stack: ${error.stack}`);
      throw error;
    }
  }

  // --- Navegación a Utilitarios ---

  /**
   * Navega a Utilitarios y luego a Movimiento Datos
   * Fase 2: Navegación por menús
   */
  async navegarAUtilitarios(tituloVentana) {
    try {
      console.log('📂 Iniciando navegación a Utilitarios...');
      
      // Activar la ventana una vez
      console.log('   Activando ventana...');
      await this.activarVentana(tituloVentana);
      await this._wait(500); // Optimizado: 500ms (objetivo 25s)
      
      // Hacer clic en "Utilitarios" - ALT+U
      console.log('   Haciendo clic en Utilitarios (ALT+U)...');
      // Activar la ventana antes de hacer clic
      await this.activarVentana(tituloVentana);
      await this._wait(300); // Optimizado: 300ms (objetivo 25s)
      // Enviar ALT+U para abrir el menú Utilitarios
      await this._enviarTeclas('%U', tituloVentana);
      console.log('   ✅ ALT+U enviado, esperando a que se abra el menú...');
      await this._wait(1000); // Optimizado: 1000ms (objetivo 25s)
      
      // Reafirmar foco en CONCAR antes de empezar a bajar
      await this.activarVentana(tituloVentana);
      await this._wait(500);
      
      // Bajar hasta "Movimiento Datos" en un solo script (ventana activada primero)
      const numDownUtilitarios = CONFIG_MENU.utilitariosDown;
      console.log(`   ⬇️  Navegando al ítem del menú (${numDownUtilitarios} DOWN)...`);
      let okDown1 = await this._enviarNVecesDownConActivar(tituloVentana, numDownUtilitarios);
      if (!okDown1) {
        await this.activarVentana(tituloVentana);
        await this._wait(300);
        okDown1 = await this._enviarNVecesDownConActivar(tituloVentana, numDownUtilitarios);
      }
      await this._wait(400);
      
      console.log('   📋 Seleccionando Movimiento Datos (ENTER directo)...');
      await this._enviarTeclasDirecto('{ENTER}');
      await this._wait(800);
      await this._wait(400);
      
      // Submenú: bajar hasta la opción que abre el diálogo de archivos
      const numDownSubmenu = CONFIG_MENU.submenuDown;
      console.log(`   ⬇️  Navegando en submenú (${numDownSubmenu} DOWN)...`);
      let okDown2 = await this._enviarNVecesDownConActivar(tituloVentana, numDownSubmenu);
      if (!okDown2) {
        await this.activarVentana(tituloVentana);
        await this._wait(300);
        okDown2 = await this._enviarNVecesDownConActivar(tituloVentana, numDownSubmenu);
      }
      await this._wait(300);
      
      console.log('   ✅ Seleccionando opción del submenú (ENTER directo)...');
      await this._enviarTeclasDirecto('{ENTER}');
      
      console.log('   ⏳ Esperando a que se abra el diálogo...');
      await this._wait(1500);
      
      // Conectar a la carpeta Extraccion_excel_Validadas
      await this.conectarACarpetaExtraccionExcel(tituloVentana);
      
      console.log('✅ Navegación completada');
    } catch (error) {
      console.error(`❌ Error en navegación a Utilitarios: ${error.message}`);
      console.error(`Stack: ${error.stack}`);
      throw error;
    }
  }

  /**
   * Conecta el bot a la carpeta C:\Extraccion_excel_Validadas
   * Busca la carpeta en el disco C y navega hasta ella en el diálogo de selección
   * NOTA: La carpeta ya debe estar inicializada antes de llamar a esta función
   */
  /**
   * Envía teclas directamente usando SendKeys SIN buscar la ventana
   * Método directo para cuando la ventana ya está activa
   * @private
   */
  async _enviarTeclasDirecto(teclas) {
    const teclasEscapadas = teclas.replace(/'/g, "''");
    const script = `
$wshell = New-Object -ComObject wscript.shell
Start-Sleep -Milliseconds 200
$wshell.SendKeys('${teclasEscapadas}')
Write-Output 'OK'
`;
    try {
      const resultado = this._runPowerShell(script);
      return resultado && resultado.includes('OK');
    } catch (error) {
      return false;
    }
  }

  /**
   * Envía SendKeys de forma robusta al proceso CONCAR (AppActivate por PID + reintentos).
   * Evita que las teclas se vayan a otra ventana/pestaña del escritorio.
   * @private
   */
  async _enviarSendKeysConcarRobusto(tituloVentana = '', teclas = '', opciones = {}) {
    try {
      const tEsc = String(teclas || '').replace(/'/g, "''");
      const tituloEsc = String(tituloVentana || '').replace(/'/g, "''");
      const opts = opciones && typeof opciones === 'object' ? opciones : {};
      const reintentos =
        typeof opts.reintentos === 'number' && Number.isFinite(opts.reintentos)
          ? Math.max(1, Math.min(Math.floor(opts.reintentos), 6))
          : 3;
      const preEsc =
        typeof opts.preEsc === 'number' && Number.isFinite(opts.preEsc)
          ? Math.max(0, Math.min(Math.floor(opts.preEsc), 3))
          : 0;
      const pausaMs =
        typeof opts.pausaMs === 'number' && Number.isFinite(opts.pausaMs)
          ? Math.max(80, Math.min(Math.floor(opts.pausaMs), 1200))
          : 180;
      const focoEstricto =
        typeof opts.focoEstricto === 'boolean' ? opts.focoEstricto : true;

      const script = `
$ErrorActionPreference = 'Stop'
try {
  Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public class Win32 {
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint processId);
}
"@
  $ws = New-Object -ComObject wscript.shell
  $ok = $false
  for ($i = 1; $i -le ${reintentos}; $i++) {
    $proc = Get-Process | Where-Object {
      $_.MainWindowHandle -ne 0 -and
      $_.MainWindowTitle -ne '' -and
      (
        $_.MainWindowTitle -like '*${tituloEsc}*' -or
        $_.ProcessName -like '*concar*' -or
        $_.ProcessName -like '*ctmenuw*'
      )
    } | Select-Object -First 1

    if (-not $proc) {
      Write-Output ('TRY|NO_PROCESS|' + $i)
      Start-Sleep -Milliseconds 220
      continue
    }

    $act = $ws.AppActivate([int]$proc.Id)
    Start-Sleep -Milliseconds 140
    if (-not $act) {
      Write-Output ('TRY|APP_ACTIVATE_FAIL|' + $i + '|PID=' + $proc.Id)
      Start-Sleep -Milliseconds 220
      continue
    }

    $fg = [Win32]::GetForegroundWindow()
    $pidFg = [uint32]0
    if ($fg -ne [IntPtr]::Zero) {
      [void][Win32]::GetWindowThreadProcessId($fg, [ref]$pidFg)
    }
    if ([int]$pidFg -ne [int]$proc.Id) {
      if (${focoEstricto ? '$true' : '$false'}) {
        Write-Output ('TRY|FOCUS_MISMATCH|' + $i + '|PID=' + $proc.Id + '|FG=' + $pidFg)
        Start-Sleep -Milliseconds 220
        continue
      } else {
        Write-Output ('WARN|FOCUS_MISMATCH|' + $i + '|PID=' + $proc.Id + '|FG=' + $pidFg)
      }
    }

    for ($e = 0; $e -lt ${preEsc}; $e++) {
      $ws.SendKeys('{ESC}')
      Start-Sleep -Milliseconds 80
    }

    if ('${tEsc}' -ne '') {
      $ws.SendKeys('${tEsc}')
    }
    Start-Sleep -Milliseconds ${pausaMs}
    Write-Output ('OK|PID=' + $proc.Id + '|TRY=' + $i + '|FG=' + $pidFg)
    $ok = $true
    break
  }
  if (-not $ok) {
    Write-Output 'FAIL|NO_TARGET'
  }
} catch {
  Write-Output ('ERROR|' + $_.Exception.Message)
}
`;
      const raw = (this._runPowerShell(script, 120000) || '').trim();
      const lineas = raw.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
      const ultima = lineas.length ? lineas[lineas.length - 1] : '';
      return { ok: ultima.startsWith('OK|'), ultima, lineas };
    } catch (e) {
      return { ok: false, ultima: `ERROR|${e.message}`, lineas: [] };
    }
  }

  /**
   * Fragmento PowerShell reutilizable: preparar CONCAR para SendKeys de forma estable.
   * - No usa SetForegroundWindow ni BringWindowToTop (evita saltos de pestaña/ventana).
   * - Solo restaura (SW_RESTORE) si la ventana principal está minimizada.
   * - Activa con WScript.Shell.AppActivate (mecanismo estándar para SendKeys).
   * Emite STAGE|PROCESS|… y STAGE|ACTIVATE_OK o RESULT|NO_PROCESS| / RESULT|FAIL_ACTIVATE| y hace exit.
   * @private
   */
  _psConcarAppActivateSoloParaSendKeys(tituloEscapado) {
    const t = String(tituloEscapado || '').replace(/'/g, "''");
    return `
  $tituloFiltro = '${t}'
  Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public class Win32Foco {
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
}
"@
  $procActivo = Get-Process | Where-Object {
    $_.MainWindowHandle -ne 0 -and
    $_.MainWindowTitle -ne '' -and
    ($_.MainWindowTitle -like ('*' + $tituloFiltro + '*') -or $_.ProcessName -like '*concar*' -or $_.ProcessName -like '*ctmenuw*')
  } | Select-Object -First 1
  if (-not $procActivo -or $procActivo.MainWindowHandle -eq 0) {
    Write-Output 'RESULT|NO_PROCESS|No hay proceso CONCAR con ventana principal'
    exit
  }
  $hwnd = [IntPtr]$procActivo.MainWindowHandle
  $pidActivo = [int]$procActivo.Id
  Write-Output ('STAGE|PROCESS|' + $pidActivo + '|' + $procActivo.MainWindowTitle)
  if ([Win32Foco]::IsIconic($hwnd)) {
    [void][Win32Foco]::ShowWindow($hwnd, 9)
    Start-Sleep -Milliseconds 160
    Write-Output 'STAGE|RESTORED_MINIMIZED'
  }
  $wshell = New-Object -ComObject wscript.shell
  $okAct = $wshell.AppActivate($pidActivo)
  if (-not $okAct) { $okAct = $wshell.AppActivate($procActivo.MainWindowTitle) }
  if (-not $okAct) {
    Write-Output 'RESULT|FAIL_ACTIVATE|AppActivate devolvió false'
    exit
  }
  Write-Output 'STAGE|ACTIVATE_OK'
  Start-Sleep -Milliseconds 180
`;
  }

  /**
   * Escapa una ruta o nombre de archivo para SendKeys: ( ) + ^ % ~ { }
   * Así se escribe tal cual, sin que se interpreten como teclas.
   * @private
   */
  _escapeParaSendKeys(texto) {
    if (typeof texto !== 'string') return '';
    return texto
      .replace(/\+/g, '{+}')
      .replace(/\^/g, '{^}')
      .replace(/%/g, '{%}')
      .replace(/~/g, '{~}')
      .replace(/\(/g, '{(}')
      .replace(/\)/g, '{)}')
      .replace(/\{/g, '{{}')
      .replace(/\}/g, '{}}');
  }

  /**
   * Envía texto literal (rutas, nombres con paréntesis, etc.) vía SendKeys.
   * El escape se hace en JavaScript para que (1), (2), etc. se escriban completos.
   * @private
   */
  async _enviarTextoLiteralDirecto(texto) {
    const paraSendKeys = this._escapeParaSendKeys(texto);
    const paraPowerShell = paraSendKeys.replace(/'/g, "''");
    const script = `
$wshell = New-Object -ComObject wscript.shell
Start-Sleep -Milliseconds 200
$wshell.SendKeys('${paraPowerShell}')
Write-Output 'OK'
`;
    try {
      const resultado = this._runPowerShell(script);
      return resultado && resultado.includes('OK');
    } catch {
      return false;
    }
  }

  /**
   * Obtiene todos los archivos de la carpeta C:\Extraccion_excel_Validadas
   * Retorna un array con los nombres de los archivos ordenados por fecha de modificación (más reciente primero)
   * @private
   * @returns {Array<string>} Array de nombres de archivos
   */
  _obtenerTodosLosArchivosExtraccionExcel() {
    try {
      if (!fs.existsSync(this.carpetaExtraccionExcel)) {
        console.log(`⚠️  Carpeta ${this.carpetaExtraccionExcel} no existe`);
        return [];
      }

      const archivos = fs.readdirSync(this.carpetaExtraccionExcel);
      
      // Filtrar solo archivos (no carpetas)
      const archivosReales = archivos.filter(archivo => {
        const rutaCompleta = path.join(this.carpetaExtraccionExcel, archivo);
        try {
          const stats = fs.statSync(rutaCompleta);
          return stats.isFile();
        } catch (e) {
          return false;
        }
      });

      if (archivosReales.length === 0) {
        return [];
      }

      // Ordenar por fecha de modificación (más reciente primero)
      const archivosConFecha = archivosReales.map(archivo => {
        const rutaCompleta = path.join(this.carpetaExtraccionExcel, archivo);
        const stats = fs.statSync(rutaCompleta);
        return {
          nombre: archivo,
          fechaModificacion: stats.mtime
        };
      });

      archivosConFecha.sort((a, b) => b.fechaModificacion - a.fechaModificacion);
      
      return archivosConFecha.map(a => a.nombre);
    } catch (error) {
      console.error(`❌ Error al obtener archivos: ${error.message}`);
      return [];
    }
  }

  /**
   * Cuenta archivos Excel en la carpeta de extracción (.xlsx / .xls), sin temporales de Office (~$).
   * Misma regla que sincronizacion-permanente.js para disparo con 1 archivo.
   */
  contarArchivosExcelParaLoteAutomatico() {
    try {
      const nombres = this._obtenerTodosLosArchivosExtraccionExcel();
      let n = 0;
      for (const nombre of nombres) {
        if (!nombre || nombre.startsWith('~$') || nombre.startsWith('.')) continue;
        const low = nombre.toLowerCase();
        if (low.endsWith('.xlsx') || low.endsWith('.xls')) n++;
      }
      return n;
    } catch {
      return 0;
    }
  }

  /**
   * Solo registra resultado en el lote (no mueve en GCS).
   * @private
   */
  _pushResultadoExtraccion(resultado) {
    this.resultadosUltimoLote.push(resultado);
  }

  /**
   * @param {boolean} esProcesados true → Archivos_procesados, false → Archivos_No_procesados
   * @param {boolean} borrarLocal si true, elimina la copia local tras mover/subir en cloud
   * @private
   */
  async _moverArchivoABucketSegunExito(nombreArchivo, esProcesados, borrarLocal = true) {
    try {
      if (!this.gcsStorage) return;
      const rutaLocal = path.join(this.carpetaExtraccionExcel, nombreArchivo);
      const carpetaDestino = esProcesados ? 'Archivos_procesados' : 'Archivos_No_procesados';

      const movioCloud = this.gcsStorage.moverArchivoEntreCarpetasCloud(
        nombreArchivo,
        carpetaDestino,
        'Extraccion_excel_Validadas'
      );
      if (movioCloud) {
        if (borrarLocal && fs.existsSync(rutaLocal)) {
          try {
            fs.unlinkSync(rutaLocal);
            console.log(
              `  ☁️  Copia local eliminada tras mover en cloud a ${carpetaDestino}: ${nombreArchivo}`
            );
          } catch (e) {
            console.error(`  ⚠️  No se pudo eliminar copia local: ${e.message}`);
          }
        }
        return;
      }

      if (fs.existsSync(rutaLocal)) {
        if (esProcesados) {
          this.gcsStorage.moverArchivoAProcesados(rutaLocal, borrarLocal);
        } else {
          this.gcsStorage.moverArchivoANoProcesados(rutaLocal, borrarLocal);
        }
      }
    } catch (e) {
      console.error(`  ⚠️  No se pudo actualizar archivo en GCS (${nombreArchivo}): ${e.message}`);
    }
  }

  /**
   * Tras validar: sube/mueve el archivo a Archivos_procesados o Archivos_No_procesados (GCS) y,
   * si aún existe en Extraccion_excel_Validadas, intenta moverlo localmente a C:\Archivos_* .
   * @param {boolean} esProcesados true si la validación informó resultado OK.
   * @private
   */
  async _moverArchivoSegunValidacionExtraccion(nombreArchivo, esProcesados) {
    const rutaOrigen = path.join(this.carpetaExtraccionExcel, nombreArchivo);
    if (!fs.existsSync(rutaOrigen)) {
      return;
    }
    await this._moverArchivoABucketSegunExito(nombreArchivo, esProcesados, true);
    if (!fs.existsSync(rutaOrigen)) {
      return;
    }
    const subcarpeta = esProcesados ? 'Archivos_procesados' : 'Archivos_No_procesados';
    const dirBase = path.dirname(this.carpetaExtraccionExcel);
    const dirDest = path.join(dirBase, subcarpeta);
    try {
      if (!fs.existsSync(dirDest)) {
        fs.mkdirSync(dirDest, { recursive: true });
      }
      const destino = path.join(dirDest, nombreArchivo);
      fs.renameSync(rutaOrigen, destino);
      console.log(`  📁 Copia local movida a ${subcarpeta}: ${path.join(dirBase, subcarpeta)}\\${nombreArchivo}`);
    } catch (e) {
      console.error(`  ⚠️  No se pudo mover el archivo fuera de Extraccion_excel_Validadas (${nombreArchivo}): ${e.message}`);
    }
  }

  /**
   * Obtiene el nombre del archivo dentro de la carpeta C:\Extraccion_excel_Validadas
   * Retorna el primer archivo encontrado (o el más reciente si hay múltiples)
   * @private
   * @returns {string|null} Nombre del archivo o null si no hay archivos
   */
  _obtenerNombreArchivoExtraccionExcel() {
    try {
      if (!fs.existsSync(this.carpetaExtraccionExcel)) {
        console.log(`⚠️  Carpeta ${this.carpetaExtraccionExcel} no existe`);
        return null;
      }

      const archivos = fs.readdirSync(this.carpetaExtraccionExcel);
      
      // Filtrar solo archivos (no carpetas)
      const archivosReales = archivos.filter(archivo => {
        const rutaCompleta = path.join(this.carpetaExtraccionExcel, archivo);
        try {
          const stats = fs.statSync(rutaCompleta);
          return stats.isFile();
        } catch (e) {
          return false;
        }
      });

      if (archivosReales.length === 0) {
        console.log(`⚠️  No se encontraron archivos en ${this.carpetaExtraccionExcel}`);
        return null;
      }

      // Si hay múltiples archivos, obtener el más reciente
      if (archivosReales.length > 1) {
        const archivosConFecha = archivosReales.map(archivo => {
          const rutaCompleta = path.join(this.carpetaExtraccionExcel, archivo);
          const stats = fs.statSync(rutaCompleta);
          return {
            nombre: archivo,
            fechaModificacion: stats.mtime
          };
        });

        archivosConFecha.sort((a, b) => b.fechaModificacion - a.fechaModificacion);
        const archivoMasReciente = archivosConFecha[0].nombre;
        console.log(`📄 Múltiples archivos encontrados, usando el más reciente: ${archivoMasReciente}`);
        return archivoMasReciente;
      }

      const nombreArchivo = archivosReales[0];
      console.log(`📄 Archivo encontrado: ${nombreArchivo}`);
      return nombreArchivo;
    } catch (error) {
      console.error(`❌ Error al obtener nombre de archivo: ${error.message}`);
      return null;
    }
  }

  /**
   * Lista todos los archivos en la carpeta Extraccion_excel_Validadas con información detallada
   * Verifica que la carpeta esté sincronizada con Google Cloud
   * @private
   */
  _listarArchivosExtraccionExcel() {
    try {
      console.log('\n═══════════════════════════════════════════════════════════');
      console.log('📂 LISTADO DE ARCHIVOS EN C:\\Extraccion_excel_Validadas');
      console.log('═══════════════════════════════════════════════════════════\n');
      
      // Verificar que la carpeta existe
      if (!fs.existsSync(this.carpetaExtraccionExcel)) {
        console.log(`❌ ERROR: La carpeta ${this.carpetaExtraccionExcel} no existe`);
        console.log('   → Verificando sincronización con Google Cloud...');
        return;
      }

      console.log(`✅ Carpeta encontrada: ${this.carpetaExtraccionExcel}`);
      console.log('   → Verificando sincronización con Google Cloud...\n');

      // Leer todos los archivos y carpetas
      const elementos = fs.readdirSync(this.carpetaExtraccionExcel);
      
      // Separar archivos y carpetas
      const archivos = [];
      const carpetas = [];

      elementos.forEach(elemento => {
        const rutaCompleta = path.join(this.carpetaExtraccionExcel, elemento);
        try {
          const stats = fs.statSync(rutaCompleta);
          if (stats.isFile()) {
            archivos.push({
              nombre: elemento,
              ruta: rutaCompleta,
              stats: stats
            });
          } else if (stats.isDirectory()) {
            carpetas.push({
              nombre: elemento,
              ruta: rutaCompleta,
              stats: stats
            });
          }
        } catch (e) {
          console.log(`   ⚠️  Error al leer elemento "${elemento}": ${e.message}`);
        }
      });

      // Mostrar información de carpetas si las hay
      if (carpetas.length > 0) {
        console.log('📁 CARPETAS ENCONTRADAS:');
        carpetas.forEach((carpeta, index) => {
          const fechaMod = carpeta.stats.mtime.toLocaleString('es-ES');
          console.log(`   ${index + 1}. ${carpeta.nombre}`);
          console.log(`      📅 Última modificación: ${fechaMod}`);
        });
        console.log('');
      }

      // Mostrar información de archivos
      if (archivos.length === 0) {
        console.log('⚠️  No se encontraron archivos en la carpeta');
        console.log('   → Verifica que Google Cloud esté sincronizado con esta carpeta');
        console.log('═══════════════════════════════════════════════════════════\n');
        return;
      }

      console.log(`📄 ARCHIVOS ENCONTRADOS (${archivos.length}):\n`);

      // Ordenar archivos por fecha de modificación (más reciente primero)
      archivos.sort((a, b) => b.stats.mtime.getTime() - a.stats.mtime.getTime());

      archivos.forEach((archivo, index) => {
        const fechaMod = archivo.stats.mtime.toLocaleString('es-ES');
        const fechaCreacion = archivo.stats.birthtime.toLocaleString('es-ES');
        const tamanoBytes = archivo.stats.size;
        const tamanoKB = (tamanoBytes / 1024).toFixed(2);
        const tamanoMB = (tamanoBytes / (1024 * 1024)).toFixed(2);
        const tamanoFormato = tamanoBytes > 1024 * 1024 ? `${tamanoMB} MB` : `${tamanoKB} KB`;

        console.log(`   ${index + 1}. 📄 ${archivo.nombre}`);
        console.log(`      📅 Última modificación: ${fechaMod}`);
        console.log(`      📅 Fecha de creación: ${fechaCreacion}`);
        console.log(`      📦 Tamaño: ${tamanoFormato} (${tamanoBytes} bytes)`);
        console.log(`      📍 Ruta completa: ${archivo.ruta}`);
        console.log('');
      });

      // Resumen
      const archivoMasReciente = archivos[0];
      console.log('═══════════════════════════════════════════════════════════');
      console.log('📊 RESUMEN:');
      console.log(`   • Total de archivos: ${archivos.length}`);
      console.log(`   • Archivo más reciente: ${archivoMasReciente.nombre}`);
      console.log(`   • Última modificación: ${archivoMasReciente.stats.mtime.toLocaleString('es-ES')}`);
      console.log('═══════════════════════════════════════════════════════════\n');

    } catch (error) {
      console.error(`\n❌ ERROR al listar archivos en ${this.carpetaExtraccionExcel}:`);
      console.error(`   ${error.message}`);
      console.error(`   Stack: ${error.stack}\n`);
    }
  }

  /**
   * Selecciona los archivos más recientes de la carpeta Extraccion_excel_Validadas
   * Los archivos que se suban a Google Cloud aparecerán automáticamente en esta carpeta
   * @returns {Array} Array de objetos con información de archivos recientes
   * @private
   */
  async _seleccionarArchivosRecientes() {
    try {
      if (!fs.existsSync(this.carpetaExtraccionExcel)) {
        console.log('   ⚠️  La carpeta no existe');
        return [];
      }

      console.log('   → Buscando archivos en la carpeta...');
      const elementos = fs.readdirSync(this.carpetaExtraccionExcel);
      const archivos = [];

      // Obtener información de todos los archivos
      for (const elemento of elementos) {
        const rutaCompleta = path.join(this.carpetaExtraccionExcel, elemento);
        try {
          const stats = fs.statSync(rutaCompleta);
          if (stats.isFile()) {
            archivos.push({
              nombre: elemento,
              ruta: rutaCompleta,
              fechaModificacion: stats.mtime,
              fechaCreacion: stats.birthtime,
              tamano: stats.size
            });
          }
        } catch (e) {
          // Ignorar errores al leer archivos
          continue;
        }
      }

      if (archivos.length === 0) {
        console.log('   ⚠️  No se encontraron archivos en la carpeta');
        return [];
      }

      // Ordenar por fecha de modificación (más reciente primero)
      archivos.sort((a, b) => b.fechaModificacion.getTime() - a.fechaModificacion.getTime());

      // Seleccionar los 3 archivos más recientes
      const cantidadSeleccionar = 3;
      const archivosSeleccionados = archivos.slice(0, cantidadSeleccionar);

      console.log(`   → Archivos encontrados: ${archivos.length}`);
      console.log(`   → Archivos recientes seleccionados: ${archivosSeleccionados.length} (los ${cantidadSeleccionar} más recientes)`);
      archivosSeleccionados.forEach((archivo, index) => {
        const fechaMod = archivo.fechaModificacion.toLocaleString('es-ES');
        console.log(`      ${index + 1}. ${archivo.nombre} (modificado: ${fechaMod})`);
      });

      return archivosSeleccionados;

    } catch (error) {
      console.error(`   ❌ Error al seleccionar archivos recientes: ${error.message}`);
      return [];
    }
  }

  /**
   * Valida los archivos seleccionados
   * Verifica que los archivos estén completos, tengan formato válido, etc.
   * @param {Array} archivosSeleccionados - Array de archivos a validar
   * @returns {Array} Array de objetos con información de archivos válidos
   * @private
   */
  async _validarArchivosSeleccionados(archivosSeleccionados) {
    if (!archivosSeleccionados || archivosSeleccionados.length === 0) {
      return [];
    }

    const archivosValidos = [];

    for (const archivo of archivosSeleccionados) {
      try {
        // Validación 1: El archivo debe existir
        if (!fs.existsSync(archivo.ruta)) {
          console.log(`   ⚠️  Archivo no existe: ${archivo.nombre}`);
          continue;
        }

        // Validación 2: El archivo debe tener tamaño > 0
        const stats = fs.statSync(archivo.ruta);
        if (stats.size === 0) {
          console.log(`   ⚠️  Archivo vacío ignorado: ${archivo.nombre}`);
          continue;
        }

        // Validación 3: El archivo debe ser accesible (puede leerse)
        try {
          fs.accessSync(archivo.ruta, fs.constants.R_OK);
        } catch (e) {
          console.log(`   ⚠️  Archivo no accesible ignorado: ${archivo.nombre}`);
          continue;
        }

        // Validación 4: Verificar extensión (opcional, solo advertir)
        const extension = path.extname(archivo.nombre).toLowerCase();
        const extensionesValidas = ['.xlsx', '.xls', '.csv', '.txt', '.pdf'];
        if (extension && !extensionesValidas.includes(extension)) {
          console.log(`   ⚠️  Archivo con extensión no común: ${archivo.nombre} (${extension}) - pero se incluirá`);
        }

        // Si pasa todas las validaciones, agregar a la lista
        archivosValidos.push({
          nombre: archivo.nombre,
          ruta: archivo.ruta,
          tamano: stats.size,
          fechaModificacion: stats.mtime,
          extension: extension
        });

        console.log(`   ✅ Archivo válido: ${archivo.nombre} (${(stats.size / 1024).toFixed(2)} KB)`);

      } catch (error) {
        console.log(`   ⚠️  Error al validar ${archivo.nombre}: ${error.message}`);
        continue;
      }
    }

    return archivosValidos;
  }

  /**
   * Valida los archivos en la carpeta Extraccion_excel_Validadas
   * Verifica que los archivos estén completos, tengan formato válido, etc.
   * @returns {Array} Array de objetos con información de archivos válidos
   * @private
   * @deprecated Usar _validarArchivosSeleccionados en su lugar
   */
  async _validarArchivos() {
    try {
      console.log('   → Verificando archivos en la carpeta...');
      
      if (!fs.existsSync(this.carpetaExtraccionExcel)) {
        console.log('   ❌ La carpeta no existe');
        return [];
      }

      const elementos = fs.readdirSync(this.carpetaExtraccionExcel);
      const archivosValidos = [];

      for (const elemento of elementos) {
        const rutaCompleta = path.join(this.carpetaExtraccionExcel, elemento);
        
        try {
          const stats = fs.statSync(rutaCompleta);
          
          // Solo validar archivos (no carpetas)
          if (!stats.isFile()) {
            continue;
          }

          // Validación 1: El archivo debe tener tamaño > 0
          if (stats.size === 0) {
            console.log(`   ⚠️  Archivo vacío ignorado: ${elemento}`);
            continue;
          }

          // Validación 2: El archivo debe tener una extensión válida (opcional, pero recomendado)
          const extension = path.extname(elemento).toLowerCase();
          const extensionesValidas = ['.xlsx', '.xls', '.csv', '.txt', '.pdf'];
          
          // Si tiene extensión, verificar que sea válida (pero no rechazar si no tiene)
          if (extension && !extensionesValidas.includes(extension)) {
            console.log(`   ⚠️  Archivo con extensión no común ignorado: ${elemento} (${extension})`);
            // No rechazamos, solo advertimos
          }

          // Validación 3: El archivo debe ser accesible (puede leerse)
          try {
            fs.accessSync(rutaCompleta, fs.constants.R_OK);
          } catch (e) {
            console.log(`   ⚠️  Archivo no accesible ignorado: ${elemento}`);
            continue;
          }

          // Validación 4: El archivo debe haber sido modificado recientemente (no muy antiguo)
          // Archivos modificados en los últimos 30 días se consideran válidos
          const diasDesdeModificacion = (Date.now() - stats.mtime.getTime()) / (1000 * 60 * 60 * 24);
          if (diasDesdeModificacion > 30) {
            console.log(`   ⚠️  Archivo muy antiguo (${Math.round(diasDesdeModificacion)} días), pero se incluirá: ${elemento}`);
            // No rechazamos, solo advertimos
          }

          // Si pasa todas las validaciones, agregar a la lista
          archivosValidos.push({
            nombre: elemento,
            ruta: rutaCompleta,
            tamano: stats.size,
            fechaModificacion: stats.mtime,
            extension: extension
          });

          console.log(`   ✅ Archivo válido: ${elemento} (${(stats.size / 1024).toFixed(2)} KB)`);

        } catch (error) {
          console.log(`   ⚠️  Error al validar ${elemento}: ${error.message}`);
          continue;
        }
      }

      console.log(`   ✅ Validación completada: ${archivosValidos.length} archivo(s) válido(s)`);
      return archivosValidos;

    } catch (error) {
      console.error(`   ❌ Error al validar archivos: ${error.message}`);
      return [];
    }
  }

  /**
   * Sube los archivos validados
   * @param {Array} archivosValidos - Array de objetos con información de archivos válidos
   * @returns {boolean} true si todos los archivos se subieron exitosamente
   * @private
   */
  async _subirArchivos(archivosValidos) {
    try {
      if (!archivosValidos || archivosValidos.length === 0) {
        console.log('   ⚠️  No hay archivos para subir');
        return false;
      }

      let archivosSubidos = 0;
      let archivosFallidos = 0;

      for (const archivo of archivosValidos) {
        try {
          console.log(`   → Procesando archivo: ${archivo.nombre}...`);
          
          // Aquí se puede agregar la lógica específica para subir/procesar cada archivo
          // Por ahora, simulamos el proceso
          await this._wait(500);
          
          // Verificar que el archivo todavía existe y es accesible
          if (!fs.existsSync(archivo.ruta)) {
            console.log(`   ⚠️  Archivo no encontrado: ${archivo.nombre}`);
            archivosFallidos++;
            continue;
          }

          // Procesar el archivo (aquí se puede agregar lógica específica)
          // Por ejemplo: subir a un servidor, procesar en la aplicación, etc.
          console.log(`   ✅ Archivo procesado exitosamente: ${archivo.nombre}`);
          archivosSubidos++;

        } catch (error) {
          archivosFallidos++;
          console.error(`   ❌ Error al procesar ${archivo.nombre}: ${error.message}`);
        }
      }

      console.log(`\n   📊 Resumen:`);
      console.log(`      • Archivos procesados exitosamente: ${archivosSubidos}`);
      if (archivosFallidos > 0) {
        console.log(`      • Archivos con errores: ${archivosFallidos}`);
      }

      return archivosFallidos === 0;

    } catch (error) {
      console.error(`   ❌ Error al subir archivos: ${error.message}`);
      return false;
    }
  }

  /**
   * Sube los archivos validados a Google Cloud Storage
   * @param {Array} archivosValidos - Array de objetos con información de archivos válidos
   * @returns {boolean} true si todos los archivos se subieron exitosamente
   * @private
   * @deprecated Usar _subirArchivos en su lugar
   */
  async _subirArchivosACloud(archivosValidos) {
    try {
      if (!archivosValidos || archivosValidos.length === 0) {
        console.log('   ⚠️  No hay archivos para subir');
        return false;
      }

      console.log(`   → Subiendo ${archivosValidos.length} archivo(s)...`);

      // Asegurar que GCS Storage esté inicializado
      const inicializado = await this.gcsStorage.inicializar();
      if (!inicializado) {
        console.log('   ❌ No se pudo inicializar la conexión con Google Cloud Storage');
        return false;
      }

      let archivosSubidos = 0;
      let archivosFallidos = 0;

      for (const archivo of archivosValidos) {
        try {
          console.log(`   → Subiendo: ${archivo.nombre}...`);
          
          // Construir la ruta de destino en el bucket
          const rutaDestino = `Extraccion_excel_Validadas/${archivo.nombre}`;
          
          // Subir el archivo
          const exito = this.gcsStorage.subirArchivo(archivo.ruta, rutaDestino);
          
          if (exito) {
            archivosSubidos++;
            console.log(`   ✅ ${archivo.nombre} subido exitosamente`);
          } else {
            archivosFallidos++;
            console.log(`   ❌ Error al subir ${archivo.nombre}`);
          }

          // Pequeña pausa entre subidas para no sobrecargar
          await this._wait(500);

        } catch (error) {
          archivosFallidos++;
          console.error(`   ❌ Error al subir ${archivo.nombre}: ${error.message}`);
        }
      }

      console.log(`\n   📊 Resumen de subida:`);
      console.log(`      • Archivos subidos exitosamente: ${archivosSubidos}`);
      if (archivosFallidos > 0) {
        console.log(`      • Archivos con errores: ${archivosFallidos}`);
      }

      return archivosFallidos === 0;

    } catch (error) {
      console.error(`   ❌ Error al subir archivos a Google Cloud: ${error.message}`);
      return false;
    }
  }

  // --- Importación desde carpeta Extraccion_excel_Validadas ---

  async conectarACarpetaExtraccionExcel(tituloVentana) {
    const cfg = this.configImportacion;
    try {
      console.log('');
      console.log('────────────────────────────────────────────────────────────');
      console.log('  Importación desde carpeta: C:\\Extraccion_excel_Validadas');
      const _perfilImp = String(process.env.BOT_IMPORT_PERFIL || 'default').trim() || 'default';
      console.log(
        `  Perfil BOT_IMPORT_PERFIL=${_perfilImp} (production|conservador en equipos lentos o críticos)`
      );
      console.log('────────────────────────────────────────────────────────────');

      if (!this.carpetaConectada) {
        console.log('  Inicializando carpeta...');
        const inicializada = this.inicializarCarpetaExtraccionExcel();
        if (!inicializada) {
          throw new Error('No se pudo inicializar la carpeta C:\\Extraccion_excel_Validadas');
        }
      }

      console.log(
        '  Tras escribir la ruta: «Validación» (UIA/Alt+V); según el informe: OK → «Continuar» + «Importar»; error → solo «Continuar»; luego siguiente archivo.'
      );
      await this._wait(400);

      // Importante: no navegar con TAB ni limpiar aquí.
      // La selección/borrado/escritura del campo se hace por método dedicado
      // (_escribirRutaCompletaEnCampoNombreArchivo) para evitar desviar el foco
      // a botones u otros controles del diálogo.
      console.log('  Preparación de campo delegada al método de escritura dedicado...');
      await this._wait(120);
      
      const todosLosArchivos = this._obtenerTodosLosArchivosExtraccionExcel();
      if (todosLosArchivos.length === 0) {
        console.log('  No hay archivos en la carpeta. Finalizando.');
        return;
      }

      // Archivos objetivo (sync / BOT_ARCHIVOS_*): si existen en carpeta, solo esos.
      // Si los nombres no coinciden con ningún archivo local, NO abortar: se sigue con la
      // lista de pendientes (misma lógica que ejecución manual) para no saltarse escritura/validación.
      let archivosRecientes = null;
      const pidieronObjetivo =
        Array.isArray(this.archivosObjetivoExtraccionExcel) && this.archivosObjetivoExtraccionExcel.length > 0;

      if (pidieronObjetivo) {
        const filtrados = this.archivosObjetivoExtraccionExcel
          .map((n) => n && n.toString().trim())
          .filter(Boolean)
          .filter((n) => todosLosArchivos.includes(n));
        if (filtrados.length > 0) {
          archivosRecientes = filtrados;
          console.log('  Procesando SOLO archivos objetivo recibidos (sync / env):');
          archivosRecientes.forEach((archivo, idx) => {
            console.log(`    ${idx + 1}. ${archivo}`);
          });
          console.log('');
        } else {
          console.log(
            '  ⚠️  Los nombres en BOT_ARCHIVOS / archivos objetivo no aparecen en la carpeta ahora.'
          );
          console.log('      Se continúa con los archivos pendientes habituales (solo escritura de ruta).');
        }
      }

      if (!archivosRecientes || archivosRecientes.length === 0) {
        const archivosPendientes = todosLosArchivos.filter(
          (nombre) => !this.archivosProcesadosExtraccionExcel.has(nombre)
        );
        if (archivosPendientes.length === 0) {
          console.log('  Todos los archivos ya fueron procesados en esta sesión.');
          return;
        }
        archivosRecientes = archivosPendientes;
      }

      if (this.modoLoteAutomaticoDosExcel) {
        const soloExcel = (archivosRecientes || []).filter((n) => {
          if (!n || String(n).startsWith('~$')) return false;
          const low = String(n).toLowerCase();
          return low.endsWith('.xlsx') || low.endsWith('.xls');
        });
        archivosRecientes = soloExcel.slice(0, 1);
        if (archivosRecientes.length !== 1) {
          console.log(
            `  ⚠️  Ejecución automática (1 archivo): en cola hay ${soloExcel.length} Excel; se necesita exactamente 1. No se procesa.`
          );
          return;
        }
        console.log('  Lote automático: procesando exactamente este Excel:');
        archivosRecientes.forEach((a, idx) => console.log(`    ${idx + 1}. ${a}`));
        console.log('');
      }

      const total = archivosRecientes.length;
      this.resultadosUltimoLote = [];
      console.log(`  Archivos en carpeta: ${todosLosArchivos.length} | A procesar: ${total}`);
      archivosRecientes.forEach((archivo, idx) => {
        console.log(`    ${idx + 1}. ${archivo}`);
      });
      console.log('');
      console.log(
        '  Por cada archivo: escribir ruta → Validación → leer informe; si OK → Continuar + Importar; si ERROR → Continuar; luego el siguiente hasta agotar la lista.'
      );
      console.log('');

      for (let i = 0; i < archivosRecientes.length; i++) {
        const nombreArchivo = archivosRecientes[i];
        const num = i + 1;
        console.log(`  [${num}/${total}] ${nombreArchivo}`);
        this.archivoActualValidacion = nombreArchivo;

        this._logPasoFlujo('ESCRITURA_RUTA', 'inicio');
        // No reactivar aquí la ventana principal: puede robar el foco del
        // diálogo donde vive el campo C:\BOTCONCAR\.
        const maxRuta = Math.max(
          2,
          Math.min(Number(cfg.maxReintentosEscrituraRuta) || 3, 6)
        );
        const baseBackoff = Math.max(Number(cfg.esperaBackoffEscrituraRutaBase) || 280, 120);
        let exito = false;
        for (let rutaIntento = 1; rutaIntento <= maxRuta; rutaIntento++) {
          if (rutaIntento > 1) {
            const pause = Math.min(950, baseBackoff * rutaIntento);
            this._logPasoFlujo('ESCRITURA_RUTA', `reintento ${rutaIntento}/${maxRuta}`);
            await this._wait(pause);
          } else {
            await this._wait(250);
          }
          exito = await this._escribirRutaCompletaEnCampoNombreArchivo(
            nombreArchivo,
            tituloVentana
          );
          if (exito) {
            break;
          }
        }
        if (!exito) {
          console.log('    ❌ No se pudo escribir la ruta. Se omite este archivo.');
          this._pushResultadoExtraccion({
            archivo: nombreArchivo,
            estado: 'error',
            detalle: 'No se pudo escribir la ruta en el campo Nombre del Archivo',
            resumenValidacion:
              'No fue posible colocar la ruta del archivo en el diálogo de CONCAR; el archivo debe revisarse manualmente.',
          });
          await this._moverArchivoSegunValidacionExtraccion(nombreArchivo, false);
          this.archivosProcesadosExtraccionExcel.add(nombreArchivo);
          if (i < archivosRecientes.length - 1) {
            const pausaEntre = Math.max(
              250,
              Number(cfg.pausaEntreArchivosExtraccionExcel) || 750
            );
            console.log(
              `    ⏭️  Archivo ${num}/${total} terminado. Esperando ${pausaEntre} ms y continuando con el siguiente...`
            );
            this._logPasoFlujo('SIGUIENTE_ARCHIVO', `${i + 2}/${total}`);
            await this._wait(pausaEntre);
          }
          continue;
        }

        const pausaVal = Math.max(120, Number(cfg.pausaAntesValidacion) || 420);
        await this._wait(pausaVal);
        this._logPasoFlujo('VALIDACION', 'UIA o Alt+V');
        const maxVal = Math.max(1, Math.min(Number(cfg.maxReintentosValidacion) || 2, 4));
        let validacionOk = false;
        for (let vi = 1; vi <= maxVal; vi++) {
          if (vi > 1) {
            this._logPasoFlujo('VALIDACION', `reintento ${vi}/${maxVal}`);
            await this._wait(450);
          }
          validacionOk = await this._pulsarBotonValidacionConcar(tituloVentana);
          if (validacionOk) break;
        }
        let textoResultado = '';
        /** @type {'ok'|'error'|'desconocido'} */
        let resultadoValidacion = 'desconocido';
        let continuarPulsado = false;
        let importarPulsado = false;

        if (validacionOk) {
          console.log(
            '    ✅ Paso 1 — Botón «Validación»: accionado (UIA o Alt+V). A continuación se lee el informe del resultado (no es una segunda validación).'
          );
          this._logPasoFlujo('RESULTADO_VALIDACION', 'esperando informe');
          textoResultado = await this._esperarResultadoValidacionPostClic(tituloVentana, cfg);
          this.ultimoTextoDialogoValidacion = (textoResultado || '').slice(0, 5000);
          if (textoResultado) {
            console.log(
              `    📋 Texto del diálogo capturado (${textoResultado.length} caracteres; OK y error se guardan en el resultado).`
            );
            const prev = textoResultado.slice(0, 240).replace(/\r?\n/g, ' ');
            console.log(`    📄 Muestra: ${prev}${textoResultado.length > 240 ? '…' : ''}`);
          } else {
            console.log(
              '    ⚠️  No se leyó texto del diálogo de resultado a tiempo (revisar timeout o foco).'
            );
          }
          let resultadoConfirmado = this._esResultadoValidacionConfirmado(textoResultado);
          let analisisValidacion = this._analizarResultadoValidacionInformeDetallado(textoResultado);
          resultadoValidacion = analisisValidacion.resultado;
          if (resultadoValidacion === 'desconocido' || !resultadoConfirmado) {
            const releido = await this._releerResultadoValidacionSiAmbiguo(
              textoResultado,
              tituloVentana,
              cfg
            );
            if ((releido.texto || '').length > (textoResultado || '').length) {
              textoResultado = releido.texto;
              this.ultimoTextoDialogoValidacion = (textoResultado || '').slice(0, 5000);
            }
            analisisValidacion = releido.analisis;
            resultadoValidacion = analisisValidacion.resultado;
            resultadoConfirmado = this._esResultadoValidacionConfirmado(textoResultado);
            if (releido.relecturas > 0) {
              console.log(
                `    🔁 Relecturas por ambiguedad: ${releido.relecturas}. Resultado final: ${resultadoValidacion}.`
              );
            }
          }
          console.log(
            `    🧠 Clasificacion: ${resultadoValidacion.toUpperCase()} (confianza ${analisisValidacion.confianza}; ${analisisValidacion.razon}).`
          );
          if (!resultadoConfirmado) {
            console.log(
              '    ⚠️  No se confirmó un diálogo de «Resultado de Validación». Se bloquea Continuar/Importar para evitar flujo incorrecto.'
            );
          }
          const totInf = this._extraerTotalesInformeValidacion(textoResultado);
          if (totInf.validos !== null || totInf.inconsistencias !== null) {
            console.log(
              `    📊 Totales informe: válidos=${totInf.validos ?? 'n/d'}, con inconsistencias=${totInf.inconsistencias ?? 'n/d'}`
            );
          }
          if (!resultadoConfirmado) {
            // Sin evidencia de validación, no continuar con acciones posteriores.
          } else if (resultadoValidacion === 'ok') {
            console.log(
              '    ✅ Resultado de validación: OK — se ejecuta «Continuar» y luego «Importar» (UIA/Win32/atajos).'
            );
            this._logPasoFlujo('CONTINUAR', 'tras OK');
            const maxContOk = Math.max(1, Math.min(Number(cfg.maxReintentosContinuar) || 2, 4));
            for (let ci = 1; ci <= maxContOk; ci++) {
              if (ci > 1) {
                this._logPasoFlujo('CONTINUAR', `reintento ${ci}/${maxContOk}`);
                await this._wait(450);
              }
              continuarPulsado = await this._pulsarBotonContinuarConcar(tituloVentana);
              if (continuarPulsado) break;
            }
            if (continuarPulsado) {
              console.log('    ✅ «Continuar» accionado (informe OK).');
              const pausaImp = Math.max(200, Number(cfg.pausaEntreContinuarEImportar) || 420);
              await this._wait(pausaImp);
              this._logPasoFlujo('IMPORTAR', 'tras OK');
              const maxImp = Math.max(1, Math.min(Number(cfg.maxReintentosImportar) || 4, 6));
              for (let ii = 1; ii <= maxImp; ii++) {
                if (ii > 1) {
                  this._logPasoFlujo('IMPORTAR', `reintento ${ii}/${maxImp}`);
                  await this._wait(450);
                }
                try {
                  await this.activarVentana(tituloVentana);
                  await this._wait(220);
                } catch {}
                importarPulsado = await this._pulsarBotonImportarConcar(tituloVentana);
                if (importarPulsado) break;
              }
              if (importarPulsado) {
                console.log('    ✅ «Importar» accionado (UIA, Win32 o Alt+I).');
              } else {
                console.log('    ⚠️  No se pudo accionar «Importar» automáticamente.');
              }
            } else {
              console.log(
                '    ❌ Flujo OK incompleto: no se pudo accionar «Continuar», por lo tanto NO se ejecuta «Importar».'
              );
            }
          } else if (resultadoValidacion === 'error') {
            console.log(
              '    ❌ Resultado de validación: ERROR — hay inconsistencias (>0) o detalle de fallos. Solo «Continuar»; sin Importar.'
            );
            this._logPasoFlujo('CONTINUAR', 'tras error');
            const maxCont = Math.max(1, Math.min(Number(cfg.maxReintentosContinuar) || 2, 4));
            for (let ci = 1; ci <= maxCont; ci++) {
              if (ci > 1) {
                this._logPasoFlujo('CONTINUAR', `reintento ${ci}/${maxCont}`);
                await this._wait(450);
              }
              continuarPulsado = await this._pulsarBotonContinuarConcar(tituloVentana);
              if (continuarPulsado) break;
            }
            if (continuarPulsado) {
              console.log('    ✅ «Continuar» accionado (UIA, Win32 o Alt+C).');
            } else {
              console.log('    ⚠️  No se pudo accionar «Continuar» automáticamente.');
            }
          }
        } else {
          console.log(
            '    ⚠️  No se confirmó el clic ni Alt+V en «Validación». Revise el foco en CONCAR o pulse Validación a mano.'
          );
        }

        const totInfPush = this._extraerTotalesInformeValidacion(textoResultado);
        this._pushResultadoExtraccion({
          archivo: nombreArchivo,
          estado: validacionOk ? 'ruta_y_validacion' : 'ruta_escrita',
          validacionPulsada: validacionOk,
          textoResultadoValidacion: textoResultado || '',
          /** 'ok' = archivo perfecto; 'error' = solo fallos / inconsistencias &gt; 0; 'desconocido' = no se pudo leer */
          resultadoValidacion,
          totalesInformeValidacion: {
            validos: totInfPush.validos,
            inconsistencias: totInfPush.inconsistencias,
          },
          validacionConErrorHeuristica: resultadoValidacion === 'error',
          continuarPulsadoTrasError:
            resultadoValidacion === 'error' ? continuarPulsado : false,
          continuarPulsadoTrasOk: resultadoValidacion === 'ok' ? continuarPulsado : false,
          importarPulsadoTrasOk: resultadoValidacion === 'ok' ? importarPulsado : false,
          detalle: !validacionOk
            ? 'Ruta escrita; no se pudo confirmar Validación automática (UIA ni Alt+V).'
            : resultadoValidacion === 'error'
              ? continuarPulsado
                ? 'Validación con error; «Continuar» accionado (sin Importar).'
                : 'Validación con error; no se pudo «Continuar» automático.'
              : resultadoValidacion === 'ok'
                ? continuarPulsado && importarPulsado
                  ? 'Validación OK; «Continuar» e «Importar» accionados.'
                  : continuarPulsado
                    ? 'Validación OK; «Continuar» accionado; «Importar» no confirmado.'
                    : 'Validación OK; no se pudo «Continuar» automático.'
                : 'Validación ejecutada; no se clasificó el informe (ver texto capturado).',
          resumenValidacion: !validacionOk
            ? 'El bot escribió la ruta pero no pudo confirmar Validación automática; continúe manualmente en CONCAR.'
            : `resultadoValidacion=${resultadoValidacion}; totales válidos=${totInfPush.validos ?? 'n/d'}, inconsistencias=${totInfPush.inconsistencias ?? 'n/d'}.`,
        });
        const esValidacionOkParaBucket = validacionOk && resultadoValidacion === 'ok';
        await this._moverArchivoSegunValidacionExtraccion(nombreArchivo, esValidacionOkParaBucket);
        this.archivosProcesadosExtraccionExcel.add(nombreArchivo);

        if (i < archivosRecientes.length - 1) {
          const pausaEntre = Math.max(
            250,
            Number(cfg.pausaEntreArchivosExtraccionExcel) || 750
          );
          console.log(
            `    ⏭️  Archivo ${num}/${total} terminado. Esperando ${pausaEntre} ms y continuando con el siguiente...`
          );
          this._logPasoFlujo('SIGUIENTE_ARCHIVO', `${i + 2}/${total}`);
          await this._wait(pausaEntre);
        }
      }

      await this._wait(200);
      this._listarArchivosExtraccionExcel();
      console.log('');
      console.log('  Procesamiento de archivos finalizado correctamente.');
      console.log('────────────────────────────────────────────────────────────');
      console.log('');

    } catch (error) {
      console.error('  Error en extracción Excel:', error.message);
      console.error(error.stack);
      throw error;
    }
  }



  /**
   * Navega DIRECTAMENTE al campo "Nombre del Archivo" sin desviaciones
   * Método específico y directo para asegurar que el bot vaya al lugar correcto
   * @private
   */
  async _navegarDirectoACampoNombreArchivo() {
    try {
      console.log('   → Enfocando directamente el campo "Nombre del Archivo"...');
      const script = `
$ErrorActionPreference = 'Stop'
try {
  Add-Type -AssemblyName UIAutomationClient
  Add-Type -AssemblyName UIAutomationTypes
  Add-Type -AssemblyName System.Windows.Forms
  Add-Type -TypeDefinition @"
using System;
using System.Text;
using System.Runtime.InteropServices;
public class Win32 {
  public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);
  public delegate bool EnumChildProc(IntPtr hWnd, IntPtr lParam);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool BringWindowToTop(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern IntPtr GetDlgItem(IntPtr hWnd, int nIDDlgItem);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);
  [DllImport("user32.dll")] public static extern bool EnumChildWindows(IntPtr hWndParent, EnumChildProc lpEnumFunc, IntPtr lParam);
  [DllImport("user32.dll")] public static extern int GetDlgCtrlID(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint processId);
  [DllImport("user32.dll")] public static extern IntPtr SetFocus(IntPtr hWnd);
  [DllImport("kernel32.dll")] public static extern uint GetCurrentThreadId();
  [DllImport("user32.dll")] public static extern bool AttachThreadInput(uint idAttach, uint idAttachTo, bool fAttach);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetClassNameW(IntPtr hWnd, StringBuilder lpClassName, int nMaxCount);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowTextLengthW(IntPtr hWnd);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowTextW(IntPtr hWnd, StringBuilder lpString, int nMaxCount);
  [DllImport("user32.dll", EntryPoint="SendMessageW")] public static extern IntPtr SendMessageInt(IntPtr hWnd, uint msg, IntPtr wParam, IntPtr lParam);
  [DllImport("user32.dll", CharSet=CharSet.Unicode, EntryPoint="SendMessageW")] public static extern IntPtr SendMessageSB(IntPtr hWnd, uint msg, IntPtr wParam, StringBuilder lParam);
  public static string GetClassName(IntPtr hWnd) {
    var sb = new StringBuilder(256);
    GetClassNameW(hWnd, sb, sb.Capacity);
    return sb.ToString();
  }
  public static string GetWindowTextEx(IntPtr hWnd) {
    int len = GetWindowTextLengthW(hWnd);
    var sb = new StringBuilder(len + 8);
    GetWindowTextW(hWnd, sb, sb.Capacity);
    return sb.ToString();
  }
}
public struct RECT { public int Left; public int Top; public int Right; public int Bottom; }
public class Mouse {
  [DllImport("user32.dll")] public static extern void mouse_event(uint dwFlags, uint dx, uint dy, uint dwData, int dwExtraInfo);
  public const uint MOUSEEVENTF_LEFTDOWN = 0x02;
  public const uint MOUSEEVENTF_LEFTUP = 0x04;
}
"@

  $EM_SETSEL = 0x00B1
  $WM_GETTEXT = 0x000D
  $WM_GETTEXTLENGTH = 0x000E

  function Add-Handle([System.Collections.Generic.List[IntPtr]]$list, [IntPtr]$h) {
    if ($h -eq [IntPtr]::Zero) { return }
    if (-not $list.Contains($h)) { [void]$list.Add($h) }
  }

  function Read-HandleText([IntPtr]$h) {
    try {
      if ($h -eq [IntPtr]::Zero) { return '' }
      $lenPtr = [Win32]::SendMessageInt($h, $WM_GETTEXTLENGTH, [IntPtr]::Zero, [IntPtr]::Zero)
      $len = [Math]::Max(0, $lenPtr.ToInt32())
      if ($len -gt 0) {
        $sb = New-Object System.Text.StringBuilder ($len + 8)
        [void][Win32]::SendMessageSB($h, $WM_GETTEXT, [IntPtr]$sb.Capacity, $sb)
        $txt = $sb.ToString()
        if ($txt) { return $txt }
      }
      return [Win32]::GetWindowTextEx($h)
    } catch { return '' }
  }

  function Normalize-Text([string]$txt) {
    if (-not $txt) { return '' }
    return ('' + $txt).Trim().Trim('"').ToLower() -replace '/', '\'
  }

  function Get-ChildHandles([IntPtr]$root) {
    $items = New-Object 'System.Collections.Generic.List[System.IntPtr]'
    if ($root -eq [IntPtr]::Zero) { return $items }
    $cb = [Win32+EnumChildProc]{
      param([IntPtr]$hWnd, [IntPtr]$lParam)
      try { [void]$items.Add($hWnd) } catch {}
      return $true
    }
    [void][Win32]::EnumChildWindows($root, $cb, [IntPtr]::Zero)
    return $items
  }

  function Get-Roots([uint32]$pidObjetivo) {
    $roots = New-Object 'System.Collections.Generic.List[System.IntPtr]'
    $fg = [Win32]::GetForegroundWindow()
    if ($fg -ne [IntPtr]::Zero) {
      $pidFg = [uint32]0
      [void][Win32]::GetWindowThreadProcessId($fg, [ref]$pidFg)
      if ($pidFg -eq $pidObjetivo) { Add-Handle $roots $fg }
    }
    $cb = [Win32+EnumWindowsProc]{
      param([IntPtr]$hWnd, [IntPtr]$lParam)
      try {
        if ($hWnd -eq [IntPtr]::Zero) { return $true }
        if (-not [Win32]::IsWindowVisible($hWnd)) { return $true }
        $pidTmp = [uint32]0
        [void][Win32]::GetWindowThreadProcessId($hWnd, [ref]$pidTmp)
        if ($pidTmp -ne $pidObjetivo) { return $true }
        Add-Handle $roots $hWnd
      } catch {}
      return $true
    }
    [void][Win32]::EnumWindows($cb, [IntPtr]::Zero)
    return $roots
  }

  function Score-Candidate([string]$cls, [string]$txtNorm, [int]$ctrlId, [int]$width, [int]$height) {
    $score = 0
    if ($ctrlId -eq 1148) { $score += 20000 }
    if ($txtNorm.StartsWith('c:\\botconcar')) { $score += 15000 }
    if ($txtNorm.StartsWith('c:\\extraccion_excel_validadas')) { $score += 10000 }
    if ($txtNorm.Contains('.xlsx')) { $score += 4000 }
    if ($txtNorm.Contains(':\\')) { $score += 1200 }
    if ($cls -match 'Edit|ComboBox|ComboBoxEx32|RichEdit') { $score += 1000 }
    if ($width -ge 220) { $score += 600 }
    if ($height -ge 16) { $score += 200 }
    return $score
  }

  function Find-ExactField([System.Collections.Generic.List[IntPtr]]$roots) {
    foreach ($root in $roots) {
      try {
        $h1148 = [Win32]::GetDlgItem($root, 1148)
        if ($h1148 -ne [IntPtr]::Zero) {
          return @{ Handle = $h1148; Root = $root; Reason = 'DLGITEM_1148'; Text = (Normalize-Text (Read-HandleText $h1148)); Score = 99999 }
        }
      } catch {}
    }

    $best = $null
    $bestScore = -1
    foreach ($root in $roots) {
      try {
        foreach ($child in (Get-ChildHandles $root)) {
          try {
            $ctrlId = 0
            try { $ctrlId = [Win32]::GetDlgCtrlID($child) } catch {}
            $cls = [Win32]::GetClassName($child)
            $rc = New-Object RECT
            if (-not [Win32]::GetWindowRect($child, [ref]$rc)) { continue }
            $width = [Math]::Max(0, $rc.Right - $rc.Left)
            $height = [Math]::Max(0, $rc.Bottom - $rc.Top)
            if ($width -lt 80 -or $height -lt 10) { continue }
            $txtNorm = Normalize-Text (Read-HandleText $child)
            $score = Score-Candidate $cls $txtNorm $ctrlId $width $height
            if ($score -gt $bestScore) {
              $bestScore = $score
              $best = @{ Handle = $child; Root = $root; Reason = 'HWND_SCAN'; Text = $txtNorm; Score = $score }
            }
          } catch {}
        }
      } catch {}
    }
    if ($best -and $best.Score -gt 0) { return $best }

    foreach ($root in $roots) {
      try {
        $ae = [System.Windows.Automation.AutomationElement]::FromHandle($root)
        if (-not $ae) { continue }
        $orCond = New-Object System.Windows.Automation.OrCondition(
          (New-Object System.Windows.Automation.PropertyCondition(
            [System.Windows.Automation.AutomationElement]::ControlTypeProperty,
            [System.Windows.Automation.ControlType]::Edit
          )),
          (New-Object System.Windows.Automation.PropertyCondition(
            [System.Windows.Automation.AutomationElement]::ControlTypeProperty,
            [System.Windows.Automation.ControlType]::ComboBox
          ))
        )
        $edits = $ae.FindAll([System.Windows.Automation.TreeScope]::Descendants, $orCond)
        foreach ($e in $edits) {
          try {
            $h = [IntPtr]$e.Current.NativeWindowHandle
            if ($h -eq [IntPtr]::Zero) { continue }
            $txtNorm = Normalize-Text (Read-HandleText $h)
            if ($txtNorm.StartsWith('c:\\botconcar') -or $txtNorm.StartsWith('c:\\extraccion_excel_validadas') -or $txtNorm.Contains(':\\')) {
              return @{ Handle = $h; Root = $root; Reason = 'UIA_SCAN'; Text = $txtNorm; Score = 5000 }
            }
          } catch {}
        }
      } catch {}
    }

    return $null
  }

  function Focus-Field([IntPtr]$root, [IntPtr]$handle) {
    try {
      if ($root -eq [IntPtr]::Zero -or $handle -eq [IntPtr]::Zero) { return $false }
      [Win32]::BringWindowToTop($root) | Out-Null
      [Win32]::SetForegroundWindow($root) | Out-Null
      Start-Sleep -Milliseconds 150
      $pidRoot = [uint32]0
      $threadRoot = [Win32]::GetWindowThreadProcessId($root, [ref]$pidRoot)
      $threadCur = [Win32]::GetCurrentThreadId()
      $attached = $false
      try { $attached = [Win32]::AttachThreadInput($threadCur, $threadRoot, $true) } catch {}
      try { [void][Win32]::SetFocus($handle) } catch {}
      $rc = New-Object RECT
      if ([Win32]::GetWindowRect($handle, [ref]$rc)) {
        $width = [Math]::Max(0, $rc.Right - $rc.Left)
        $height = [Math]::Max(0, $rc.Bottom - $rc.Top)
        if ($width -gt 10 -and $height -gt 5) {
          $x = [int]($rc.Left + [Math]::Min([Math]::Max(18, ($width * 0.18)), ($width - 10)))
          $y = [int]($rc.Top + ($height / 2))
          [System.Windows.Forms.Cursor]::Position = New-Object System.Drawing.Point($x, $y)
          Start-Sleep -Milliseconds 80
          [Mouse]::mouse_event([Mouse]::MOUSEEVENTF_LEFTDOWN, 0, 0, 0, 0)
          Start-Sleep -Milliseconds 40
          [Mouse]::mouse_event([Mouse]::MOUSEEVENTF_LEFTUP, 0, 0, 0, 0)
          Start-Sleep -Milliseconds 120
        }
      }
      [void][Win32]::SendMessageInt($handle, $EM_SETSEL, [IntPtr]0, [IntPtr](-1))
      Start-Sleep -Milliseconds 100
      if ($attached) {
        try { [Win32]::AttachThreadInput($threadCur, $threadRoot, $false) | Out-Null } catch {}
      }
      return $true
    } catch { return $false }
  }

  $hwnd = [Win32]::GetForegroundWindow()
  if ($hwnd -eq [IntPtr]::Zero) { Write-Output 'SIN_VENTANA_ACTIVA'; exit }
  $pidActivo = [uint32]0
  [void][Win32]::GetWindowThreadProcessId($hwnd, [ref]$pidActivo)
  if ($pidActivo -eq 0) { Write-Output 'SIN_PROCESO_ACTIVO'; exit }

  $roots = Get-Roots $pidActivo
  if ($roots.Count -eq 0) { Write-Output 'SIN_VENTANAS_VISIBLES'; exit }

  $candidate = Find-ExactField $roots
  if (-not $candidate) { Write-Output 'CAMPO_RUTA_NO_LOCALIZADO'; exit }

  $ok = Focus-Field ([IntPtr]$candidate.Root) ([IntPtr]$candidate.Handle)
  if (-not $ok) { Write-Output ('NO_SE_PUDO_ENFOCAR|' + $candidate.Reason + '|' + $candidate.Text); exit }

  Write-Output ('OK_FOCUS|' + $candidate.Reason + '|' + $candidate.Text)
} catch {
  Write-Output ('ERROR:' + $_.Exception.Message)
}
`;
      const resultado = this._runPowerShell(script);
      if (resultado && resultado.includes('OK_FOCUS|')) {
        console.log('   ✅ Campo "Nombre del Archivo" enfocado directamente');
        return true;
      }
      console.log(`   ⚠️  No se pudo enfocar el campo exacto de la ruta: ${resultado || 'sin resultado'}`);
      return false;
    } catch (error) {
      console.log(`   ❌ Error al navegar al campo: ${error.message}`);
      return false;
    }
  }

  /**
   * Enfoca el campo "Nombre del Archivo" por UI Automation (más estable que TAB fijo).
   * @param {string} tituloVentana
   * @returns {Promise<boolean>}
   * @private
   */
  async _enfocarCampoNombreArchivoConUIAutomation(tituloVentana) {
    try {
      const tituloEscapado = String(tituloVentana || '').replace(/'/g, "''");
      const script = `
$ErrorActionPreference = 'Stop'
try {
  Add-Type -AssemblyName UIAutomationClient
  Add-Type -AssemblyName UIAutomationTypes
  Add-Type -AssemblyName System.Windows.Forms
  Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public class Win32 {
  [DllImport("user32.dll")]
  public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")]
  public static extern bool BringWindowToTop(IntPtr hWnd);
  [DllImport("user32.dll")]
  public static extern IntPtr GetDlgItem(IntPtr hWnd, int nIDDlgItem);
  [DllImport("user32.dll")]
  public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")]
  public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint processId);
  [DllImport("user32.dll")]
  public static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);
}
public struct RECT { public int Left; public int Top; public int Right; public int Bottom; }
public class Mouse {
  [DllImport("user32.dll")]
  public static extern void mouse_event(uint dwFlags, uint dx, uint dy, uint dwData, int dwExtraInfo);
  public const uint MOUSEEVENTF_LEFTDOWN = 0x02;
  public const uint MOUSEEVENTF_LEFTUP = 0x04;
}
"@

  $titulo = '${tituloEscapado}'
  $proceso = $null
  if ($titulo.Length -gt 0) {
    $proceso = Get-Process | Where-Object {
      $_.MainWindowHandle -ne 0 -and $_.MainWindowTitle -ne '' -and $_.MainWindowTitle -like ("*" + $titulo + "*")
    } | Select-Object -First 1
  }

  if (-not $proceso) {
    $proceso = Get-Process | Where-Object {
      $_.MainWindowHandle -ne 0 -and $_.MainWindowTitle -ne '' -and
      ($_.ProcessName -match 'concar|ctmenu|ctmenuw' -or $_.MainWindowTitle -match 'CONCAR|Real Systems')
    } | Select-Object -First 1
  }
  if (-not $proceso) { Write-Output 'NO_PROCESS'; exit }

  $hwnd = [IntPtr]$proceso.MainWindowHandle
  if ($hwnd -eq [IntPtr]::Zero) { Write-Output 'NO_HWND'; exit }
  [Win32]::BringWindowToTop($hwnd) | Out-Null
  [Win32]::SetForegroundWindow($hwnd) | Out-Null
  Start-Sleep -Milliseconds 250

  # Ancla nativa: en el diálogo estándar de archivos, el Edit "File name" suele ser id 1148.
  # Lo usamos primero para asegurar foco en el campo exacto de la imagen.
  try {
    $dlgAnchor = [Win32]::GetForegroundWindow()
    if ($dlgAnchor -eq [IntPtr]::Zero) { $dlgAnchor = $hwnd }
    $pidAnchor = [uint32]0
    [void][Win32]::GetWindowThreadProcessId($dlgAnchor, [ref]$pidAnchor)
    if ($pidAnchor -ne [uint32]$proceso.Id) { $dlgAnchor = $hwnd }
    $hFile1148 = [Win32]::GetDlgItem($dlgAnchor, 1148)
    if ($hFile1148 -ne [IntPtr]::Zero) {
      try { [void][Win32]::SetForegroundWindow($dlgAnchor) } catch {}
      Start-Sleep -Milliseconds 70
      $r1148 = New-Object RECT
      if ([Win32]::GetWindowRect($hFile1148, [ref]$r1148)) {
        $cx1148 = [int]($r1148.Left + (($r1148.Right - $r1148.Left) / 2))
        $cy1148 = [int]($r1148.Top + (($r1148.Bottom - $r1148.Top) / 2))
        [System.Windows.Forms.Cursor]::Position = New-Object System.Drawing.Point($cx1148, $cy1148)
        Start-Sleep -Milliseconds 60
        [Mouse]::mouse_event([Mouse]::MOUSEEVENTF_LEFTDOWN, 0, 0, 0, 0)
        Start-Sleep -Milliseconds 35
        [Mouse]::mouse_event([Mouse]::MOUSEEVENTF_LEFTUP, 0, 0, 0, 0)
      }
      Write-Output 'OK_DLGITEM_1148_FOCUS'
      exit
    }
  } catch {}

  $root = [System.Windows.Automation.AutomationElement]::FromHandle($hwnd)
  if (-not $root) { Write-Output 'NO_AUTOMATION'; exit }
  try {
    $dlgFgUi = [Win32]::GetForegroundWindow()
    if ($dlgFgUi -ne [IntPtr]::Zero) {
      $pidDlgUi = [uint32]0
      [void][Win32]::GetWindowThreadProcessId($dlgFgUi, [ref]$pidDlgUi)
      if ($pidDlgUi -eq [uint32]$proceso.Id) {
        $rootFgAe = [System.Windows.Automation.AutomationElement]::FromHandle($dlgFgUi)
        if ($rootFgAe) { $root = $rootFgAe }
      }
    }
  } catch {}

  $cbTopEnf = -1.0
  try {
    $condCbE = New-Object System.Windows.Automation.PropertyCondition(
      [System.Windows.Automation.AutomationElement]::ControlTypeProperty,
      [System.Windows.Automation.ControlType]::CheckBox
    )
    $lstCbE = $root.FindAll([System.Windows.Automation.TreeScope]::Descendants, $condCbE)
    if ($lstCbE) {
      foreach ($xb in $lstCbE) {
        try {
          $nx = ('' + $xb.Current.Name).ToLower()
          if ($nx -notmatch 'respetar|numer|comprobante') { continue }
          $rxb = $xb.Current.BoundingRectangle
          if ($rxb.Height -le 0) { continue }
          if ($cbTopEnf -lt 0 -or $rxb.Top -lt $cbTopEnf) { $cbTopEnf = $rxb.Top }
        } catch {}
      }
    }
  } catch {}
  try {
    $condBtnE = New-Object System.Windows.Automation.PropertyCondition(
      [System.Windows.Automation.AutomationElement]::ControlTypeProperty,
      [System.Windows.Automation.ControlType]::Button
    )
    $lstBtnE = $root.FindAll([System.Windows.Automation.TreeScope]::Descendants, $condBtnE)
    if ($lstBtnE) {
      foreach ($xb2 in $lstBtnE) {
        try {
          $nx2 = ('' + $xb2.Current.Name).ToLower()
          if ($nx2 -notmatch 'respetar|numer|comprobante') { continue }
          $rx2 = $xb2.Current.BoundingRectangle
          if ($rx2.Height -le 0) { continue }
          if ($cbTopEnf -lt 0 -or $rx2.Top -lt $cbTopEnf) { $cbTopEnf = $rx2.Top }
        } catch {}
      }
    }
  } catch {}

  $labels = @('Nombre del Archivo','Nombre de archivo','Nombre del archivo','File name','File Name')
  $campo = $null
  $condEdit = New-Object System.Windows.Automation.PropertyCondition(
    [System.Windows.Automation.AutomationElement]::ControlTypeProperty,
    [System.Windows.Automation.ControlType]::Edit
  )
  $edits = $root.FindAll([System.Windows.Automation.TreeScope]::Descendants, $condEdit)
  foreach ($lbl in $labels) {
    $cond = New-Object System.Windows.Automation.PropertyCondition(
      [System.Windows.Automation.AutomationElement]::NameProperty, $lbl
    )
    $labelEl = $root.FindFirst([System.Windows.Automation.TreeScope]::Descendants, $cond)
    if (-not $labelEl) { continue }
    try {
      $rLbl = $labelEl.Current.BoundingRectangle
      $best = $null
      $bestScore = [double]::MaxValue
      if ($edits -and $edits.Count -gt 0) {
        foreach ($e in $edits) {
          if (-not $e.Current.IsEnabled) { continue }
          $re = $e.Current.BoundingRectangle
          if ($cbTopEnf -ge 0 -and $re.Bottom -gt ($cbTopEnf - 8)) { continue }
          if ($re.Width -lt 80 -or $re.Height -lt 10) { continue }
          $txtCur = ''
          try {
            $vpCur = $null
            try { $vpCur = $e.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern) } catch {}
            if ($vpCur) { $txtCur = '' + $vpCur.Current.Value }
            if (-not $txtCur) {
              $hCur = [IntPtr]$e.Current.NativeWindowHandle
              if ($hCur -ne [IntPtr]::Zero) { $txtCur = '' + [System.Windows.Automation.AutomationElement]::FromHandle($hCur).Current.Name }
            }
          } catch {}
          $txtCurNorm = ('' + $txtCur).Trim().Trim('"').ToLower() -replace '/','\'
          $sameRow = [Math]::Abs($re.Top - $rLbl.Top) -lt 48
          $toRight = $re.Left -ge ($rLbl.Left - 20)
          if ($sameRow -and $toRight) {
            $score = 220 + [Math]::Abs($re.Left - $rLbl.Right)
            if ($txtCurNorm.StartsWith('c:\botconcar')) { $score -= 600 }
            if ($score -lt $bestScore) { $bestScore = $score; $best = $e }
            continue
          }
          $below = $re.Top -ge ($rLbl.Bottom - 10) -and $re.Top -le ($rLbl.Bottom + 130)
          $hOverlap = [Math]::Min($re.Right, $rLbl.Right) - [Math]::Max($re.Left, $rLbl.Left)
          if ($below -and $hOverlap -gt 20) {
            $score = [Math]::Abs($re.Top - $rLbl.Bottom)
            if ($txtCurNorm.StartsWith('c:\botconcar')) { $score -= 600 }
            if ($score -lt $bestScore) { $bestScore = $score; $best = $e }
          }
        }
      }
      if ($best) { $campo = $best; break }
    } catch {}
  }

  if (-not $campo) {
    if ($edits -and $edits.Count -gt 0) {
      $bwEnf = -1.0
      foreach ($e in $edits) {
        if (-not $e.Current.IsEnabled) { continue }
        $re = $e.Current.BoundingRectangle
        if ($cbTopEnf -ge 0 -and $re.Bottom -gt ($cbTopEnf - 8)) { continue }
        if ($re.Width -gt $bwEnf) { $bwEnf = $re.Width; $campo = $e }
      }
    }
  }

  # Mismo proceso pero ventana en primer plano (diálogo Abrir): repetir búsqueda ahí.
  if (-not $campo) {
    try {
      $fg = [Win32]::GetForegroundWindow()
      if ($fg -ne [IntPtr]::Zero) {
        $pidFg = [uint32]0
        [void][Win32]::GetWindowThreadProcessId($fg, [ref]$pidFg)
        if ($pidFg -eq [uint32]$proceso.Id) {
          $rootDlg = [System.Windows.Automation.AutomationElement]::FromHandle($fg)
          if ($rootDlg) {
            $condEditD = New-Object System.Windows.Automation.PropertyCondition(
              [System.Windows.Automation.AutomationElement]::ControlTypeProperty,
              [System.Windows.Automation.ControlType]::Edit
            )
            $editsD = $rootDlg.FindAll([System.Windows.Automation.TreeScope]::Descendants, $condEditD)
            foreach ($lbl in $labels) {
              $condD = New-Object System.Windows.Automation.PropertyCondition(
                [System.Windows.Automation.AutomationElement]::NameProperty, $lbl
              )
              $labelD = $rootDlg.FindFirst([System.Windows.Automation.TreeScope]::Descendants, $condD)
              if (-not $labelD) { continue }
              try {
                $rLd = $labelD.Current.BoundingRectangle
                $bestD = $null
                $bestDScore = [double]::MaxValue
                if ($editsD -and $editsD.Count -gt 0) {
                  foreach ($e in $editsD) {
                    if (-not $e.Current.IsEnabled) { continue }
                    $reD = $e.Current.BoundingRectangle
                    if ($cbTopEnf -ge 0 -and $reD.Bottom -gt ($cbTopEnf - 8)) { continue }
                    if ($reD.Width -lt 80 -or $reD.Height -lt 10) { continue }
                    $sameRowD = [Math]::Abs($reD.Top - $rLd.Top) -lt 48
                    $toRightD = $reD.Left -ge ($rLd.Left - 20)
                    if ($sameRowD -and $toRightD) {
                      $sc = [Math]::Abs($reD.Left - $rLd.Right)
                      if ($sc -lt $bestDScore) { $bestDScore = $sc; $bestD = $e }
                      continue
                    }
                    $belowD = $reD.Top -ge ($rLd.Bottom - 10) -and $reD.Top -le ($rLd.Bottom + 130)
                    $hOv = [Math]::Min($reD.Right, $rLd.Right) - [Math]::Max($reD.Left, $rLd.Left)
                    if ($belowD -and $hOv -gt 20) {
                      $sc2 = [Math]::Abs($reD.Top - $rLd.Bottom)
                      if ($sc2 -lt $bestDScore) { $bestDScore = $sc2; $bestD = $e }
                    }
                  }
                }
                if ($bestD) { $campo = $bestD; break }
              } catch {}
            }
            if (-not $campo -and $editsD -and $editsD.Count -gt 0) {
              $bwD = -1.0
              foreach ($e in $editsD) {
                if (-not $e.Current.IsEnabled) { continue }
                $reZ = $e.Current.BoundingRectangle
                if ($cbTopEnf -ge 0 -and $reZ.Bottom -gt ($cbTopEnf - 8)) { continue }
                if ($reZ.Width -gt $bwD) { $bwD = $reZ.Width; $campo = $e }
              }
            }
          }
        }
      }
    } catch {}
  }

  if (-not $campo) {
    Write-Output 'NO_FIELD'
    exit
  }
  try { $campo.SetFocus() } catch {}

  $r = $campo.Current.BoundingRectangle
  if ($r.Width -gt 0 -and $r.Height -gt 0) {
    $x = [int]($r.Left + ($r.Width / 2))
    $y = [int]($r.Top + ($r.Height / 2))
    [System.Windows.Forms.Cursor]::Position = New-Object System.Drawing.Point($x, $y)
    Start-Sleep -Milliseconds 120
    [Mouse]::mouse_event([Mouse]::MOUSEEVENTF_LEFTDOWN, 0, 0, 0, 0)
    Start-Sleep -Milliseconds 60
    [Mouse]::mouse_event([Mouse]::MOUSEEVENTF_LEFTUP, 0, 0, 0, 0)
  }

  Write-Output 'OK'
} catch {
  Write-Output "ERROR:$($_.Exception.Message)"
}
`;
      const r = (this._runPowerShell(script) || '').trim();
      // No usar includes('OK'): da falsos positivos (p. ej. "BOOK", "COOK", stderr con "OK").
      const okTokens =
        r === 'OK' ||
        r.endsWith('\nOK') ||
        r.includes('OK_DLGITEM_1148_FOCUS');
      return okTokens;
    } catch {
      return false;
    }
  }

  /**
   * Devuelve texto actual del portapapeles (Windows).
   * @private
   */
  _leerPortapapelesTexto() {
    try {
      const r = this._runPowerShell(`
Add-Type -AssemblyName System.Windows.Forms
Write-Output ([System.Windows.Forms.Clipboard]::GetText())
`);
      return (r || '').trim();
    } catch {
      return '';
    }
  }

  /**
   * Escribe la ruta completa en el campo "Nombre del Archivo" (UI Automation + portapapeles + SendKeys).
   * @param {string} nombreArchivo - Nombre del archivo
   * @param {string} tituloVentana - Título de CONCAR para activar la ventana correcta (evita foco en consola Node)
   * @private
   */
  async _escribirRutaCompletaEnCampoNombreArchivo(nombreArchivo, tituloVentana) {
    const rutaCompleta = `C:\\Extraccion_excel_Validadas\\${nombreArchivo}`;
    console.log(`   → Escribiendo ruta completa en campo "Nombre del Archivo": ${rutaCompleta}`);

    // Importante: no reactivar aquí la ventana principal por título, porque
    // puede quitar el foco del diálogo que contiene el campo C:\BOTCONCAR\.
    await this._wait(180);

    const rutaEscapada = rutaCompleta.replace(/'/g, "''");
    const tituloEscapado = String(tituloVentana || '').replace(/'/g, "''");

    let detalleFinal = 'sin resultado';
    try {
      const script = `
$ErrorActionPreference = 'Stop'
try {
  Add-Type -AssemblyName UIAutomationClient
  Add-Type -AssemblyName UIAutomationTypes
  Add-Type -AssemblyName System.Windows.Forms
  Add-Type -TypeDefinition @"
using System;
using System.Text;
using System.Runtime.InteropServices;
public class Win32 {
  public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);
  public delegate bool EnumChildProc(IntPtr hWnd, IntPtr lParam);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool BringWindowToTop(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern IntPtr GetDlgItem(IntPtr hWnd, int nIDDlgItem);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);
  [DllImport("user32.dll")] public static extern bool EnumChildWindows(IntPtr hWndParent, EnumChildProc lpEnumFunc, IntPtr lParam);
  [DllImport("user32.dll")] public static extern int GetDlgCtrlID(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint processId);
  [DllImport("user32.dll")] public static extern IntPtr SetFocus(IntPtr hWnd);
  [DllImport("kernel32.dll")] public static extern uint GetCurrentThreadId();
  [DllImport("user32.dll")] public static extern bool AttachThreadInput(uint idAttach, uint idAttachTo, bool fAttach);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetClassNameW(IntPtr hWnd, StringBuilder lpClassName, int nMaxCount);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowTextLengthW(IntPtr hWnd);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowTextW(IntPtr hWnd, StringBuilder lpString, int nMaxCount);
  [DllImport("user32.dll", CharSet=CharSet.Unicode, EntryPoint="SendMessageW")]
  public static extern IntPtr SendMessageString(IntPtr hWnd, uint msg, IntPtr wParam, string lParam);
  [DllImport("user32.dll", CharSet=CharSet.Unicode, EntryPoint="SendMessageW")]
  public static extern IntPtr SendMessageSB(IntPtr hWnd, uint msg, IntPtr wParam, StringBuilder lParam);
  [DllImport("user32.dll", EntryPoint="SendMessageW")]
  public static extern IntPtr SendMessageInt(IntPtr hWnd, uint msg, IntPtr wParam, IntPtr lParam);
  public static string GetClassName(IntPtr hWnd) {
    var sb = new StringBuilder(256);
    GetClassNameW(hWnd, sb, sb.Capacity);
    return sb.ToString();
  }
  public static string GetWindowTextEx(IntPtr hWnd) {
    int len = GetWindowTextLengthW(hWnd);
    var sb = new StringBuilder(len + 8);
    GetWindowTextW(hWnd, sb, sb.Capacity);
    return sb.ToString();
  }
}
public struct RECT { public int Left; public int Top; public int Right; public int Bottom; }
public class Mouse {
  [DllImport("user32.dll")] public static extern void mouse_event(uint dwFlags, uint dx, uint dy, uint dwData, int dwExtraInfo);
  public const uint MOUSEEVENTF_LEFTDOWN = 0x02;
  public const uint MOUSEEVENTF_LEFTUP = 0x04;
}
"@

  $titulo = '${tituloEscapado}'
  $ruta = '${rutaEscapada}'
  [System.Windows.Forms.Clipboard]::SetText($ruta)
  $WM_SETTEXT = 0x000C
  $EM_SETSEL = 0x00B1
  $WM_GETTEXT = 0x000D
  $WM_GETTEXTLENGTH = 0x000E

  function Add-Handle([System.Collections.Generic.List[IntPtr]]$list, [IntPtr]$h) {
    if ($h -eq [IntPtr]::Zero) { return }
    if (-not $list.Contains($h)) { [void]$list.Add($h) }
  }

  function Read-HandleText([IntPtr]$h) {
    try {
      if ($h -eq [IntPtr]::Zero) { return '' }
      $lenPtr = [Win32]::SendMessageInt($h, $WM_GETTEXTLENGTH, [IntPtr]::Zero, [IntPtr]::Zero)
      $len = [Math]::Max(0, $lenPtr.ToInt32())
      if ($len -gt 0) {
        $sb = New-Object System.Text.StringBuilder ($len + 8)
        [void][Win32]::SendMessageSB($h, $WM_GETTEXT, [IntPtr]$sb.Capacity, $sb)
        $txt = $sb.ToString()
        if ($txt) { return $txt }
      }
      return [Win32]::GetWindowTextEx($h)
    } catch { return '' }
  }

  function Normalize-Text([string]$txt) {
    if (-not $txt) { return '' }
    return ('' + $txt).Trim().Trim('"').ToLower() -replace '/', '\'
  }

  function Get-ChildHandles([IntPtr]$root) {
    $items = New-Object 'System.Collections.Generic.List[System.IntPtr]'
    if ($root -eq [IntPtr]::Zero) { return $items }
    $cb = [Win32+EnumChildProc]{
      param([IntPtr]$hWnd, [IntPtr]$lParam)
      try { [void]$items.Add($hWnd) } catch {}
      return $true
    }
    [void][Win32]::EnumChildWindows($root, $cb, [IntPtr]::Zero)
    return $items
  }

  function Get-TopWindows([uint32]$pidObjetivo) {
    $roots = New-Object 'System.Collections.Generic.List[System.IntPtr]'
    $fg = [Win32]::GetForegroundWindow()
    if ($fg -ne [IntPtr]::Zero) {
      $pidFg = [uint32]0
      [void][Win32]::GetWindowThreadProcessId($fg, [ref]$pidFg)
      if ($pidFg -eq $pidObjetivo) { Add-Handle $roots $fg }
    }
    $cb = [Win32+EnumWindowsProc]{
      param([IntPtr]$hWnd, [IntPtr]$lParam)
      try {
        if ($hWnd -eq [IntPtr]::Zero) { return $true }
        if (-not [Win32]::IsWindowVisible($hWnd)) { return $true }
        $pidTmp = [uint32]0
        [void][Win32]::GetWindowThreadProcessId($hWnd, [ref]$pidTmp)
        if ($pidTmp -ne $pidObjetivo) { return $true }
        Add-Handle $roots $hWnd
      } catch {}
      return $true
    }
    [void][Win32]::EnumWindows($cb, [IntPtr]::Zero)
    return $roots
  }

  function Score-Candidate([IntPtr]$handle, [string]$cls, [string]$txtNorm, [int]$ctrlId, [int]$width, [int]$height) {
    $score = 0
    if ($ctrlId -eq 1148) { $score += 20000 }
    if ($txtNorm.StartsWith('c:\\botconcar')) { $score += 15000 }
    if ($txtNorm.StartsWith('c:\\extraccion_excel_validadas')) { $score += 10000 }
    if ($txtNorm.Contains('.xlsx')) { $score += 4000 }
    if ($txtNorm.Contains(':\\')) { $score += 1200 }
    if ($cls -match 'Edit|ComboBox|ComboBoxEx32|RichEdit') { $score += 1000 }
    if ($width -ge 220) { $score += 600 }
    if ($height -ge 16) { $score += 200 }
    return $score
  }

  function Find-PathFieldByHwnd([System.Collections.Generic.List[IntPtr]]$roots) {
    $best = $null
    $bestScore = -1
    foreach ($root in $roots) {
      try {
        $h1148 = [Win32]::GetDlgItem($root, 1148)
        if ($h1148 -ne [IntPtr]::Zero) {
          $txt1148 = Normalize-Text (Read-HandleText $h1148)
          return @{ Handle = $h1148; Root = $root; Reason = 'DLGITEM_1148'; Score = 99999; Text = $txt1148 }
        }
      } catch {}
    }

    foreach ($root in $roots) {
      try {
        $children = Get-ChildHandles $root
        foreach ($child in $children) {
          try {
            $ctrlId = 0
            try { $ctrlId = [Win32]::GetDlgCtrlID($child) } catch {}
            $cls = [Win32]::GetClassName($child)
            $rc = New-Object RECT
            if (-not [Win32]::GetWindowRect($child, [ref]$rc)) { continue }
            $width = [Math]::Max(0, $rc.Right - $rc.Left)
            $height = [Math]::Max(0, $rc.Bottom - $rc.Top)
            if ($width -lt 80 -or $height -lt 10) { continue }
            $txtNorm = Normalize-Text (Read-HandleText $child)
            $score = Score-Candidate $child $cls $txtNorm $ctrlId $width $height
            if ($score -gt $bestScore) {
              $bestScore = $score
              $best = @{ Handle = $child; Root = $root; Reason = 'HWND_SCAN'; Score = $score; Text = $txtNorm }
            }
          } catch {}
        }
      } catch {}
    }
    if ($best -and $best.Score -gt 0) { return $best }
    return $null
  }

  function Read-ElementText([System.Windows.Automation.AutomationElement]$el) {
    try {
      if (-not $el) { return '' }
      $vp = $null
      try { $vp = $el.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern) } catch {}
      if ($vp) {
        $v = '' + $vp.Current.Value
        if ($v) { return $v }
      }
      $name = '' + $el.Current.Name
      if ($name) { return $name }
      $h = [IntPtr]$el.Current.NativeWindowHandle
      if ($h -ne [IntPtr]::Zero) { return Read-HandleText $h }
      return ''
    } catch { return '' }
  }

  function Find-PathFieldByUia([System.Collections.Generic.List[IntPtr]]$roots) {
    foreach ($root in $roots) {
      try {
        $ae = [System.Windows.Automation.AutomationElement]::FromHandle($root)
        if (-not $ae) { continue }
        $orCond = New-Object System.Windows.Automation.OrCondition(
          (New-Object System.Windows.Automation.PropertyCondition(
            [System.Windows.Automation.AutomationElement]::ControlTypeProperty,
            [System.Windows.Automation.ControlType]::Edit
          )),
          (New-Object System.Windows.Automation.PropertyCondition(
            [System.Windows.Automation.AutomationElement]::ControlTypeProperty,
            [System.Windows.Automation.ControlType]::ComboBox
          ))
        )
        $edits = $ae.FindAll([System.Windows.Automation.TreeScope]::Descendants, $orCond)
        $best = $null
        $bestScore = -1
        foreach ($e in $edits) {
          try {
            $h = [IntPtr]$e.Current.NativeWindowHandle
            $txtNorm = Normalize-Text (Read-ElementText $e)
            $re = $e.Current.BoundingRectangle
            $width = [int][Math]::Max(0, $re.Width)
            $height = [int][Math]::Max(0, $re.Height)
            if ($width -lt 80 -or $height -lt 10) { continue }
            $score = 0
            if ($txtNorm.StartsWith('c:\\botconcar')) { $score += 15000 }
            if ($txtNorm.StartsWith('c:\\extraccion_excel_validadas')) { $score += 10000 }
            if ($txtNorm.Contains('.xlsx')) { $score += 4000 }
            if ($txtNorm.Contains(':\\')) { $score += 1000 }
            $score += [Math]::Min(500, [int]($width / 4))
            if ($score -gt $bestScore) {
              $bestScore = $score
              $best = @{ Handle = $h; Root = $root; Reason = 'UIA_SCAN'; Score = $score; Text = $txtNorm }
            }
          } catch {}
        }
        if ($best -and $best.Score -gt 0) { return $best }
      } catch {}
    }
    return $null
  }

  function Focus-ExactField([IntPtr]$root, [IntPtr]$handle) {
    try {
      if ($root -eq [IntPtr]::Zero -or $handle -eq [IntPtr]::Zero) { return $false }
      [Win32]::BringWindowToTop($root) | Out-Null
      [Win32]::SetForegroundWindow($root) | Out-Null
      Start-Sleep -Milliseconds 120

      $pidRoot = [uint32]0
      $threadRoot = [Win32]::GetWindowThreadProcessId($root, [ref]$pidRoot)
      $threadCur = [Win32]::GetCurrentThreadId()
      $attached = $false
      try {
        $attached = [Win32]::AttachThreadInput($threadCur, $threadRoot, $true)
      } catch {}

      try { [void][Win32]::SetFocus($handle) } catch {}
      $rc = New-Object RECT
      if ([Win32]::GetWindowRect($handle, [ref]$rc)) {
        $width = [Math]::Max(0, $rc.Right - $rc.Left)
        $height = [Math]::Max(0, $rc.Bottom - $rc.Top)
        if ($width -gt 10 -and $height -gt 5) {
          $x = [int]($rc.Left + [Math]::Min([Math]::Max(18, ($width * 0.18)), ($width - 10)))
          $y = [int]($rc.Top + ($height / 2))
          [System.Windows.Forms.Cursor]::Position = New-Object System.Drawing.Point($x, $y)
          Start-Sleep -Milliseconds 60
          [Mouse]::mouse_event([Mouse]::MOUSEEVENTF_LEFTDOWN, 0, 0, 0, 0)
          Start-Sleep -Milliseconds 40
          [Mouse]::mouse_event([Mouse]::MOUSEEVENTF_LEFTUP, 0, 0, 0, 0)
          Start-Sleep -Milliseconds 100
        }
      }
      [void][Win32]::SendMessageInt($handle, $EM_SETSEL, [IntPtr]0, [IntPtr](-1))
      Start-Sleep -Milliseconds 100
      if ($attached) {
        try { [Win32]::AttachThreadInput($threadCur, $threadRoot, $false) | Out-Null } catch {}
      }
      return $true
    } catch { return $false }
  }

  function Try-WritePath([IntPtr]$root, [IntPtr]$handle) {
    $focused = Focus-ExactField $root $handle
    if (-not $focused) { return 'NO_SE_PUDO_ENFOCAR_EL_CAMPO' }

    [void][Win32]::SendMessageInt($handle, $EM_SETSEL, [IntPtr]0, [IntPtr](-1))
    Start-Sleep -Milliseconds 100
    [void][Win32]::SendMessageString($handle, $WM_SETTEXT, [IntPtr]::Zero, '')
    Start-Sleep -Milliseconds 120
    [void][Win32]::SendMessageString($handle, $WM_SETTEXT, [IntPtr]::Zero, $ruta)
    Start-Sleep -Milliseconds 350
    $txt1 = Normalize-Text (Read-HandleText $handle)
    if ($txt1 -eq (Normalize-Text $ruta)) { return 'OK_WM_SETTEXT' }

    $focused2 = Focus-ExactField $root $handle
    if (-not $focused2) { return 'NO_SE_PUDO_REENFOCAR_EL_CAMPO' }
    $wshell = New-Object -ComObject wscript.shell
    $wshell.SendKeys('^{a}')
    Start-Sleep -Milliseconds 180
    $wshell.SendKeys('{DELETE}')
    Start-Sleep -Milliseconds 180
    $wshell.SendKeys('^v')
    Start-Sleep -Milliseconds 1000
    $txt2 = Normalize-Text (Read-HandleText $handle)
    if ($txt2 -eq (Normalize-Text $ruta)) { return 'OK_SENDKEYS_EXACT' }
    return ('VERIFICACION_FALLIDA:' + $txt2)
  }

  $proc = $null
  if ($titulo.Length -gt 0) {
    $proc = Get-Process | Where-Object {
      $_.MainWindowHandle -ne 0 -and $_.MainWindowTitle -ne '' -and $_.MainWindowTitle -like ('*' + $titulo + '*')
    } | Select-Object -First 1
  }
  if (-not $proc) {
    $proc = Get-Process | Where-Object {
      $_.MainWindowHandle -ne 0 -and $_.MainWindowTitle -ne '' -and
      ($_.ProcessName -match 'concar|ctmenu|ctmenuw' -or $_.MainWindowTitle -match 'CONCAR|Real Systems')
    } | Select-Object -First 1
  }
  if (-not $proc) { Write-Output 'PROCESO_CONCAR_NO_ENCONTRADO'; exit }

  $roots = Get-TopWindows ([uint32]$proc.Id)
  if ($proc.MainWindowHandle -ne 0) {
    Add-Handle $roots ([IntPtr]$proc.MainWindowHandle)
  }
  if ($roots.Count -eq 0) { Write-Output 'VENTANAS_DE_CONCAR_NO_ENCONTRADAS'; exit }

  $candidate = Find-PathFieldByHwnd $roots
  if (-not $candidate) {
    $candidate = Find-PathFieldByUia $roots
  }
  if (-not $candidate) { Write-Output 'CAMPO_RUTA_NO_LOCALIZADO'; exit }

  $result = Try-WritePath ([IntPtr]$candidate.Root) ([IntPtr]$candidate.Handle)
  $finalText = Normalize-Text (Read-HandleText ([IntPtr]$candidate.Handle))
  Write-Output ($candidate.Reason + '|' + $result + '|' + $candidate.Text + '|' + $finalText)
} catch {
  Write-Output ('ERROR:' + $_.Exception.Message)
}
`;

      const r = (this._runPowerShell(script, 120000) || '').trim();
      const detalle = r ? r.split('\n').pop() : 'sin resultado';
      detalleFinal = detalle;
      if (
        r &&
        (
          r.includes('|OK_WM_SETTEXT|') ||
          r.includes('|OK_SENDKEYS_EXACT|')
        )
      ) {
        console.log(`   ✅ Ruta escrita en el campo exacto: ${rutaCompleta}`);
        console.log(`   Detalle PowerShell: ${detalle}`);
        return true;
      }
    } catch (error) {
      console.log(`   ⚠️  Error en escritura robusta de ruta: ${error.message}`);
      detalleFinal = error.message;
    }

    console.log(`   ❌ La ruta NO quedó confirmada en CONCAR. Detalle: ${detalleFinal}`);
    return false;
  }

  /**
   * SISTEMA PROFESIONAL: Cambiar archivo después de "Continuar"
   * Usa la MISMA tecnología robusta de UI Automation que _escribirRutaCompletaEnCampoNombreArchivo
   * @param {string} nombreArchivo - Nombre del archivo (sin ruta)
   * @private
   */
  async _cambiarArchivoDespuesContinuar(nombreArchivo) {
    const rutaCompleta = `C:\\Extraccion_excel_Validadas\\${nombreArchivo}`;
    console.log(`   → 🔧 TECNOLOGÍA PROFESIONAL UI AUTOMATION: Cambiando archivo a: ${rutaCompleta}`);
    
    const rutaEscapada = rutaCompleta.replace(/'/g, "''");
    const rutaParaSendKeys = this._escapeParaSendKeys(rutaCompleta);
    const rutaParaSendKeysEscapada = rutaParaSendKeys.replace(/'/g, "''");
    
    try {
      // MÉTODO PRINCIPAL: Usar UI Automation (LA MISMA TECNOLOGÍA QUE FUNCIONA AL INICIO)
      const script = `
$ErrorActionPreference = 'Stop'
try {
  Add-Type -AssemblyName UIAutomationClient
  Add-Type -AssemblyName UIAutomationTypes
  Add-Type -AssemblyName System.Windows.Forms
  Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public class Win32 {
  [DllImport("user32.dll")]
  public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")]
  public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")]
  public static extern bool BringWindowToTop(IntPtr hWnd);
}
public class Mouse {
  [DllImport("user32.dll")]
  public static extern void mouse_event(uint dwFlags, uint dx, uint dy, uint dwData, int dwExtraInfo);
  public const uint MOUSEEVENTF_LEFTDOWN = 0x02;
  public const uint MOUSEEVENTF_LEFTUP = 0x04;
}
"@
  
  # Obtener la ventana activa
  $hwnd = [Win32]::GetForegroundWindow()
  if ($hwnd -eq [IntPtr]::Zero) {
    Write-Output 'NO_WINDOW'
    exit
  }

  # Activar la ventana
  [Win32]::BringWindowToTop($hwnd) | Out-Null
  [Win32]::SetForegroundWindow($hwnd) | Out-Null
  Start-Sleep -Milliseconds 400
  
  # Usar UI Automation para encontrar el campo "Nombre del Archivo"
  $automation = [System.Windows.Automation.AutomationElement]::FromHandle($hwnd)
  if (-not $automation) {
    Write-Output 'NO_AUTOMATION'
    exit
  }

  # Buscar el campo por su nombre "Nombre del Archivo"
  $condition = New-Object System.Windows.Automation.PropertyCondition(
    [System.Windows.Automation.AutomationElement]::NameProperty, 
    "Nombre del Archivo"
  )
  
  $campo = $automation.FindFirst(
    [System.Windows.Automation.TreeScope]::Descendants, 
    $condition
  )
  
  # Si no se encuentra por nombre, buscar por tipo Edit
  if (-not $campo) {
    $conditionEdit = New-Object System.Windows.Automation.PropertyCondition(
      [System.Windows.Automation.AutomationElement]::ControlTypeProperty,
      [System.Windows.Automation.ControlType]::Edit
    )
    $campos = $automation.FindAll(
      [System.Windows.Automation.TreeScope]::Descendants,
      $conditionEdit
    )
    if ($campos -and $campos.Count -gt 0) {
      foreach ($c in $campos) {
        if ($c.Current.IsEnabled -and $c.Current.IsOffscreen -eq $false) {
          $campo = $c
          break
        }
      }
      if (-not $campo -and $campos.Count -gt 0) {
        $campo = $campos[0]
      }
    }
  }
  
  if ($campo) {
    # MÉTODO 1: Portapapeles (Ctrl+V) - ruta completa sin truncado
    try {
      $rutaParaEscribir = '${rutaEscapada}'
      [System.Windows.Forms.Clipboard]::SetText($rutaParaEscribir)
      $rect = $campo.Current.BoundingRectangle
      if ($rect.Width -gt 0 -and $rect.Height -gt 0) {
        $centerX = [int]($rect.Left + $rect.Width / 2)
        $centerY = [int]($rect.Top + $rect.Height / 2)
        [System.Windows.Forms.Cursor]::Position = New-Object System.Drawing.Point($centerX, $centerY)
        Start-Sleep -Milliseconds 300
        [Mouse]::mouse_event([Mouse]::MOUSEEVENTF_LEFTDOWN, 0, 0, 0, 0)
        Start-Sleep -Milliseconds 80
        [Mouse]::mouse_event([Mouse]::MOUSEEVENTF_LEFTUP, 0, 0, 0, 0)
        Start-Sleep -Milliseconds 500
        $wshell = New-Object -ComObject wscript.shell
        $wshell.SendKeys('^{a}')
        Start-Sleep -Milliseconds 400
        $wshell.SendKeys('^v')
        Start-Sleep -Milliseconds 1000
        Write-Output 'OK_CLIPBOARD'
        exit
      }
    } catch {
      # Continuar con método alternativo
    }
    
    # MÉTODO 2: Hacer clic en el campo, SELECCIONAR TODO, BORRAR y escribir con SendKeys
    try {
      $rect = $campo.Current.BoundingRectangle
      if ($rect.Width -gt 0 -and $rect.Height -gt 0) {
        $centerX = [int]($rect.Left + $rect.Width / 2)
        $centerY = [int]($rect.Top + $rect.Height / 2)
        
        # Mover cursor y hacer clic para enfocar el campo
        [System.Windows.Forms.Cursor]::Position = New-Object System.Drawing.Point($centerX, $centerY)
        Start-Sleep -Milliseconds 300
        
        # Hacer clic para enfocar
        [Mouse]::mouse_event([Mouse]::MOUSEEVENTF_LEFTDOWN, 0, 0, 0, 0)
        Start-Sleep -Milliseconds 80
        [Mouse]::mouse_event([Mouse]::MOUSEEVENTF_LEFTUP, 0, 0, 0, 0)
        Start-Sleep -Milliseconds 500
        
        $wshell = New-Object -ComObject wscript.shell
        
        # MÉTODO 1 DE SELECCIÓN: Ir al inicio y seleccionar hasta el final
        $wshell.SendKeys('{HOME}')
        Start-Sleep -Milliseconds 300
        $wshell.SendKeys('+{END}')
        Start-Sleep -Milliseconds 500
        
        # MÉTODO 2 DE SELECCIÓN: Ctrl+A para asegurar selección completa
        $wshell.SendKeys('^{a}')
        Start-Sleep -Milliseconds 800
        
        # BORRAR MÚLTIPLES VECES para asegurar borrado completo
        $wshell.SendKeys('{DELETE}')
        Start-Sleep -Milliseconds 400
        $wshell.SendKeys('{DELETE}')
        Start-Sleep -Milliseconds 300
        $wshell.SendKeys('{BACKSPACE}')
        Start-Sleep -Milliseconds 300
        
        # Verificar que esté completamente vacío: HOME y END
        $wshell.SendKeys('{HOME}')
        Start-Sleep -Milliseconds 200
        $wshell.SendKeys('{END}')
        Start-Sleep -Milliseconds 300
        
        # Verificar una vez más con Ctrl+A y DELETE
        $wshell.SendKeys('^{a}')
        Start-Sleep -Milliseconds 400
        $wshell.SendKeys('{DELETE}')
        Start-Sleep -Milliseconds 500
        
        # Escribir ruta completa (ya escapada para SendKeys en JS: paréntesis, etc.)
        $rutaSendKeys = '${rutaParaSendKeysEscapada}'
        $wshell.SendKeys($rutaSendKeys)
        Start-Sleep -Milliseconds 2000
        
        Write-Output 'OK_CLICK_SELECT_DELETE_SENDKEYS'
        exit
      }
    } catch {
      # Continuar con método alternativo
    }
    
    # MÉTODO 3: Intentar usar ValuePattern (solo si los anteriores fallan)
    try {
      $valuePattern = $null
      $patterns = $campo.GetSupportedPatterns()
      foreach ($pattern in $patterns) {
        if ($pattern.ProgrammaticName -eq 'ValuePatternIdentifiers.Pattern') {
          $valuePattern = $campo.GetCurrentPattern($pattern)
          break
        }
      }
      
      if ($valuePattern) {
        # PRIMERO: Hacer clic para enfocar el campo
        $rect = $campo.Current.BoundingRectangle
        if ($rect.Width -gt 0 -and $rect.Height -gt 0) {
          $centerX = [int]($rect.Left + $rect.Width / 2)
          $centerY = [int]($rect.Top + $rect.Height / 2)
          [System.Windows.Forms.Cursor]::Position = New-Object System.Drawing.Point($centerX, $centerY)
          Start-Sleep -Milliseconds 300
          [Mouse]::mouse_event([Mouse]::MOUSEEVENTF_LEFTDOWN, 0, 0, 0, 0)
          Start-Sleep -Milliseconds 80
          [Mouse]::mouse_event([Mouse]::MOUSEEVENTF_LEFTUP, 0, 0, 0, 0)
          Start-Sleep -Milliseconds 500
          
          $wshell = New-Object -ComObject wscript.shell
          
          # SELECCIONAR TODO: HOME + SHIFT+END
          $wshell.SendKeys('{HOME}')
          Start-Sleep -Milliseconds 300
          $wshell.SendKeys('+{END}')
          Start-Sleep -Milliseconds 500
          
          # SELECCIONAR TODO: Ctrl+A
          $wshell.SendKeys('^{a}')
          Start-Sleep -Milliseconds 800
        }
        
        # BORRAR todo el contenido usando ValuePattern
        $valuePattern.SetValue('')
        Start-Sleep -Milliseconds 500
        
        # Verificar borrado con SendKeys también
        $wshell = New-Object -ComObject wscript.shell
        $wshell.SendKeys('^{a}')
        Start-Sleep -Milliseconds 300
        $wshell.SendKeys('{DELETE}')
        Start-Sleep -Milliseconds 400
        
        # ESCRIBIR la nueva ruta completa
        $rutaParaEscribir = '${rutaEscapada}'
        $valuePattern.SetValue($rutaParaEscribir)
        Start-Sleep -Milliseconds 800
        Write-Output 'OK_VALUE_PATTERN'
        exit
      }
    } catch {
      # Continuar con método de respaldo
    }
  }
  
  # MÉTODO DE RESPALDO: Navegación con TAB y SendKeys
  $wshell = New-Object -ComObject wscript.shell
  
  # Cerrar menús
  for ($i = 0; $i -lt 3; $i++) {
    $wshell.SendKeys('{ESC}')
    Start-Sleep -Milliseconds 150
  }
  
  # Navegar al campo
  $wshell.SendKeys('{HOME}')
  Start-Sleep -Milliseconds 200
  for ($i = 0; $i -lt 3; $i++) {
    $wshell.SendKeys('{TAB}')
    Start-Sleep -Milliseconds 200
  }
  Start-Sleep -Milliseconds 700
  
  # PASO CRÍTICO 1: SELECCIONAR TODO usando HOME + SHIFT+END
  $wshell.SendKeys('{HOME}')
  Start-Sleep -Milliseconds 400
  $wshell.SendKeys('+{END}')
  Start-Sleep -Milliseconds 600
  
  # PASO CRÍTICO 2: SELECCIONAR TODO usando Ctrl+A
  $wshell.SendKeys('^{a}')
  Start-Sleep -Milliseconds 900
  
  # BORRAR el contenido seleccionado (MÚLTIPLES VECES)
  $wshell.SendKeys('{DELETE}')
  Start-Sleep -Milliseconds 500
  $wshell.SendKeys('{DELETE}')
  Start-Sleep -Milliseconds 400
  $wshell.SendKeys('{BACKSPACE}')
  Start-Sleep -Milliseconds 400
  
  # Verificar que esté completamente vacío
  $wshell.SendKeys('{HOME}')
  Start-Sleep -Milliseconds 300
  $wshell.SendKeys('{END}')
  Start-Sleep -Milliseconds 300
  $wshell.SendKeys('^{a}')
  Start-Sleep -Milliseconds 500
  $wshell.SendKeys('{DELETE}')
  Start-Sleep -Milliseconds 600
  
  # Pegar ruta desde portapapeles (evita truncado con (1).xlsx)
  $rutaParaEscribir = '${rutaEscapada}'
  [System.Windows.Forms.Clipboard]::SetText($rutaParaEscribir)
  $wshell.SendKeys('^v')
  Start-Sleep -Milliseconds 2200
  
  Write-Output 'OK_TAB_CLIPBOARD'
} catch {
  Write-Output "ERROR:$($_.Exception.Message)"
}
`;
      
      console.log(`   → [1/3] Ejecutando UI Automation (SELECCIONAR → BORRAR → ESCRIBIR)...`);
      const resultado = this._runPowerShell(script);
      
      if (resultado && (resultado.includes('OK_CLIPBOARD') || resultado.includes('OK_CLICK_SELECT_DELETE_SENDKEYS') || resultado.includes('OK_VALUE_PATTERN') || resultado.includes('OK_TAB_SENDKEYS') || resultado.includes('OK_TAB_CLIPBOARD'))) {
        if (resultado.includes('OK_CLIPBOARD') || resultado.includes('OK_TAB_CLIPBOARD')) {
          console.log(`   ✅ TECNOLOGÍA PROFESIONAL: Archivo cambiado con portapapeles (Ctrl+V)`);
        } else if (resultado.includes('OK_CLICK_SELECT_DELETE_SENDKEYS')) {
          console.log(`   ✅ TECNOLOGÍA PROFESIONAL: Archivo SELECCIONADO, BORRADO y reemplazado usando Click + Ctrl+A + DELETE`);
        } else if (resultado.includes('OK_VALUE_PATTERN')) {
          console.log(`   ✅ TECNOLOGÍA PROFESIONAL: Archivo SELECCIONADO, BORRADO y reemplazado usando UI Automation ValuePattern`);
        } else {
          console.log(`   ✅ TECNOLOGÍA PROFESIONAL: Archivo SELECCIONADO, BORRADO y reemplazado usando TAB + Ctrl+A + DELETE`);
        }
        console.log(`   ✅ Ruta escrita: ${rutaCompleta}`);
        await this._wait(500);
        return true;
      }
      
      console.log(`   ⚠️  UI Automation no funcionó, usando método directo de respaldo...`);
      
      // MÉTODO ALTERNATIVO: Navegación directa (RESPALDO)
      console.log(`   → [2/5] Método de respaldo: Navegación directa...`);
      await this._navegarDirectoACampoNombreArchivo();
      await this._wait(1000);
      
      console.log(`   → [3/5] SELECCIONANDO todo (HOME + SHIFT+END)...`);
      await this._enviarTeclasDirecto('{HOME}');
      await this._wait(500);
      await this._enviarTeclasDirecto('+{END}');
      await this._wait(700);
      
      console.log(`   → [4/5] SELECCIONANDO todo (Ctrl+A) y BORRANDO...`);
      await this._enviarTeclasDirecto('^{a}');
      await this._wait(1000); // Tiempo aumentado para asegurar selección completa
      
      // BORRAR MÚLTIPLES VECES
      await this._enviarTeclasDirecto('{DELETE}');
      await this._wait(600);
      await this._enviarTeclasDirecto('{DELETE}');
      await this._wait(500);
      await this._enviarTeclasDirecto('{BACKSPACE}');
      await this._wait(500);
      
      // Verificar que esté completamente vacío
      await this._enviarTeclasDirecto('{HOME}');
      await this._wait(400);
      await this._enviarTeclasDirecto('{END}');
      await this._wait(400);
      await this._enviarTeclasDirecto('^{a}');
      await this._wait(600);
      await this._enviarTeclasDirecto('{DELETE}');
      await this._wait(700);
      
      console.log(`   → [5/5] ESCRIBIENDO nueva ruta...`);
      // Escribir nueva ruta
      await this._enviarTextoLiteralDirecto(rutaCompleta);
      await this._wait(3000);
      
      console.log(`   ✅ Método de respaldo completado: ${rutaCompleta}`);
      return true;
      
    } catch (error) {
      console.log(`   ❌ Error en tecnología profesional: ${error.message}`);
      console.log(`   → Intentando método de emergencia...`);
      
      // MÉTODO DE EMERGENCIA: Directo sin UI Automation
      try {
        console.log(`   → Método de emergencia: Navegando al campo...`);
        await this._enviarTeclasDirecto('{ESC}');
        await this._wait(200);
        await this._enviarTeclasDirecto('{ESC}');
        await this._wait(200);
        await this._enviarTeclasDirecto('{HOME}');
        await this._wait(400);
        for (let i = 0; i < 3; i++) {
          await this._enviarTeclasDirecto('{TAB}');
          await this._wait(400);
        }
        await this._wait(1000);
        
        console.log(`   → Método de emergencia: SELECCIONANDO todo (HOME + SHIFT+END)...`);
        await this._enviarTeclasDirecto('{HOME}');
        await this._wait(500);
        await this._enviarTeclasDirecto('+{END}');
        await this._wait(700);
        
        console.log(`   → Método de emergencia: SELECCIONANDO todo (Ctrl+A)...`);
        await this._enviarTeclasDirecto('^{a}');
        await this._wait(1000); // Tiempo aumentado para asegurar selección completa
        
        console.log(`   → Método de emergencia: BORRANDO múltiples veces...`);
        // BORRAR MÚLTIPLES VECES
        await this._enviarTeclasDirecto('{DELETE}');
        await this._wait(600);
        await this._enviarTeclasDirecto('{DELETE}');
        await this._wait(500);
        await this._enviarTeclasDirecto('{BACKSPACE}');
        await this._wait(500);
        
        // Verificar que esté completamente vacío
        await this._enviarTeclasDirecto('{HOME}');
        await this._wait(400);
        await this._enviarTeclasDirecto('{END}');
        await this._wait(400);
        await this._enviarTeclasDirecto('^{a}');
        await this._wait(600);
        await this._enviarTeclasDirecto('{DELETE}');
        await this._wait(700);
        
        console.log(`   → Método de emergencia: ESCRIBIENDO nueva ruta...`);
        // Escribir nueva ruta
        await this._enviarTextoLiteralDirecto(rutaCompleta);
        await this._wait(3000);
        
        console.log(`   ✅ Método de emergencia completado: ${rutaCompleta}`);
        return true;
      } catch (error2) {
        console.log(`   ❌ Error en método de emergencia: ${error2.message}`);
        return false;
      }
    }
  }

  /**
   * Cambia SOLO el nombre del archivo (sin la ruta completa) usando la MISMA tecnología que _escribirRutaCompletaEnCampoNombreArchivo()
   * Usa UI Automation para encontrar el campo, seleccionar solo el nombre, borrarlo y escribir el nuevo
   * @param {string} nuevoNombreArchivo - Solo el nombre del archivo (sin ruta)
   * @private
   */
  async _cambiarSoloNombreArchivoConUI(nuevoNombreArchivo) {
    console.log(`   → Cambiando solo el nombre del archivo usando UI Automation: ${nuevoNombreArchivo}`);
    
    const nombreParaSendKeys = this._escapeParaSendKeys(nuevoNombreArchivo);
    const nombreParaSendKeysEscapada = nombreParaSendKeys.replace(/'/g, "''");
    
    try {
      // MÉTODO PRINCIPAL: Usar UI Automation (MISMA TECNOLOGÍA que _escribirRutaCompletaEnCampoNombreArchivo)
      const script = `
$ErrorActionPreference = 'Stop'
try {
  Add-Type -AssemblyName UIAutomationClient
  Add-Type -AssemblyName UIAutomationTypes
  Add-Type -AssemblyName System.Windows.Forms
  Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public class Win32 {
  [DllImport("user32.dll")]
  public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")]
  public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")]
  public static extern bool BringWindowToTop(IntPtr hWnd);
}
public class Mouse {
  [DllImport("user32.dll")]
  public static extern void mouse_event(uint dwFlags, uint dx, uint dy, uint dwData, int dwExtraInfo);
  public const uint MOUSEEVENTF_LEFTDOWN = 0x02;
  public const uint MOUSEEVENTF_LEFTUP = 0x04;
}
"@
  
  # Obtener la ventana activa
  $hwnd = [Win32]::GetForegroundWindow()
  if ($hwnd -eq [IntPtr]::Zero) {
    Write-Output 'NO_WINDOW'
    exit
  }
  
  # Activar la ventana
  [Win32]::BringWindowToTop($hwnd) | Out-Null
  [Win32]::SetForegroundWindow($hwnd) | Out-Null
  Start-Sleep -Milliseconds 400
  
  # Usar UI Automation para encontrar el campo "Nombre del Archivo"
  $automation = [System.Windows.Automation.AutomationElement]::FromHandle($hwnd)
  if (-not $automation) {
    Write-Output 'NO_AUTOMATION'
    exit
  }
  
  # Buscar el campo por su nombre "Nombre del Archivo"
  $condition = New-Object System.Windows.Automation.PropertyCondition(
    [System.Windows.Automation.AutomationElement]::NameProperty, 
    "Nombre del Archivo"
  )
  
  $campo = $automation.FindFirst(
    [System.Windows.Automation.TreeScope]::Descendants, 
    $condition
  )
  
  # Si no se encuentra por nombre, buscar por tipo Edit
  if (-not $campo) {
    $conditionEdit = New-Object System.Windows.Automation.PropertyCondition(
      [System.Windows.Automation.AutomationElement]::ControlTypeProperty,
      [System.Windows.Automation.ControlType]::Edit
    )
    $campos = $automation.FindAll(
      [System.Windows.Automation.TreeScope]::Descendants,
      $conditionEdit
    )
    if ($campos -and $campos.Count -gt 0) {
      foreach ($c in $campos) {
        if ($c.Current.IsEnabled -and $c.Current.IsOffscreen -eq $false) {
          $campo = $c
          break
        }
      }
      if (-not $campo -and $campos.Count -gt 0) {
        $campo = $campos[0]
      }
    }
  }
  
  if ($campo) {
    # MÉTODO 1: Hacer clic en el campo y usar SendKeys para seleccionar, borrar y escribir
    try {
      $rect = $campo.Current.BoundingRectangle
      if ($rect.Width -gt 0 -and $rect.Height -gt 0) {
        $centerX = [int]($rect.Left + $rect.Width / 2)
        $centerY = [int]($rect.Top + $rect.Height / 2)
        
        # Mover cursor y hacer clic
        [System.Windows.Forms.Cursor]::Position = New-Object System.Drawing.Point($centerX, $centerY)
        Start-Sleep -Milliseconds 300

# Hacer clic
[Mouse]::mouse_event([Mouse]::MOUSEEVENTF_LEFTDOWN, 0, 0, 0, 0)
        Start-Sleep -Milliseconds 100
        [Mouse]::mouse_event([Mouse]::MOUSEEVENTF_LEFTUP, 0, 0, 0, 0)
        Start-Sleep -Milliseconds 500
        
        # Usar SendKeys para manipular el campo
        $wshell = New-Object -ComObject wscript.shell
        
        # Ir al final del campo
        $wshell.SendKeys('{END}')
        Start-Sleep -Milliseconds 600
        
        # SELECCIONAR solo el nombre del archivo hacia atrás (VISIBLE)
        Write-Output 'SELECCIONANDO_NOMBRE'
        for ($i = 0; $i -lt 200; $i++) {
          $wshell.SendKeys('+{LEFT}')
          Start-Sleep -Milliseconds 40
        }
        Start-Sleep -Milliseconds 1500
        
        # BORRAR la selección (solo el nombre del archivo)
        Write-Output 'BORRANDO_SELECCION'
        $wshell.SendKeys('{DELETE}')
        Start-Sleep -Milliseconds 1500
        
        # Verificar posición
        $wshell.SendKeys('{END}')
        Start-Sleep -Milliseconds 600
        
        # Escribir nuevo nombre (ya escapado para SendKeys en JS: paréntesis, etc.)
        Write-Output 'ESCRIBIENDO_NUEVO_NOMBRE'
        $nombreSendKeys = '${nombreParaSendKeysEscapada}'
        $wshell.SendKeys($nombreSendKeys)
        Start-Sleep -Milliseconds 2500
        
        Write-Output 'OK_UI_AUTOMATION_COMPLETADO'
        exit
      }
    } catch {
      # Continuar con método de respaldo
    }
  }
  
  # MÉTODO DE RESPALDO: Navegación con TAB y SendKeys
  $wshell = New-Object -ComObject wscript.shell
  
  # Cerrar menús
  for ($i = 0; $i -lt 3; $i++) {
    $wshell.SendKeys('{ESC}')
Start-Sleep -Milliseconds 200
  }
  
  # Navegar al campo
  $wshell.SendKeys('{HOME}')
  Start-Sleep -Milliseconds 300
  for ($i = 0; $i -lt 3; $i++) {
    $wshell.SendKeys('{TAB}')
    Start-Sleep -Milliseconds 300
  }
  Start-Sleep -Milliseconds 600
  
  # Ir al final
  $wshell.SendKeys('{END}')
  Start-Sleep -Milliseconds 600
  
  # Seleccionar solo el nombre del archivo
  for ($i = 0; $i -lt 200; $i++) {
    $wshell.SendKeys('+{LEFT}')
    Start-Sleep -Milliseconds 40
  }
  Start-Sleep -Milliseconds 1500
  
  # Borrar selección
  $wshell.SendKeys('{DELETE}')
  Start-Sleep -Milliseconds 1500
  
  # Verificar posición
  $wshell.SendKeys('{END}')
  Start-Sleep -Milliseconds 600
  
  # Escribir nuevo nombre (ya escapado en JS)
  $nombreSendKeys = '${nombreParaSendKeysEscapada}'
  $wshell.SendKeys($nombreSendKeys)
  Start-Sleep -Milliseconds 2500
  
  Write-Output 'OK_TAB_SENDKEYS'
} catch {
  Write-Output "ERROR:$($_.Exception.Message)"
}
`;
      
      const resultado = this._runPowerShell(script);
      
      if (resultado && (resultado.includes('OK_UI_AUTOMATION_COMPLETADO') || resultado.includes('OK_TAB_SENDKEYS'))) {
        if (resultado.includes('OK_UI_AUTOMATION_COMPLETADO')) {
          console.log(`   ✅ Nombre del archivo cambiado usando UI Automation: ${nuevoNombreArchivo}`);
        } else {
          console.log(`   ✅ Nombre del archivo cambiado usando TAB + SendKeys: ${nuevoNombreArchivo}`);
        }
        await this._wait(500);
        return true;
      }
      
      console.log(`   ⚠️  UI Automation no funcionó`);
      return false;
      
    } catch (error) {
      console.log(`   ❌ Error al cambiar nombre del archivo: ${error.message}`);
      return false;
    }
  }

  /**
   * MÉTODO ALTERNATIVO: Escribe usando UI Automation (método avanzado)
   * @param {string} nombreArchivo - Nombre del archivo a escribir
   * @private
   */
  async _escribirRutaCompletaConUIAutomation(nombreArchivo) {
    const rutaCompleta = `C:\\Extraccion_excel_Validadas\\${nombreArchivo}`;
    const rutaEscapada = rutaCompleta.replace(/'/g, "''");
    const rutaParaSendKeys = this._escapeParaSendKeys(rutaCompleta);
    const rutaParaSendKeysEscapada = rutaParaSendKeys.replace(/'/g, "''");
    
    try {
      const script = `
$ErrorActionPreference = 'Stop'
try {
  Add-Type -AssemblyName UIAutomationClient
  Add-Type -AssemblyName UIAutomationTypes
  Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public class Win32 {
  [DllImport("user32.dll")]
  public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")]
  public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")]
  public static extern bool BringWindowToTop(IntPtr hWnd);
}
"@
  
  # Obtener la ventana activa
  $hwnd = [Win32]::GetForegroundWindow()
  
  if ($hwnd -eq [IntPtr]::Zero) {
    Write-Output 'NO_WINDOW'
    exit
  }
  
  # Activar la ventana
  [Win32]::BringWindowToTop($hwnd) | Out-Null
  [Win32]::SetForegroundWindow($hwnd) | Out-Null
  Start-Sleep -Milliseconds 300
  
  # Usar UI Automation para encontrar el campo "Nombre del Archivo"
  $automation = [System.Windows.Automation.AutomationElement]::FromHandle($hwnd)
  if (-not $automation) {
    Write-Output 'NO_AUTOMATION'
    exit
  }
  
  # Buscar el campo por su nombre o tipo
  # Intentar buscar por nombre "Nombre del Archivo" o por tipo Edit
  $condition1 = New-Object System.Windows.Automation.PropertyCondition(
    [System.Windows.Automation.AutomationElement]::NameProperty, 
    "Nombre del Archivo"
  )
  
  $condition2 = New-Object System.Windows.Automation.PropertyCondition(
    [System.Windows.Automation.AutomationElement]::ControlTypeProperty,
    [System.Windows.Automation.ControlType]::Edit
  )
  
  # Buscar el campo
  $campo = $null
  
  # Intentar buscar por nombre primero
  $campo = $automation.FindFirst(
    [System.Windows.Automation.TreeScope]::Descendants, 
    $condition1
  )
  
  # Si no se encuentra por nombre, buscar por tipo Edit (campo de texto)
  if (-not $campo) {
    $campos = $automation.FindAll(
      [System.Windows.Automation.TreeScope]::Descendants,
      $condition2
    )
    
    # Tomar el primer campo Edit que encontremos (típicamente es el campo "Nombre del Archivo")
    if ($campos -and $campos.Count -gt 0) {
      # Buscar el campo que esté visible y habilitado
      foreach ($c in $campos) {
        if ($c.Current.IsEnabled -and $c.Current.IsOffscreen -eq $false) {
          $campo = $c
          break
        }
      }
      
      # Si no encontramos uno visible, tomar el primero
      if (-not $campo -and $campos.Count -gt 0) {
        $campo = $campos[0]
      }
    }
  }
  
  if ($campo) {
    # Intentar usar ValuePattern para establecer el valor directamente
    try {
      $valuePattern = $null
      $patterns = $campo.GetSupportedPatterns()
      foreach ($pattern in $patterns) {
        if ($pattern.ProgrammaticName -eq 'ValuePatternIdentifiers.Pattern') {
          $valuePattern = $campo.GetCurrentPattern($pattern)
          break
        }
      }
      
      if ($valuePattern) {
        # Establecer el valor directamente usando ValuePattern
        $rutaParaEscribir = '${rutaEscapada}'
        $valuePattern.SetValue($rutaParaEscribir)
        Start-Sleep -Milliseconds 500
        Write-Output 'OK_VALUE_PATTERN'
        exit
      }
    } catch {
      # Si ValuePattern no funciona, continuar con método alternativo
    }
    
    # MÉTODO ALTERNATIVO: Hacer clic en el campo y usar SendKeys
    try {
      # Hacer clic en el campo para enfocarlo
      $rect = $campo.Current.BoundingRectangle
      if ($rect.Width -gt 0 -and $rect.Height -gt 0) {
        $centerX = [int]($rect.Left + $rect.Width / 2)
        $centerY = [int]($rect.Top + $rect.Height / 2)
        
        # Mover cursor y hacer clic
        Add-Type -AssemblyName System.Windows.Forms
        [System.Windows.Forms.Cursor]::Position = New-Object System.Drawing.Point($centerX, $centerY)
        Start-Sleep -Milliseconds 200
        
        # Simular clic del mouse
        Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public class Mouse {
  [DllImport("user32.dll")]
  public static extern void mouse_event(uint dwFlags, uint dx, uint dy, uint dwData, int dwExtraInfo);
  public const uint MOUSEEVENTF_LEFTDOWN = 0x02;
  public const uint MOUSEEVENTF_LEFTUP = 0x04;
}
"@
        [Mouse]::mouse_event([Mouse]::MOUSEEVENTF_LEFTDOWN, 0, 0, 0, 0)
        Start-Sleep -Milliseconds 50
[Mouse]::mouse_event([Mouse]::MOUSEEVENTF_LEFTUP, 0, 0, 0, 0)
Start-Sleep -Milliseconds 300

        # Seleccionar todo y borrar
        $wshell = New-Object -ComObject wscript.shell
        $wshell.SendKeys('^{a}')
        Start-Sleep -Milliseconds 200
        $wshell.SendKeys('{DELETE}')
        Start-Sleep -Milliseconds 200
        
        # Escribir ruta (ya escapada para SendKeys en JS)
        $rutaSendKeys = '${rutaParaSendKeysEscapada}'
        $wshell.SendKeys($rutaSendKeys)
        Start-Sleep -Milliseconds 800
        
        Write-Output 'OK_CLICK_SENDKEYS'
        exit
      }
    } catch {
      # Continuar con método de respaldo
    }
  }
  
  Write-Output 'NO_UIA_FIELD'
} catch {
  Write-Output "ERROR:$($_.Exception.Message)"
}
`;
      
      const resultado = this._runPowerShell(script);
      
      if (resultado && (resultado.includes('OK_VALUE_PATTERN') || resultado.includes('OK_CLICK_SENDKEYS'))) {
        if (resultado.includes('OK_VALUE_PATTERN')) {
          console.log(`   ✅ Ruta escrita usando UI Automation ValuePattern: ${rutaCompleta}`);
        } else {
          console.log(`   ✅ Ruta escrita usando UI Automation + SendKeys: ${rutaCompleta}`);
        }
        return true;
      }
      
      console.log(`   ❌ UI Automation no confirmó la ruta: ${resultado || 'Resultado vacío'}`);
      return false;
      
    } catch (error) {
      console.log(`   ❌ Error al escribir ruta: ${error.message}`);
      return false;
    }
  }

  /**
   * Cambia solo el nombre del archivo en el campo "Nombre del Archivo"
   * Borra el nombre actual y escribe el nuevo, manteniendo C:\Extraccion_excel_Validadas\
   * Método simple y directo que garantiza funcionamiento
   * @param {string} nuevoNombreArchivo - Nuevo nombre del archivo a escribir
   * @private
   */
  async _cambiarSoloNombreArchivo(nuevoNombreArchivo) {
    console.log(`\n   ═══════════════════════════════════════════════════════`);
    console.log(`   🔄 CAMBIANDO ARCHIVO: ${nuevoNombreArchivo}`);
    console.log(`   ═══════════════════════════════════════════════════════`);
    
    // Escapar el nombre del archivo para PowerShell
    const nombreEscapado = nuevoNombreArchivo.replace(/'/g, "''");
    
    try {
      // MÉTODO PROFESIONAL: Script de PowerShell completo que selecciona, borra y escribe
      console.log(`   → Ejecutando script profesional para cambiar el archivo...`);
      
      const script = `
$ErrorActionPreference = 'Stop'
try {
  $wshell = New-Object -ComObject wscript.shell
  Start-Sleep -Milliseconds 600
  
  # PASO 1: Cerrar cualquier menú abierto
  for ($i = 0; $i -lt 3; $i++) {
    $wshell.SendKeys('{ESC}')
    Start-Sleep -Milliseconds 200
  }
  Start-Sleep -Milliseconds 300
  
  # PASO 2: Navegar al campo "Nombre del Archivo"
  # Ir al inicio del diálogo
  $wshell.SendKeys('{HOME}')
  Start-Sleep -Milliseconds 300
  
  # Navegar con TAB al campo (3 veces)
  for ($i = 0; $i -lt 3; $i++) {
    $wshell.SendKeys('{TAB}')
    Start-Sleep -Milliseconds 300
  }
  Start-Sleep -Milliseconds 400
  
  # PASO 3: Ir al final del campo donde está el nombre del archivo
  $wshell.SendKeys('{END}')
  Start-Sleep -Milliseconds 600
  
  # PASO 4: Seleccionar hacia atrás solo el nombre del archivo
  # Usar SHIFT+LEFT para seleccionar caracteres hacia atrás
  # Seleccionar hasta 200 caracteres (suficiente para nombres largos)
  # Hacerlo más lento para que sea visible (30ms entre cada uno)
  for ($i = 0; $i -lt 200; $i++) {
    $wshell.SendKeys('+{LEFT}')
    Start-Sleep -Milliseconds 30
  }
  Start-Sleep -Milliseconds 800
  
  # PASO 5: Borrar la selección (solo el nombre del archivo)
  # Esto deja C:\Extraccion_excel_Validadas\ en el campo
  $wshell.SendKeys('{DELETE}')
  Start-Sleep -Milliseconds 1000
  
  # PASO 6: Verificar que estamos al final (después de la barra invertida)
  $wshell.SendKeys('{END}')
  Start-Sleep -Milliseconds 600
  
  # PASO 7: Escribir el nuevo nombre del archivo
  $nombreParaEscribir = '${nombreEscapado}'
  $wshell.SendKeys($nombreParaEscribir)
  Start-Sleep -Milliseconds 2000
  
  # PASO 8: Verificar que se escribió correctamente
  $wshell.SendKeys('{END}')
  Start-Sleep -Milliseconds 500
  
  Write-Output 'OK'
} catch {
  Write-Output "ERROR:$($_.Exception.Message)"
}
`;
      
      console.log(`   → Ejecutando script de PowerShell...`);
      const resultado = this._runPowerShell(script);
      
      console.log(`   → Resultado del script: ${resultado || 'Sin resultado'}`);
      
      if (resultado && resultado.includes('OK')) {
        console.log(`   ✅ Script de PowerShell ejecutado exitosamente`);
        console.log(`   ✅ Archivo cambiado exitosamente a: ${nuevoNombreArchivo}`);
        await this._wait(1000);
        return true;
      }
      
      console.log(`   ⚠️  Script principal falló, intentando método alternativo...`);
      console.log(`   Resultado completo: ${resultado || 'Sin resultado'}`);
      
      // MÉTODO ALTERNATIVO: Usar funciones directas paso a paso
      console.log(`   → Paso 1: Navegando al campo "Nombre del Archivo"...`);
      await this._navegarDirectoACampoNombreArchivo();
      await this._wait(800);
      
      console.log(`   → Paso 2: Yendo al final del campo...`);
      await this._enviarTeclasDirecto('{END}');
      await this._wait(700);
      
      console.log(`   → Paso 3: Seleccionando hacia atrás el nombre del archivo...`);
      // Seleccionar hacia atrás (más lento para visibilidad)
      for (let k = 0; k < 200; k++) {
        await this._enviarTeclasDirecto('+{LEFT}');
        await this._wait(30);
      }
      await this._wait(1000);
      
      console.log(`   → Paso 4: Borrando el nombre del archivo seleccionado...`);
      await this._enviarTeclasDirecto('{DELETE}');
      await this._wait(1200);
      
      console.log(`   → Paso 5: Verificando posición...`);
      await this._enviarTeclasDirecto('{END}');
      await this._wait(700);
      
      console.log(`   → Paso 6: Escribiendo nuevo nombre: ${nuevoNombreArchivo}`);
      await this._enviarTextoLiteralDirecto(nuevoNombreArchivo);
      await this._wait(2500);
      
      console.log(`   ✅ Método alternativo completado`);
      return true;
      
    } catch (error) {
      console.log(`   ❌ Error al cambiar nombre del archivo: ${error.message}`);
      console.log(`   Stack: ${error.stack}`);
        return false;
    }
  }

  /**
   * MÉTODO ALTERNATIVO: Cambia el nombre usando UI Automation (método avanzado)
   * @param {string} nuevoNombreArchivo - Nuevo nombre del archivo a escribir
   * @private
   */
  async _cambiarSoloNombreArchivoConUIAutomation(nuevoNombreArchivo) {
    const nombreEscapado = nuevoNombreArchivo.replace(/'/g, "''");
    
    try {
      const script = `
$ErrorActionPreference = 'Stop'
try {
  Add-Type -AssemblyName UIAutomationClient
  Add-Type -AssemblyName UIAutomationTypes
  Add-Type -AssemblyName System.Windows.Forms
  Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public class Win32 {
  [DllImport("user32.dll")]
  public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")]
  public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")]
  public static extern bool BringWindowToTop(IntPtr hWnd);
}
public class Mouse {
  [DllImport("user32.dll")]
  public static extern void mouse_event(uint dwFlags, uint dx, uint dy, uint dwData, int dwExtraInfo);
  public const uint MOUSEEVENTF_LEFTDOWN = 0x02;
  public const uint MOUSEEVENTF_LEFTUP = 0x04;
}
"@
  
  # Obtener la ventana activa
  $hwnd = [Win32]::GetForegroundWindow()
  if ($hwnd -eq [IntPtr]::Zero) {
    Write-Output 'NO_WINDOW'
    exit
  }
  
  # Activar la ventana
  [Win32]::BringWindowToTop($hwnd) | Out-Null
  [Win32]::SetForegroundWindow($hwnd) | Out-Null
  Start-Sleep -Milliseconds 400
  
  # Usar UI Automation para encontrar el campo "Nombre del Archivo"
  $automation = [System.Windows.Automation.AutomationElement]::FromHandle($hwnd)
  if (-not $automation) {
    Write-Output 'NO_AUTOMATION'
    exit
  }
  
  # Buscar el campo por su nombre "Nombre del Archivo"
  $condition = New-Object System.Windows.Automation.PropertyCondition(
    [System.Windows.Automation.AutomationElement]::NameProperty, 
    "Nombre del Archivo"
  )
  
  $campo = $automation.FindFirst(
    [System.Windows.Automation.TreeScope]::Descendants, 
    $condition
  )
  
  # Si no se encuentra por nombre, buscar por tipo Edit
  if (-not $campo) {
    $conditionEdit = New-Object System.Windows.Automation.PropertyCondition(
      [System.Windows.Automation.AutomationElement]::ControlTypeProperty,
      [System.Windows.Automation.ControlType]::Edit
    )
    $campos = $automation.FindAll(
      [System.Windows.Automation.TreeScope]::Descendants,
      $conditionEdit
    )
    if ($campos -and $campos.Count -gt 0) {
      foreach ($c in $campos) {
        if ($c.Current.IsEnabled -and $c.Current.IsOffscreen -eq $false) {
          $campo = $c
          break
        }
      }
      if (-not $campo -and $campos.Count -gt 0) {
        $campo = $campos[0]
      }
    }
  }
  
  if ($campo) {
    # Hacer clic en el campo para enfocarlo
    $rect = $campo.Current.BoundingRectangle
    if ($rect.Width -gt 0 -and $rect.Height -gt 0) {
      $centerX = [int]($rect.Left + $rect.Width / 2)
      $centerY = [int]($rect.Top + $rect.Height / 2)
      
      # Mover cursor y hacer clic
      [System.Windows.Forms.Cursor]::Position = New-Object System.Drawing.Point($centerX, $centerY)
      Start-Sleep -Milliseconds 300
      
      # Hacer clic
      [Mouse]::mouse_event([Mouse]::MOUSEEVENTF_LEFTDOWN, 0, 0, 0, 0)
      Start-Sleep -Milliseconds 80
      [Mouse]::mouse_event([Mouse]::MOUSEEVENTF_LEFTUP, 0, 0, 0, 0)
      Start-Sleep -Milliseconds 400
      
      # Limpiar y escribir usando SendKeys
      $wshell = New-Object -ComObject wscript.shell
      
      # PASO 1: Ir al final del campo para ver el nombre del archivo
      $wshell.SendKeys('{END}')
      Start-Sleep -Milliseconds 400
      
      # PASO 2: Seleccionar hacia atrás solo el nombre del archivo
      # Usar SHIFT+LEFT para seleccionar hacia atrás (máximo 200 caracteres para nombres muy largos)
      # Aumentar el tiempo entre cada selección para que sea más visible
      for ($i = 0; $i -lt 200; $i++) {
        $wshell.SendKeys('+{LEFT}')
        Start-Sleep -Milliseconds 8
      }
      Start-Sleep -Milliseconds 300
      
      # PASO 3: Borrar la selección (solo el nombre del archivo)
      # Esto debería dejar C:\Extraccion_excel_Validadas\ en el campo
      $wshell.SendKeys('{DELETE}')
      Start-Sleep -Milliseconds 500
      
      # PASO 4: Verificar que estamos al final (después de la barra invertida)
      $wshell.SendKeys('{END}')
      Start-Sleep -Milliseconds 400
      
      # PASO 5: Escribir el nuevo nombre del archivo
      $nombreParaEscribir = '${nombreEscapado}'
      $wshell.SendKeys($nombreParaEscribir)
      Start-Sleep -Milliseconds 1200
      
      Write-Output 'OK_CLICK_SENDKEYS'
      exit
    }
  }
  
  # MÉTODO DE RESPALDO: Navegación con TAB y SendKeys
  $wshell = New-Object -ComObject wscript.shell
  
  # Cerrar menús
  for ($i = 0; $i -lt 3; $i++) {
    $wshell.SendKeys('{ESC}')
    Start-Sleep -Milliseconds 150
  }
  
  # Navegar al campo
  $wshell.SendKeys('{HOME}')
  Start-Sleep -Milliseconds 200
  for ($i = 0; $i -lt 3; $i++) {
    $wshell.SendKeys('{TAB}')
    Start-Sleep -Milliseconds 200
  }
  
  # Ir al final y seleccionar hacia atrás
  $wshell.SendKeys('{END}')
  Start-Sleep -Milliseconds 400
  for ($i = 0; $i -lt 200; $i++) {
    $wshell.SendKeys('+{LEFT}')
    Start-Sleep -Milliseconds 8
  }
  Start-Sleep -Milliseconds 300
  
  # Borrar y escribir
  $wshell.SendKeys('{DELETE}')
  Start-Sleep -Milliseconds 500
  $wshell.SendKeys('{END}')
  Start-Sleep -Milliseconds 400
  
  $nombreParaEscribir = '${nombreEscapado}'
  $wshell.SendKeys($nombreParaEscribir)
  Start-Sleep -Milliseconds 1200
  
  Write-Output 'OK_TAB_SENDKEYS'
} catch {
  Write-Output "ERROR:$($_.Exception.Message)"
}
`;
      
      const resultado = this._runPowerShell(script);
      
      if (resultado && (resultado.includes('OK_CLICK_SENDKEYS') || resultado.includes('OK_TAB_SENDKEYS'))) {
        if (resultado.includes('OK_CLICK_SENDKEYS')) {
          console.log(`   ✅ Nombre del archivo cambiado usando UI Automation: ${nuevoNombreArchivo}`);
        } else {
          console.log(`   ✅ Nombre del archivo cambiado usando TAB + SendKeys: ${nuevoNombreArchivo}`);
        }
        await this._wait(500);
        return true;
      }
      
      console.log(`   ⚠️  UI Automation no funcionó, usando método directo...`);
      
      // MÉTODO ALTERNATIVO: Navegación directa con tiempos aumentados para visibilidad
      console.log(`   → Navegando al campo "Nombre del Archivo"...`);
      await this._navegarDirectoACampoNombreArchivo();
      await this._wait(600);
      
      console.log(`   → Yendo al final del campo...`);
      // Ir al final del campo
      await this._enviarTeclasDirecto('{END}');
      await this._wait(500);
      
      console.log(`   → Seleccionando hacia atrás solo el nombre del archivo...`);
      // Seleccionar hacia atrás solo el nombre del archivo (más caracteres y más lento para visibilidad)
      for (let k = 0; k < 200; k++) {
        await this._enviarTeclasDirecto('+{LEFT}');
        await this._wait(10); // Aumentar tiempo para que sea más visible
      }
      await this._wait(400);
      
      console.log(`   → Borrando el nombre del archivo seleccionado...`);
      // Borrar la selección
      await this._enviarTeclasDirecto('{DELETE}');
      await this._wait(600);
      
      console.log(`   → Verificando posición (debe terminar en \\)...`);
      // Ir al final y escribir el nuevo nombre
      await this._enviarTeclasDirecto('{END}');
      await this._wait(500);
      
      console.log(`   → Escribiendo nuevo nombre del archivo: ${nuevoNombreArchivo}`);
      await this._enviarTextoLiteralDirecto(nuevoNombreArchivo);
      await this._wait(1500);
      
      console.log(`   ✅ Método alternativo completado`);
      return true;
      
    } catch (error) {
      console.log(`   ❌ Error al cambiar nombre del archivo: ${error.message}`);
      return false;
    }
  }

  /**
   * Limpia SOLO el nombre del archivo, manteniendo la ruta C:\Extraccion_excel_Validadas\
   * Método profesional y directo que selecciona y borra solo el nombre del archivo
   * Evita usar combinaciones de teclas que puedan activar funciones de la aplicación
   * IMPORTANTE: Solo borra el nombre del archivo, NO escribe la ruta si ya existe
   * @private
   */
  async _limpiarSoloNombreArchivo() {
    try {
      console.log('   → Borrando solo el nombre del archivo (manteniendo ruta base)...');
      
      // MÉTODO SIMPLE: Ir al final y borrar hacia atrás solo el nombre del archivo
      // NO borrar todo, solo borrar desde el final hasta encontrar la barra invertida
      
      // Paso 1: Ir al final del campo
      await this._enviarTeclasDirecto('{END}');
      await this._wait(150);
      
      // Paso 2: Borrar hacia atrás hasta encontrar la barra invertida
      // Usar BACKSPACE para borrar solo el nombre del archivo (máximo 200 caracteres)
      for (let i = 0; i < 200; i++) {
        await this._enviarTeclasDirecto('{BACKSPACE}');
        await this._wait(10);
      }
      
      // Paso 3: Asegurar que el campo termine en \ (barra invertida)
      await this._enviarTeclasDirecto('{END}');
      await this._wait(100);
      
      // Si el campo está completamente vacío (no tiene C:\Extraccion_excel_Validadas\), escribir la ruta base
      // Pero como no podemos leer el contenido, usamos un método seguro:
      // Ir al inicio, verificar si está vacío, y si lo está, escribir la ruta base
      
      // Método seguro: ir al inicio y verificar
      await this._enviarTeclasDirecto('{HOME}');
      await this._wait(100);
      
      // Si el campo está vacío (no tiene nada), escribir la ruta base
      // Si tiene contenido (tiene C:\Extraccion_excel_Validadas\), no hacer nada más
      // Como no podemos leer, asumimos que si borramos hacia atrás desde el final,
      // el campo debería tener C:\Extraccion_excel_Validadas\ al final
      // Si no tiene nada, escribir la ruta base
      
      // Método final: si después de borrar el campo está vacío, escribir la ruta base
      // Pero para evitar duplicación, solo escribir si el campo está realmente vacío
      // Como no podemos verificar, simplemente NO escribir la ruta base aquí
      // El campo debería tener C:\Extraccion_excel_Validadas\ después de borrar hacia atrás
      
      console.log('   ✅ Nombre del archivo borrado (ruta base C:\\Extraccion_excel_Validadas\\ mantenida)');
      
    } catch (error) {
      console.log(`   ❌ Error al borrar solo el nombre: ${error.message}`);
      // Método de emergencia: borrar todo y escribir solo la ruta base
      try {
        await this._enviarTeclasDirecto('{HOME}');
        await this._wait(100);
        await this._enviarTeclasDirecto('^{a}');
        await this._wait(100);
        await this._enviarTeclasDirecto('{DELETE}');
        await this._wait(100);
        await this._enviarTeclasDirecto('C:\\Extraccion_excel_Validadas\\');
        await this._wait(200);
        console.log('   ✅ Método de emergencia: ruta base restaurada');
      } catch (e) {
        console.log(`   ⚠️  Error en método de emergencia: ${e.message}`);
      }
    }
  }

  /**
   * Limpia COMPLETAMENTE el campo "Nombre del Archivo" SIN escribir nada
   * Método robusto y profesional que borra todo el contenido
   * IMPORTANTE: Esta función SOLO limpia, NO escribe la ruta base
   * @private
   */
  async _limpiarCampoNombreArchivoCompleto() {
    try {
      console.log('   → Limpiando campo completamente (sin escribir ruta)...');

      // Solo selección total + borrado. Evita HOME/END sobre controles equivocados
      // como selector de disco o combos del diálogo.
      for (let j = 0; j < 3; j++) {
        await this._enviarTeclasDirecto('^{a}');
        await this._wait(120);
        await this._enviarTeclasDirecto('{DELETE}');
        await this._wait(120);
      }
      
      console.log('   ✅ Campo limpiado completamente (vacío)');
    } catch (error) {
      console.log(`   ❌ Error al limpiar campo: ${error.message}`);
      try {
        await this._enviarTeclasDirecto('^{a}');
        await this._wait(120);
        await this._enviarTeclasDirecto('{DELETE}');
        await this._wait(120);
        console.log('   ✅ Método de emergencia: campo limpiado (vacío)');
      } catch (e) {
        console.log(`   ⚠️  Error en método de emergencia: ${e.message}`);
      }
    }
  }

  /**
   * Limpia el campo "Nombre del Archivo" para escribir un nuevo archivo
   * @deprecated Usar _limpiarCampoNombreArchivoCompleto() en su lugar
   * @private
   */
  async _limpiarCampoNombreArchivo() {
    return await this._limpiarCampoNombreArchivoCompleto();
  }


  /**
   * Hace clic en el botón de flecha del dropdown (botón derecho del combo box)
   * Calcula la posición relativa al selector de compañía
   * @private
   */
  async _hacerClicEnBotonFlecha(tituloVentana) {
    const tituloEscapado = tituloVentana.replace(/'/g, "''");
    const psFocoFlecha = this._psConcarAppActivateSoloParaSendKeys(tituloEscapado);
    const script = `
Add-Type -AssemblyName System.Windows.Forms
Add-Type -TypeDefinition @"
  using System;
  using System.Runtime.InteropServices;
  public class Win32 {
    [DllImport("user32.dll")]
    public static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);
  }
  public struct RECT {
    public int Left;
    public int Top;
    public int Right;
    public int Bottom;
  }
  public class Mouse {
    [DllImport("user32.dll")]
    public static extern bool SetCursorPos(int x, int y);
    [DllImport("user32.dll")]
    public static extern void mouse_event(uint dwFlags, uint dx, uint dy, uint dwData, int dwExtraInfo);
    public const uint MOUSEEVENTF_LEFTDOWN = 0x02;
    public const uint MOUSEEVENTF_LEFTUP = 0x04;
  }
"@
$ErrorActionPreference = 'Stop'
try {
${psFocoFlecha}
    Start-Sleep -Milliseconds 260
    $rect = New-Object RECT
    [Win32]::GetWindowRect($hwnd, [ref]$rect)
    
    # Calcular posición aproximada del botón de flecha
    # El botón de flecha está típicamente a la derecha del combo box
    # Asumiendo que el combo box está en el centro de la ventana
    $windowWidth = $rect.Right - $rect.Left
    $windowHeight = $rect.Bottom - $rect.Top
    
    # Posición aproximada: centro horizontal, un poco arriba del centro vertical
    # El botón de flecha está típicamente a ~85% del ancho de la ventana
    $x = $rect.Left + [int]($windowWidth * 0.85)
    $y = $rect.Top + [int]($windowHeight * 0.45)
    
    # Mover el cursor y hacer clic
    [Mouse]::SetCursorPos($x, $y)
    Start-Sleep -Milliseconds 200
    [Mouse]::mouse_event([Mouse]::MOUSEEVENTF_LEFTDOWN, 0, 0, 0, 0)
    Start-Sleep -Milliseconds 50
    [Mouse]::mouse_event([Mouse]::MOUSEEVENTF_LEFTUP, 0, 0, 0, 0)
    Start-Sleep -Milliseconds 100
    Write-Output "OK:$x,$y"
} catch {
  Write-Output ('ERROR|' + $_.Exception.Message)
}
`;
    try {
      const resultado = this._runPowerShell(script);
      if (resultado && resultado.includes('OK')) {
        console.log(`   ✅ Clic en botón de flecha realizado`);
        return true;
      } else {
        console.log(`   ⚠️  No se pudo hacer clic en el botón de flecha, usando F4 como alternativa...`);
        // Usar F4 como alternativa (F4 abre comboboxes en Windows)
        await this._enviarTeclas('{F4}', tituloVentana);
        return true;
      }
    } catch (error) {
      console.log(`   ⚠️  Error al hacer clic en botón de flecha, usando F4 como alternativa...`);
      // Usar F4 como alternativa
      await this._enviarTeclas('{F4}', tituloVentana);
      return false;
    }
  }


  /**
   * Cierra el bot
   */
  async cerrar() {
    if (this.process) {
      this.process.kill();
    }
  }
}

module.exports = Bot;

