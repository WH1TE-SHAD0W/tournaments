import { eq } from 'drizzle-orm';
import pg from 'pg';
import { matchRegistry } from '@tournaments/rules';
import { DB_CONNECT_TIMEOUT_MS, type Db } from '../../lib/db.js';
import { errorClass, errorCode } from '../../lib/error-info.js';
import type { Logger } from '../../lib/logger.js';
import { memberStateOf, players } from '../registration/schema.js';
import { tournaments } from '../tournament/schema.js';
import type { Clock, Pace } from './pace.js';
import { DETECTION_CHANNEL, holdQueue, NUDGE, queueState, waitingPlayers, type WaitingPlayer } from './queue.js';
import { RegisterError, type PlayerRegister, type RegisterFailure, type RegisterQuery } from './register.js';
import { licenceColumns, MAX_KEPT_PEOPLE, registryPlayer, reopens } from './result.js';
import { playerDetections, type DetectedPerson } from './schema.js';
import { askRegister, readSearches, storeAnswer } from './search-cache.js';
import { nextSearchStep, type SearchStep, type StoredSearch } from './search-plan.js';

const MINUTE = 60_000;
/** DET-003 item 3: the waits before the first, second and third repeat, each with up to 25 % added. */
export const RETRY_WAITS_MS = [30_000, 2 * MINUTE, 8 * MINUTE] as const;
/** DET-003 item 4: a longer `Retry-After` ends the check of the players who wait for that search. */
export const LONGEST_RETRY_AFTER_MS = 30 * MINUTE;
/** No wait is longer than this, whatever the register says. */
const LONGEST_WAIT_MS = 24 * 60 * MINUTE;

const RETRIED: readonly RegisterFailure[] = ['RATE_LIMITED', 'UNAVAILABLE', 'TIMEOUT'];
const STOPS: readonly RegisterFailure[] = ['REFUSED', 'SESSION_EXPIRED'];

export interface CheckerDeps {
  db: Db;
  register: PlayerRegister;
  pace: Pace;
  clock: Clock;
  /** `SSTZ_CACHE_DAYS` (DET-002 item 3). */
  cacheDays: number;
  logger: Pick<Logger, 'warn' | 'info'>;
  random?: () => number;
  memory?: WorkerMemory;
}

/** What outlives a checker that failed: a wait or a stop that could not be written, because the database was down. */
export interface WorkerMemory {
  hold: Date | 'stopped' | null;
}

/**
 * Writes a wait or a stop that is remembered. It stays remembered until it is stored, so nothing is asked before that. The
 * later end counts, so a server may write it whether or not it has the queue.
 */
async function storeHold(db: Db, memory: WorkerMemory, now: Date): Promise<void> {
  if (memory.hold === null) return;
  await holdQueue(db, memory.hold, now);
  memory.hold = null;
}

/** What one step did: `asked` means go on at once, `until` when there is something to do, `null` when only a message can say. */
export type StepResult = { did: 'asked' } | { did: 'nothing'; until: number | null };

const sameQuery = (step: SearchStep, query: RegisterQuery) =>
  step.kind === 'search' && step.query.term === query.term && step.query.menOnly === query.menOnly;

/**
 * Works off the queue (DET-001, DET-003, DET-005), one request in a step. Each step reads everything again, so a player who
 * was deleted, renamed or taken out, or a restart, never leads to a search that nobody needs.
 */
export function createChecker(deps: CheckerDeps): { step(): Promise<StepResult> } {
  const { db, register, pace, clock, cacheDays, logger, random = Math.random, memory = { hold: null } } = deps;
  const now = () => new Date(clock.now());
  const hold = () => storeHold(db, memory, now());

  const planOf = (player: WaitingPlayer, stored: ReadonlyMap<string, StoredSearch>) => nextSearchStep(registryPlayer(player), stored, player.date);

  /**
   * Locks the player and their row in the queue, the player first as every other change does. Null when the player was
   * deleted, renamed or taken out of the queue in the meantime: then nothing about them may be stored (DET-009 item 6).
   */
  async function lockWaiting(tx: Db, player: Pick<WaitingPlayer, 'id' | 'name'>) {
    const [current] = await tx.select().from(players).where(eq(players.id, player.id)).for('update');
    if (!current || current.name !== player.name) return null;
    const [detection] = await tx.select().from(playerDetections).where(eq(playerDetections.playerId, player.id)).for('update');
    return detection?.state === 'waiting' ? { player: current, detection } : null;
  }

  async function finish(player: WaitingPlayer, step: Exclude<SearchStep, { kind: 'search' }>): Promise<void> {
    await db.transaction(async (raw) => {
      const tx = raw as unknown as Db;
      // First, and before the player: a change of the date then waits, and sees this result when it renews the licences.
      const [tournament] = await tx.select({ date: tournaments.date }).from(tournaments).where(eq(tournaments.id, player.tournamentId)).for('key share');
      const locked = await lockWaiting(tx, player);
      if (!locked) return;
      const done = { attempts: 0, nextAttemptAt: null, checkedAt: now() };
      if (step.kind === 'manual_review') {
        // DET-005 item 3: the people found before stay.
        await tx.update(playerDetections).set({ ...done, state: 'manual_review', reason: step.reason }).where(eq(playerDetections.playerId, player.id));
        return;
      }
      // Age, sex and date as they are now: they only order the people.
      const date = tournament?.date ?? player.date;
      const found = matchRegistry<DetectedPerson>(registryPlayer(locked.player), step.people, date);
      const people = found.matches.slice(0, MAX_KEPT_PEOPLE).map((match) => match.person);
      // DET-008 item 2: a new finding puts a decided player back to "Na kontrolu"; the decision is then made again.
      const asksAgain = reopens(locked.detection, people, date, memberStateOf(locked.player));
      const decided = asksAgain ? { ...locked.detection, decision: null } : locked.detection;
      await tx
        .update(playerDetections)
        .set({
          ...done,
          state: people.length > 0 ? 'found' : 'none',
          reason: null,
          people,
          foundCount: found.matches.length,
          ...(asksAgain ? { decision: null, decidedAt: null } : {}),
          ...licenceColumns(found, people, decided, date),
        })
        .where(eq(playerDetections.playerId, player.id));
    });
  }

  /** Everybody who waits for the same search as the player whose turn it was. */
  async function waitingFor(query: RegisterQuery): Promise<WaitingPlayer[]> {
    const waiting = await waitingPlayers(db);
    const stored = await readSearches(db, waiting.map((p) => p.name), now());
    return waiting.filter((player) => sameQuery(planOf(player, stored), query));
  }

  /** Changes the rows of a group one by one, each only while the player still waits under the same name. */
  async function mark(group: readonly WaitingPlayer[], values: Partial<typeof playerDetections.$inferInsert>): Promise<void> {
    for (const player of group) {
      await db.transaction(async (raw) => {
        const tx = raw as unknown as Db;
        if (await lockWaiting(tx, player)) await tx.update(playerDetections).set(values).where(eq(playerDetections.playerId, player.id));
      });
    }
  }

  async function fail(query: RegisterQuery, err: RegisterError): Promise<void> {
    if (STOPS.includes(err.reason)) {
      memory.hold = 'stopped';
      logger.warn('detection queue stopped', { reason: err.reason });
      return hold();
    }
    const asked = err.retryAfterMs === null ? null : Math.min(err.retryAfterMs, LONGEST_WAIT_MS);
    // At once, before anything that can fail: what the register asks for is kept also when these players are given up.
    if (asked !== null) memory.hold = new Date(clock.now() + asked);
    else if (RETRIED.includes(err.reason)) memory.hold = new Date(clock.now() + RETRY_WAITS_MS[0]);
    const group = await waitingFor(query);
    const attempts = Math.max(0, ...group.map((p) => p.attempts));
    const again = RETRIED.includes(err.reason) && attempts < RETRY_WAITS_MS.length && (asked ?? 0) <= LONGEST_RETRY_AFTER_MS;
    if (asked === null) memory.hold = again ? new Date(clock.now() + Math.round(RETRY_WAITS_MS[attempts]! * (1 + random() * 0.25))) : null;
    const until = memory.hold instanceof Date ? memory.hold : null;
    await hold();
    await mark(group, again ? { attempts: attempts + 1, nextAttemptAt: until } : { state: 'manual_review', reason: err.reason, attempts: 0, nextAttemptAt: null, checkedAt: now() });
  }

  return {
    async step() {
      await hold();
      const waiting = await waitingPlayers(db);
      const stored = await readSearches(db, waiting.map((p) => p.name), now());
      let next: { player: WaitingPlayer; query: RegisterQuery } | null = null;
      for (const player of waiting) {
        const step = planOf(player, stored);
        if (step.kind !== 'search') await finish(player, step);
        else next ??= { player, query: step.query };
      }
      if (!next) return { did: 'nothing', until: null };

      const queue = await queueState(db, now());
      if (queue.state === 'stopped') return { did: 'nothing', until: null };
      const earliest = Math.max(pace.readyAt(), queue.state === 'waiting' ? queue.until.getTime() : 0);
      if (earliest > clock.now()) return { did: 'nothing', until: earliest };

      const { player, query } = next;
      try {
        const answer = await askRegister(register, query, logger);
        // The repeats are counted for each search: the next one of these players starts anew (DET-003 item 4).
        if (waiting.some((p) => p.attempts > 0)) await mark(await waitingFor(query), { attempts: 0 });
        await db.transaction(async (raw) => {
          const tx = raw as unknown as Db;
          if (await lockWaiting(tx, player)) await storeAnswer(tx, query, answer, { now: now(), cacheDays });
        });
      } catch (err) {
        if (!(err instanceof RegisterError)) throw err;
        await fail(query, err);
      }
      return { did: 'asked' };
    },
  };
}

/** The Postgres advisory lock of the one worker of all running servers ("sstz"). */
const WORKER_LOCK = 0x7373747a;
/** How often an idle or waiting worker looks by itself, should a message have been lost. */
const LOOK_EVERY_MS = 30_000;
/**
 * How long another server waits before it asks for the lock again, and a failed step before the next one. Shorter than the
 * first pause of a server that takes over (at least 16 seconds), so a refusal that could not be stored is stored before that.
 */
const TRY_AGAIN_MS = 15_000;

export interface DetectionWorkerOptions extends Pick<CheckerDeps, 'db' | 'cacheDays' | 'logger'> {
  connectionString: string;
  /** Makes the register; its hooks have to be called around every single request. */
  register: (hooks: { beforeRequest(): Promise<void>; afterRequest(): void }) => PlayerRegister;
  /** Made anew whenever this server takes over. */
  pace: () => Pace;
  /** For tests. */
  timing?: { lookEveryMs?: number; tryAgainMs?: number };
}

/**
 * Runs the checker on one server at a time (DET-003 item 1, DET-005 item 4): the one that holds the lock, on a connection of
 * its own. When that connection or server is lost, Postgres frees the lock and another server takes over.
 */
export function startDetectionWorker(options: DetectionWorkerOptions): { stop(): Promise<void> } {
  const { db, connectionString, logger, cacheDays } = options;
  const lookEveryMs = options.timing?.lookEveryMs ?? LOOK_EVERY_MS;
  const tryAgainMs = options.timing?.tryAgainMs ?? TRY_AGAIN_MS;
  let stopped = false;
  const memory: WorkerMemory = { hold: null };
  let wakeUp: (() => void) | null = null;
  let messages = 0;

  /** Sleeps until the time is over, a message arrives or the worker is stopped. */
  function rest(ms: number, seen: number): Promise<void> {
    if (stopped || messages !== seen) return Promise.resolve();
    return new Promise((resolve) => {
      const timer = setTimeout(done, ms);
      timer.unref();
      function done() {
        clearTimeout(timer);
        wakeUp = null;
        resolve();
      }
      wakeUp = done;
    });
  }
  const wake = () => {
    messages += 1;
    wakeUp?.();
  };

  async function work(): Promise<void> {
    const own = new pg.Client({ connectionString, connectionTimeoutMillis: DB_CONNECT_TIMEOUT_MS, query_timeout: 5000, keepAlive: true });
    let lost = false;
    own.on('error', () => {
      lost = true;
      wake();
    });
    own.on('end', () => {
      lost = true;
      wake();
    });
    try {
      await own.connect();
      // Before the lock: another server may get the queue first, and must know of a refusal that this one could not store.
      await storeHold(db, memory, new Date());
      for (;;) {
        const { rows } = await own.query<{ mine: boolean }>('SELECT pg_try_advisory_lock($1) AS mine', [WORKER_LOCK]);
        if (rows[0]?.mine) break;
        await rest(tryAgainMs, messages);
        if (stopped || lost) return;
      }
      const pace = options.pace();
      own.on('notification', (message) => {
        if (message.payload === NUDGE) pace.hurry();
        wake();
      });
      await own.query(`LISTEN ${DETECTION_CHANNEL}`);
      const clock: Clock = { now: Date.now, sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms).unref()) };
      const checker = createChecker({
        db,
        // After the pause and before each request, not only each search: the lock can be lost in between.
        register: options.register({
          async beforeRequest() {
            await pace.beforeRequest();
            if (stopped || lost) throw new Error('WORKER_STOPPED');
            await own.query('SELECT 1'); // throws when the connection, and with it the lock, is gone
          },
          afterRequest: pace.afterRequest,
        }),
        pace,
        clock,
        cacheDays,
        logger,
        memory,
      });
      while (!stopped && !lost) {
        const seen = messages;
        const result = await checker.step();
        if (result.did === 'asked') continue;
        const left = result.until === null ? lookEveryMs : Math.max(0, result.until - Date.now());
        await rest(Math.min(left, lookEveryMs), seen);
      }
    } finally {
      await own.end().catch(() => undefined);
    }
  }

  const running = (async () => {
    while (!stopped) {
      try {
        await work();
      } catch (err) {
        // The code only: a database error can quote the query with a name in it (PRV-005 item 3).
        if (!stopped) logger.warn('detection worker failed', { code: errorCode(err) ?? errorClass(err) });
      }
      if (!stopped) await rest(tryAgainMs, messages);
    }
  })();

  return {
    /** A request that is on its way ends first: only then is the lock free for another server. */
    async stop() {
      stopped = true;
      wake();
      await running;
    },
  };
}
