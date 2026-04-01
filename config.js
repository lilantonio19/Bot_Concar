/**
 * Configuración del Bot CONCAR
 *
 * Centraliza rutas, credenciales y parámetros del sistema CONCAR.
 * No versionar credenciales reales en entornos compartidos; usar variables
 * de entorno o archivo .env si se despliega en varios equipos.
 */

module.exports = {
  /** Ruta del ejecutable de CONCAR en este equipo */
  rutaAplicacion: 'C:\\Concar80\\CTMENUW.exe',

  /** Año de ejercicio fiscal a seleccionar en la ventana de compañía (Ejercicio) */
  ejercicioAnio: 2025,

  /** Credenciales y opciones de login en CONCAR */
  login: {
    tituloVentana: 'Contabilidad Concar',
    usuario: 'SIST',
    password: 'NORTON',
    timeout: 30000,
  },
};
