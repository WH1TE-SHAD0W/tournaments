import './lib/i18n';
import './lib/theme';
import { dropEarlyReports, flushEarlyReports, initSentry, reactRootOptions, startEarlyCapture } from './lib/sentry';
import { loadPublicConfig, releaseFor, sentryDsnFor } from './lib/public-config';
import { StrictMode } from 'react';
import ReactDOM from 'react-dom/client';
import { QueryClientProvider } from '@tanstack/react-query';
import { RouterProvider } from '@tanstack/react-router';
import { queryClient } from './queryClient';
import { router } from './router';
import { LiveProvider, configureLiveClient, getLiveClient } from './lib/live';
import { snapshotLoader } from './lib/live/snapshot-loader';
import { api } from './lib/api';
import './index.css';

// The first picture does not wait for the server's settings (#699). Sentry starts when they arrive;
// errors before that are kept and sent then, or dropped if Sentry stays off.
startEarlyCapture();
void loadPublicConfig().then((state) => {
  const mode = (import.meta as unknown as { env: { MODE?: string } }).env.MODE;
  if (initSentry({ dsn: sentryDsnFor(state), MODE: mode, release: releaseFor(state) })) {
    flushEarlyReports();
  } else {
    dropEarlyReports();
  }
});

// The shell's service worker (PLT-010 AC2), built only by `vite build`; it never caches live data.
if ((import.meta as unknown as { env: { PROD?: boolean } }).env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => undefined);
  });
}

// Reconnecting screens load each followed table from the snapshot route (LIV-005 AC1) before they apply events.
configureLiveClient({ loadTable: snapshotLoader(api) });

ReactDOM.createRoot(document.getElementById('root')!, reactRootOptions()).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <LiveProvider client={getLiveClient()}>
        <RouterProvider router={router} />
      </LiveProvider>
    </QueryClientProvider>
  </StrictMode>,
);
