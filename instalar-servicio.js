const Service = require('node-windows').Service;
const path = require('path');

// Crear un objeto Service
const svc = new Service({
  name: 'Sincronizacion Extraccion Excel',
  description: 'Sincronización automática en tiempo real entre Google Cloud Storage y C:\\Extraccion_excel',
  script: path.join(__dirname, 'sincronizacion-tiempo-real.js'),
  nodeOptions: [
    '--max_old_space_size=4096'
  ]
});

// Escuchar el evento "install"
svc.on('install', function() {
  console.log('✅ Servicio instalado correctamente');
  console.log('🚀 Iniciando servicio...');
  svc.start();
});

// Escuchar el evento "start"
svc.on('start', function() {
  console.log('✅ Servicio iniciado correctamente');
  console.log('');
  console.log('🎉 ¡Sincronización automática activada!');
  console.log('');
  console.log('El servicio se ejecutará automáticamente al iniciar Windows.');
  console.log('Para detener el servicio: node desinstalar-servicio.js');
});

// Escuchar errores
svc.on('error', function(err) {
  console.error('❌ Error:', err);
});

// Instalar el servicio
console.log('📦 Instalando servicio de Windows...');
console.log('');
svc.install();

