import './lib/i18n';
import { initSentry, reactRootOptions } from './lib/sentry';
import { StrictMode } from 'react';
import ReactDOM from 'react-dom/client';
import { QueryClientProvider } from '@tanstack/react-query';
import { RouterProvider } from '@tanstack/react-router';
import { queryClient } from './queryClient';
import { router } from './router';
import { LiveProvider, getLiveClient } from './lib/live';
import './index.css';

const sentryEnabled = initSentry();

ReactDOM.createRoot(document.getElementById('root')!, reactRootOptions(sentryEnabled)).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <LiveProvider client={getLiveClient()}>
        <RouterProvider router={router} />
      </LiveProvider>
    </QueryClientProvider>
  </StrictMode>,
);
