/**
 * Punto de entrada del Bot CONCAR
 *
 * Inicializa el bot, verifica requisitos (PowerShell, carpeta) y ejecuta
 * el flujo: abrir CONCAR, login, selección de compañía y navegación a
 * Utilitarios para importación de archivos Excel.
 */

const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '.env'), override: true });

const Bot = require('./bot');
const config = require('./config');
const instanciaLock = require('./bot-concar-instance-lock');

const BANNER = `
╔══════════════════════════════════════════════════════════════╗
║                    BOT CONCAR v1.0.0                         ║
║     Automatización de login e importación masiva Excel       ║
╚══════════════════════════════════════════════════════════════╝
`;

async function main() {
  const lockResult = instanciaLock.acquire();
  if (!lockResult.ok) {
    console.error('\n❌ ' + lockResult.message);
    process.exit(1);
  }
  process.on('exit', () => instanciaLock.release());

  const bot = new Bot();

  // Archivos objetivo desde sincronización automática (1 archivo = una ejecución)
  const archivosObjetivoEnv = process.env.BOT_ARCHIVOS_OBJETIVO;
  const archivoObjetivoEnv = process.env.BOT_ARCHIVO_OBJETIVO;
  let esEjecucionAutomatica = false;

  if (archivosObjetivoEnv && typeof archivosObjetivoEnv === 'string' && archivosObjetivoEnv.trim()) {
    const lista = archivosObjetivoEnv
      .split('|')
      .map((s) => s.trim())
      .filter(Boolean);
    if (lista.length > 0) {
      bot.archivosObjetivoExtraccionExcel = lista;
      esEjecucionAutomatica = true;
      bot.modoLoteAutomaticoDosExcel = true;
      console.log('📂 Archivos objetivo (sincronización automática):');
      lista.forEach((n, i) => console.log(`   ${i + 1}. ${n}`));
      console.log('');
    }
  } else if (archivoObjetivoEnv && typeof archivoObjetivoEnv === 'string' && archivoObjetivoEnv.trim()) {
    const nombre = archivoObjetivoEnv.trim();
    bot.archivosObjetivoExtraccionExcel = [nombre];
    esEjecucionAutomatica = true;
    bot.modoLoteAutomaticoDosExcel = true;
    console.log('📂 Archivo objetivo recibido desde sincronización:');
    console.log(`   1. ${nombre}\n`);
  }

  if ((process.env.BOT_ARCHIVOS_OBJETIVO || '').trim()) {
    console.log(
      '📌 BOT_ARCHIVOS_OBJETIVO está definido: se intentarán esos nombres primero; si no están en la carpeta, el bot usará los archivos pendientes (ver mensajes en consola).'
    );
    console.log('');
  }

  process.on('unhandledRejection', (reason, promise) => {
    console.error('❌ Error no manejado (unhandledRejection):', reason);
    if (reason instanceof Error) console.error('Stack:', reason.stack);
  });

  process.on('uncaughtException', (error) => {
    console.error('❌ Excepción no capturada:', error.message);
    console.error('Stack:', error.stack);
    setTimeout(() => {
      console.error('⚠️  El proceso se cerrará en 10 segundos...');
      setTimeout(() => process.exit(1), 10000);
    }, 1000);
  });

  process.on('SIGTERM', () => console.log('\n⚠️  Recibida señal SIGTERM. Continuando...'));
  process.on('SIGHUP', () => console.log('\n⚠️  Recibida señal SIGHUP. Continuando...'));

  try {
    console.log(BANNER);

    if (config.ejercicioAnio != null) {
      bot.ejercicioAnio = config.ejercicioAnio;
    }

    const powershellOk = bot.verificarPowerShell();
    if (!powershellOk) {
      console.error('❌ PowerShell no está disponible o está bloqueado.');
      console.error('   Compruebe: instalación, antivirus y permisos de ejecución de scripts.');
      process.exit(1);
    }

    if (!bot.carpetaConectada) {
      console.log('───────────────────────────────────────────────────────────────');
      console.log('📁 Verificando conexión con carpeta de trabajo');
      console.log('───────────────────────────────────────────────────────────────');
      const carpetaInicializada = bot.inicializarCarpetaExtraccionExcel();
      if (!carpetaInicializada) {
        console.error('❌ No se pudo establecer la conexión con C:\\Extraccion_excel_Validadas');
        console.error('   El bot continuará; pueden aparecer errores más adelante.');
      } else {
        console.log('✅ Carpeta C:\\Extraccion_excel_Validadas lista.');
      }
      console.log('───────────────────────────────────────────────────────────────\n');
    } else {
      console.log('✅ Conectado a C:\\Extraccion_excel_Validadas\n');
    }

    if (esEjecucionAutomatica) {
      const nExcel = bot.contarArchivosExcelParaLoteAutomatico();
      if (nExcel !== 1) {
        console.log('───────────────────────────────────────────────────────────────');
        console.log(
          `🔕 Ejecución automática cancelada: en ${bot.carpetaExtraccionExcel} debe existir exactamente **1 archivo Excel** (.xlsx o .xls; no se cuentan ~$ ni otros tipos). Ahora hay ${nExcel}.`
        );
        console.log('   El bot no se iniciará; no se abrirá CONCAR.');
        console.log('───────────────────────────────────────────────────────────────\n');
        process.exit(0);
      }
    }

    await bot.ejecutarAplicacion(config.rutaAplicacion);
    console.log('⏳ Esperando inicio de la aplicación...');
    await new Promise((r) => setTimeout(r, 800));
    console.log('✅ Iniciando login...\n');

    await bot.completarLogin(
      config.login.tituloVentana,
      config.login.usuario,
      config.login.password
    );

    await bot.seleccionarCompania(config.login.tituloVentana);

    console.log('───────────────────────────────────────────────────────────────');
    console.log('📂 Fase 2: Navegación a Utilitarios');
    console.log('───────────────────────────────────────────────────────────────');
    await bot.navegarAUtilitarios(config.login.tituloVentana);

    console.log('───────────────────────────────────────────────────────────────');
    console.log('✅ Proceso completado correctamente');
    console.log('───────────────────────────────────────────────────────────────');

    if (esEjecucionAutomatica) {
      console.log('🔚 Ejecución automática: cerrando aplicación CONCAR y saliendo...');
      try {
        await bot.cerrar();
      } catch (e) {
        console.error('Error al cerrar bot automáticamente:', e.message);
      }
      process.exit(0);
    } else {
      console.log('Presione Ctrl+C para cerrar.\n');

      process.on('SIGINT', async () => {
        console.log('\n🛑 Cerrando bot...');
        await bot.cerrar();
        process.exit(0);
      });

      await new Promise(() => {});
    }
  } catch (error) {
    console.error('❌ Error en ejecución:', error.message);
    console.error(error.stack);
    try {
      await bot.cerrar();
    } catch (e) {
      console.error('Error al cerrar bot:', e.message);
    }
    await new Promise((r) => setTimeout(r, 5000));
    process.exit(1);
  }
}

main();
