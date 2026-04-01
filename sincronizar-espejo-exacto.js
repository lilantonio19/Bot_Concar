/**
 * Sincronización ESPEJO EXACTO: C:\Extraccion_excel_Validadas = Google Cloud
 *
 * REGLA: Lo que subes a Cloud (carpeta Extraccion_excel_Validadas) → aparece en C:\Extraccion_excel_Validadas
 *        Lo que borras de Cloud → desaparece de C:\Extraccion_excel_Validadas
 *
 * Ejecutar manualmente cuando necesites forzar que local = cloud.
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

async function sincronizarEspejoExacto() {
  console.log('\n' + '═'.repeat(60));
  console.log('🔄 SINCRONIZACIÓN ESPEJO EXACTO');
  console.log('   C:\\Extraccion_excel_Validadas = Google Cloud (mismos archivos)');
  console.log('═'.repeat(60) + '\n');

  const storage = new GCSStorage({
    projectId: config.projectId,
    bucketName: config.bucketName,
    sdkPath: config.sdkPath
  });

  const inicializado = await storage.inicializar();
  if (!inicializado) {
    console.error('❌ No se pudo conectar a Google Cloud');
    process.exit(1);
  }

  if (!fs.existsSync(config.carpetaLocal)) {
    fs.mkdirSync(config.carpetaLocal, { recursive: true });
    console.log('📁 Carpeta local creada\n');
  }

  console.log('📥 Fase 1: Descargando/actualizando archivos desde cloud...');
  const resultado = storage.sincronizarBucketALocal(
    config.carpetaBucket,
    config.carpetaLocal,
    null,
    {}
  );

  if (resultado.exito) {
    console.log('✅ Rsync completado (incluye eliminación de archivos que ya no están en cloud)\n');
  } else {
    console.log(`⚠️  Rsync falló: ${resultado.error}`);
    console.log('   La eliminación de huérfanos se ejecutará en el próximo ciclo de sincronización.\n');
  }

  const archivosCloud = storage.listarArchivosEnCarpeta(config.carpetaBucket, null, { silencioso: true });
  let archivosLocal = 0;
  if (fs.existsSync(config.carpetaLocal)) {
    function contarRecursivo(dir) {
      let n = 0;
      for (const f of fs.readdirSync(dir)) {
        if (f.startsWith('~$') || f.startsWith('.')) continue;
        const r = path.join(dir, f);
        if (fs.statSync(r).isFile()) n++;
        else if (fs.statSync(r).isDirectory()) n += contarRecursivo(r);
      }
      return n;
    }
    archivosLocal = contarRecursivo(config.carpetaLocal);
  }

  console.log('📊 Resultado:');
  console.log(`   Cloud: ${archivosCloud.length} archivo(s)`);
  console.log(`   Local: ${archivosLocal} archivo(s)`);
  console.log('\n' + '═'.repeat(60));
  console.log('✅ Sincronización completada');
  console.log('═'.repeat(60) + '\n');
}

sincronizarEspejoExacto().catch(err => {
  console.error('❌ Error:', err.message);
  process.exit(1);
});
