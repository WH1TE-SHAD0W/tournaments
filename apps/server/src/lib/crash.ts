import { errorClass, errorCode, stackPositions } from './error-info.js';
import type { Logger } from './logger.js';
import { outsideRequests } from './request-id.js';

/** The two ways Node ends the process over an error nobody caught. */
export type CrashOrigin = 'uncaughtException' | 'unhandledRejection';

/** PLT-006 item 1 (#1539): the longest the process waits for the crash report to be sent before it ends. */
export const CRASH_FLUSH_MS = 2000;

export interface CrashHandlerOptions {
  logger: Logger;
  /** Sentry, when it is on: the report passes the same filter as every other one (`lib/sentry.ts`). */
  sentry?: {
    reportCrash(err: unknown, origin: CrashOrigin): void;
    flush(timeoutMs?: number): Promise<unknown>;
  } | null;
  /** Test seams. */
  target?: Pick<NodeJS.Process, 'on' | 'off' | 'exitCode'>;
  exit?: (code: number) => void;
}

/**
 * The safety net for an error nobody caught (PLT-006 item 1, PRV-005 item 3). Without it Node prints the raw error, and
 * a Drizzle error carries the query's values, so names and ages could reach the log. With it the log gets one JSON line
 * (class, code, stack positions), Sentry one scrubbed report, and the process ends with code 1 so Docker restarts it.
 * The process never goes on after such an error: its state is unknown, and the phones resend what was not answered.
 * Returns a function that removes the handlers.
 */
export function installCrashHandlers(options: CrashHandlerOptions): () => void {
  const { logger, sentry, target = process, exit = (code) => process.exit(code) } = options;
  let crashing = false;

  function crash(err: unknown, origin: CrashOrigin): void {
    // The first error is the cause; what follows while its report is sent is not logged again.
    if (crashing) return;
    crashing = true;
    // A SIGTERM while the report is sent ends the process through the normal shutdown: still not with code 0.
    target.exitCode = 1;

    let ended = false;
    const end = () => {
      if (ended) return;
      ended = true;
      exit(1);
    };
    // Whatever the reporting below does, the process ends.
    setTimeout(end, CRASH_FLUSH_MS);

    // An error thrown in here would make Node print it raw, so each step stands alone.
    try {
      const code = errorCode(err);
      logger.error('server crashed', {
        origin,
        error: errorClass(err),
        ...(code ? { code } : {}),
        stack: stackPositions(err),
      });
    } catch {
      // The report below and the exit still follow.
    }
    try {
      if (!sentry) return end();
      sentry.reportCrash(err, origin);
      sentry.flush(CRASH_FLUSH_MS).then(end, end);
    } catch {
      end();
    }
  }

  // A rejection belongs to the request whose work failed, and carries its id (#1540). An exception may come from a pooled
  // database connection, which keeps the context of the request that opened it long ago: no id is better than a wrong one.
  const onException = (err: unknown) => outsideRequests(() => crash(err, 'uncaughtException'));
  const onRejection = (reason: unknown) => crash(reason, 'unhandledRejection');
  target.on('uncaughtException', onException);
  target.on('unhandledRejection', onRejection);
  return () => {
    target.off('uncaughtException', onException);
    target.off('unhandledRejection', onRejection);
  };
}
