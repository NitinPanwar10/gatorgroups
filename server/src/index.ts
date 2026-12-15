import http from 'node:http';
import mongoose from 'mongoose';
import { config } from './config.js';
import { createApp } from './app.js';
import { createCache } from './lib/cache.js';
import { createSocketServer } from './socket.js';
import { logger } from './lib/logger.js';
import { refreshDemoGroupsInBackground } from './lib/demo.js';

async function main() {
  await mongoose.connect(config.mongoUrl);
  logger.info('database connected');
  refreshDemoGroupsInBackground(); // keeps the public demo's study groups in the future

  const cache = createCache(config.redisUrl);
  logger.info(`cache: ${config.redisUrl ? 'Redis' : 'in-memory'}`);

  const realtime: { io?: ReturnType<typeof createSocketServer>['io'] } = {};
  const app = createApp({ cache, realtime });
  const server = http.createServer(app);
  // Socket.io hooks into the same HTTP server and answers /socket.io/* itself.
  const sockets = createSocketServer(server);
  realtime.io = sockets.io;
  await sockets.ready;

  server.listen(config.port, () => logger.info(`instance ${config.instanceId} listening on http://localhost:${config.port}`));

  // Finish in-flight requests and close connections cleanly on deploys and Ctrl+C.
  const shutdown = async (signal: string) => {
    logger.info(`${signal} received, shutting down`);
    server.close();
    await sockets.close();
    await cache.close();
    await mongoose.disconnect();
    process.exit(0);
  };
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));
}

main().catch((err) => {
  logger.fatal({ err }, 'failed to start');
  setTimeout(() => process.exit(1), 100); // let the log line flush
});
