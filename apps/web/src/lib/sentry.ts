import * as Sentry from '@sentry/react';
import { scrubBreadcrumb, scrubEvent } from './sentry-scrub';

interface SentryEnv {
  VITE_SENTRY_DSN?: string;
  MODE?: string;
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
 * Default data collection, tracing and session replay are disabled; every event passes the
 * privacy filter in `sentry-scrub.ts` (PLT-006 AC2).
 */
export function initSentry(
  env: SentryEnv = (import.meta as unknown as { env?: SentryEnv }).env ?? {},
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
    // Explicit allow-list: no browser tracing, no replay, no feedback widgets.
    integrations: [
      Sentry.globalHandlersIntegration(),
      Sentry.dedupeIntegration(),
      Sentry.linkedErrorsIntegration(),
      Sentry.breadcrumbsIntegration({ dom: false }),
    ],
    tracesSampleRate: 0,
    replaysSessionSampleRate: 0,
    replaysOnErrorSampleRate: 0,
    attachStacktrace: true,
    beforeSend: (event) => scrubEvent(event),
    beforeBreadcrumb: (crumb) => scrubBreadcrumb(crumb),
  });
  return true;
}
