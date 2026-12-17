import { createTypedApiClient } from './rpc';

/** Create the typed RPC client for the server API (the one client of the web app, see `rpc.ts`). */
export function createApiClient(baseUrl = '') {
  return createTypedApiClient(baseUrl).client;
}

/** Default typed RPC client using same-origin `/api` routes. */
export const api = createApiClient();
