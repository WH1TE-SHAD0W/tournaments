import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { useQueryClient } from "@tanstack/react-query";
import { randomRequestId } from "@/lib/rpc";
import { refereeMatchesKey } from "./matches-query";
import { postMatchOutcome, type MatchOutcomePath, type OutcomeAnswer } from "./match-outcome";
import { serverNow } from "./server-clock";

/**
 * The one-minute timeout of a match (SCO-009 AC1, AC2): start it, cancel it early, and count it down on the server's
 * clock. The end time is the server's (`timeoutEndsAt`, from the live state); the phone keeps it only while the
 * countdown runs. A start or a cancel takes the next sequence number like a tap (`seqUsed` moves the tap queue on), and
 * a retry of the same choice keeps its request id and seq, so a stored answer comes back and nothing is applied twice
 * (SCO-009, PLT-001 AC2). A 409 INVALID_STATE is read from the state it carries: a start while one runs shows that
 * countdown, a cancel with nothing to cancel closes it.
 */

/** How often the countdown reads the server clock (ms). */
export const TIMEOUT_TICK_MS = 250;

type Action = "start" | "cancel";
type TimeoutReply = { timeout: { seq: number; timeoutEndsAt: string | null } };

/** What the countdown and the controls show about the last request (text keys in referee.json). */
export type TimeoutError = "no_answer" | "stale" | "locked" | "already_running" | "nothing_to_cancel" | "other";

export const TIMEOUT_ERROR_KEY = {
  no_answer: "timeout.no_answer",
  stale: "timeout.stale",
  locked: "timeout.locked",
  already_running: "timeout.already_running",
  nothing_to_cancel: "timeout.nothing_to_cancel",
  other: "timeout.other",
} as const satisfies Record<TimeoutError, string>;

/** The match state a refusal carries (`RefereeMatchState`, only the live timeout is read here). */
function timeoutEndOf(body: Record<string, unknown> | null | undefined): string | null {
  const match = body?.match as { live?: { timeoutEnd?: unknown } | null } | undefined;
  const end = match?.live?.timeoutEnd;
  return typeof end === "string" ? end : null;
}

/** True while a countdown that ends at `endsAt` still runs on the server's clock. */
export function timeoutRunning(endsAt: string | null, now: number = serverNow()): boolean {
  if (endsAt === null) return false;
  const end = Date.parse(endsAt);
  return !Number.isNaN(end) && end > now;
}

export function useTimeout({
  matchId,
  version,
  nextSeq,
  idle,
  seqUsed,
}: {
  matchId: string;
  /** The match version the screen confirmed; undefined until the list has been read. */
  version: number | undefined;
  /** The sequence number the next live action takes. */
  nextSeq: number;
  /** True when the screen may take a live action now (no tap waits, nothing is out). */
  idle: boolean;
  seqUsed: (seq: number) => void;
}) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [endsAt, setEndsAt] = useState<string | null>(null);
  const [busy, setBusy] = useState<Action | null>(null);
  const [error, setError] = useState<TimeoutError | null>(null);
  const [canRetry, setCanRetry] = useState(false);
  // The choice on its way: the same request id, seq and version on every retry of that choice.
  const pending = useRef<{ action: Action; requestId: string; seq: number; version: number } | null>(null);
  const busyRef = useRef(false);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const send = useCallback(
    async (action: Action) => {
      if (busyRef.current || version === undefined) return;
      let choice = pending.current;
      if (!choice || choice.action !== action) {
        choice = { action, requestId: randomRequestId(), seq: nextSeq, version };
        pending.current = choice;
      }
      busyRef.current = true;
      setBusy(action);
      setError(null);
      const path: MatchOutcomePath = action === "start" ? "timeout/start" : "timeout/cancel";
      const answer: OutcomeAnswer<TimeoutReply> = await postMatchOutcome<TimeoutReply>(matchId, path, choice.requestId, {
        version: choice.version,
        seq: choice.seq,
      });
      busyRef.current = false;
      if (!alive.current) return;
      setBusy(null);

      if (answer.kind === "no-answer") {
        setCanRetry(true);
        setError("no_answer");
        return;
      }
      pending.current = null;
      setCanRetry(false);
      if (answer.kind === "applied") {
        seqUsed(answer.body.timeout.seq);
        setEndsAt(answer.body.timeout.timeoutEndsAt);
        return;
      }
      if (answer.code === "SESSION") {
        void navigate({ to: "/referee/pin", replace: true });
        return;
      }
      void queryClient.invalidateQueries({ queryKey: refereeMatchesKey });
      if (answer.code === "INVALID_STATE") {
        // The state says what runs: a start while one runs shows it; a cancel with none closes the countdown.
        const running = timeoutEndOf(answer.body);
        if (action === "start" && timeoutRunning(running)) {
          setEndsAt(running);
          setError("already_running");
          return;
        }
        setEndsAt(null);
        setError(action === "cancel" ? "nothing_to_cancel" : "other");
        return;
      }
      if (answer.code === "STALE_VERSION") setError("stale");
      else if (answer.code === "MATCH_LOCKED") setError("locked");
      else setError("other");
    },
    [matchId, version, nextSeq, seqUsed, navigate, queryClient],
  );

  const start = useCallback(() => {
    if (idle) void send("start");
  }, [idle, send]);
  const cancel = useCallback(() => {
    void send("cancel");
  }, [send]);
  const retry = useCallback(() => {
    if (busy === null && pending.current) void send(pending.current.action);
  }, [busy, send]);
  /** The countdown ran out on the server's clock: the screen returns to scoring; nothing is sent. */
  const expire = useCallback(() => setEndsAt(null), []);

  return {
    endsAt,
    running: timeoutRunning(endsAt),
    busy,
    error,
    canRetry,
    start,
    cancel,
    retry,
    expire,
  };
}
