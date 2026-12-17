import { serve } from '@hono/node-server';
import { createApp } from './app.js';
import { loadEnv } from './lib/env.js';
import { createLogger } from './lib/logger.js';
import { announceEmailStatus } from './lib/mailer.js';
import { announcePublicConfigProblems } from './modules/config/service.js';
import { createLiveListener } from './modules/live/listener.js';

let env;
try {
  env = loadEnv();
} catch (err) {
  console.error(err instanceof Error ? err.message : 'Invalid server environment configuration');
  process.exit(1);
}

announceEmailStatus();
announcePublicConfigProblems(createLogger());

const app = createApp();

/** One dedicated LISTEN connection per instance (LIV-009 AC2); #255/#256 receive it through CreateAppOptions. */
const liveListener = createLiveListener({ connectionString: env.DATABASE_URL });
void liveListener.start();

const server = serve({ fetch: app.fetch, port: env.PORT }, (info) => {
  console.log(`Server listening on http://localhost:${info.port}`);
});

let shuttingDown = false;

function shutdown(signal: NodeJS.Signals): void {
  if (shuttingDown) {
    return;
  }
  shuttingDown = true;
  console.log(`Received ${signal}, shutting down HTTP server`);
  void liveListener.stop();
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
