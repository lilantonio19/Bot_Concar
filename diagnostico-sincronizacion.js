/**
 * Script de diagnóstico para verificar el estado de la sincronización
 * Cloud vs Local - muestra qué archivos hay en cada lado
 */

const GCSStorage = require('./gcs-storage');
const fs = require('fs');
const path = require('path');

const config = {
  projectId: 'pioneering-rex-471016-m3',
  bucketName: 'stage_cifra_agente-contabl',
  carpetaBucket: 'Extraccion_excel_Validadas',
  carpetaLocal: 'C:\\Extraccion_excel_Validadas',
  sdkPath: 'C:\\Users\\Usuario\\AppData\\Local\\Google\\Cloud SDK\\google-cloud-sdk'
};

async function diagnosticar() {
  console.log('\n' + '═'.repeat(70));
  console.log('🔍 DIAGNÓSTICO DE SINCRONIZACIÓN - Cloud vs Local');
  console.log('═'.repeat(70));
  console.log(`\n📂 Carpeta local: ${config.carpetaLocal}`);
  console.log(`☁️  Carpeta cloud: gs://${config.bucketName}/${config.carpetaBucket}\n`);

  const storage = new GCSStorage({
    projectId: config.projectId,
    bucketName: config.bucketName,
    sdkPath: config.sdkPath
  });

  // 1. Inicializar conexión
  console.log('[1/4] Inicializando conexión con Google Cloud...');
  const inicializado = await storage.inicializar();
  if (!inicializado) {
    console.error('❌ No se pudo conectar a Google Cloud. Ejecuta: gcloud auth login');
    process.exit(1);
  }
  console.log('✅ Conexión establecida\n');

  // 2. Listar archivos en Cloud
  console.log('[2/4] Listando archivos en Google Cloud Storage...');
  const archivosCloud = storage.listarArchivosEnCarpeta(config.carpetaBucket, null, { silencioso: true });
  
  if (archivosCloud.length === 0) {
    console.log('   ⚠️  No se encontraron archivos en el bucket');
    console.log('   💡 Verifica que subiste el archivo a: gs://' + config.bucketName + '/' + config.carpetaBucket + '/\n');
  } else {
    console.log(`   ✅ ${archivosCloud.length} archivo(s) en cloud:\n`);
    archivosCloud.forEach((a, i) => {
      console.log(`      ${i + 1}. ${a.nombre}`);
      console.log(`         Ruta: ${a.rutaCompleta}`);
    });
    console.log('');
  }

  // 3. Listar archivos locales
  console.log('[3/4] Listando archivos en carpeta local...');
  let archivosLocal = [];
  if (fs.existsSync(config.carpetaLocal)) {
    archivosLocal = fs.readdirSync(config.carpetaLocal)
      .filter(a => !a.startsWith('~$') && !a.startsWith('.'))
      .map(a => {
        const ruta = path.join(config.carpetaLocal, a);
        try {
          const stats = fs.statSync(ruta);
          return stats.isFile() ? { nombre: a, size: stats.size } : null;
        } catch (e) {
          return null;
        }
      })
      .filter(Boolean);
  } else {
    console.log('   ⚠️  La carpeta local no existe');
  }

  if (archivosLocal.length === 0) {
    console.log('   ⚠️  No se encontraron archivos en la carpeta local\n');
  } else {
    console.log(`   ✅ ${archivosLocal.length} archivo(s) local:\n`);
    archivosLocal.forEach((a, i) => {
      const sizeKB = (a.size / 1024).toFixed(2);
      console.log(`      ${i + 1}. ${a.nombre} (${sizeKB} KB)`);
    });
    console.log('');
  }

  // 4. Comparar y mostrar diferencias
  console.log('[4/4] Análisis de sincronización...\n');
  
  const cloudNames = new Set(archivosCloud.map(a => a.nombre.trim().toLowerCase()));
  const localNames = new Set(archivosLocal.map(a => a.nombre.trim().toLowerCase()));

  const soloEnCloud = archivosCloud.filter(a => !localNames.has(a.nombre.trim().toLowerCase()));
  const soloEnLocal = archivosLocal.filter(a => !cloudNames.has(a.nombre.trim().toLowerCase()));

  if (soloEnCloud.length > 0) {
    console.log('   📥 Archivos en CLOUD que NO están en local (pendientes de descargar):');
    soloEnCloud.forEach(a => console.log(`      • ${a.nombre}`));
    console.log('\n   💡 Ejecuta la sincronización para descargarlos:');
    console.log('      node sincronizacion-permanente.js');
    console.log('      o activar-sincronizacion-permanente-ahora.bat\n');
  }

  if (soloEnLocal.length > 0) {
    console.log('   📤 Archivos en LOCAL que NO están en cloud:');
    soloEnLocal.forEach(a => console.log(`      • ${a.nombre}`));
    console.log('');
  }

  if (soloEnCloud.length === 0 && soloEnLocal.length === 0 && archivosCloud.length > 0) {
    console.log('   ✅ ¡Sincronización correcta! Todos los archivos están en ambos lados.\n');
  }

  if (archivosCloud.length === 0 && archivosLocal.length === 0) {
    console.log('   ⚠️  Ambas carpetas están vacías. Sube un archivo al bucket para probar.\n');
  }

  console.log('═'.repeat(70));
  console.log('Diagnóstico completado\n');
}

diagnosticar().catch(err => {
  console.error('\n❌ Error:', err.message);
  process.exit(1);
});
