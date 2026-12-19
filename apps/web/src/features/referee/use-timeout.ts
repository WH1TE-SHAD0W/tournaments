import { useTournamentId } from "@/lib/tournament-path";
import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { useQueryClient, type QueryClient } from "@tanstack/react-query";
import { randomRequestId } from "@/lib/rpc";
import { loadRefereeMatches, refereeMatchesKey } from "./matches-query";
import { postMatchOutcome, type MatchOutcomePath, type OutcomeAnswer } from "./match-outcome";
import { serverNow } from "./server-clock";

/**
 * The one-minute timeout of a match (SCO-009 AC1, AC2): start it, cancel it early, and count it down on the server's
 * clock. The end time is the server's (`timeoutEndsAt`, from the live state); the phone keeps it only while the
 * countdown runs. A start or a cancel takes the next sequence number like a tap (`seqUsed` moves the tap queue on).
 *
 * While a timeout choice is unresolved (sent and no answer yet, or a no-answer waiting for its retry) the screen is
 * frozen: `unresolved` is true and the panels, Undo, the set and finish confirms and Retirement are off, because the
 * sequence number of the choice is not known to be free. A retry of the same choice keeps its request id and seq
 * (SCO-009, PLT-001 AC2). After a no-answer the list is read again and the server's last sequence number is taken;
 * when it has moved past the choice's seq and the retry still gets no answer, the choice is dropped and the screen is
 * resynced, so a stale seq is never resent for good. Expiry of the countdown drops any choice and resyncs as well.
 * A 409 INVALID_STATE is read from the state it carries: a start while one runs shows that countdown, a cancel with
 * nothing to cancel closes it.
 */

/** How often the countdown reads the server clock (ms). */
export const TIMEOUT_TICK_MS = 250;

/** Text keys (referee.json) for the last request, shown in the countdown or beside the controls. */
export const TIMEOUT_ERROR_KEY = {
  no_answer: "timeout.no_answer",
  stale: "timeout.stale",
  locked: "timeout.locked",
  already_running: "timeout.already_running",
  nothing_to_cancel: "timeout.nothing_to_cancel",
  used: "timeout.used_refused",
  unsure: "timeout.unsure",
  other: "timeout.other",
} as const satisfies Record<string, string>;
export type TimeoutError = keyof typeof TIMEOUT_ERROR_KEY;

/**
 * SCO-009 item 1: the notices that concern one player name that player when the phone knows who it is (the refused
 * start of a used timeout, a start while one runs, a choice that could not be confirmed).
 */
const TIMEOUT_ERROR_NAMED_KEY = {
  already_running: "timeout.already_running_named",
  used: "timeout.used_refused_named",
  unsure: "timeout.unsure_named",
} as const;

/** The key of a notice's text that names its player (`{{name}}`), or null when the notice names nobody. */
export function namedTimeoutErrorKey(error: TimeoutError): (typeof TIMEOUT_ERROR_NAMED_KEY)[keyof typeof TIMEOUT_ERROR_NAMED_KEY] | null {
  return error in TIMEOUT_ERROR_NAMED_KEY ? TIMEOUT_ERROR_NAMED_KEY[error as keyof typeof TIMEOUT_ERROR_NAMED_KEY] : null;
}

type Action = "start" | "cancel" | "remove";
type Side = "A" | "B";
/** Which player has used their one timeout of the match (SCO-009 item 4). */
export type TimeoutUsed = { A: boolean; B: boolean };
type TimeoutReply = { timeout: { seq: number; timeoutEndsAt: string | null; timeoutUsed?: TimeoutUsed } };
type Choice = { action: Action; player?: Side; requestId: string; seq: number; version: number; noAnswers: number };

/** The match state a refusal carries (`RefereeMatchState`, only the live timeout is read here). */
function timeoutEndOf(body: Record<string, unknown> | undefined): string | null {
  const match = body?.match as { live?: { timeoutEnd?: unknown } | null } | undefined;
  const end = match?.live?.timeoutEnd;
  return typeof end === "string" ? end : null;
}

/** Whose timeout runs, from the match state a refusal carries (SCO-009 item 1); null when it does not say. */
function timeoutPlayerOf(body: Record<string, unknown> | undefined): Side | null {
  const match = body?.match as { live?: { timeoutPlayer?: unknown } | null } | undefined;
  const player = match?.live?.timeoutPlayer;
  return player === "A" || player === "B" ? player : null;
}

/** True while a countdown that ends at `endsAt` still runs on the server's clock. */
export function timeoutRunning(endsAt: string | null, now: number = serverNow()): boolean {
  if (endsAt === null) return false;
  const end = Date.parse(endsAt);
  return !Number.isNaN(end) && end > now;
}

/**
 * The server's last sequence number for this match, read from a fresh list (the list carries it for the phone that holds
 * the lock). The fresh list also goes into the query cache. Null when the list cannot be read.
 */
async function serverLastSeq(queryClient: QueryClient, matchId: string): Promise<number | null> {
  try {
    const data = await loadRefereeMatches();
    queryClient.setQueryData(refereeMatchesKey, data);
    const match = [...data.tables.flatMap((tb) => tb.matches), ...data.rest].find((m) => m.id === matchId);
    return match?.score?.lastTapSeq ?? null;
  } catch {
    return null;
  }
}

export function useTimeout({
  matchId,
  version,
  nextSeq,
  idle,
  seqUsed,
  listedEndsAt,
  listedPlayer,
  listedUsed,
}: {
  matchId: string;
  /** The match version the screen confirmed; undefined until the list has been read. */
  version: number | undefined;
  /** The sequence number the next live action takes. */
  nextSeq: number;
  /** True when the screen may take a live action now (no tap waits, nothing is out). */
  idle: boolean;
  seqUsed: (seq: number) => void;
  /**
   * The running timeout's end as the first list of this screen shows it (SCO-013 AC4): undefined until that list has
   * arrived, then the list's end or null. A phone reloaded during a timeout counts down from it; it is read once.
   */
  listedEndsAt?: string | null;
  /** SCO-009 item 1: whose timeout runs as the list shows it (the server's `timeoutPlayer`); null when none runs. */
  listedPlayer?: Side | null;
  /** SCO-009 item 4: the used timeouts as the list shows them; the replies of this phone's own choices go over them. */
  listedUsed?: TimeoutUsed | null;
}) {
  const navigate = useNavigate();
  const tournamentId = useTournamentId();
  const queryClient = useQueryClient();
  const [endsAt, setEndsAt] = useState<string | null>(null);
  // SCO-009 item 1: whose timeout runs, from this phone's own start or, after a reload or a takeover, from the list.
  const [runningPlayer, setRunningPlayer] = useState<Side | null>(null);
  // The player the last choice or its notice concerns (the start's or take-back's player, or the running timeout's).
  const [subject, setSubject] = useState<Side | null>(null);
  // Read once, from the first list (the state is adjusted while rendering, not in an effect).
  const [resumed, setResumed] = useState(false);
  if (!resumed && listedEndsAt !== undefined) {
    setResumed(true);
    if (listedEndsAt !== null) {
      setEndsAt(listedEndsAt);
      setRunningPlayer(listedPlayer ?? null);
    }
  }
  const [busy, setBusy] = useState<Action | null>(null);
  // The used timeouts from this phone's last applied choice; until then the list's (SCO-009 item 4).
  const [repliedUsed, setRepliedUsed] = useState<TimeoutUsed | null>(null);
  const [error, setError] = useState<TimeoutError | null>(null);
  const [canRetry, setCanRetry] = useState(false);
  // The choice that is unresolved: sent and unanswered, or waiting for its retry. Mirrored in state for the screen.
  const [unresolvedChoice, setUnresolvedChoice] = useState<Action | null>(null);
  const pending = useRef<Choice | null>(null);
  const busyRef = useRef(false);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  /** Drops the choice and reads the server's sequence number, so the next live action takes the right one. */
  const resync = useCallback(async () => {
    const last = await serverLastSeq(queryClient, matchId);
    if (alive.current && last !== null) seqUsed(last);
  }, [queryClient, matchId, seqUsed]);

  const send = useCallback(
    async (action: Action, player?: Side) => {
      if (busyRef.current || version === undefined) return;
      let choice = pending.current;
      if (!choice || choice.action !== action || choice.player !== player) {
        choice = { action, player, requestId: randomRequestId(), seq: nextSeq, version, noAnswers: 0 };
        pending.current = choice;
      }
      busyRef.current = true;
      setBusy(action);
      setUnresolvedChoice(action);
      setSubject(choice.player ?? runningPlayer);
      setError(null);
      const path: MatchOutcomePath = `timeout/${action}`;
      const answer: OutcomeAnswer<TimeoutReply> = await postMatchOutcome<TimeoutReply>(matchId, path, choice.requestId, {
        version: choice.version,
        seq: choice.seq,
        ...(choice.player ? { player: choice.player } : {}),
      });
      busyRef.current = false;
      if (!alive.current) return;
      setBusy(null);

      if (answer.kind === "no-answer") {
        choice.noAnswers += 1;
        // Read the server again: if the sequence number has moved past this choice, the choice is either applied (the
        // same request id gets the stored answer) or it lost its number; a second no-answer then drops it.
        const last = await serverLastSeq(queryClient, matchId);
        if (!alive.current) return;
        if (last !== null && last >= choice.seq) {
          seqUsed(last);
          if (choice.noAnswers >= 2) {
            pending.current = null;
            setUnresolvedChoice(null);
            setCanRetry(false);
            setError("unsure");
            return;
          }
        }
        setCanRetry(true);
        setError("no_answer");
        return;
      }

      pending.current = null;
      setUnresolvedChoice(null);
      setCanRetry(false);
      if (answer.kind === "applied") {
        seqUsed(answer.body.timeout.seq);
        setEndsAt(answer.body.timeout.timeoutEndsAt);
        setRunningPlayer(action === "start" && answer.body.timeout.timeoutEndsAt !== null ? (choice.player ?? null) : null);
        if (answer.body.timeout.timeoutUsed) setRepliedUsed(answer.body.timeout.timeoutUsed);
        return;
      }
      if (answer.code === "SESSION") {
        void navigate({ to: "/t/$tournamentId/referee/pin", params: { tournamentId }, replace: true });
        return;
      }
      void queryClient.invalidateQueries({ queryKey: refereeMatchesKey });
      if (answer.code === "INVALID_STATE") {
        // The state says what runs: a start while one runs shows it; a cancel with none closes the countdown.
        const running = timeoutEndOf(answer.body);
        if (action === "start" && timeoutRunning(running)) {
          const runner = timeoutPlayerOf(answer.body);
          setEndsAt(running);
          setRunningPlayer(runner);
          setSubject(runner);
          setError("already_running");
          return;
        }
        setEndsAt(null);
        setRunningPlayer(null);
        // A start of a used timeout, or a take-back of one not used: the list is read again and shows the state.
        setRepliedUsed(null);
        setError(action === "cancel" ? "nothing_to_cancel" : action === "start" ? "used" : "other");
        return;
      }
      if (answer.code === "STALE_VERSION") setError("stale");
      else if (answer.code === "MATCH_LOCKED") setError("locked");
      else setError("other");
    },
    [matchId, version, nextSeq, seqUsed, navigate, queryClient, tournamentId, runningPlayer],
  );

  /**
   * The countdown ran out on the server's clock, or the screen closed it: the screen returns to scoring, any unresolved
   * choice is dropped and the sequence number is read again (a cancel that was applied without an answer is then clean).
   */
  const expire = useCallback(() => {
    pending.current = null;
    setEndsAt(null);
    setRunningPlayer(null);
    setUnresolvedChoice(null);
    setCanRetry(false);
    setError(null);
    void resync();
  }, [resync]);

  // The end of the countdown is timed here, not by the overlay: a re-render that unmounts the overlay must not leave a
  // choice unresolved (the screen would stay frozen). Expiry is the server's end time on the server's clock.
  useEffect(() => {
    if (endsAt === null) return;
    const timer = setTimeout(() => {
      if (alive.current) expire();
    }, Math.max(0, Date.parse(endsAt) - serverNow()));
    return () => clearTimeout(timer);
  }, [endsAt, expire]);

  const start = useCallback(
    (player: Side) => {
      if (idle && pending.current === null) void send("start", player);
    },
    [idle, send],
  );
  /** SCO-009 item 5: take back a mis-tapped timeout of one player (after the screen's confirmation). */
  const remove = useCallback(
    (player: Side) => {
      if (idle && pending.current === null) void send("remove", player);
    },
    [idle, send],
  );
  const cancel = useCallback(() => {
    if (pending.current === null || pending.current.action === "cancel") void send("cancel");
  }, [send]);
  const retry = useCallback(() => {
    if (busyRef.current || pending.current === null) return;
    void send(pending.current.action, pending.current.player);
  }, [send]);

  return {
    endsAt,
    running: timeoutRunning(endsAt),
    /** SCO-009 item 1: whose timeout runs; null when none runs or the server did not say. */
    player: endsAt !== null ? (runningPlayer ?? listedPlayer ?? null) : null,
    /** The player the last choice or its notice concerns (the pending line, the refusals); null when not known. */
    subject,
    busy,
    error,
    canRetry,
    /** A choice is sent or waiting for its answer: the screen is frozen (see the header). */
    unresolved: busy !== null || unresolvedChoice !== null,
    /** SCO-009 item 4: which player has used their timeout. */
    used: repliedUsed ?? listedUsed ?? { A: false, B: false },
    start,
    remove,
    cancel,
    retry,
    expire,
  };
}
