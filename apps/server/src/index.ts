import type { Server } from 'node:http';
import { serve } from '@hono/node-server';
import { createApp } from './app.js';
import { createDb, createPool } from './lib/db.js';
import { loadEnv, parseR2Env } from './lib/env.js';
import { parseGeminiEnv } from './modules/exports/diploma-templates/gemini-analyzer.js';
import { attachLiveHub, createLiveHub } from './modules/live/hub.js';
import { announceEmailStatus } from './lib/mailer.js';
import { seedAdmins } from './modules/auth/seed.js';
import { installCrashHandlers } from './lib/crash.js';
import { createPace, FAKE_PAUSE, SSTZ_PAUSE } from './modules/detection/pace.js';
import { createRegisterFromEnv, parseRegisterEnv, usesRealRegister } from './modules/detection/register-env.js';
import { startDetectionWorker } from './modules/detection/worker.js';
import { startExpiredRowCleanup } from './lib/expired-rows.js';
import { errorClass, errorCode } from './lib/error-info.js';
import { createLogger, createLogReporter } from './lib/logger.js';
import { releaseOf } from './lib/release.js';
import { combineReporters, createSentryReporter } from './lib/sentry.js';
import { REPORT_COUNT_FILE } from './lib/sentry-limit.js';
import { announcePublicConfigProblems } from './modules/config/service.js';
import { createLiveListener } from './modules/live/listener.js';
import { findLivePlayer, listLiveTables } from './modules/live/service.js';

let env;
let registerEnv;
try {
  env = loadEnv();
  // ADM-017 item 2: a partial or malformed R2 setting stops the start (the store itself is used from #1127).
  parseR2Env();
  // ADM-015 item 5: likewise the Gemini settings (named, never printed).
  parseGeminiEnv();
  // DET-001 item 6: a mistyped SSTZ_REGISTER must not end at the real register.
  registerEnv = { ...parseRegisterEnv(), NODE_ENV: env.NODE_ENV };
} catch (err) {
  console.error(err instanceof Error ? err.message : 'Invalid server environment configuration');
  process.exit(1);
}

/** PLT-006 item 1: unexpected errors go to the log and, when SENTRY_DSN is set, to Sentry (scrubbed, PRV-005). */
const logger = createLogger();
const sentry = createSentryReporter({
  dsn: env.SENTRY_DSN,
  environment: env.NODE_ENV,
  release: releaseOf(process.env.APP_RELEASE),
  logger,
  countFile: REPORT_COUNT_FILE,
});
// Before anything that can fail: an error nobody catches is logged without its values, reported, and ends the process.
installCrashHandlers({ logger, sentry });

announceEmailStatus();
announcePublicConfigProblems(logger);

// One pool for the app, Better Auth, the admin seed and the live hub's table list (one read every 15 s).
const db = createDb(createPool(env.DATABASE_URL));
startExpiredRowCleanup(db, { logger });

// Create the admin accounts from ADMIN_1_* / ADMIN_2_* that do not exist yet (ADM-001 AC3).
// The messages name a variable, never a value.
try {
  await seedAdmins(db);
} catch (err) {
  console.error(err instanceof Error ? err.message : 'Could not create the admin accounts');
  process.exit(1);
}

/** One dedicated LISTEN connection per instance (LIV-009 AC2); /health reports its state (PLT-005). */
const liveListener = createLiveListener({ connectionString: env.DATABASE_URL });
void liveListener.start();

const app = createApp({
  db,
  listener: liveListener,
  reportError: combineReporters(createLogReporter(logger), sentry?.report),
  reportOutage: sentry?.reportOutage,
});

const server = serve({ fetch: app.fetch, port: env.PORT }, (info) => {
  logger.info('server listening', { port: info.port });
});

/** Public read-only WebSocket fan-out on /ws (LIV-004); Origin is checked against APP_ORIGIN. */
const liveHub = createLiveHub({
  listener: liveListener,
  appOrigin: env.APP_ORIGIN,
  tableIds: () => listLiveTables(db),
  findPlayer: (token, tournamentId) => findLivePlayer(db, token, tournamentId),
});
attachLiveHub(server as Server, liveHub);

/** DET-001: looks the waiting players up in the SSTZ register, on one server at a time; the fake one outside production. */
const detectionEnv = registerEnv;
const detectionWorker = startDetectionWorker({
  db,
  connectionString: env.DATABASE_URL,
  logger,
  cacheDays: detectionEnv.SSTZ_CACHE_DAYS,
  pace: () => createPace({ now: Date.now, sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)) }, usesRealRegister(detectionEnv) ? SSTZ_PAUSE : FAKE_PAUSE),
  register: (pace) => createRegisterFromEnv(detectionEnv, { logger, beforeRequest: pace.beforeRequest, afterRequest: pace.afterRequest }),
});

let shuttingDown = false;

function shutdown(signal: NodeJS.Signals): void {
  if (shuttingDown) {
    return;
  }
  shuttingDown = true;
  logger.info('server shutting down', { signal });
  // close sockets with 1012 so clients reconnect to the next instance, then stop the listener
  void liveHub.close().then(() => liveListener.stop());
  void detectionWorker.stop();
  server.close((err) => {
    if (err) {
      logger.error('error while closing the HTTP server', { code: errorCode(err) ?? errorClass(err) });
    }
    // Send the error reports still queued (at most 2 s) before the process ends.
    // `exitCode` is 1 when an uncaught error came first (`lib/crash.ts`).
    void Promise.allSettled([sentry?.flush(2000)]).then(() => process.exit(err ? 1 : (process.exitCode ?? 0)));
  });
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
