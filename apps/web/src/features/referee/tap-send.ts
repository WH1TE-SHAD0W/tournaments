import { confirmedFromMatch, type Confirmed, type FinishedSet, type ConfirmReply, type FinishReply, type PendingTap, type Refusal, type TapReply, type UndoReply } from './tap-queue';
import { scopeApiUrlToPage } from '@/lib/tournament-path';
import { trackRequest } from './sign-out-outbox';

/**
 * Sends one tap to `POST /api/referee/matches/:id/tap` (SCO-005, LIV-003). It uses `fetch` and not the typed RPC
 * client, because the client's `RpcError` keeps only the code: a refusal carries the match's state (the 409 body),
 * which the screen needs. The request id is the caller's and is the same on every retry of the same tap, so the
 * server answers a repeat with the result it already has (PLT-001 AC2).
 *
 * "No answer" is every case where the server may or may not have applied the tap: no response, a timeout, any
 * 5xx (a gateway or proxy answer included), 408, 429, and a 409 without a readable code. Those are sent again with
 * the same request id and seq. Only an answer that says what happened (200, or a readable 4xx) is a result.
 */

/** What one request to the match came to: applied (the reply), refused (a readable answer), or no answer. */
export type ActionOutcome<T> =
  | { kind: 'applied'; reply: T }
  /** `status` is the match's status in the refusal's state; it is sent only when the refusal carries a match. */
  | { kind: 'refused'; code: Refusal; server: Confirmed | null; status?: string }
  | { kind: 'no-answer'; retryAfterMs: number | null };
export type TapOutcome = ActionOutcome<TapReply>;
export type UndoOutcome = ActionOutcome<UndoReply>;
export type ConfirmOutcome = ActionOutcome<ConfirmReply>;
/** A refusal of the finish carries the finished sets of the state it shows, so a completed state can be checked against the sets confirmed. */
export type FinishOutcome =
  | { kind: 'applied'; reply: FinishReply }
  | { kind: 'refused'; code: Refusal; server: Confirmed | null; status?: string; games?: FinishedSet[] }
  | { kind: 'no-answer'; retryAfterMs: number | null };

interface RefusedBody {
  code?: unknown;
  match?: Parameters<typeof confirmedFromMatch>[0] & { status?: unknown };
}

const SERVER_REFUSALS = new Set<Refusal>([
  'MATCH_LOCKED',
  'STALE_VERSION',
  'CONFLICT',
  'INVALID_STATE',
  'NOTHING_TO_UNDO',
  'ORDER_UNKNOWN',
]);
const MAX_RETRY_AFTER_MS = 30_000;

/** The Retry-After header in ms (seconds), clamped; null when absent or not a number. */
export function retryAfterOf(response: Response): number | null {
  const seconds = Number(response.headers.get('Retry-After'));
  if (!Number.isFinite(seconds) || seconds <= 0) return null;
  return Math.min(MAX_RETRY_AFTER_MS, Math.ceil(seconds * 1000));
}

export async function sendTap(
  matchId: string,
  tap: PendingTap,
  input: { version: number; deviceId: string; signal: AbortSignal },
): Promise<TapOutcome> {
  return sendAction<TapReply>(matchId, 'tap', 'tap', tap.requestId, { version: input.version, seq: tap.seq, player: tap.side, deviceId: input.deviceId }, input.signal);
}

/** Undo (SCO-008): the same request id and seq on a repeat, like a tap. The reply is the server's new state. */
export async function sendUndo(
  matchId: string,
  undo: { requestId: string; seq: number; version: number },
  input: { deviceId: string; signal: AbortSignal },
): Promise<UndoOutcome> {
  return sendAction<UndoReply>(matchId, 'undo', 'undo', undo.requestId, { version: undo.version, seq: undo.seq, deviceId: input.deviceId }, input.signal);
}

/**
 * Confirm of a finished set (SCO-006 AC2): `POST /matches/:id/confirm-set`, with the reply under `confirm`. The same
 * request id and seq on a repeat, like a tap; the server answers a repeat with the result it has stored.
 */
export async function sendConfirm(
  matchId: string,
  confirm: { requestId: string; seq: number; version: number },
  input: { deviceId: string; signal: AbortSignal },
): Promise<ConfirmOutcome> {
  return sendAction<ConfirmReply>(matchId, 'confirm-set', 'confirm', confirm.requestId, { version: confirm.version, seq: confirm.seq, deviceId: input.deviceId }, input.signal);
}

/**
 * Finish of the match (SCO-007 AC2): `POST /matches/:id/finish`, the reply under `finish`. The same request id and seq
 * on a repeat; a refusal's state shows whether the match is completed (`status`) and its finished sets (`games`): a
 * completed state with the sets this phone confirmed is the proof of a stored result.
 */
export async function sendFinish(
  matchId: string,
  finish: { requestId: string; seq: number; version: number },
  input: { deviceId: string; signal: AbortSignal },
): Promise<FinishOutcome> {
  return sendAction<FinishReply>(matchId, 'finish', 'finish', finish.requestId, { version: finish.version, seq: finish.seq, deviceId: input.deviceId }, input.signal);
}

/** One request to `POST /api/referee/matches/:id/<path>`; a sign-out waits for it while it is out (SCO-013 item 5). */
function sendAction<T extends { seq: number }>(
  matchId: string,
  path: 'tap' | 'undo' | 'confirm-set' | 'finish',
  replyKey: 'tap' | 'undo' | 'confirm' | 'finish',
  requestId: string,
  payload: Record<string, unknown>,
  signal: AbortSignal,
): Promise<ActionOutcome<T>> {
  return trackRequest(requestAction<T>(matchId, path, replyKey, requestId, payload, signal));
}

/** The request itself; the reply is read from the body's key `replyKey`. */
async function requestAction<T extends { seq: number }>(
  matchId: string,
  path: 'tap' | 'undo' | 'confirm-set' | 'finish',
  replyKey: 'tap' | 'undo' | 'confirm' | 'finish',
  requestId: string,
  payload: Record<string, unknown>,
  signal: AbortSignal,
): Promise<ActionOutcome<T>> {
  let response: Response;
  try {
    response = await fetch(scopeApiUrlToPage(`/api/referee/matches/${encodeURIComponent(matchId)}/${path}`), {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', 'X-Request-ID': requestId },
      body: JSON.stringify(payload),
      signal,
    });
  } catch {
    // Connection lost, or our own timeout (the signal): no answer.
    return { kind: 'no-answer', retryAfterMs: null };
  }

  const retryAfterMs = retryAfterOf(response);
  const body: unknown = await response.json().catch(() => null);

  if (response.ok) {
    const reply = (body as Record<string, unknown> | null)?.[replyKey] as T | undefined;
    // A body we cannot read is no answer: the same request id gets the stored result back.
    if (!reply || typeof reply.seq !== 'number') return { kind: 'no-answer', retryAfterMs };
    return { kind: 'applied', reply };
  }

  // Not an answer about the tap: the server may or may not have applied it.
  if (response.status >= 500 || response.status === 408 || response.status === 429) {
    return { kind: 'no-answer', retryAfterMs };
  }

  const refused = (body ?? {}) as RefusedBody;
  if (response.status === 409) {
    if (typeof refused.code !== 'string') return { kind: 'no-answer', retryAfterMs };
    if (refused.code === 'REQUEST_IN_PROGRESS') return { kind: 'no-answer', retryAfterMs };
    const code: Refusal = SERVER_REFUSALS.has(refused.code as Refusal) ? (refused.code as Refusal) : 'OTHER';
    const server = refused.match ? confirmedFromMatch(refused.match) : null;
    const status = typeof refused.match?.status === 'string' ? refused.match.status : undefined;
    const games = Array.isArray(refused.match?.games)
      ? refused.match.games.map((g) => ({ index: g.index, pointsA: g.pointsA, pointsB: g.pointsB }))
      : undefined;
    return { kind: 'refused', code, server, ...(status !== undefined ? { status } : {}), ...(games !== undefined ? { games } : {}) };
  }
  if (response.status === 401) return { kind: 'refused', code: 'SESSION', server: null };
  if (response.status === 404) return { kind: 'refused', code: 'NOT_FOUND', server: null };
  return { kind: 'refused', code: 'OTHER', server: null };
}
