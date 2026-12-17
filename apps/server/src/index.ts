import { serve } from '@hono/node-server';
import { createApp } from './app.js';
import { loadEnv } from './lib/env.js';
import { attachLiveHub, createLiveHub } from './modules/live/hub.js';
import { announceEmailStatus } from './lib/mailer.js';
import { createLiveListener } from './modules/live/listener.js';
import { listTableIds } from './modules/live/service.js';
import { createDb, createPool } from './lib/db.js';
import type { Server } from 'node:http';

let env;
try {
  env = loadEnv();
} catch (err) {
  console.error(err instanceof Error ? err.message : 'Invalid server environment configuration');
  process.exit(1);
}

announceEmailStatus();

const app = createApp();

/** One dedicated LISTEN connection per instance (LIV-009 AC2); #255/#256 receive it through CreateAppOptions. */
const liveListener = createLiveListener({ connectionString: env.DATABASE_URL });
void liveListener.start();

const server = serve({ fetch: app.fetch, port: env.PORT }, (info) => {
  console.log(`Server listening on http://localhost:${info.port}`);
});

/** Public read-only WebSocket fan-out on /ws (LIV-004); Origin is checked against APP_ORIGIN. */
const liveDb = createDb(createPool(env.DATABASE_URL));
const liveHub = createLiveHub({
  listener: liveListener,
  appOrigin: env.APP_ORIGIN,
  tableIds: () => listTableIds(liveDb),
});
attachLiveHub(server as Server, liveHub);

let shuttingDown = false;

function shutdown(signal: NodeJS.Signals): void {
  if (shuttingDown) {
    return;
  }
  shuttingDown = true;
  console.log(`Received ${signal}, shutting down HTTP server`);
  // close sockets with 1012 so clients reconnect to the next instance, then stop the listener
  void liveHub.close().then(() => liveListener.stop());
  server.close((err) => {
    if (err) {
      console.error('Error while closing HTTP server', err);
      process.exit(1);
    }
    process.exit(0);
  });
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
