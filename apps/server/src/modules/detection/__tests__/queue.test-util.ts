import { eq } from 'drizzle-orm';
import { createLogger } from '../../../lib/logger.js';
import type { Db } from '../../../lib/db.js';
import { registerPlayer } from '../../registration/service.js';
import { createPace, SSTZ_PAUSE, type Clock, type Pace } from '../pace.js';
import { createFakeRegister, type PlayerRegister, type RegisterQuery } from '../register.js';
import { playerDetections, type RegisteredPerson } from '../schema.js';
import { createChecker, type WorkerMemory } from '../worker.js';

export type FakePerson = RegisteredPerson & { sex: 'M' | 'F' };
let nextNumber = 700_000;
export const person = (name: string, rest: Partial<FakePerson> = {}): FakePerson => ({
  number: String((nextNumber += 1)), name, birthYear: 1990, club: 'STK Vzorový', licenceUntil: '2027-06-30', sex: 'M', ...rest,
});

/** A clock that only moves when somebody waits; it starts at the real time, because new rows carry it. */
export function fakeClock(): Clock & { time: number } {
  const clock = {
    time: Date.now(),
    now: () => clock.time,
    sleep: async (ms: number) => void (clock.time += ms),
  };
  return clock;
}

export interface Harness {
  clock: ReturnType<typeof fakeClock>;
  pace: Pace;
  /** Every request with the time it started. */
  asked: Array<RegisterQuery & { at: number }>;
  lines: Record<string, unknown>[];
  /** One step of the worker. */
  step(): ReturnType<ReturnType<typeof createChecker>['step']>;
  /** Works until there is nothing to do, moving the clock over every wait, or until `limit` requests were made. */
  drive(limit?: number): Promise<void>;
}

/** A worker over a fake register. `fail` may throw instead of an answer; `during` runs while a request is on its way. */
export function harness(
  db: Db,
  people: readonly FakePerson[],
  options: { fail?: (query: RegisterQuery, nth: number) => void; during?: (query: RegisterQuery) => Promise<void>; clock?: ReturnType<typeof fakeClock>; random?: () => number; memory?: WorkerMemory } = {},
): Harness {
  const clock = options.clock ?? fakeClock();
  const pace = createPace(clock, SSTZ_PAUSE, options.random);
  const asked: Harness['asked'] = [];
  const lines: Record<string, unknown>[] = [];
  const fake = createFakeRegister(people);
  const register: PlayerRegister = {
    async search(query) {
      await pace.beforeRequest();
      asked.push({ ...query, at: clock.time });
      clock.time += 1500; // an answer takes a moment
      try {
        options.fail?.(query, asked.length);
        await options.during?.(query);
        return await fake.search(query);
      } finally {
        pace.afterRequest();
      }
    },
  };
  const checker = createChecker({
    db, register, pace, clock, cacheDays: 7, random: options.random, memory: options.memory,
    logger: createLogger((line) => lines.push(JSON.parse(line) as Record<string, unknown>)),
  });
  return {
    clock, pace, asked, lines,
    step: () => checker.step(),
    async drive(limit = Infinity) {
      for (let i = 0; i < 2000 && asked.length < limit; i += 1) {
        const result = await checker.step();
        if (result.did === 'asked') continue;
        if (result.until === null) return;
        clock.time = Math.max(clock.time, result.until);
      }
    },
  };
}

export async function register(db: Db, name: string, rest: { age?: number; sex?: 'M' | 'F' | 'other' } = {}): Promise<string> {
  const { player } = await registerPlayer(db, { name, age: 36, sex: 'M', ...rest } as Parameters<typeof registerPlayer>[1]);
  return player.id;
}

export async function detectionOf(db: Db, playerId: string) {
  const [row] = await db.select().from(playerDetections).where(eq(playerDetections.playerId, playerId));
  return row;
}
