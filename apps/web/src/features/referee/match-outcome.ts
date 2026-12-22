import { getDeviceId } from "@/lib/device";
import { scopeApiUrlToPage } from "@/lib/tournament-path";
import { trackRequest } from "./sign-out-outbox";

/**
 * The walkover, the no-show timer and the issue flag (SCO-010 items 1 and 3, SCO-011; ports of the prototype's
 * "Kontumácia", "ČASOVAČ NEDOSTAVENIA" and "Nahlásiť problém"). Pure helpers and the one sender these three use.
 */

/** The three kinds of issue a referee can flag (SCO-010 item 3). There is no other kind and no note. */
export const ISSUE_KINDS = ["injury", "dispute", "table_problem"] as const;
export type IssueKind = (typeof ISSUE_KINDS)[number];

/** The server's walkover takes the side that advances; the referee picks the player who did not come (SCO-010 item 1). */
export function advancingSide(absent: "A" | "B"): "A" | "B" {
  return absent === "A" ? "B" : "A";
}

/** Milliseconds left until the no-show timer runs out (SCO-011 AC1); 0 once it has run out. The server's `noShowAt` is the mark. */
export function noShowLeftMs(noShowAt: string, now: number): number {
  const at = Date.parse(noShowAt);
  if (Number.isNaN(at)) return 0;
  return Math.max(0, at - now);
}

/** The whole minutes the timer was set to, from the call time and the mark (10 when the call time is unknown). */
export function noShowMinutes(calledAt: string | null, noShowAt: string): number {
  const called = calledAt ? Date.parse(calledAt) : NaN;
  const at = Date.parse(noShowAt);
  if (Number.isNaN(called) || Number.isNaN(at) || at <= called) return 10;
  return Math.round((at - called) / 60_000);
}

/** How a send came out: applied (the reply), refused (a readable answer with its code), or no answer (may or may not have applied). */
export type OutcomeAnswer<T> =
  | { kind: "applied"; body: T }
  /** `body` is the refusal's body when it carries the match's state (a 409 with `match`). */
  | { kind: "refused"; code: string; status: number; body?: Record<string, unknown> }
  | { kind: "no-answer" };

/** Longest wait for one answer before it counts as lost (the same request id is then sent again). */
export const OUTCOME_TIMEOUT_MS = 8_000;

/** The routes that answer with this helper: the walkover and the issue flag (SCO-010), the retirement (SCO-010 item 2), the timeout (SCO-009), the cards (SCO-016), the takeover (SCO-004) and the correction of a completed match's sets and its knock-on preview (SCO-012). */
export type MatchOutcomePath = "walkover" | "flag" | "retire" | "takeover" | "timeout/start" | "timeout/cancel" | "timeout/remove" | "card" | "card/remove" | "correct" | "correct/preview";

/**
 * One POST to `/api/referee/matches/:id/<path>` with the request id in `X-Request-ID`. The answer is classed like the tap's
 * sender: 5xx (a proxy answer included), 408, 429, a lost connection, a timeout, and a 409 without a readable code are no
 * answer. Any other answer says what happened. The caller keeps the request id for a retry of the same choice.
 */
export function postMatchOutcome<T>(
  matchId: string,
  path: MatchOutcomePath,
  requestId: string,
  payload: Record<string, unknown>,
  timeoutMs: number = OUTCOME_TIMEOUT_MS,
): Promise<OutcomeAnswer<T>> {
  const request = requestMatchOutcome<T>(matchId, path, requestId, payload, timeoutMs);
  // a sign-out waits for an action while it is out (SCO-013 item 5); a correction's preview changes nothing
  return path === "correct/preview" ? request : trackRequest(request);
}

async function requestMatchOutcome<T>(
  matchId: string,
  path: MatchOutcomePath,
  requestId: string,
  payload: Record<string, unknown>,
  timeoutMs: number,
): Promise<OutcomeAnswer<T>> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    let response: Response;
    try {
      response = await fetch(scopeApiUrlToPage(`/api/referee/matches/${encodeURIComponent(matchId)}/${path}`), {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json", "X-Request-ID": requestId },
        body: JSON.stringify({ ...payload, deviceId: getDeviceId() }),
        signal: controller.signal,
      });
    } catch {
      return { kind: "no-answer" };
    }
    const body = (await response.json().catch(() => null)) as Record<string, unknown> | null;
    if (response.ok) {
      return body ? { kind: "applied", body: body as T } : { kind: "no-answer" };
    }
    if (response.status >= 500 || response.status === 408 || response.status === 429) return { kind: "no-answer" };
    const code = typeof body?.code === "string" ? body.code : null;
    // A 409 without a code, or one that says the request id is busy or was already used, is no answer: the same id is sent again.
    if (response.status === 409 && (code === null || code === "REQUEST_IN_PROGRESS" || code === "CONFLICT")) return { kind: "no-answer" };
    if (response.status === 401) return { kind: "refused", code: "SESSION", status: 401 };
    // The refusal's state is kept only when the answer carries one (a 409 with the match), so a refusal without it is unchanged.
    const state = body && typeof body.match === "object" && body.match !== null ? { body } : {};
    return { kind: "refused", code: code ?? "OTHER", status: response.status, ...state };
  } finally {
    clearTimeout(timer);
  }
}
