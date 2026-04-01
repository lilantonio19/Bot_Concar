/**
 * SINCRONIZACIÓN PERMANENTE - Espejo exacto Cloud → C:\Extraccion_excel_Validadas
 *
 * REGLA: Google Cloud es la FUENTE DE VERDAD.
 *   - Lo que SUBES a Google Cloud (carpeta Extraccion_excel_Validadas) → APARECE en C:\Extraccion_excel_Validadas
 *   - Lo que BORRAS de Google Cloud → DESAPARECE de C:\Extraccion_excel_Validadas
 *
 * EFICIENCIA: Un solo rsync por ciclo; si rsync tiene éxito no se hacen listados ni
 * borrados extra. Fallback (listar + descargar/eliminar) solo cuando rsync falla.
 * El Watchdog lo reinicia automáticamente si se cierra.
 */

const GCSStorage = require('./gcs-storage');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { hayInstanciaIndexConcarActiva } = require('./bot-concar-instance-lock');

// ---------------------------------------------------------------------------
// PAUSA TEMPORAL (no se borró nada del lote ni de la sync)
// Si SINCRONIZACION_AUTOMATICA=0 en .env, este proceso termina aquí para que
// usted pruebe con "node index.js" a mano. TODO el código de espejo Cloud,
// regla de 1 Excel, candado global, spawn con BOT_ARCHIVOS_OBJETIVO,
// clasificación post-lote, etc. SIGUE IGUAL más abajo en este mismo archivo.
// Para reactivar: ponga SINCRONIZACION_AUTOMATICA=1 en .env y ejecute de nuevo
// este script o el .bat que use.
// ---------------------------------------------------------------------------
require('dotenv').config({ path: path.join(__dirname, '.env'), override: true });
const { sincronizacionAutomaticaActiva } = require('./sincronizacion-automatica-flag');
if (!sincronizacionAutomaticaActiva()) {
  const msg =
    '⏹️  Sincronización automática EN PAUSA (.env → SINCRONIZACION_AUTOMATICA=0). ' +
    'El código del lote y la sync NO se eliminó; solo no se ejecuta este proceso. ' +
    'Sincronice a mano si aplica y use: node index.js';
  console.log(msg);
  try {
    fs.appendFileSync(
      path.join(__dirname, 'sincronizacion-permanente.log'),
      `[${new Date().toISOString()}] ${msg}\n`,
      'utf8'
    );
  } catch (_) {}
  process.exit(0);
}

const DEFAULT_CARPETA_BUCKET = 'Extraccion_excel_Validadas';

// Configuración
const config = {
  projectId: 'pioneering-rex-471016-m3',
  bucketName: 'stage_cifra_agente-contabl',
  carpetaBucket:
    (process.env.GCS_CARPETA_ENTRADA || DEFAULT_CARPETA_BUCKET).toString().trim() ||
    DEFAULT_CARPETA_BUCKET,
  carpetaLocal: 'C:\\Extraccion_excel_Validadas',
  sdkPath: 'C:\\Users\\Usuario\\AppData\\Local\\Google\\Cloud SDK\\google-cloud-sdk',
  intervaloVerificacion: 1000, // Sync cloud → local cada 1 s para que el Excel aparezca rápido en C:
  intervaloRevisionLoteRapida: 200, // Comprueba disparo con 1 Excel muy seguido (además de fs.watch)
  procesarTodosPendientes:
    String(process.env.BOT_PROCESAR_TODOS_PENDIENTES || '').trim() === '1',
  intervaloDescarga: 1000,
  maxReintentos: 5,
  tiempoEsperaReintento: 10000,
  logCadaNCiclos: 10,           // Escribir "Sync OK" en log cada N ciclos
  verificarCoherenciaCada: 5,   // Cada N ciclos: listar cloud vs local y descargar si falta algo (por si rsync no trajo algo)
};

/** Debounce del fs.watch (ms); copia de archivos grandes puede tardar — configurable con BOT_WATCH_DEBOUNCE_MS */
const WATCH_DEBOUNCE_MS = Number(process.env.BOT_WATCH_DEBOUNCE_MS) || 150;
let carpetaWatcher = null;
let watchDebounceTimer = null;
/** Si verificarYDispararBotSiCorresponde está ocupado, un segundo intento tras breve pausa */
let _disparoBotReintentoPendiente = false;

let storage = null;
let ultimaListaArchivos = new Map();
let ejecutando = false;
let contadorReintentos = 0;
let erroresConsecutivos = 0;
let intervalo = null;
let intervaloRevisionLote = null;
let procesoActivo = true;
let cicloExitosoConsecutivo = 0;   // Para log reducido cuando rsync OK
let botProceso = null;             // Proceso del bot index.js (si está corriendo)
let firmaUltimoDisparoBot = '';    // Firma del último lote lanzado (para evitar doble disparo inmediato)
let msUltimoDisparoBot = 0;
const BLOQUEO_REPETICION_LOTE_MS = 5 * 60 * 1000; // 5 min: evita ejecutar 2 veces el mismo par por carreras
let verificacionBotEnCurso = false;
let _ultimaActualizacionClasificadosMs = 0;
const ACTUALIZAR_CLASIFICADOS_CADA_MS = 10000;
/** Evita spamear el log al explicar por qué no se lanzó el bot */
let _ultimoLogRazonNoBotMs = 0;
let _ultimaFirmaRazonNoBot = '';
const _INTERVALO_LOG_RAZON_BOT_MS = 45000;

function _programarDisparoBotDesdeWatcher() {
  if (watchDebounceTimer) clearTimeout(watchDebounceTimer);
  watchDebounceTimer = setTimeout(() => {
    watchDebounceTimer = null;
    verificarYDispararBotSiCorresponde().catch((e) =>
      escribirLog(`⚠️  Revisión de lote (watcher): ${e.message}`)
    );
  }, WATCH_DEBOUNCE_MS);
}

function _iniciarWatcherCarpetaLocal() {
  if (carpetaWatcher) {
    try {
      carpetaWatcher.close();
    } catch (_) {}
    carpetaWatcher = null;
  }
  if (!fs.existsSync(config.carpetaLocal)) return;
  try {
    carpetaWatcher = fs.watch(config.carpetaLocal, { persistent: true }, (eventType, filename) => {
      if (filename != null && String(filename) !== '') {
        const base = String(filename);
        if (base.startsWith('~$')) return;
        const low = base.toLowerCase();
        if (!low.endsWith('.xlsx') && !low.endsWith('.xls')) return;
      }
      _programarDisparoBotDesdeWatcher();
    });
    escribirLog(
      `👁️  Watcher activo en carpeta local: al detectar cambios en Excel se comprueba el disparo con 1 archivo en ~${WATCH_DEBOUNCE_MS} ms (sin esperar el ciclo completo de sync).`
    );
  } catch (e) {
    escribirLog(`⚠️  No se pudo usar fs.watch en la carpeta local: ${e.message} (sigue el intervalo rápido).`);
  }
}

function _logRazonNoBotSiCorresponde(mensaje, firma) {
  const ahora = Date.now();
  if (firma === _ultimaFirmaRazonNoBot && ahora - _ultimoLogRazonNoBotMs < _INTERVALO_LOG_RAZON_BOT_MS) {
    return;
  }
  _ultimaFirmaRazonNoBot = firma;
  _ultimoLogRazonNoBotMs = ahora;
  escribirLog(mensaje);
}
let baselineExcel = new Map();     // Estado de archivos Excel en el ÚLTIMO lote procesado
let baselineInicializado = false;  // Indica si baselineExcel ya fue inicializado
/** Nombres de Excel ya subidos a gs://.../Archivos_procesados/ (clave en minúsculas) */
let nombresProcesados = new Set();
/** Nombres de Excel ya subidos a gs://.../Archivos_No_procesados/ (clave en minúsculas) */
let nombresNoProcesados = new Set();
/** Nombres base (minúsculas) que existen AHORA en gs://.../Extraccion_excel_Validadas/ (cola de entrada real) */
let nombresEnCarpetaEntradaCloud = new Set();
let _ultimaRefrescoEntradaCloudMs = 0;
const REFRESH_ENTRADA_CLOUD_MS = Number(process.env.BOT_REFRESH_ENTRADA_MS) || 400;
const reporteLotePath = path.join(__dirname, 'resultado-lote-automatico.json');
/** Candado entre procesos: evita 2 instancias de sincronización lanzando el bot a la vez */
const BOT_LOTE_LOCK_PATH = path.join(__dirname, '.bot-concar-lote.lock');
const BOT_LOTE_LOCK_MAX_MS = 4 * 60 * 60 * 1000; // 4 h — lock zombie
const BOT_LOTE_LOCK_GRACE_MS = 20000; // ventana mientras el otro proceso hace spawn

/**
 * Actualiza el conjunto de archivos ya procesados listando la carpeta Archivos_procesados en GCS.
 */
async function actualizarNombresProcesados() {
  try {
    if (!storage) return;
    const construirSet = (archivos) => {
      const salida = new Set();
      for (const a of archivos || []) {
        if (!a || !a.nombre) continue;
        const base = path.basename(String(a.nombre).trim());
        if (!base || base.startsWith('~$')) continue;
        const low = base.toLowerCase();
        if (low.endsWith('.xlsx') || low.endsWith('.xls')) salida.add(low);
      }
      return salida;
    };

    const archivosOk = storage.listarArchivosEnCarpeta('Archivos_procesados', null, { silencioso: true });
    const archivosNoOk = storage.listarArchivosEnCarpeta('Archivos_No_procesados', null, { silencioso: true });
    const nuevoOk = construirSet(archivosOk);
    const nuevoNoOk = construirSet(archivosNoOk);

    // Solo sobrescribir si realmente vimos algo en cloud; si viene vacío,
    // mantenemos la caché anterior (por ejemplo, justo después de mover).
    if (nuevoOk.size > 0) {
      nombresProcesados = nuevoOk;
    }
    if (nuevoNoOk.size > 0) {
      nombresNoProcesados = nuevoNoOk;
    }
  } catch (e) {
    escribirLog(`⚠️  No se pudo listar carpetas de procesados: ${e.message} (se mantiene caché anterior si había).`);
  }
}

/**
 * Lista la carpeta de ENTRADA en el bucket (Extraccion_excel_Validadas).
 * Si un Excel sigue ahí, debe procesarse aunque el mismo nombre exista en procesados/no_procesados de un lote viejo.
 */
function _refrescarNombresEnCarpetaEntradaCloud() {
  try {
    if (!storage) return;
    const archivos = storage.listarArchivosEnCarpeta(config.carpetaBucket, null, { silencioso: true });
    const s = new Set();
    for (const a of archivos || []) {
      if (!a || !a.nombre) continue;
      const base = path.basename(String(a.nombre).trim());
      if (!base || base.startsWith('~$')) continue;
      const low = base.toLowerCase();
      if (low.endsWith('.xlsx') || low.endsWith('.xls')) s.add(low);
    }
    nombresEnCarpetaEntradaCloud = s;
  } catch (_) {
    /* mantiene nombresEnCarpetaEntradaCloud anterior */
  }
}

function _refrescarNombresEnCarpetaEntradaCloudThrottled() {
  const t = Date.now();
  if (t - _ultimaRefrescoEntradaCloudMs < REFRESH_ENTRADA_CLOUD_MS) return;
  _ultimaRefrescoEntradaCloudMs = t;
  _refrescarNombresEnCarpetaEntradaCloud();
}

function _leerReporteLoteAutomatico(runIdEsperado, nombresEsperados) {
  try {
    if (!fs.existsSync(reporteLotePath)) return null;
    const raw = fs.readFileSync(reporteLotePath, 'utf8');
    const data = JSON.parse(raw);
    if (!data || typeof data !== 'object') return null;
    if (runIdEsperado && data.runId !== runIdEsperado) return null;
    const resultados = Array.isArray(data.resultados) ? data.resultados : [];
    const porNombre = new Map();
    for (const r of resultados) {
      if (!r || !r.archivo) continue;
      const nombre = String(r.archivo).trim();
      const estado = String(r.estado || '').trim().toLowerCase();
      if (!nombre) continue;
      if (estado === 'ok' || estado === 'error') {
        porNombre.set(nombre, estado);
      }
    }
    const normalizados = (Array.isArray(nombresEsperados) ? nombresEsperados : []).map((n) => (n || '').toString().trim()).filter(Boolean);
    if (normalizados.length > 0) {
      const finalMap = new Map();
      for (const n of normalizados) {
        finalMap.set(n, porNombre.get(n) || 'error');
      }
      return finalMap;
    }
    return porNombre;
  } catch (e) {
    escribirLog(`⚠️  Error leyendo reporte de lote automático: ${e.message}`);
    return null;
  }
}

/**
 * "Ya clasificado" solo si el nombre figura en procesados/no_procesados Y el archivo
 * NO está otra vez en la cola de entrada (Extraccion_excel_Validadas en GCS).
 */
function _nombreYaClasificado(nombre) {
  const low = (nombre || '').toString().toLowerCase();
  if (nombresEnCarpetaEntradaCloud.has(low)) return false;
  return nombresProcesados.has(low) || nombresNoProcesados.has(low);
}

function _moverArchivoCloudSegunEstado(nombreArchivo, estado) {
  const destino = estado === 'ok' ? 'Archivos_procesados' : 'Archivos_No_procesados';
  const ok = storage.moverArchivoEntreCarpetasCloud(nombreArchivo, destino, config.carpetaBucket);
  if (ok) {
    if (destino === 'Archivos_procesados') {
      nombresProcesados.add(nombreArchivo.toLowerCase());
    } else {
      nombresNoProcesados.add(nombreArchivo.toLowerCase());
    }
    escribirLog(`⬆️  ${nombreArchivo} movido en cloud a ${destino}.`);
    // Quitar la copia local al instante: la carpeta C:\ queda vacía sin esperar al rsync ni refrescar la consola web.
    eliminarArchivoLocal(nombreArchivo);
  } else {
    escribirLog(`⚠️  No se pudo mover ${nombreArchivo} a ${destino}.`);
  }
  return ok;
}

/**
 * Lista por gsutil cuántos objetos hay bajo Extraccion_excel_Validadas (fuente de verdad = API, no el navegador).
 */
function _logSituacionCarpetaExtraccionEnCloud(etiqueta) {
  try {
    if (!storage) return;
    const archivos = storage.listarArchivosEnCarpeta(config.carpetaBucket, null, { silencioso: true });
    const lista = Array.isArray(archivos) ? archivos : [];
    const n = lista.filter((a) => a && a.nombre && !String(a.nombre).endsWith('/')).length;
    escribirLog(
      `📡 ${etiqueta}: gsutil lista ${n} archivo(s) en gs://${config.bucketName}/${config.carpetaBucket}/ ` +
      `(esto es el estado real del bucket). Si en la consola web de Google Cloud aún ves archivos, ` +
      `suele ser lista en caché: pulsa actualizar o el aviso "Refresh"; el bot no controla el navegador.`
    );
  } catch (e) {
    escribirLog(`⚠️  ${etiqueta}: no se pudo listar la carpeta en cloud: ${e.message}`);
  }
}

/**
 * Comprueba si un PID sigue vivo (Node en Windows/Linux).
 */
function _isProcessAlive(pid) {
  const p = Number(pid);
  if (!p || p <= 0) return false;
  try {
    process.kill(p, 0);
    return true;
  } catch (e) {
    return false;
  }
}

function _leerBotLoteLock() {
  try {
    if (!fs.existsSync(BOT_LOTE_LOCK_PATH)) return null;
    const raw = fs.readFileSync(BOT_LOTE_LOCK_PATH, 'utf8');
    const data = JSON.parse(raw);
    return data && typeof data === 'object' ? data : null;
  } catch (e) {
    return null;
  }
}

/**
 * Libera el candado solo si lo creó este proceso de sincronización.
 */
function _releaseBotLoteLockForOwner() {
  try {
    if (!fs.existsSync(BOT_LOTE_LOCK_PATH)) return;
    const data = _leerBotLoteLock();
    if (!data || data.syncPid === process.pid) {
      fs.unlinkSync(BOT_LOTE_LOCK_PATH);
    }
  } catch (e) {
    try {
      fs.unlinkSync(BOT_LOTE_LOCK_PATH);
    } catch (_) {}
  }
}

/**
 * True si hay un bot (index.js) en ejecución registrado en el lock global.
 */
function _botLoteLockIndicaBotEnCurso() {
  const data = _leerBotLoteLock();
  if (!data) return false;
  const botPid = data.botChildPid;
  if (botPid && _isProcessAlive(botPid)) {
    return true;
  }
  const age = Date.now() - (data.startedAt || 0);
  if (age > BOT_LOTE_LOCK_MAX_MS) {
    try {
      fs.unlinkSync(BOT_LOTE_LOCK_PATH);
    } catch (_) {}
    return false;
  }
  const syncAlive = data.syncPid && _isProcessAlive(data.syncPid);
  if (!botPid && syncAlive && age < BOT_LOTE_LOCK_GRACE_MS) {
    return true;
  }
  if (!botPid && (!syncAlive || age >= BOT_LOTE_LOCK_GRACE_MS)) {
    try {
      fs.unlinkSync(BOT_LOTE_LOCK_PATH);
    } catch (_) {}
    return false;
  }
  if (botPid && !_isProcessAlive(botPid)) {
    try {
      fs.unlinkSync(BOT_LOTE_LOCK_PATH);
    } catch (_) {}
    return false;
  }
  return false;
}

/**
 * Intenta reservar exclusivamente el slot de “un lote de bot” (un solo proceso en toda la máquina).
 */
function _tryAcquireBotLoteLock(nombres) {
  const maxIntentos = 4;
  for (let intento = 0; intento < maxIntentos; intento++) {
    const existente = _leerBotLoteLock();
    if (existente) {
      const botPid = existente.botChildPid;
      if (botPid && _isProcessAlive(botPid)) {
        escribirLog(
          `⏸️  Candado global: ya hay un bot en ejecución (PID ${botPid}). No se lanza otro lote.`
        );
        return false;
      }
      const age = Date.now() - (existente.startedAt || 0);
      const syncAlive = existente.syncPid && _isProcessAlive(existente.syncPid);
      if (!botPid && syncAlive && age < BOT_LOTE_LOCK_GRACE_MS) {
        escribirLog('⏸️  Candado global: otra sincronización está reservando el bot; esperando.');
        return false;
      }
      if (age > BOT_LOTE_LOCK_MAX_MS || !syncAlive || (!botPid && age >= BOT_LOTE_LOCK_GRACE_MS)) {
        try {
          fs.unlinkSync(BOT_LOTE_LOCK_PATH);
        } catch (_) {}
      } else if (botPid && !_isProcessAlive(botPid)) {
        try {
          fs.unlinkSync(BOT_LOTE_LOCK_PATH);
        } catch (_) {}
      } else {
        return false;
      }
    }

    try {
      const fd = fs.openSync(BOT_LOTE_LOCK_PATH, 'wx');
      const payload = {
        v: 1,
        syncPid: process.pid,
        startedAt: Date.now(),
        nombres: Array.isArray(nombres) ? nombres : [],
        botChildPid: null,
        runId: null,
      };
      fs.writeSync(fd, JSON.stringify(payload), 'utf8');
      fs.closeSync(fd);
      escribirLog(`🔒 Candado global de lote adquirido (sync PID ${process.pid}).`);
      return true;
    } catch (e) {
      if (e.code !== 'EEXIST') {
        escribirLog(`⚠️  No se pudo crear candado de bot: ${e.message}`);
        return false;
      }
    }
  }
  return false;
}

function _updateBotLoteLockChild(botChildPid, runId, nombres) {
  try {
    if (!fs.existsSync(BOT_LOTE_LOCK_PATH)) return;
    const data = _leerBotLoteLock();
    if (!data || data.syncPid !== process.pid) return;
    data.botChildPid = botChildPid;
    data.runId = runId;
    data.nombres = Array.isArray(nombres) ? nombres : data.nombres;
    fs.writeFileSync(BOT_LOTE_LOCK_PATH, JSON.stringify(data), 'utf8');
  } catch (e) {
    escribirLog(`⚠️  No se pudo actualizar candado de bot: ${e.message}`);
  }
}

// Archivo de log
const logFile = path.join(__dirname, 'sincronizacion-permanente.log');
const lockFile = path.join(__dirname, '.sincronizacion.lock');
const SYNC_LOCK_STALE_MS = 4 * 60 * 60 * 1000; // 4 h

function _leerSyncLock() {
  try {
    if (!fs.existsSync(lockFile)) return null;
    const raw = fs.readFileSync(lockFile, 'utf8').trim();
    if (!raw) return null;

    // Compatibilidad con formato anterior: solo timestamp en texto.
    if (/^\d+$/.test(raw)) {
      const ts = parseInt(raw, 10);
      return {
        v: 1,
        pid: null,
        startedAt: ts || Date.now(),
        heartbeatAt: ts || Date.now(),
      };
    }

    const data = JSON.parse(raw);
    if (!data || typeof data !== 'object') return null;
    return data;
  } catch (_) {
    return null;
  }
}

function _escribirSyncLock(razon = 'heartbeat') {
  try {
    const now = Date.now();
    const previo = _leerSyncLock() || {};
    const payload = {
      v: 2,
      pid: process.pid,
      startedAt: Number(previo.startedAt) || now,
      heartbeatAt: now,
      razon,
    };
    fs.writeFileSync(lockFile, JSON.stringify(payload), 'utf8');
    return true;
  } catch (_) {
    return false;
  }
}

function _hayOtraSyncActiva() {
  const data = _leerSyncLock();
  if (!data) return false;

  const pid = Number(data.pid || 0);
  const hb = Number(data.heartbeatAt || data.startedAt || 0);
  const age = Date.now() - hb;

  if (pid > 0) {
    if (pid === process.pid) return false;
    if (_isProcessAlive(pid)) {
      // Si el heartbeat es viejo pero el proceso sigue vivo, de todas maneras considerarlo activo.
      return true;
    }
  }

  // Lock viejo o proceso muerto: limpiar para permitir nueva instancia.
  if (age > SYNC_LOCK_STALE_MS || pid <= 0 || !_isProcessAlive(pid)) {
    try {
      fs.unlinkSync(lockFile);
    } catch (_) {}
  }
  return false;
}

function _liberarSyncLockSiOwner() {
  try {
    if (!fs.existsSync(lockFile)) return;
    const data = _leerSyncLock();
    if (!data) {
      fs.unlinkSync(lockFile);
      return;
    }
    if (Number(data.pid || 0) === process.pid) {
      fs.unlinkSync(lockFile);
    }
  } catch (_) {}
}

/**
 * Escribe un mensaje en el log
 */
function escribirLog(mensaje) {
  const fecha = new Date().toISOString();
  const logMensaje = `[${fecha}] ${mensaje}\n`;
  
  try {
    fs.appendFileSync(logFile, logMensaje, 'utf8');
  } catch (error) {
    // Si no se puede escribir en el log, mostrar en consola
    console.error(`Error al escribir en log: ${error.message}`);
  }
  
  // También mostrar en consola
  console.log(mensaje);
}

/**
 * Obtiene la lista de archivos del bucket con ruta completa para descarga
 * Retorna Map: nombreNormalizado -> { nombre, rutaCompleta }
 */
async function obtenerListaArchivosCloud() {
  const maxReintentos = 3;
  let ultimoError = null;
  
  for (let intento = 1; intento <= maxReintentos; intento++) {
    try {
      // MÉTODO 1: Usar listarArchivosEnCarpeta (más confiable, usa gsutil ls estándar)
      const archivos = storage.listarArchivosEnCarpeta(config.carpetaBucket, null, { silencioso: true });
      
      // TODOS los archivos (sin filtrar por extensión) - incluye subcarpetas
      const resultado = new Map();
      const normalizar = (n) => (n || '').trim().toLowerCase().replace(/\\/g, '/');
      
      for (const archivo of archivos) {
        if (!archivo.nombre || archivo.nombre.startsWith('~$') || archivo.nombre.startsWith('.')) continue;
        const rutaCompleta = archivo.rutaCompleta || `${config.carpetaBucket}/${archivo.nombre.trim()}`;
        const rutaRelativa = rutaCompleta.replace(config.carpetaBucket + '/', '').replace(config.carpetaBucket + '\\', '');
        resultado.set(normalizar(rutaRelativa), {
          nombre: path.basename(archivo.nombre),
          rutaCompleta: rutaCompleta.trim()
        });
      }
      
      if (resultado.size > 0) {
        escribirLog(`📋 Cloud: ${resultado.size} archivo(s) detectado(s)`);
        return resultado;
      }
      
      // MÉTODO 2: listarContenidoBucket recursivo (por si hay subcarpetas)
      try {
        const estructura = storage.listarContenidoBucket(null, config.carpetaBucket, { silencioso: true });
        if (estructura && estructura.archivos && estructura.archivos.length > 0) {
          const resultado2 = new Map();
          for (const archivo of estructura.archivos) {
            if (!archivo.nombre || archivo.nombre.startsWith('~$') || archivo.nombre.startsWith('.')) continue;
            const rutaCompleta = archivo.rutaCompleta || `${config.carpetaBucket}/${archivo.nombre.trim()}`;
            const rutaRelativa = rutaCompleta.replace(config.carpetaBucket + '/', '').replace(config.carpetaBucket + '\\', '');
            resultado2.set(normalizar(rutaRelativa), {
              nombre: path.basename(archivo.nombre),
              rutaCompleta: rutaCompleta.trim()
            });
          }
          if (resultado2.size > 0) {
            escribirLog(`📋 Cloud: ${resultado2.size} archivo(s) detectado(s) (recursivo)`);
            return resultado2;
          }
        }
      } catch (e) {
        ultimoError = e;
      }
      
      // Si llegamos aquí con 0 archivos, puede ser carpeta vacía - no es error
      if (intento === 1) {
        escribirLog(`📋 Cloud: 0 archivos (carpeta vacía)`);
      }
      
      if (intento < maxReintentos) {
        await new Promise(resolve => setTimeout(resolve, 2000));
      }
      
      return resultado;
      
    } catch (error) {
      ultimoError = error;
      escribirLog(`❌ Intento ${intento}/${maxReintentos}: Error: ${error.message}`);
      if (intento < maxReintentos) {
        await new Promise(resolve => setTimeout(resolve, 3000));
      }
    }
  }
  
  escribirLog(`❌ Error después de ${maxReintentos} intentos: ${ultimoError ? ultimoError.message : 'Desconocido'}`);
  return new Map();
}

/**
 * Obtiene TODOS los archivos locales (recursivo, incluye subcarpetas)
 * Retorna Set de rutas relativas normalizadas para comparar con cloud
 */
function obtenerListaArchivosLocal() {
  const archivos = new Set();
  
  function listarRecursivo(dir, prefijo = '') {
    if (!fs.existsSync(dir)) return;
    const items = fs.readdirSync(dir);
    for (const item of items) {
      if (item.startsWith('~$') || item.startsWith('.')) continue;
      const rutaCompleta = path.join(dir, item);
      try {
        const stats = fs.statSync(rutaCompleta);
        if (stats.isFile()) {
          const rutaRelativa = prefijo ? `${prefijo}/${item}` : item;
          archivos.add(rutaRelativa.trim().replace(/\\/g, '/'));
        } else if (stats.isDirectory()) {
          listarRecursivo(rutaCompleta, prefijo ? `${prefijo}/${item}` : item);
        }
      } catch (e) {}
    }
  }
  
  try {
    if (!fs.existsSync(config.carpetaLocal)) {
      fs.mkdirSync(config.carpetaLocal, { recursive: true });
      escribirLog(`📁 Carpeta local creada: ${config.carpetaLocal}`);
      return archivos;
    }
    
    listarRecursivo(config.carpetaLocal);
    escribirLog(`📋 Local: ${archivos.size} archivo(s) detectado(s)`);
    return archivos;
  } catch (error) {
    escribirLog(`❌ Error al leer carpeta local: ${error.message}`);
    return archivos;
  }
}

/**
 * Descarga un archivo específico del cloud usando rutaCompleta
 * @param {string} nombreArchivo - Nombre del archivo para ruta local
 * @param {string} rutaCloud - Ruta completa en el bucket (ej: Extraccion_excel_Validadas/archivo.xlsx)
 */
async function descargarArchivo(nombreArchivo, rutaCloud) {
  const rutaCloudFinal = rutaCloud || `${config.carpetaBucket}/${nombreArchivo}`;
  const maxReintentos = 3;
  
  for (let intento = 1; intento <= maxReintentos; intento++) {
    try {
      // Para archivos en subcarpetas, mantener estructura local
      const rutaRelativa = rutaCloudFinal.replace(config.carpetaBucket + '/', '').replace(config.carpetaBucket + '\\', '');
      const rutaLocal = path.join(config.carpetaLocal, rutaRelativa);
      
      // Crear subcarpetas si es necesario
      const dirLocal = path.dirname(rutaLocal);
      if (!fs.existsSync(dirLocal)) {
        fs.mkdirSync(dirLocal, { recursive: true });
      }
      
      escribirLog(`⬇️  Descargando: ${nombreArchivo} (intento ${intento}/${maxReintentos})`);
      
      // Eliminar archivo local si existe (para evitar corrupción)
      if (fs.existsSync(rutaLocal)) {
        try {
          fs.unlinkSync(rutaLocal);
        } catch (e) {
          escribirLog(`⚠️  No se pudo eliminar archivo existente antes de descargar: ${e.message}`);
        }
      }
      
      // Usar el método de descarga del storage con ruta completa
      const exito = storage.descargarArchivo(rutaCloudFinal, rutaLocal, null, { silencioso: true });
      
      if (exito) {
        // VALIDACIÓN: Verificar que el archivo se descargó correctamente
        await new Promise(resolve => setTimeout(resolve, 1000)); // Esperar 1 segundo
        
        if (fs.existsSync(rutaLocal)) {
          const stats = fs.statSync(rutaLocal);
          if (stats.size > 0) {
            escribirLog(`✅ Archivo descargado y validado: ${nombreArchivo} (${(stats.size / 1024).toFixed(2)} KB)`);
            return true;
          } else {
            escribirLog(`⚠️  Archivo descargado pero está vacío: ${nombreArchivo}`);
            if (intento < maxReintentos) {
              fs.unlinkSync(rutaLocal);
              await new Promise(resolve => setTimeout(resolve, 2000));
              continue;
            }
          }
        } else {
          escribirLog(`⚠️  Archivo no encontrado después de descargar: ${nombreArchivo}`);
          if (intento < maxReintentos) {
            await new Promise(resolve => setTimeout(resolve, 2000));
            continue;
          }
        }
      } else {
        escribirLog(`❌ Error al descargar (intento ${intento}/${maxReintentos}): ${nombreArchivo}`);
        if (intento < maxReintentos) {
          await new Promise(resolve => setTimeout(resolve, 2000));
          continue;
        }
      }
    } catch (error) {
      escribirLog(`❌ Error al descargar ${nombreArchivo} (intento ${intento}/${maxReintentos}): ${error.message}`);
      if (intento < maxReintentos) {
        await new Promise(resolve => setTimeout(resolve, 2000));
        continue;
      }
    }
  }
  
  escribirLog(`❌ No se pudo descargar después de ${maxReintentos} intentos: ${nombreArchivo}`);
  return false;
}

/**
 * Elimina un archivo local por nombre (solo raíz)
 */
function eliminarArchivoLocal(nombreArchivo) {
  return eliminarArchivoLocalPorRuta(path.join(config.carpetaLocal, nombreArchivo));
}

/**
 * Elimina un archivo local por ruta completa
 */
function eliminarArchivoLocalPorRuta(rutaLocal) {
  try {
    if (fs.existsSync(rutaLocal)) {
      fs.unlinkSync(rutaLocal);
      escribirLog(`🗑️  Archivo eliminado localmente: ${path.basename(rutaLocal)}`);
      return true;
    }
    return false;
  } catch (error) {
    escribirLog(`❌ Error al eliminar: ${error.message}`);
    return false;
  }
}

/**
 * Elimina archivos locales que ya no existen en cloud
 * REGLA: C:\Extraccion_excel_Validadas = espejo exacto de Google Cloud (mismos archivos)
 */
async function eliminarArchivosHuerfanos(archivosCloud, archivosLocal) {
  if (archivosCloud.size === 0) return 0; // No eliminar si no pudimos leer cloud (evitar borrar todo por error)
  const normalizar = (n) => (n || '').trim().toLowerCase().replace(/\\/g, '/');
  const cloudKeys = new Set(archivosCloud.keys());
  const aEliminar = [];
  archivosLocal.forEach(rutaRelativa => {
    if (!cloudKeys.has(normalizar(rutaRelativa))) aEliminar.push(rutaRelativa);
  });
  if (aEliminar.length === 0) return 0;
  escribirLog(`🗑️  Eliminando ${aEliminar.length} archivo(s) local(es) que ya no están en cloud...`);
  for (const rutaRelativa of aEliminar) {
    const rutaLocal = path.join(config.carpetaLocal, rutaRelativa.replace(/\//g, path.sep));
    try {
      if (fs.existsSync(rutaLocal) && fs.statSync(rutaLocal).isFile()) {
        fs.unlinkSync(rutaLocal);
        escribirLog(`   ✓ Eliminado: ${path.basename(rutaLocal)}`);
      }
    } catch (e) {
      escribirLog(`   ✗ Error: ${path.basename(rutaLocal)} - ${e.message}`);
    }
    await new Promise(r => setTimeout(r, 100));
  }
  eliminarCarpetasVacias(config.carpetaLocal);
  escribirLog(`✅ ${aEliminar.length} archivo(s) eliminado(s) localmente`);
  return aEliminar.length;
}

function eliminarCarpetasVacias(dir) {
  if (!fs.existsSync(dir)) return;
  try {
    const items = fs.readdirSync(dir);
    for (const item of items) {
      const ruta = path.join(dir, item);
      if (fs.statSync(ruta).isDirectory()) {
        eliminarCarpetasVacias(ruta);
        if (fs.readdirSync(ruta).length === 0) fs.rmdirSync(ruta);
      }
    }
  } catch (e) {}
}

/**
 * Lanza el bot (index.js) cuando hay al menos 1 Excel pendiente en la carpeta local.
 * Pendiente = existe en disco y no está "solo" en caché de clasificados: si el objeto
 * sigue en Extraccion_excel_Validadas en el bucket, siempre cuenta como pendiente.
 *
 * Orden: primero se lee la carpeta local; si hay ≥1 Excel, se refrescan entrada GCS y
 * caché de clasificados de inmediato (sin esperar el intervalo de 10 s).
 */
async function verificarYDispararBotSiCorresponde() {
  if (String(process.env.BOT_DESACTIVAR_LANZAMIENTO_AUTOMATICO || '').trim() === '1') {
    _logRazonNoBotSiCorresponde(
      '⏸️  Bot automático desactivado: en .env tiene BOT_DESACTIVAR_LANZAMIENTO_AUTOMATICO=1. Ponga 0 para que se ejecute index.js al haber 1 Excel pendiente.',
      'env-desactivar-lanzamiento'
    );
    return;
  }
  if (verificacionBotEnCurso) {
    if (!_disparoBotReintentoPendiente) {
      _disparoBotReintentoPendiente = true;
      setTimeout(() => {
        _disparoBotReintentoPendiente = false;
        verificarYDispararBotSiCorresponde().catch((e) =>
          escribirLog(`⚠️  Reintento disparo bot: ${e.message}`)
        );
      }, 150);
    }
    return;
  }
  verificacionBotEnCurso = true;
  try {
    if (botProceso && !botProceso.killed) {
      return;
    }

    if (hayInstanciaIndexConcarActiva()) {
      _logRazonNoBotSiCorresponde(
        '⏸️ Bot no lanzado: ya hay un proceso **node index.js** en ejecución (prueba manual u otra ventana). Cierre ese bot antes de que la sync dispare otro.',
        'index-instancia-activa'
      );
      return;
    }

    if (_botLoteLockIndicaBotEnCurso()) {
      _logRazonNoBotSiCorresponde(
        '⏸️ Bot no lanzado: candado global activo (otro lote en curso o reserva reciente de otro proceso).',
        'lock-global'
      );
      return;
    }

    if (!fs.existsSync(config.carpetaLocal)) return;
    const items = fs.readdirSync(config.carpetaLocal);
    const excelInfo = [];
    for (const nombre of items) {
      if (!nombre || nombre.startsWith('~$') || nombre.startsWith('.')) continue;
      const lower = nombre.toLowerCase();
      if (!lower.endsWith('.xlsx') && !lower.endsWith('.xls')) continue;
      const ruta = path.join(config.carpetaLocal, nombre);
      try {
        const stats = fs.statSync(ruta);
        if (stats.isFile()) {
          excelInfo.push({ nombre, mtimeMs: stats.mtimeMs });
        }
      } catch (e) {}
    }

    if (excelInfo.length === 0) return;

    excelInfo.sort((a, b) => b.mtimeMs - a.mtimeMs);

    const ahora = Date.now();
    if (excelInfo.length >= 1) {
      _ultimaRefrescoEntradaCloudMs = 0;
      _refrescarNombresEnCarpetaEntradaCloud();
      await actualizarNombresProcesados();
      _ultimaActualizacionClasificadosMs = ahora;
    } else if (ahora - _ultimaActualizacionClasificadosMs >= ACTUALIZAR_CLASIFICADOS_CADA_MS) {
      await actualizarNombresProcesados();
      _ultimaActualizacionClasificadosMs = ahora;
    }

    if (excelInfo.length >= 1) {
      _ultimaRefrescoEntradaCloudMs = 0;
    }
    _refrescarNombresEnCarpetaEntradaCloudThrottled();

    // Regla actual: dispara con 1 pendiente (modo prueba mantiene >=1 también).
    const pendientes = excelInfo.filter((e) => !_nombreYaClasificado(e.nombre));
    const minPendientesParaDisparo = 1;
    if (pendientes.length < minPendientesParaDisparo) {
      const nLoc = excelInfo.length;
      const nPend = pendientes.length;
      if (nLoc >= 1 && nPend === 0) {
        _logRazonNoBotSiCorresponde(
          `⏸️ Hay ${nLoc} Excel en disco pero **ninguno cuenta como pendiente**: los nombres coinciden con caché de procesados/no_procesados y gsutil no lista esos archivos en **${config.carpetaBucket}** en el bucket (revisar sync y credenciales). Si acaban de subir, espere ~1 s y revise sincronizacion-permanente.log.`,
          'lote-todos-clasificados'
        );
      }
      return;
    }

    const elegidos = config.procesarTodosPendientes ? pendientes : pendientes.slice(0, 1);
    const nombres = elegidos.map((e) => e.nombre);
    const firmaLote = [...nombres].sort((a, b) => a.localeCompare(b)).join('|').toLowerCase();
    const envArchivos = nombres.join('|');

    if (
      firmaLote &&
      firmaLote === firmaUltimoDisparoBot &&
      Date.now() - msUltimoDisparoBot < BLOQUEO_REPETICION_LOTE_MS
    ) {
      _logRazonNoBotSiCorresponde(
        `⏸️  Bloqueo anti-duplicado: el mismo lote (${nombres.join(' + ')}) ya se lanzó hace menos de ${Math.floor(
          BLOQUEO_REPETICION_LOTE_MS / 60000
        )} min.`,
        `lote-duplicado:${firmaLote}`
      );
      return;
    }

    if (config.procesarTodosPendientes) {
      escribirLog(
        `🚀 Modo prueba activo: se procesarán TODOS los pendientes (${nombres.length} archivo(s)) en una ejecución.`
      );
    } else {
      escribirLog(`🚀 Hay 1 archivo pendiente: "${nombres[0]}". Lanzando bot (una ejecución)...`);
    }

    if (!_tryAcquireBotLoteLock(nombres)) {
      escribirLog('⏸️  No se pudo reservar el lote (otro proceso/sync ya tiene el turno).');
      return;
    }

    if (botProceso && !botProceso.killed) {
      _releaseBotLoteLockForOwner();
      return;
    }

    const runId = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

    try {
      botProceso = spawn('node', ['index.js'], {
        cwd: __dirname,
        detached: false,
        stdio: ['ignore', 'ignore', 'ignore'],
        env: {
          ...process.env,
          BOT_ARCHIVOS_OBJETIVO: envArchivos,
          BOT_RUN_ID: runId,
        },
      });

      if (!botProceso || !botProceso.pid) {
        escribirLog('❌ Spawn del bot no devolvió PID.');
        _releaseBotLoteLockForOwner();
        return;
      }

      _updateBotLoteLockChild(botProceso.pid, runId, nombres);
    } catch (spawnErr) {
      escribirLog(`❌ Error al spawn index.js: ${spawnErr.message}`);
      _releaseBotLoteLockForOwner();
      botProceso = null;
      return;
    }

    firmaUltimoDisparoBot = firmaLote;
    msUltimoDisparoBot = Date.now();

    botProceso.on('exit', (code) => {
      escribirLog(`✅ Bot (index.js) finalizado con código ${code}.`);
      botProceso = null;
      _releaseBotLoteLockForOwner();
      escribirLog('🔓 Candado global de lote liberado.');

      if (code === 0) {
        const clasificacion = _leerReporteLoteAutomatico(runId, nombres);
        if (!clasificacion) {
          escribirLog('⚠️  No se encontró reporte de lote; por seguridad se clasifica el lote completo como error.');
        }
        for (const nombreArchivo of nombres) {
          const estado = clasificacion ? (clasificacion.get(nombreArchivo) || 'error') : 'error';
          _moverArchivoCloudSegunEstado(nombreArchivo, estado);
        }
        _logSituacionCarpetaExtraccionEnCloud('Después de mover el lote en GCS');
      }
    });
  } catch (error) {
    escribirLog(`❌ Error al intentar lanzar bot automático: ${error.message}`);
    _releaseBotLoteLockForOwner();
  } finally {
    verificacionBotEnCurso = false;
  }
}

/**
 * Sincroniza archivos: un solo rsync por ciclo (eficiente).
 * Si rsync tiene éxito, local ya es espejo de cloud → no listar ni borrar nada más.
 * Fallback (listar cloud + local, borrar huérfanos, descargar nuevos) solo si rsync falla.
 */
async function sincronizarArchivos() {
  if (ejecutando) return;
  ejecutando = true;

  try {
    if (!fs.existsSync(config.carpetaLocal)) {
      fs.mkdirSync(config.carpetaLocal, { recursive: true });
      escribirLog(`📁 Carpeta local creada: ${config.carpetaLocal}`);
    }

    // FASE ÚNICA EFICIENTE: rsync hace local = copia exacta de cloud (solo transfiere diferencias)
    const resultadoRsync = storage.sincronizarBucketALocal(
      config.carpetaBucket,
      config.carpetaLocal,
      null,
      { timeout: 120000 }
    );

    if (resultadoRsync.exito) {
      cicloExitosoConsecutivo++;
      contadorReintentos = 0;
      erroresConsecutivos = 0;

      // Cada N ciclos: verificar que no falte nada en local (por si rsync no trajo un archivo nuevo)
      const cada = config.verificarCoherenciaCada || 0;
      if (cada > 0 && cicloExitosoConsecutivo % cada === 0) {
        const archivosCloud = await obtenerListaArchivosCloud();
        let archivosLocal = obtenerListaArchivosLocal();
        const normalizar = (n) => (n || '').trim().toLowerCase().replace(/\\/g, '/');
        const localKeys = new Set([...archivosLocal].map(normalizar));
        const faltantes = [];
        archivosCloud.forEach((info, clave) => {
          if (!localKeys.has(clave)) faltantes.push(info);
        });
        if (faltantes.length > 0) {
          escribirLog(`🔍 Coherencia: ${faltantes.length} archivo(s) en cloud sin local — descargando...`);
          for (const info of faltantes) {
            await descargarArchivo(info.nombre, info.rutaCompleta);
            await new Promise(r => setTimeout(r, config.intervaloDescarga));
          }
        }
      }

      if (config.logCadaNCiclos > 0 && cicloExitosoConsecutivo % config.logCadaNCiclos === 0) {
        const nLocal = obtenerListaArchivosLocal().size;
        escribirLog(`✅ Sync OK (${nLocal} archivo(s) en C:) — ciclo ${cicloExitosoConsecutivo}`);
      }

      // Después de rsync: comprobar disparo con 1 archivo; segunda pasada en el siguiente tick por si el disco aún estaba escribiendo
      await verificarYDispararBotSiCorresponde();
      setImmediate(() => {
        verificarYDispararBotSiCorresponde().catch((e) =>
          escribirLog(`⚠️  Post-sync bot (tick): ${e.message}`)
        );
      });
      return;
    }

    // FALLBACK: rsync falló → listar cloud y local, eliminar huérfanos, descargar nuevos
    cicloExitosoConsecutivo = 0;
    escribirLog(`⚠️  Rsync falló (${resultadoRsync.error}). Usando fallback: listar + descargar/eliminar.`);

    const archivosCloud = await obtenerListaArchivosCloud();
    let archivosLocal = obtenerListaArchivosLocal();
    await eliminarArchivosHuerfanos(archivosCloud, archivosLocal);

    archivosLocal = obtenerListaArchivosLocal();
    const normalizar = (n) => (n || '').trim().toLowerCase().replace(/\\/g, '/');
    const localKeys = new Set([...archivosLocal].map(normalizar));
    const archivosNuevos = [];
    archivosCloud.forEach((info, clave) => {
      if (!localKeys.has(clave)) archivosNuevos.push(info);
    });
    if (archivosNuevos.length > 0) {
      escribirLog(`🔍 Descargando ${archivosNuevos.length} archivo(s) individualmente...`);
      for (const info of archivosNuevos) {
        await descargarArchivo(info.nombre, info.rutaCompleta);
        await new Promise(r => setTimeout(r, config.intervaloDescarga));
      }
    }

    const localActual = obtenerListaArchivosLocal();
    escribirLog(`✅ Fallback completado (${archivosCloud.size} cloud, ${localActual.size} local)`);
    ultimaListaArchivos = new Map(archivosCloud);
    contadorReintentos = 0;
    erroresConsecutivos = 0;

    // También después del fallback, comprobar si corresponde lanzar el bot
    await verificarYDispararBotSiCorresponde();
    setImmediate(() => {
      verificarYDispararBotSiCorresponde().catch((e) =>
        escribirLog(`⚠️  Post-sync bot (tick): ${e.message}`)
      );
    });
    return;
  } catch (error) {
    escribirLog(`❌ Error en sincronización: ${error.message}`);
    contadorReintentos++;
    cicloExitosoConsecutivo = 0;

    if (contadorReintentos >= config.maxReintentos) {
      escribirLog(`⚠️  Muchos errores consecutivos (${contadorReintentos}). Reinicializando conexión...`);
      await reinicializarConexion();
      contadorReintentos = 0;
    }
  } finally {
    _escribirSyncLock('cycle');
    ejecutando = false;
  }
}

/**
 * Reinicializa la conexión con Google Cloud
 */
async function reinicializarConexion() {
  try {
    escribirLog('🔄 Reinicializando conexión con Google Cloud Storage...');
    
    storage = new GCSStorage({
      projectId: config.projectId,
      bucketName: config.bucketName,
      sdkPath: config.sdkPath
    });
    
    const inicializado = await storage.inicializar();
    if (inicializado) {
      escribirLog('✅ Conexión reinicializada exitosamente');
      return true;
    } else {
      escribirLog('❌ No se pudo reinicializar la conexión');
      return false;
    }
  } catch (error) {
    escribirLog(`❌ Error al reinicializar conexión: ${error.message}`);
    return false;
  }
}

/**
 * Función principal
 */
async function iniciar() {
  // Evitar múltiples instancias reales (por PID), no solo por timestamp.
  if (_hayOtraSyncActiva()) {
    escribirLog('⚠️  Otra instancia de sincronización ya está ejecutándose. Saliendo.');
    process.exit(0);
  }
  
  escribirLog('='.repeat(70));
  escribirLog('🔄 SINCRONIZACIÓN PERMANENTE - Extraccion_excel_Validadas');
  escribirLog('='.repeat(70));
  escribirLog(`📂 Carpeta local: ${config.carpetaLocal}`);
  escribirLog(`☁️  Carpeta cloud: gs://${config.bucketName}/${config.carpetaBucket}`);
  escribirLog(`📋 Sube archivos a esa carpeta en Cloud → aparecen en C:\\Extraccion_excel_Validadas`);
  escribirLog(`⏱️  Intervalo sync: ${config.intervaloVerificacion / 1000} s | Revisión lote: ${config.intervaloRevisionLoteRapida} ms + watcher`);
  escribirLog(
    `💡 El bot (index.js) solo lo lanza ESTE proceso. Si solo copió archivos y nada ocurre: ejecute sincronizacion-permanente.js o el watchdog, y .env → SINCRONIZACION_AUTOMATICA=1.\n`
  );

  // Inicializar storage
  storage = new GCSStorage({
    projectId: config.projectId,
    bucketName: config.bucketName,
    sdkPath: config.sdkPath
  });

  const inicializado = await storage.inicializar();
  if (!inicializado) {
    escribirLog('❌ No se pudo inicializar la conexión. Reintentando en 10 segundos...');
    setTimeout(() => iniciar(), config.tiempoEsperaReintento);
    return;
  }

  await actualizarNombresProcesados();
  escribirLog(`📋 Archivos ya en Archivos_procesados (cloud): ${nombresProcesados.size} nombre(s) conocido(s).`);
  escribirLog(`📋 Archivos ya en Archivos_No_procesados (cloud): ${nombresNoProcesados.size} nombre(s) conocido(s).`);

  // Crear carpeta local si no existe
  if (!fs.existsSync(config.carpetaLocal)) {
    fs.mkdirSync(config.carpetaLocal, { recursive: true });
    escribirLog(`✅ Carpeta local creada: ${config.carpetaLocal}\n`);
  }

  // Sincronización inicial
  escribirLog(`🚀 Iniciando sincronización inicial...\n`);
  await sincronizarArchivos();

  _iniciarWatcherCarpetaLocal();

  // Sincronización periódica
  intervalo = setInterval(async () => {
    if (procesoActivo) {
      await sincronizarArchivos();
    }
  }, config.intervaloVerificacion);

  // Revisión rápida del lote: reduce latencia de disparo sin esperar todo el ciclo de sync.
  intervaloRevisionLote = setInterval(async () => {
    if (procesoActivo) {
      await verificarYDispararBotSiCorresponde();
    }
  }, config.intervaloRevisionLoteRapida);

  // Escribir lock con PID/heartbeat para evitar duplicados robustamente.
  _escribirSyncLock('startup');
  
  escribirLog(`✅ Sincronización permanente iniciada. Verificando cada ${config.intervaloVerificacion / 1000} segundos.\n`);
}

/**
 * Detiene la sincronización
 */
function detener() {
  procesoActivo = false;
  if (intervalo) {
    clearInterval(intervalo);
    intervalo = null;
  }
  if (intervaloRevisionLote) {
    clearInterval(intervaloRevisionLote);
    intervaloRevisionLote = null;
  }
  if (watchDebounceTimer) {
    clearTimeout(watchDebounceTimer);
    watchDebounceTimer = null;
  }
  if (carpetaWatcher) {
    try {
      carpetaWatcher.close();
    } catch (_) {}
    carpetaWatcher = null;
  }
  _liberarSyncLockSiOwner();
  escribirLog('👋 Sincronización detenida');
}

// Manejar cierre
process.on('SIGINT', () => {
  escribirLog('\n\n👋 Deteniendo sincronización permanente...');
  detener();
  process.exit(0);
});

process.on('SIGTERM', () => {
  escribirLog('\n\n👋 Deteniendo sincronización permanente...');
  detener();
  process.exit(0);
});

// Máximo de errores consecutivos antes de reinicio completo
const maxErroresConsecutivos = 10;

// Función para reiniciar completamente el proceso
function reiniciarProceso() {
  escribirLog('🔄 Reiniciando proceso completo...');
  detener();
  setTimeout(() => {
    escribirLog('🚀 Iniciando nuevo ciclo...');
    erroresConsecutivos = 0;
    iniciar().catch(error => {
      escribirLog(`❌ Error al reiniciar: ${error.message}`);
      setTimeout(() => reiniciarProceso(), config.tiempoEsperaReintento);
    });
  }, 2000);
}

// Manejar errores no capturados
process.on('unhandledRejection', (error) => {
  escribirLog(`❌ Error no manejado: ${error.message}`);
  escribirLog(`Stack: ${error.stack}`);
  erroresConsecutivos++;
  
  if (erroresConsecutivos >= maxErroresConsecutivos) {
    escribirLog(`⚠️  Muchos errores consecutivos (${erroresConsecutivos}). Reiniciando proceso...`);
    reiniciarProceso();
  }
});

process.on('uncaughtException', (error) => {
  escribirLog(`❌ Excepción no capturada: ${error.message}`);
  escribirLog(`Stack: ${error.stack}`);
  erroresConsecutivos++;
  
  // No salir, intentar continuar
  if (erroresConsecutivos >= maxErroresConsecutivos) {
    escribirLog(`⚠️  Muchos errores consecutivos (${erroresConsecutivos}). Reiniciando proceso...`);
    reiniciarProceso();
  } else {
    setTimeout(() => {
      escribirLog('🔄 Reintentando después de error...');
      iniciar();
    }, config.tiempoEsperaReintento);
  }
});

// Verificar periódicamente que el proceso esté activo
let verificacionActiva = setInterval(() => {
  if (!procesoActivo) {
    escribirLog('⚠️  Proceso marcado como inactivo. Reiniciando...');
    reiniciarProceso();
  }
}, 60000); // Verificar cada minuto

// Ejecutar
iniciar().catch(error => {
  escribirLog(`❌ Error fatal al iniciar: ${error.message}`);
  escribirLog(`Stack: ${error.stack}`);
  erroresConsecutivos++;
  
  // Reintentar después de un tiempo
  setTimeout(() => {
    escribirLog('🔄 Reintentando inicio después de error fatal...');
    iniciar().catch(err => {
      if (erroresConsecutivos >= maxErroresConsecutivos) {
        escribirLog(`⚠️  Muchos errores al iniciar. Reiniciando proceso completo...`);
        reiniciarProceso();
      } else {
        escribirLog(`❌ Error persistente. Reintentando en ${config.tiempoEsperaReintento / 1000} segundos...`);
        setTimeout(() => iniciar(), config.tiempoEsperaReintento);
      }
    });
  }, config.tiempoEsperaReintento);
});
