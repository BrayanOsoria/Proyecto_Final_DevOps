const { createApp } = require('./app');

const PORT = Number(process.env.PORT) || 3000;
const HOST = '0.0.0.0';

async function startServer() {
  const app = createApp();
  const { logger } = app.locals;

  try {
    await app.locals.initDb();
  } catch (err) {
    logger.logCriticalAlert('Error al inicializar la base de datos al iniciar el servidor', {
      error: err.message,
    });
    process.exit(1);
  }

  const server = app.listen(PORT, HOST, () => {
    logger.info(`Servidor escuchando en http://${HOST}:${PORT}`, {
      port: PORT,
      host: HOST,
      env: process.env.NODE_ENV || 'development',
    });
  });

  let shuttingDown = false;

  function shutdown(signal) {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info(`Señal ${signal} recibida, cerrando servidor y base de datos...`, { signal });

    server.close(async (closeErr) => {
      if (closeErr) {
        logger.error('Error al cerrar el servidor HTTP', { error: closeErr.message });
      }
      try {
        await app.locals.close();
        logger.info('Base de datos cerrada correctamente');
        process.exit(closeErr ? 1 : 0);
      } catch (dbErr) {
        logger.error('Error al cerrar la base de datos', { error: dbErr.message });
        process.exit(1);
      }
    });
  }

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));

  return server;
}

if (require.main === module) {
  startServer();
}

module.exports = { startServer };
