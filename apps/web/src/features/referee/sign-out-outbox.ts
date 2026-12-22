import { getDeviceId } from '../../lib/device';
import { retryDelayMs } from './tap-queue';
import { sendTap } from './tap-send';
import { clearStoredTaps, defaultTapStorage, readStoredTaps, storedTapKeys, writeStoredTaps, type TapStorage } from './tap-store';

/**
 * SCO-013 items 5 to 7 (#1443): a referee's sign-out sends the actions that wait on this phone first, or discards
 * them; nothing waits into a later session. A waiting action is a stored tap (any match of this device) or any
 * scoring request already out without an answer (`trackRequest`). The scoring screen on view registers what it
 * holds in memory (`registerScoringScreen`). Pure apart from the storage, the clock and `fetch` it is given.
 */

/** SCO-013 item 7: sending and waiting stop after 10 seconds in all; what is left counts as not sent. */
export const SIGN_OUT_SEND_LIMIT_MS = 10_000;
const POLL_MS = 100;
const SEND_TIMEOUT_MS = 5_000;

/** What the scoring screen on view holds that the server has not applied yet. */
export interface ScoringScreenOutbox {
  /** The match whose stored taps the screen sends itself. */
  matchId: string;
  /** How many actions wait (taps in its queue and the undo, confirm or finish that is out). */
  waiting(): number;
  /** True when nothing more will go out by itself (a refusal or a stop holds the rest). */
  stuck(): boolean;
  /** The sign-out succeeded: send nothing more and forget what waits. */
  discard(): void;
  /** A sign-out is waiting until `deadline`: try again at once instead of after the usual pause. */
  sendNow(deadline: number): void;
}

let screen: ScoringScreenOutbox | null = null;
const inFlight = new Set<Promise<unknown>>();

/** The scoring screen registers while it is mounted; the returned function unregisters it. */
export function registerScoringScreen(outbox: ScoringScreenOutbox): () => void {
  screen = outbox;
  return () => {
    if (screen === outbox) screen = null;
  };
}

/** Every scoring request goes through here, so a sign-out can wait for the ones still out (SCO-013 item 5). */
export function trackRequest<T>(request: Promise<T>): Promise<T> {
  inFlight.add(request);
  const done = () => inFlight.delete(request);
  request.then((outcome) => {
    // A refusal while a sign-out waits drops the action (SCO-013 item 3) and its notice leaves with the screen: it
    // counts as discarded, so the warning shows where the referee lands (item 5).
    if (draining && isRefusal(outcome)) refusedWhileDraining += 1;
    done();
  }, done);
  return request;
}

let draining = false;
let refusedWhileDraining = 0;

function isRefusal(outcome: unknown): boolean {
  return typeof outcome === 'object' && outcome !== null && (outcome as { kind?: unknown }).kind === 'refused';
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Sends the stored taps of a match that is not on screen, in order with their request ids (SCO-013 item 2). Stops at
 * the first refusal (the rest is not sent) or at the deadline; what is applied leaves the store at once.
 */
async function sendStoredMatch(storage: TapStorage | null, key: string, matchId: string, deadline: number): Promise<void> {
  const stored = readStoredTaps(storage, key);
  if (!stored) return;
  let { version } = stored;
  const taps = [...stored.taps];
  let attempts = 0;
  let retryAfterMs: number | null = null;
  while (taps.length > 0 && Date.now() < deadline) {
    // the server's Retry-After is kept, as on the scoring screen; past the deadline the tap counts as not sent
    if (attempts > 0) await sleep(Math.min(Math.max(retryDelayMs(attempts), retryAfterMs ?? 0), Math.max(0, deadline - Date.now())));
    if (Date.now() >= deadline) return;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), Math.min(SEND_TIMEOUT_MS, Math.max(1, deadline - Date.now())));
    const outcome = await sendTap(matchId, taps[0]!, { version, deviceId: getDeviceId(), signal: controller.signal }).catch(
      () => ({ kind: 'no-answer', retryAfterMs: null }) as const,
    );
    clearTimeout(timer);
    if (outcome.kind === 'refused') return;
    if (outcome.kind === 'no-answer') {
      attempts += 1;
      retryAfterMs = outcome.retryAfterMs;
      continue;
    }
    attempts = 0;
    retryAfterMs = null;
    taps.shift();
    version = outcome.reply.version;
    if (taps.length === 0) clearStoredTaps(storage, key);
    else writeStoredTaps(storage, key, { version, taps });
  }
}

/** True while anything still waits that could still go out. */
function busy(): boolean {
  return inFlight.size > 0 || (screen !== null && screen.waiting() > 0 && !screen.stuck());
}

/**
 * SCO-013 item 5: before the sign-out request, sends what waits and waits for every request still out, for at most
 * `limitMs` in all. Never throws; what is left afterwards counts as not sent.
 */
/** Whether anything waits on this device: the screen on view, or stored taps of any match. */
export function hasWaiting(storage: TapStorage | null = defaultTapStorage()): boolean {
  return (screen !== null && screen.waiting() > 0) || storedTapKeys(storage, getDeviceId()).length > 0;
}

export async function sendBeforeSignOut(limitMs = SIGN_OUT_SEND_LIMIT_MS, storage: TapStorage | null = defaultTapStorage()): Promise<void> {
  const deadline = Date.now() + limitMs;
  const deviceId = getDeviceId();
  const onScreen = screen?.matchId ?? null;
  draining = true;
  refusedWhileDraining = 0;
  screen?.sendNow(deadline);
  for (const { key, matchId } of storedTapKeys(storage, deviceId)) {
    if (matchId === onScreen) continue;
    if (Date.now() >= deadline) break;
    await sendStoredMatch(storage, key, matchId, deadline);
  }
  while (busy() && Date.now() < deadline) await sleep(Math.min(POLL_MS, Math.max(1, deadline - Date.now())));
  // refusals still count until the sign-out's answer decides (discardWaiting or a failure that keeps everything)
}

/** The sign-out failed: nothing is discarded, and a refusal seen while it waited stays the screen's own notice. */
export function keepWaiting(): void {
  draining = false;
  refusedWhileDraining = 0;
}

/**
 * SCO-013 items 5 and 6: forgets every action still waiting on this device (after a successful sign-out, or for a
 * session that ended without one). Writes nothing on the server. Returns how many were discarded.
 */
export function discardWaiting(storage: TapStorage | null = defaultTapStorage()): number {
  // the count only decides whether the warning shows: an action counted twice changes nothing
  let count = refusedWhileDraining;
  draining = false;
  refusedWhileDraining = 0;
  const onScreen = screen?.matchId ?? null;
  if (screen) {
    count += screen.waiting();
    screen.discard();
  }
  for (const { key, matchId } of storedTapKeys(storage, getDeviceId())) {
    const stored = readStoredTaps(storage, key);
    // the screen on view has counted its own match already
    if (stored && matchId !== onScreen) count += stored.taps.length;
    clearStoredTaps(storage, key);
  }
  // a request still out after the limit is not waited for any longer; its answer is ignored
  count += inFlight.size;
  inFlight.clear();
  return count;
}

let discardedNotice = false;

/** A sign-out from a referee page discarded actions: the PIN screen it opens shows the warning (SCO-013 item 7). */
export function noteDiscarded(): void {
  discardedNotice = true;
}

/** Whether the warning waits for the PIN screen. Reading does not clear it (a render may run twice). */
export function peekDiscardedNotice(): boolean {
  return discardedNotice;
}

/** The PIN screen has shown the warning: it does not show again. */
export function clearDiscardedNotice(): void {
  discardedNotice = false;
}

/** Test helper: forgets the registered screen, the requests and the notice. */
export function resetSignOutOutbox(): void {
  screen = null;
  inFlight.clear();
  discardedNotice = false;
  draining = false;
  refusedWhileDraining = 0;
}
