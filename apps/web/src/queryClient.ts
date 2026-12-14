import { QueryClient } from '@tanstack/react-query';

/** Shared TanStack Query client for the SPA. */
export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 1,
      staleTime: 5_000,
    },
  },
});
