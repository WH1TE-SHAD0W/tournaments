import type { ReactNode } from 'react';
import type { LiveClient } from './client';
import { LiveContext } from './hooks';

/** Optional: gives a subtree its own client (tests, a different loader). */
export function LiveProvider({ client, children }: { client: LiveClient; children: ReactNode }) {
  return <LiveContext.Provider value={client}>{children}</LiveContext.Provider>;
}
