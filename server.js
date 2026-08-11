const { createApp } = require('./app');
const config = require('./config');

const app = createApp();
const server = app.listen(config.port, config.host, () => {
  console.log(`MC Panel ${config.host}:${config.port}`);
  app.locals.startServices().catch((error) => {
    console.error('[service-start-error]', { code: error.code || 'INTERNAL_ERROR' });
  });
});

let shuttingDown = false;
function shutdown() {
  if (shuttingDown) return;
  shuttingDown = true;
  app.locals.close();
  server.close(() => process.exit(0));
}

process.once('SIGINT', shutdown);
process.once('SIGTERM', shutdown);
