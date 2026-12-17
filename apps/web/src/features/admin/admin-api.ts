import type { QueryClient } from '@tanstack/react-query';
import { RpcError } from '@/lib/rpc';
import { reportUnauthorized } from './session';

/**
 * The one place the admin screens go through for their requests (ADM-001 item 2):
 * - cache keys start with `'admin'`, so a sign-out drops every admin answer at once (`adminKey`);
 * - a 401 from the server means the session has ended, so it is reported to the guard, which sends the
 *   visitor to sign-in and back (`adminRequest`).
 * Section screens call the typed client (`api` in `@/lib/api`) inside `adminRequest`.
 */
export const adminKey = (...parts: readonly string[]) => ['admin', ...parts] as const;

export async function adminRequest<T>(queryClient: QueryClient, call: () => Promise<T>): Promise<T> {
  try {
    return await call();
  } catch (error) {
    if (error instanceof RpcError && error.status === 401) reportUnauthorized(queryClient);
    throw error;
  }
}
