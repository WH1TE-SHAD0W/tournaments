import * as Sentry from '@sentry/react';
import { limitReport } from './sentry-limit';
import { isReportedByServer, scrubBreadcrumb, scrubEvent } from './sentry-scrub';

interface SentryEnv {
  /** The browser's Sentry address, from `GET /api/config` (#699). */
  dsn?: string | null;
  MODE?: string;
  /** The running version, from the same answer (PLT-006 item 3). */
  release?: string | null;
}

interface InitOptions {
  /** Test seam: replace the network transport. */
  transport?: NonNullable<Parameters<typeof Sentry.init>[0]>['transport'];
}

/** The image tag: a full commit SHA. Reports carry no version for anything else. */
const COMMIT_SHA_RE = /^[0-9a-f]{40}$/;

function isHttpDsn(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && url.pathname.length > 1;
  } catch {
    return false;
  }
}

/**
 * Start Sentry error reporting for the SPA (PLT-006 AC1). The DSN comes from the server at
 * run time (`GET /api/config`, #699), not from the build; with none (or an invalid one)
 * Sentry stays completely off.
 * Default data collection, tracing and session replay are disabled; every event
 * passes the privacy filter in `sentry-scrub.ts` (PLT-006 AC2), then the daily limit
 * in `sentry-limit.ts`. Our server's answer of `500` is left to its own report (item 5) and not counted.
 */
export function initSentry(
  env: SentryEnv = {},
  options: InitOptions = {},
): boolean {
  const dsn = env.dsn?.trim();
  if (!dsn || !isHttpDsn(dsn)) {
    return false;
  }
  Sentry.init({
    dsn,
    environment: env.MODE,
    release: env.release && COMMIT_SHA_RE.test(env.release) ? env.release : undefined,
    // v11 replaces sendDefaultPii with dataCollection: collect nothing by default.
    dataCollection: {
      userInfo: false,
      cookies: false,
      httpHeaders: false,
      httpBodies: [],
      urlQueryParams: false,
      databaseQueryData: false,
      queues: false,
    },
    // Real allow-list: no default integrations (so no browser session, tracing,
    // replay or feedback), only the ones listed here.
    defaultIntegrations: false,
    integrations: [
      Sentry.globalHandlersIntegration(),
      Sentry.linkedErrorsIntegration(),
      Sentry.httpContextIntegration(),
      Sentry.breadcrumbsIntegration({ dom: false }),
    ],
    // Errors only: no tracesSampleRate, as setting it at all (even 0) turns span handling on.
    sendClientReports: false,
    attachStacktrace: true,
    beforeSend: (event, { originalException: thrown }) =>
      isReportedByServer(thrown) ? null : limitReport(scrubEvent(event, thrown), thrown),
    beforeBreadcrumb: (crumb) => scrubBreadcrumb(crumb),
    ...(options.transport ? { transport: options.transport } : {}),
  });
  return true;
}

/**
 * Errors that happen before the settings have arrived. Sentry needs its address, which comes
 * from the server after the first picture is drawn; these few listeners keep the first errors
 * so that they are reported once Sentry starts, or dropped when it stays off.
 */
const EARLY_LIMIT = 20;
let earlyErrors: unknown[] = [];
let stopEarlyListeners: (() => void) | null = null;

function keepEarly(error: unknown): void {
  if (earlyErrors.length < EARLY_LIMIT) {
    earlyErrors.push(error);
  }
}

export function startEarlyCapture(target: Window = window): void {
  if (stopEarlyListeners) {
    return;
  }
  const onError = (event: ErrorEvent) => keepEarly(event.error ?? event.message);
  const onRejection = (event: PromiseRejectionEvent) => keepEarly(event.reason);
  target.addEventListener('error', onError);
  target.addEventListener('unhandledrejection', onRejection);
  stopEarlyListeners = () => {
    target.removeEventListener('error', onError);
    target.removeEventListener('unhandledrejection', onRejection);
    stopEarlyListeners = null;
  };
}

/** Sentry is on: send what happened before (the scrub filter still applies to every event). */
export function flushEarlyReports(): void {
  stopEarlyListeners?.();
  const pending = earlyErrors;
  earlyErrors = [];
  for (const error of pending) {
    Sentry.captureException(error);
  }
}

/** Sentry stays off: forget what was kept. */
export function dropEarlyReports(): void {
  stopEarlyListeners?.();
  earlyErrors = [];
}

/**
 * Options for React 19 `createRoot`. Errors caught by an error boundary (including
 * TanStack Router's CatchBoundary, which swallows render and loader errors) only
 * reach `onCaughtError`, so it reports them once. Uncaught and recoverable errors
 * are left at React's default (`reportError`), which Sentry's global handler
 * already captures; wiring them too would report twice.
 */
export function reactRootOptions(): {
  onCaughtError: (error: unknown, info: { componentStack?: string }) => void;
} {
  const report = Sentry.reactErrorHandler((error) => {
    console.error(error);
  });
  return {
    // Sentry may start after the first picture: until it does, keep the error for later.
    onCaughtError: (error, info) => {
      if (Sentry.getClient()) {
        report(error, info);
      } else {
        console.error(error);
        keepEarly(error);
      }
    },
  };
}
