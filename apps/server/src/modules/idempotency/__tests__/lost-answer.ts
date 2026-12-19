import type { Db } from '../../../lib/db.js';
import { pruneIdempotency } from '../service.js';
import { idempotencyRequests } from '../schema.js';

/**
 * PLT-001 item 2 (#758): a database for a router whose idempotency middleware can no longer save the
 * reply after the handler has committed, as when the server stops between the commit and the answer.
 * Every `update` of `idempotency_requests` on the pool itself fails; a transaction opened through it is
 * a real one, so a reply stored inside the route's own transaction still commits.
 */
export function answerLostAfterCommit(db: Db): Db {
  return new Proxy(db, {
    get(target, prop) {
      if (prop === 'update') {
        return (table: unknown) => {
          if (table === idempotencyRequests) throw new Error('simulated stop after the commit');
          return target.update(table as never);
        };
      }
      const value = Reflect.get(target, prop, target) as unknown;
      return typeof value === 'function' ? (value as (...args: unknown[]) => unknown).bind(target) : value;
    },
  });
}

/** The server is back about ten minutes later: a claim that never got its answer is removed. */
export async function serverBackTenMinutesLater(db: Db): Promise<void> {
  await pruneIdempotency(db, new Date(Date.now() + 11 * 60 * 1000));
}
