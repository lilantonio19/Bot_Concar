const GCSStorage = require('./gcs-storage');
const fs = require('fs');
const path = require('path');

// Configuración
const config = {
  projectId: 'pioneering-rex-471016-m3',
  bucketName: 'stage_cifra_agente-contabl',
  carpetaBucket: 'Extraccion_excel_Validadas',
  carpetaLocal: 'C:\\Extraccion_excel_Validadas',
  sdkPath: 'C:\\Users\\Usuario\\AppData\\Local\\Google\\Cloud SDK\\google-cloud-sdk'
};

async function descargarArchivos() {
  console.log('═══════════════════════════════════════════════════════');
  console.log('📥 DESCARGANDO ARCHIVOS DE GOOGLE CLOUD STORAGE');
  console.log('═══════════════════════════════════════════════════════\n');
  console.log(`☁️  Origen: gs://${config.bucketName}/${config.carpetaBucket}`);
  console.log(`📂 Destino: ${config.carpetaLocal}\n`);
  
  const storage = new GCSStorage({
    projectId: config.projectId,
    bucketName: config.bucketName,
    sdkPath: config.sdkPath
  });

  // Inicializar
  console.log('🔧 Inicializando conexión con Google Cloud Storage...');
  const inicializado = await storage.inicializar();
  if (!inicializado) {
    console.error('❌ No se pudo inicializar la conexión');
    process.exit(1);
  }
  console.log('✅ Conexión establecida\n');

  // Crear carpeta local si no existe
  if (!fs.existsSync(config.carpetaLocal)) {
    console.log(`📁 Creando carpeta local: ${config.carpetaLocal}`);
    fs.mkdirSync(config.carpetaLocal, { recursive: true });
    console.log('✅ Carpeta creada\n');
  }

  // Listar qué hay en cloud primero
  console.log('📋 Verificando archivos en cloud...');
  const archivosCloud = storage.listarArchivosEnCarpeta(config.carpetaBucket, null, { silencioso: true });
  
  if (archivosCloud.length === 0) {
    console.log('   ⚠️  No hay archivos en el bucket. Sube archivos a:');
    console.log(`   gs://${config.bucketName}/${config.carpetaBucket}/\n`);
    process.exit(0);
  }
  console.log(`   ✅ ${archivosCloud.length} archivo(s) encontrado(s)\n`);

  // Descargar desde cloud (usa rsync para sincronizar)
  console.log('⬇️  Descargando archivos...\n');
  const exito = storage.descargarCarpeta(
    config.carpetaBucket,
    config.carpetaLocal
  );

  if (exito) {
    console.log(`\n✅ ¡Descarga completada exitosamente!`);
    console.log(`📂 Archivos descargados en: ${config.carpetaLocal}\n`);
    
    // Mostrar archivos descargados
    try {
      const archivos = fs.readdirSync(config.carpetaLocal);
      const archivosReales = archivos.filter(archivo => {
        const rutaCompleta = path.join(config.carpetaLocal, archivo);
        try {
          return fs.statSync(rutaCompleta).isFile();
        } catch (e) {
          return false;
        }
      });
      
      if (archivosReales.length > 0) {
        console.log(`📄 Archivos descargados (${archivosReales.length}):\n`);
        archivosReales.forEach((archivo, index) => {
          const rutaCompleta = path.join(config.carpetaLocal, archivo);
          try {
            const stats = fs.statSync(rutaCompleta);
            const tamanoKB = (stats.size / 1024).toFixed(2);
            const tamanoMB = (stats.size / (1024 * 1024)).toFixed(2);
            const tamano = stats.size > 1024 * 1024 ? `${tamanoMB} MB` : `${tamanoKB} KB`;
            console.log(`   ${index + 1}. ${archivo} (${tamano})`);
          } catch (e) {
            console.log(`   ${index + 1}. ${archivo}`);
          }
        });
        console.log('');
      } else {
        console.log('⚠️  No se encontraron archivos en la carpeta local');
      }
    } catch (error) {
      console.error(`⚠️  Error al listar archivos: ${error.message}`);
    }
    
    console.log('═══════════════════════════════════════════════════════');
    console.log('✅ PROCESO COMPLETADO');
    console.log('═══════════════════════════════════════════════════════\n');
  } else {
    console.error('\n❌ Error al descargar archivos');
    console.error('💡 Verifica:');
    console.error('   1. La conexión a Google Cloud Storage');
    console.error('   2. Los permisos de la carpeta C:\\Extraccion_excel_Validadas');
    console.error('   3. Que existan archivos en el bucket\n');
    process.exit(1);
  }
}

// Ejecutar
descargarArchivos().catch(error => {
  console.error('\n❌ Error fatal:', error.message);
  if (error.stack) {
    console.error('Stack:', error.stack);
  }
  process.exit(1);
});

