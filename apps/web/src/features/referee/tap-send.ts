import { confirmedFromMatch, type Confirmed, type PendingTap, type Refusal, type TapReply } from './tap-queue';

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

export type TapOutcome =
  | { kind: 'applied'; reply: TapReply }
  | { kind: 'refused'; code: Refusal; server: Confirmed | null }
  | { kind: 'no-answer'; retryAfterMs: number | null };

interface RefusedBody {
  code?: unknown;
  match?: Parameters<typeof confirmedFromMatch>[0];
}

const SERVER_REFUSALS = new Set<Refusal>(['MATCH_LOCKED', 'STALE_VERSION', 'CONFLICT', 'INVALID_STATE']);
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
  let response: Response;
  try {
    response = await fetch(`/api/referee/matches/${encodeURIComponent(matchId)}/tap`, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', 'X-Request-ID': tap.requestId },
      body: JSON.stringify({ version: input.version, seq: tap.seq, player: tap.side, deviceId: input.deviceId }),
      signal: input.signal,
    });
  } catch {
    // Connection lost, or our own timeout (the signal): no answer.
    return { kind: 'no-answer', retryAfterMs: null };
  }

  const retryAfterMs = retryAfterOf(response);
  const body: unknown = await response.json().catch(() => null);

  if (response.ok) {
    const tap = (body as { tap?: TapReply } | null)?.tap;
    // A body we cannot read is no answer: the same request id gets the stored result back.
    if (!tap || typeof tap.seq !== 'number') return { kind: 'no-answer', retryAfterMs };
    return { kind: 'applied', reply: tap };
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
    return { kind: 'refused', code, server };
  }
  if (response.status === 401) return { kind: 'refused', code: 'SESSION', server: null };
  if (response.status === 404) return { kind: 'refused', code: 'NOT_FOUND', server: null };
  return { kind: 'refused', code: 'OTHER', server: null };
}
