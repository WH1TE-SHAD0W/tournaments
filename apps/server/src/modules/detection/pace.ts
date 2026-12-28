import { REGISTER_TIMEOUT_MS } from './register-http.js';

/** Time as the worker sees it, so that tests can use a clock of their own. */
export interface Clock {
  now(): number;
  sleep(ms: number): Promise<void>;
}

export interface Pause {
  minMs: number;
  maxMs: number;
  /**
   * Added before the very first request: the server that asked before this one can have lost the queue in the middle of a
   * request, which ends by itself within this time.
   */
  startMs: number;
}

/** DET-003 item 1: the random pause between two requests to the SSTZ. */
export const SSTZ_PAUSE: Pause = { minMs: 6_000, maxMs: 12_000, startMs: REGISTER_TIMEOUT_MS };
/** The fake register asks nobody, so its queue need not be slow. */
export const FAKE_PAUSE: Pause = { minMs: 100, maxMs: 300, startMs: 0 };

export interface Pace {
  /** When the next request may start. */
  readyAt(): number;
  /** Waits for that moment. */
  beforeRequest(): Promise<void>;
  /** Starts the next pause. */
  afterRequest(): void;
  /** Cuts the pause that is running to the shortest one (DET-006 item 10). */
  hurry(): void;
}

/** It starts with a pause: another server may have asked a moment ago, before this one took over. */
export function createPace(clock: Clock, pause: Pause, random: () => number = Math.random): Pace {
  const pick = () => Math.round(pause.minMs + random() * (pause.maxMs - pause.minMs));
  let lastEnd = clock.now();
  let shortest = pause.startMs + pause.minMs;
  let gap = pause.startMs + pick();
  const readyAt = () => lastEnd + gap;
  return {
    readyAt,
    async beforeRequest() {
      for (let left = readyAt() - clock.now(); left > 0; left = readyAt() - clock.now()) await clock.sleep(left);
    },
    afterRequest() {
      lastEnd = clock.now();
      gap = pick();
      shortest = pause.minMs;
    },
    hurry() {
      gap = Math.min(gap, shortest);
    },
  };
}
