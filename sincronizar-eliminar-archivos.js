const GCSStorage = require('./gcs-storage');
const fs = require('fs');
const path = require('path');

// Configuración
const config = {
  projectId: 'pioneering-rex-471016-m3',
  bucketName: 'stage_cifra_agente-contabl',
  carpetaBucket: 'Extraccion_excel',
  carpetaLocal: 'C:\\Extraccion_excel',
  sdkPath: 'C:\\Users\\Usuario\\AppData\\Local\\Google\\Cloud SDK\\google-cloud-sdk'
};

let storage = null;

/**
 * Obtiene la lista de archivos del bucket
 */
async function obtenerListaArchivosCloud() {
  try {
    const estructura = storage.listarContenidoBucket(null, config.carpetaBucket, { silencioso: true });
    if (!estructura) {
      return new Set();
    }
    
    const archivos = estructura.archivos
      .map(a => a.nombre)
      .filter(nombre => nombre && nombre.trim() !== '');
    
    return new Set(archivos);
  } catch (error) {
    console.error(`❌ Error al obtener lista de archivos: ${error.message}`);
    return new Set();
  }
}

/**
 * Obtiene la lista de archivos locales
 */
function obtenerListaArchivosLocal() {
  try {
    if (!fs.existsSync(config.carpetaLocal)) {
      console.log(`⚠️  La carpeta local no existe: ${config.carpetaLocal}`);
      return new Set();
    }
    
    const archivos = fs.readdirSync(config.carpetaLocal)
      .filter(archivo => {
        const rutaCompleta = path.join(config.carpetaLocal, archivo);
        return fs.statSync(rutaCompleta).isFile();
      });
    
    return new Set(archivos);
  } catch (error) {
    console.error(`❌ Error al leer carpeta local: ${error.message}`);
    return new Set();
  }
}

/**
 * Elimina un archivo local
 */
function eliminarArchivoLocal(nombreArchivo) {
  try {
    const rutaLocal = path.join(config.carpetaLocal, nombreArchivo);
    
    if (fs.existsSync(rutaLocal)) {
      fs.unlinkSync(rutaLocal);
      console.log(`🗑️  Archivo eliminado: ${nombreArchivo}`);
      return true;
    } else {
      console.log(`⚠️  Archivo no encontrado: ${nombreArchivo}`);
      return false;
    }
  } catch (error) {
    console.error(`❌ Error al eliminar archivo ${nombreArchivo}: ${error.message}`);
    return false;
  }
}

/**
 * Función principal
 */
async function main() {
  console.log('═══════════════════════════════════════════════════════');
  console.log('🔄 SINCRONIZACIÓN - ELIMINAR ARCHIVOS DEL CLOUD');
  console.log('═══════════════════════════════════════════════════════');
  console.log(`📂 Carpeta local: ${config.carpetaLocal}`);
  console.log(`☁️  Carpeta cloud: gs://${config.bucketName}/${config.carpetaBucket}\n`);

  // Inicializar storage
  storage = new GCSStorage({
    projectId: config.projectId,
    bucketName: config.bucketName,
    sdkPath: config.sdkPath
  });

  const inicializado = await storage.inicializar();
  if (!inicializado) {
    console.error('❌ No se pudo inicializar la conexión');
    process.exit(1);
  }

  // Obtener listas de archivos
  console.log('🔍 Obteniendo listas de archivos...\n');
  const archivosCloud = await obtenerListaArchivosCloud();
  const archivosLocal = obtenerListaArchivosLocal();

  console.log(`📊 Archivos en cloud: ${archivosCloud.size}`);
  console.log(`📊 Archivos en local: ${archivosLocal.size}\n`);

  // Encontrar archivos eliminados (están en local pero ya no en cloud)
  const archivosEliminados = [...archivosLocal].filter(archivo => !archivosCloud.has(archivo));

  if (archivosEliminados.length === 0) {
    console.log('✅ No hay archivos para eliminar. Todo está sincronizado.');
    process.exit(0);
  }

  console.log(`🗑️  Se encontraron ${archivosEliminados.length} archivo(s) para eliminar:\n`);
  archivosEliminados.forEach((archivo, index) => {
    console.log(`   ${index + 1}. ${archivo}`);
  });

  console.log('\n⚠️  Estos archivos están en el disco local pero ya no están en el cloud.');
  console.log('¿Deseas eliminarlos? (S/N): ');
  
  // Leer respuesta del usuario
  const readline = require('readline');
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout
  });

  rl.question('', async (respuesta) => {
    if (respuesta.toLowerCase() === 's' || respuesta.toLowerCase() === 'si' || respuesta.toLowerCase() === 'y' || respuesta.toLowerCase() === 'yes') {
      console.log('\n🗑️  Eliminando archivos...\n');
      
      let eliminados = 0;
      for (const archivo of archivosEliminados) {
        if (eliminarArchivoLocal(archivo)) {
          eliminados++;
        }
        await new Promise(resolve => setTimeout(resolve, 200));
      }
      
      console.log(`\n✅ Proceso completado: ${eliminados} archivo(s) eliminado(s)`);
    } else {
      console.log('\n❌ Operación cancelada. No se eliminaron archivos.');
    }
    
    rl.close();
    process.exit(0);
  });
}

// Ejecutar
main().catch(error => {
  console.error('❌ Error fatal:', error);
  process.exit(1);
});

