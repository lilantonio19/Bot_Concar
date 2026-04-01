/**
 * WATCHDOG - Monitor y Reinicio Automático de Sincronización
 *
 * Asegura que la sincronización Cloud → C:\Extraccion_excel_Validadas esté SIEMPRE activa.
 * Si el proceso de sincronización se cierra, lo reinicia automáticamente.
 */

const { execSync, spawn } = require('child_process');
const fs = require('fs');
const path = require('path');

const { sincronizacionAutomaticaActiva } = require('./sincronizacion-automatica-flag');
if (!sincronizacionAutomaticaActiva()) {
  console.log(
    '⏹️  Watchdog en pausa (.env → SINCRONIZACION_AUTOMATICA=0). ' +
      'No se borró el monitor: con =1 vuelve a arrancar sincronizacion-permanente.js como antes.'
  );
  process.exit(0);
}

const config = {
  scriptPrincipal: path.join(__dirname, 'sincronizacion-permanente.js'),
  intervaloVerificacion: 15000, // Verificar cada 15 segundos
  maxReintentos: 999999, // Reintentar indefinidamente
  logFile: path.join(__dirname, 'watchdog-sincronizacion.log')
};

let procesoActual = null;
let contadorReintentos = 0;

function obtenerPidsSyncActivos() {
  try {
    const salida = execSync(
      `wmic process where "name='node.exe'" get ProcessId,CommandLine /format:csv`,
      {
        encoding: 'utf8',
        stdio: ['pipe', 'pipe', 'pipe']
      }
    );
    const lineas = String(salida || '')
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    const pids = [];
    for (const l of lineas) {
      if (!/sincronizacion-permanente\.js/i.test(l)) continue;
      const m = l.match(/,(\d+)\s*$/);
      if (m) pids.push(Number(m[1]));
    }
    return pids;
  } catch (_) {
    return [];
  }
}

/**
 * Escribe en el log del watchdog
 */
function escribirLog(mensaje) {
  const fecha = new Date().toISOString();
  const logMensaje = `[${fecha}] ${mensaje}\n`;
  
  try {
    fs.appendFileSync(config.logFile, logMensaje, 'utf8');
  } catch (error) {
    console.error(`Error al escribir en log: ${error.message}`);
  }
  
  console.log(mensaje);
}

/**
 * Verifica si el proceso de sincronización está corriendo
 */
function verificarProcesoActivo() {
  try {
    return obtenerPidsSyncActivos().length > 0;
  } catch (error) {
    escribirLog(`⚠️  Error al verificar proceso: ${error.message}`);
    return false;
  }
}

/**
 * Inicia el proceso de sincronización
 */
function iniciarProceso() {
  const pidsVivos = obtenerPidsSyncActivos();
  if (pidsVivos.length > 0) {
    escribirLog(`⏸️  Sync ya activa (PID(s): ${pidsVivos.join(', ')}). No se lanza duplicado.`);
    return;
  }

  if (procesoActual && !procesoActual.killed) {
    escribirLog('⚠️  Proceso ya está corriendo');
    return;
  }
  
  escribirLog('🚀 Iniciando proceso de sincronización...');
  
  try {
    // Usar wscript para ejecutar en segundo plano sin ventana
    const vbsScript = path.join(__dirname, 'iniciar-sincronizacion-permanente-fondo.vbs');
    
    if (fs.existsSync(vbsScript)) {
      spawn('wscript.exe', [vbsScript], {
        detached: true,
        stdio: 'ignore'
      }).unref();
      
      escribirLog('✅ Proceso iniciado mediante VBScript');
    } else {
      // Fallback: ejecutar directamente con node
      procesoActual = spawn('node', [config.scriptPrincipal], {
        detached: true,
        stdio: 'ignore',
        cwd: __dirname
      });
      
      procesoActual.unref();
      escribirLog('✅ Proceso iniciado directamente');
    }
    
    contadorReintentos = 0;
    
    // Esperar un poco antes de verificar
    setTimeout(() => {
      if (!verificarProcesoActivo()) {
        escribirLog('⚠️  El proceso no se inició correctamente. Reintentando...');
        setTimeout(() => iniciarProceso(), 5000);
      }
    }, 5000);
    
  } catch (error) {
    escribirLog(`❌ Error al iniciar proceso: ${error.message}`);
    contadorReintentos++;
    
    if (contadorReintentos < config.maxReintentos) {
      escribirLog(`🔄 Reintentando en 10 segundos... (${contadorReintentos}/${config.maxReintentos})`);
      setTimeout(() => iniciarProceso(), 10000);
    } else {
      escribirLog(`❌ Máximo de reintentos alcanzado. Deteniendo watchdog.`);
    }
  }
}

/**
 * Función principal del watchdog
 */
function iniciarWatchdog() {
  escribirLog('='.repeat(70));
  escribirLog('🐕 WATCHDOG - Monitor de Sincronización Permanente');
  escribirLog('='.repeat(70));
  escribirLog(`📂 Script monitoreado: ${config.scriptPrincipal}`);
  escribirLog(`⏱️  Intervalo de verificación: ${config.intervaloVerificacion / 1000} segundos`);
  escribirLog(`🔄 Reintentos máximos: ${config.maxReintentos === 999999 ? 'Infinitos' : config.maxReintentos}`);
  escribirLog('');
  
  // Iniciar el proceso inicial
  iniciarProceso();
  
  // Verificar periódicamente
  setInterval(() => {
    const estaActivo = verificarProcesoActivo();
    
    if (!estaActivo) {
      escribirLog('⚠️  Proceso de sincronización NO está activo. Reiniciando...');
      iniciarProceso();
    } else {
      // Log periódico cada 10 verificaciones (5 minutos)
      if (Math.random() < 0.1) {
        escribirLog('✓ Proceso de sincronización está activo');
      }
    }
  }, config.intervaloVerificacion);
  
  escribirLog('✅ Watchdog iniciado. Monitoreando continuamente...\n');
}

// Manejar cierre del watchdog
process.on('SIGINT', () => {
  escribirLog('\n\n👋 Deteniendo watchdog...');
  if (procesoActual && !procesoActual.killed) {
    procesoActual.kill();
  }
  process.exit(0);
});

process.on('SIGTERM', () => {
  escribirLog('\n\n👋 Deteniendo watchdog...');
  if (procesoActual && !procesoActual.killed) {
    procesoActual.kill();
  }
  process.exit(0);
});

// Iniciar watchdog
iniciarWatchdog();
