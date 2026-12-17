import './lib/i18n';
import { dropEarlyReports, flushEarlyReports, initSentry, reactRootOptions, startEarlyCapture } from './lib/sentry';
import { loadPublicConfig, sentryDsnFor } from './lib/public-config';
import { StrictMode } from 'react';
import ReactDOM from 'react-dom/client';
import { QueryClientProvider } from '@tanstack/react-query';
import { RouterProvider } from '@tanstack/react-router';
import { queryClient } from './queryClient';
import { router } from './router';
import { LiveProvider, getLiveClient } from './lib/live';
import './index.css';

// The first picture does not wait for the server's settings (#699). Sentry starts when they arrive;
// errors before that are kept and sent then, or dropped if Sentry stays off.
startEarlyCapture();
void loadPublicConfig().then((state) => {
  if (initSentry({ dsn: sentryDsnFor(state), MODE: (import.meta as unknown as { env: { MODE?: string } }).env.MODE })) {
    flushEarlyReports();
  } else {
    dropEarlyReports();
  }
});

ReactDOM.createRoot(document.getElementById('root')!, reactRootOptions()).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <LiveProvider client={getLiveClient()}>
        <RouterProvider router={router} />
      </LiveProvider>
    </QueryClientProvider>
  </StrictMode>,
);
