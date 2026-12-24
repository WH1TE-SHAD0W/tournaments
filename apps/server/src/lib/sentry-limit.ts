import { createHash } from 'node:crypto';
import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { z } from 'zod';
import { errorClass, errorCode } from './error-info.js';
import type { Logger } from './logger.js';
import { outsideRequests } from './request-id.js';

/**
 * How many reports this server may send to Sentry (PLT-006 item 7, #1578), so that all servers and browsers together
 * fit the free plan. The count is one small file in the container's temporary folder: it survives a restart, so a
 * server that crashes in a loop stops sending, and a deploy (a new container) starts it again.
 */

const HOUR_MS = 60 * 60_000;
const DAY_MS = 24 * HOUR_MS;
export const MAX_PER_HOUR = 10;
export const MAX_PER_DAY = 20;
/** Of one kind of failure, so that one old fault cannot hide a new one. */
export const MAX_SAME_PER_HOUR = 3;
export const MAX_SAME_PER_DAY = 6;
/** The database outage's own limit (item 5): the next report this long after the last, all routes and codes together. */
export const OUTAGE_KIND = 'outage';
const OUTAGE_GAP_MS = 60_000;
/** A storm of failures above the limit writes its held-back number at most this often. */
const HELD_WRITE_MS = 1000;

/** The count's file in the running server. */
export const REPORT_COUNT_FILE = join(tmpdir(), 'tournaments-sentry-reports.json');

/** Numbers, times and hashes only: a hash stands for the kind of failure. */
const stateSchema = z.strictObject({
  sent: z.array(z.tuple([z.number().int(), z.string().regex(/^[0-9a-f]{16}$/)])).max(MAX_PER_DAY),
  held: z.strictObject({ since: z.number().int(), count: z.number().int().min(0) }),
});
type State = z.infer<typeof stateSchema>;

export interface ReportLimitOptions {
  file: string;
  logger: Logger;
  /** Test seam: the clock. */
  now?: () => number;
}

const hashOf = (kind: string) => createHash('sha256').update(kind).digest('hex').slice(0, 16);

/**
 * Whether one more report of this kind may go out. A `true` is already counted, in the file too. What is held back is
 * counted as well, and one log line an hour says how many. `ending`: the process ends after this one, so its count is
 * written at once.
 */
export function createReportLimit({ file, logger, now = Date.now }: ReportLimitOptions): (kind: string, ending?: boolean) => boolean {
  let unwritable = false;
  let heldWrite: NodeJS.Timeout | undefined;
  let timer: NodeJS.Timeout | undefined;

  /** These lines are about the server, not about the request that happens to be running. */
  const warn = (message: string, fields: Record<string, unknown>) => outsideRequests(() => logger.warn(message, fields));

  function save(next: State): boolean {
    try {
      // Renamed into place, so a process that ends in the middle never leaves half a file.
      writeFileSync(`${file}.tmp`, JSON.stringify(next));
      renameSync(`${file}.tmp`, file);
      unwritable = false;
      return true;
    } catch (err) {
      if (!unwritable) warn('sentry report count cannot be written, nothing is reported', { code: errorCode(err) ?? errorClass(err) });
      unwritable = true;
      return false;
    }
  }

  function load(): State {
    const empty: State = { sent: [], held: { since: 0, count: 0 } };
    try {
      return stateSchema.parse(JSON.parse(readFileSync(file, 'utf8')));
    } catch (err) {
      if (errorCode(err) === 'ENOENT') return empty;
      // Nobody knows what was sent, so the day counts as used up.
      const usedUp: State = { ...empty, sent: Array.from({ length: MAX_PER_DAY }, () => [now(), hashOf('damaged')]) };
      if (save(usedUp)) warn('sentry report count was damaged, nothing is reported for a day', {});
      return usedUp;
    }
  }

  let state = load();

  /** The hourly line about what was held back, when it is due; otherwise a timer for it. */
  function announceHeld(): void {
    const { since, count } = state.held;
    if (count === 0) return;
    const wait = since + HOUR_MS - now();
    // More than an hour to go means that the clock was set back.
    if (wait <= 0 || wait > HOUR_MS) {
      warn('sentry reports held back', { count });
      state = { ...state, held: { since: 0, count: 0 } };
      save(state);
      return;
    }
    if (timer) return;
    timer = setTimeout(() => {
      timer = undefined;
      announceHeld();
    }, wait);
    timer.unref();
  }

  announceHeld();

  return (kind, ending = false) => {
    announceHeld();
    const at = now();
    const hash = hashOf(kind);
    // A time ahead of the clock (it was set back) still counts, unless it is more than a day away.
    const sent = state.sent.filter(([time]) => Math.abs(at - time) < DAY_MS);
    const same = sent.filter(([, other]) => other === hash);
    const lastHour = (entries: State['sent']) => entries.filter(([time]) => at - time < HOUR_MS).length;
    const allowed =
      sent.length < MAX_PER_DAY &&
      same.length < MAX_SAME_PER_DAY &&
      lastHour(sent) < MAX_PER_HOUR &&
      lastHour(same) < MAX_SAME_PER_HOUR &&
      (kind !== OUTAGE_KIND || same.every(([time]) => Math.abs(at - time) >= OUTAGE_GAP_MS));

    if (allowed) {
      const next: State = { ...state, sent: [...sent, [at, hash]] };
      if (save(next)) {
        state = next;
        return true;
      }
    }
    const { since, count } = state.held;
    state = { sent, held: { since: count === 0 ? at : since, count: count + 1 } };
    if (ending) {
      save(state);
    } else if (!heldWrite && !unwritable) {
      heldWrite = setTimeout(() => {
        heldWrite = undefined;
        save(state);
      }, HELD_WRITE_MS);
      heldWrite.unref();
    }
    announceHeld();
    return false;
  };
}
