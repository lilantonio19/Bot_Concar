/**
 * Solo un INTERRUPTOR (on/off). No elimina ni modifica la lógica de lotes ni de sync.
 *
 * En .env: SINCRONIZACION_AUTOMATICA=0 → los scripts de sync/watchdog salen al inicio
 *          sin ejecutar bucles (para pruebas manuales con node index.js).
 * Sin variable o =1 → comportamiento normal (sync + disparo de lotes como siempre).
 */
require('dotenv').config({
  path: require('path').join(__dirname, '.env'),
  override: true,
});

function sincronizacionAutomaticaActiva() {
  const v = (process.env.SINCRONIZACION_AUTOMATICA || '').trim().toLowerCase();
  if (v === '0' || v === 'false' || v === 'no' || v === 'off' || v === 'manual') {
    return false;
  }
  if (v === '1' || v === 'true' || v === 'yes' || v === 'on') {
    return true;
  }
  return true;
}

module.exports = { sincronizacionAutomaticaActiva };
