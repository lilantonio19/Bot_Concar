/**
 * Un solo proceso index.js a la vez (evita dos CONCAR / dos robots desordenados).
 * Archivo: .bot-concar-index.lock (JSON con pid, startedAt).
 *
 * Candado desactivado por defecto (varias `node index.js` permitidas).
 * Para volver a una sola instancia: `BOT_CONCAR_UNA_INSTANCIA=1` al arrancar.
 */

const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

const LOCK_PATH = path.join(__dirname, '.bot-concar-index.lock');
const LOCK_MAX_AGE_MS = 4 * 60 * 60 * 1000; // 4 h — candado zombie

const SINGLE_INSTANCE_LOCK_HABILITADO =
  String(process.env.BOT_CONCAR_UNA_INSTANCIA || '').trim() === '1';

function _leerLock() {
  try {
    return JSON.parse(fs.readFileSync(LOCK_PATH, 'utf8'));
  } catch {
    return null;
  }
}

/** Windows: ¿existe el proceso con ese PID? */
function _pidVivo(pid) {
  if (!pid || pid < 1) return false;
  if (process.platform !== 'win32') {
    try {
      process.kill(pid, 0);
      return true;
    } catch (e) {
      return e.code === 'EPERM';
    }
  }
  try {
    const out = execSync(`tasklist /FI "PID eq ${pid}" /NH`, {
      encoding: 'utf8',
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    const s = String(out).trim();
    if (!s) return false;
    if (/INFO:\s*No tasks/i.test(s)) return false;
    if (/no hay tareas/i.test(s)) return false;
    if (/no se encontr/i.test(s)) return false;
    return true;
  } catch {
    return false;
  }
}

/**
 * Para sincronización: ¿hay un index.js (manual o automático) con candado vivo?
 */
function hayInstanciaIndexConcarActiva() {
  if (!SINGLE_INSTANCE_LOCK_HABILITADO) return false;
  if (!fs.existsSync(LOCK_PATH)) return false;
  const data = _leerLock();
  if (!data || typeof data.pid !== 'number') {
    try {
      fs.unlinkSync(LOCK_PATH);
    } catch (_) {}
    return false;
  }
  const age = Date.now() - (data.startedAt || 0);
  if (age > LOCK_MAX_AGE_MS) {
    try {
      fs.unlinkSync(LOCK_PATH);
    } catch (_) {}
    return false;
  }
  const vivo = _pidVivo(data.pid);
  if (!vivo) {
    try {
      fs.unlinkSync(LOCK_PATH);
    } catch (_) {}
    return false;
  }
  return true;
}

/**
 * Intenta crear el candado para este proceso (index.js).
 */
function acquire() {
  if (!SINGLE_INSTANCE_LOCK_HABILITADO) {
    return { ok: true };
  }
  const myPid = process.pid;
  const now = Date.now();

  if (fs.existsSync(LOCK_PATH)) {
    const data = _leerLock();
    if (data && typeof data.pid === 'number') {
      const age = now - (data.startedAt || 0);
      if (age < LOCK_MAX_AGE_MS && _pidVivo(data.pid)) {
        return {
          ok: false,
          message:
            `Ya hay otro Bot CONCAR en ejecución (PID ${data.pid}).\n` +
            `   Cierre esa ventana de consola, o ejecute: detener-bot-concar.bat\n` +
            `   No abra dos veces node index.js ni mezcle con sync mientras el otro sigue activo.`,
        };
      }
    }
    try {
      fs.unlinkSync(LOCK_PATH);
    } catch (_) {}
  }

  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const fd = fs.openSync(LOCK_PATH, 'wx');
      const payload = JSON.stringify({
        pid: myPid,
        startedAt: now,
      });
      fs.writeSync(fd, payload, 'utf8');
      fs.closeSync(fd);
      return { ok: true };
    } catch (e) {
      if (e.code === 'EEXIST') {
        const data = _leerLock();
        if (data && typeof data.pid === 'number' && _pidVivo(data.pid)) {
          return {
            ok: false,
            message:
              `Otro proceso acaba de adquirir el candado (PID ${data.pid}).\n` +
              `   Espere unos segundos o cierre el otro Bot CONCAR.`,
          };
        }
        try {
          fs.unlinkSync(LOCK_PATH);
        } catch (_) {}
        continue;
      }
      return { ok: false, message: `No se pudo crear candado: ${e.message}` };
    }
  }
  return { ok: false, message: 'No se pudo adquirir candado tras varios intentos.' };
}

function release() {
  try {
    if (!SINGLE_INSTANCE_LOCK_HABILITADO) return;
    if (!fs.existsSync(LOCK_PATH)) return;
    const data = _leerLock();
    if (data && data.pid === process.pid) {
      fs.unlinkSync(LOCK_PATH);
    }
  } catch (_) {}
}

module.exports = {
  LOCK_PATH,
  acquire,
  release,
  hayInstanciaIndexConcarActiva,
};
