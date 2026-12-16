import * as Sentry from '@sentry/react';
import { scrubBreadcrumb, scrubEvent } from './sentry-scrub';

interface SentryEnv {
  VITE_SENTRY_DSN?: string;
  MODE?: string;
}

interface InitOptions {
  /** Test seam: replace the network transport. */
  transport?: NonNullable<Parameters<typeof Sentry.init>[0]>['transport'];
}

function isHttpDsn(value: string): boolean {
  try {
    const url = new URL(value);
    return (url.protocol === 'https:' || url.protocol === 'http:') && url.pathname.length > 1;
  } catch {
    return false;
  }
}

/**
 * Start Sentry error reporting for the SPA (PLT-006 AC1). The DSN comes only from
 * `VITE_SENTRY_DSN`; with none (or an invalid one) Sentry stays completely off.
 * Default data collection, tracing and session replay are disabled; every event
 * passes the privacy filter in `sentry-scrub.ts` (PLT-006 AC2).
 */
export function initSentry(
  env: SentryEnv = (import.meta as unknown as { env?: SentryEnv }).env ?? {},
  options: InitOptions = {},
): boolean {
  const dsn = env.VITE_SENTRY_DSN?.trim();
  if (!dsn || !isHttpDsn(dsn)) {
    return false;
  }
  Sentry.init({
    dsn,
    environment: env.MODE,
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
      Sentry.dedupeIntegration(),
      Sentry.linkedErrorsIntegration(),
      Sentry.httpContextIntegration(),
      Sentry.breadcrumbsIntegration({ dom: false }),
    ],
    tracesSampleRate: 0,
    sendClientReports: false,
    attachStacktrace: true,
    beforeSend: (event) => scrubEvent(event),
    beforeBreadcrumb: (crumb) => scrubBreadcrumb(crumb),
    ...(options.transport ? { transport: options.transport } : {}),
  });
  return true;
}

/**
 * Options for React 19 `createRoot`. Errors caught by an error boundary (including
 * TanStack Router's CatchBoundary, which swallows render and loader errors) only
 * reach `onCaughtError`, so it reports them once. Uncaught and recoverable errors
 * are left at React's default (`reportError`), which Sentry's global handler
 * already captures; wiring them too would report twice.
 */
export function reactRootOptions(enabled: boolean): {
  onCaughtError?: (error: unknown, info: { componentStack?: string }) => void;
} {
  if (!enabled) {
    return {};
  }
  return {
    onCaughtError: Sentry.reactErrorHandler((error) => {
      console.error(error);
    }),
  };
}
