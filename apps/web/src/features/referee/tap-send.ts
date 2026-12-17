import { confirmedFromMatch, type Confirmed, type PendingTap, type Refusal, type TapReply } from './tap-queue';

/**
 * Sends one tap to `POST /api/referee/matches/:id/tap` (SCO-005, LIV-003). It uses `fetch` and not the typed RPC
 * client, because the client's `RpcError` keeps only the code: a refusal carries the match's state (the 409 body),
 * which the screen needs to show the truth. The request id is sent by the caller and is the same on every retry of
 * the same tap, so the server can answer a repeat with the result it already has (PLT-001 AC2).
 */

export type TapOutcome =
  | { kind: 'applied'; reply: TapReply }
  | { kind: 'refused'; code: Refusal; server: Confirmed | null }
  | { kind: 'no-answer' };

interface RefusedBody {
  code?: string;
  match?: Parameters<typeof confirmedFromMatch>[0];
}

const SERVER_REFUSALS = new Set<Refusal>(['MATCH_LOCKED', 'STALE_VERSION', 'CONFLICT', 'INVALID_STATE']);

function refusalOf(status: number, body: RefusedBody): Refusal {
  if (status === 401) return 'SESSION';
  if (status === 404) return 'NOT_FOUND';
  if (status === 409 && body.code && SERVER_REFUSALS.has(body.code as Refusal)) return body.code as Refusal;
  return 'OTHER';
}

/** Statuses after which no answer is known, so the same tap is sent again with the same request id. */
const NO_ANSWER_STATUSES = new Set([429, 500, 502, 503, 504]);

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
    return { kind: 'no-answer' };
  }

  const body: unknown = await response.json().catch(() => null);

  if (response.ok) {
    const tap = (body as { tap?: TapReply } | null)?.tap;
    // A body we cannot read is no answer: the same request id gets the stored result back.
    if (!tap || typeof tap.seq !== 'number') return { kind: 'no-answer' };
    return { kind: 'applied', reply: tap };
  }

  if (NO_ANSWER_STATUSES.has(response.status)) return { kind: 'no-answer' };

  const refusedBody = (body ?? {}) as RefusedBody;
  if (response.status === 409 && refusedBody.code === 'REQUEST_IN_PROGRESS') return { kind: 'no-answer' };
  const code = refusalOf(response.status, refusedBody);
  const server = refusedBody.match ? confirmedFromMatch(refusedBody.match) : null;
  return { kind: 'refused', code, server };
}
