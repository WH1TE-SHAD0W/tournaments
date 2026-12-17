import type { QueryClient } from '@tanstack/react-query';
import { RpcError } from '@/lib/rpc';
import { getSessionState } from './auth-api';
import { reportUnauthorized, SESSION_KEY } from './session';

/**
 * The one place the admin screens go through for their requests (ADM-001 item 2):
 * - cache keys start with `'admin'` (`adminKey`), so every way out of a session can drop every admin answer at
 *   once (`clearAdminData`), and the next admin on the same device never sees the previous one's data;
 * - a 401 from the server may mean the session has ended; `adminRequest` asks get-session once before it says so
 *   to the guard, which sends the visitor to sign-in and back.
 * Section screens call the typed client (`api` in `@/lib/api`) inside `adminRequest`.
 */
export const adminKey = (...parts: readonly string[]) => ['admin', ...parts] as const;

/**
 * Drops every cached admin answer. The guard's own session answer is kept when `keepSession` is set (the guard is
 * still mounted and must not re-check because of it); every way out of a session uses this.
 */
export function clearAdminData(queryClient: QueryClient, options: { keepSession?: boolean } = {}): void {
  queryClient.removeQueries({
    queryKey: adminKey(),
    predicate: (query) => !(options.keepSession && query.queryKey[1] === SESSION_KEY[1]),
  });
}

export async function adminRequest<T>(queryClient: QueryClient, call: () => Promise<T>): Promise<T> {
  try {
    return await call();
  } catch (error) {
    if (error instanceof RpcError && error.status === 401) {
      // A 401 can come from one route (or a race); only a get-session that also says "nobody" ends the session.
      if ((await getSessionState()) === 'signed-out') reportUnauthorized(queryClient);
    }
    throw error;
  }
}
