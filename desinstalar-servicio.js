const Service = require('node-windows').Service;
const path = require('path');

// Crear un objeto Service
const svc = new Service({
  name: 'Sincronizacion Extraccion Excel',
  script: path.join(__dirname, 'sincronizacion-tiempo-real.js')
});

// Escuchar el evento "uninstall"
svc.on('uninstall', function() {
  console.log('✅ Servicio desinstalado correctamente');
});

// Desinstalar el servicio
console.log('🛑 Deteniendo y desinstalando servicio...');
console.log('');
svc.uninstall();

