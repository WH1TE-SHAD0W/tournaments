import { hc } from 'hono/client';
import type { AppType } from '@tournaments/server/rpc';

/** Create a typed Hono RPC client for the server API. */
export function createApiClient(baseUrl = '') {
  return hc<AppType>(baseUrl);
}

/** Default typed RPC client using same-origin `/api` routes. */
export const api = createApiClient();
