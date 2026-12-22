import { useTournamentId } from "@/lib/tournament-path";
import { useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState } from "react";
import { useBlocker, useNavigate } from "@tanstack/react-router";
import { useQueryClient } from "@tanstack/react-query";
import { getDeviceId } from "@/lib/device";
import { randomRequestId } from "@/lib/rpc";
import { refereeMatchesKey, type RefereeMatch, type RefereeMatches } from "./matches-query";
import { rememberStoredResult } from "./finish-notice";
import { useRefereeMatches } from "./use-referee-matches";
import {
  nextSeq,
  setsOf,
  canConfirm,
  canFinish,
  canTap,
  canUndo,
  displayed,
  finishMatchOpen,
  finishPromptOpen,
  initialTapState,
  reduceTap,
  retryDelayMs,
  toBestOf,
  type Confirmed,
  type ConfirmReply,
  type FinishedSet,
  type FinishReply,
  type ListSeed,
  type Refusal,
  type Side,
  type Stop,
  type TapAction,
  type TapState,
  type UndoReply,
} from "./tap-queue";
import { sendConfirm, sendFinish, sendTap, sendUndo, type ConfirmOutcome, type FinishOutcome, type UndoOutcome } from "./tap-send";
import { clearStoredTaps, defaultTapStorage, readStoredTaps, tapStoreKey, writeStoredTaps } from "./tap-store";
import { registerScoringScreen } from "./sign-out-outbox";

/** How long one tap may wait for its answer before it counts as lost and is sent again (same id, same seq). */
export const SEND_TIMEOUT_MS = 8_000;
/** SCO-013 item 5: the longest pause between tries while a sign-out waits for the actions to go out. */
const RUSH_PAUSE_MS = 1_000;
/** After this long without an answer for the same tap the referee is told to call the desk; the retries go on. */
export const DESK_HINT_MS = 30_000;

/** Why this phone cannot tap the match, from the list (SCO-003, SCO-004). Null when the phone holds it and it runs. */
export function stopOf(match: RefereeMatch): Stop | null {
  if (match.status !== "in_play") return "not-started";
  if (match.lock === "own") return null;
  if (match.lock === "expired") return "expired-holder";
  if (match.lock === "other") return "other-holder";
  return "not-held";
}

/**
 * The state the screen starts from, from the list. The score is there for every match in play; the last tap
 * sequence number only for the phone that holds it (LIV-003), so only that phone can tap.
 */
export function seedOf(match: RefereeMatch): ListSeed | null {
  if (!match.score) return null;
  // The sets are counted from the finished sets the same list carries (SCO-007 AC1), so the count and the points agree;
  // an older reply has no finished sets, and then the count it gives is shown.
  const games = match.score.games ?? null;
  return {
    version: match.version,
    lastTapSeq: match.lock === "own" ? match.score.lastTapSeq : null,
    points: [match.score.pointsA, match.score.pointsB],
    sets: setsOf(games, [match.score.setsA, match.score.setsB]),
    games,
    currentSet: match.score.currentSet,
    bestOf: toBestOf(match.bestOf),
  };
}

/** The list without a match that the server has finished: the list must not show it as in play after the finish (SCO-007 AC3). */
function withoutMatch(data: RefereeMatches, id: string): RefereeMatches {
  return {
    ...data,
    tables: data.tables.map((tb) => ({ ...tb, matches: tb.matches.filter((m) => m.id !== id) })),
    rest: data.rest.filter((m) => m.id !== id),
  };
}

/** The request that changes the match's data and is sent by the one side sender: an undo, the confirm of a set, or the finish. */
type SideKind = "undo" | "confirm" | "finish";

function sideSent(kind: SideKind): TapAction {
  if (kind === "undo") return { type: "undo-sent" };
  if (kind === "confirm") return { type: "confirm-sent" };
  return { type: "finish-sent" };
}

function sideNoAnswer(kind: SideKind, requestId: string, at: number, retryAfterMs: number | null): TapAction {
  if (kind === "undo") return { type: "undo-no-answer", requestId, at, retryAfterMs };
  if (kind === "confirm") return { type: "confirm-no-answer", requestId, at, retryAfterMs };
  return { type: "finish-no-answer", requestId, at, retryAfterMs };
}

function sideRefused(
  kind: SideKind,
  requestId: string,
  outcome: { code: Refusal; server: Confirmed | null; status?: string; games?: FinishedSet[] },
  at: number,
): TapAction {
  if (kind === "undo") return { type: "undo-refused", requestId, code: outcome.code, server: outcome.server, at };
  if (kind === "confirm") return { type: "confirm-refused", requestId, code: outcome.code, server: outcome.server, at };
  return { type: "finish-refused", requestId, code: outcome.code, server: outcome.server, status: outcome.status ?? null, games: outcome.games ?? null, at };
}

function sideApplied(kind: SideKind, requestId: string, reply: unknown): TapAction {
  if (kind === "undo") return { type: "undone", requestId, reply: reply as UndoReply };
  if (kind === "confirm") return { type: "set-confirmed", requestId, reply: reply as ConfirmReply };
  return { type: "finished", requestId, reply: reply as FinishReply };
}

/**
 * The scoring screen's state and its one sender (SCO-005, SCO-006, SCO-007, SCO-008, LIV-003). The reducer decides; this hook
 * sends the head of the queue, or the one undo, confirm or finish that is out, one request at a time, and feeds the answers
 * back. Nothing is shown from the list until a list fetched after this screen mounted has arrived: a cached list can
 * be older than the last start or the last tap.
 */
export function useScoring(matchId: string) {
  const navigate = useNavigate();
  const tournamentId = useTournamentId();
  const queryClient = useQueryClient();
  const { query, ended, offline } = useRefereeMatches({ leaveOnEnd: false });
  const [state, dispatch] = useReducer(reduceTap, initialTapState);
  const [now, setNow] = useState(() => Date.now());

  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  // SCO-013 item 5: after a successful sign-out nothing more goes out from this screen and nothing is kept.
  const discarded = useRef(false);
  // While a sign-out waits (until this time) the pause between tries is at most a second, so the waiting actions
  // go out within its limit; an answer's Retry-After is still kept.
  const [rushUntil, setRushUntil] = useState(0);
  const pauseMs = useCallback(
    (tries: number, retryAfter: number | null) => {
      const pause = retryDelayMs(tries);
      return Math.max(Date.now() < rushUntil ? Math.min(pause, RUSH_PAUSE_MS) : pause, retryAfter ?? 0);
    },
    [rushUntil],
  );

  // The waiting taps of this match on this device, stored before a reload (SCO-013 AC1). Read once, put back with the first list.
  const tapStorage = useMemo(() => defaultTapStorage(), []);
  const storageKey = useMemo(() => tapStoreKey(matchId, getDeviceId()), [matchId]);
  const [persisted] = useState(() => readStoredTaps(tapStorage, storageKey));
  const restored = useRef(false);

  const dataUpdatedAt = query.dataUpdatedAt;
  // A list fetched after this screen mounted (a cache from before the start is not enough).
  const fresh = query.data !== undefined && query.isFetchedAfterMount;
  const failed = query.isError && !fresh && !ended;

  const match = useMemo(() => {
    if (!query.data) return null;
    const all = [...query.data.tables.flatMap((tb) => tb.matches), ...query.data.rest];
    return all.find((m) => m.id === matchId) ?? null;
  }, [query.data, matchId]);

  // The last match the list showed: while a finish is out, the list may already have taken the match off (the server
  // stored it), and the question keeps its names and sets until the answer is known (SCO-007 AC3).
  const [lastMatch, setLastMatch] = useState<RefereeMatch | null>(match);
  if (match && match !== lastMatch) setLastMatch(match);

  // A stored finish (SCO-007 AC3) is read here, before the list effect: the list does not report the match missing after it.
  const stored = state.stored;

  // The stored taps go back with the first list, before that list is applied (SCO-013 AC1). A match opened without a
  // session (Back after a sign-out) gets no list: the taps are left where they are for the next sign-in (SCO-001 item 8).
  useEffect(() => {
    if (restored.current || stored) return;
    if (!fresh || ended) return;
    restored.current = true;
    if (!persisted) return;
    const seed = match ? seedOf(match) : null;
    dispatch({ type: "restore", taps: persisted.taps, version: persisted.version, seed });
  }, [ended, fresh, match, persisted, stored]);

  // Whatever waits is kept per match and device, and removed when nothing waits (replayed, dropped or the match stored).
  const confirmedVersion = state.confirmed?.version ?? null;
  useEffect(() => {
    if (!restored.current || discarded.current) return;
    if (state.queue.length === 0) {
      clearStoredTaps(tapStorage, storageKey);
    } else if (confirmedVersion !== null) {
      writeStoredTaps(tapStorage, storageKey, { version: confirmedVersion, taps: state.queue });
    }
  }, [state.queue, confirmedVersion, tapStorage, storageKey]);

  useEffect(() => {
    if (stored) return;
    if (ended) {
      dispatch({ type: "list", stop: "session", seed: null, fetchedAt: Date.now() });
      return;
    }
    if (!fresh) return;
    if (!match) {
      dispatch({ type: "list", stop: "not-found", seed: null, fetchedAt: dataUpdatedAt });
      return;
    }
    dispatch({ type: "list", stop: stopOf(match), seed: seedOf(match), fetchedAt: dataUpdatedAt });
  }, [ended, fresh, match, dataUpdatedAt, stored]);

  // The one side request that is out or waiting: an undo, the confirm of a finished set or the finish. Never two at once (the reducer).
  const sideKind: SideKind | null = state.undo !== null ? "undo" : state.confirm !== null ? "confirm" : state.finish !== null ? "finish" : null;
  const side = state.undo ?? state.confirm ?? state.finish;
  const sideRequestId = side?.requestId;
  const sideSeq = side?.seq;
  const sideVersion = side?.version;
  const sideSending = side?.sending ?? false;
  const sideAttempts = side?.attempts ?? 0;
  const sideRetryAfterMs = side?.retryAfterMs ?? null;

  // One sender: a tap, an undo, a confirm and a finish are never out at the same time (the reducer keeps them apart).
  const head = state.queue[0];
  const version = state.confirmed?.version;
  const { attempts, sending, stop, retryAfterMs } = state;
  useEffect(() => {
    if (!head || sending || stop !== null || version === undefined || sideKind !== null) return;
    const delay = pauseMs(attempts, retryAfterMs);
    const timer = setTimeout(() => {
      if (!alive.current || discarded.current) return;
      dispatch({ type: "sent" });
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), SEND_TIMEOUT_MS);
      void sendTap(matchId, head, { version, deviceId: getDeviceId(), signal: controller.signal }).then((outcome) => {
        clearTimeout(timeout);
        if (!alive.current) return;
        const at = Date.now();
        if (outcome.kind === "applied") {
          dispatch({ type: "confirmed", reply: outcome.reply });
        } else if (outcome.kind === "no-answer") {
          dispatch({ type: "no-answer", at, retryAfterMs: outcome.retryAfterMs });
        } else {
          dispatch({ type: "refused", code: outcome.code, server: outcome.server, at });
          // The score is refreshed before the referee taps again (the hold): the list is fetched now.
          if (outcome.code !== "SESSION") void queryClient.invalidateQueries({ queryKey: refereeMatchesKey });
        }
      }).catch(() => {
        // Something unexpected in reading the answer: the same tap is sent again, never a silent stop.
        clearTimeout(timeout);
        if (alive.current) dispatch({ type: "no-answer", at: Date.now(), retryAfterMs: null });
      });
    }, delay);
    return () => clearTimeout(timer);
  }, [head, version, attempts, sending, stop, retryAfterMs, matchId, queryClient, sideKind, pauseMs]);

  // The side request's own sender: the same request id, seq and version on every retry (SCO-008, SCO-006, SCO-007, LIV-003 AC3).
  // An undo is answered with `undone`, a confirm with `set-confirmed`, a finish with `finished`; the refusals and the lost answers are the same.
  useEffect(() => {
    if (sideKind === null || sideRequestId === undefined || sideSeq === undefined || sideVersion === undefined) return;
    if (sideSending || stop !== null) return;
    const delay = pauseMs(sideAttempts, sideRetryAfterMs);
    const timer = setTimeout(() => {
      if (!alive.current || discarded.current) return;
      dispatch(sideSent(sideKind));
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), SEND_TIMEOUT_MS);
      const input = { deviceId: getDeviceId(), signal: controller.signal };
      const target = { requestId: sideRequestId, seq: sideSeq, version: sideVersion };
      const request: Promise<UndoOutcome | ConfirmOutcome | FinishOutcome> =
        sideKind === "undo" ? sendUndo(matchId, target, input) : sideKind === "confirm" ? sendConfirm(matchId, target, input) : sendFinish(matchId, target, input);
      void request
        .then((outcome) => {
          clearTimeout(timeout);
          if (!alive.current) return;
          const at = Date.now();
          if (outcome.kind === "no-answer") {
            dispatch(sideNoAnswer(sideKind, sideRequestId, at, outcome.retryAfterMs));
          } else if (outcome.kind === "refused") {
            dispatch(sideRefused(sideKind, sideRequestId, outcome, at));
            if (outcome.code !== "SESSION") void queryClient.invalidateQueries({ queryKey: refereeMatchesKey });
          } else {
            dispatch(sideApplied(sideKind, sideRequestId, outcome.reply));
            // The list is refreshed too: the next set's score is the server's, and the list keeps it for a reload.
            // A finished match is taken off the list at once when the screen leaves (the stored effect below).
            if (sideKind === "confirm") void queryClient.invalidateQueries({ queryKey: refereeMatchesKey });
          }
        })
        .catch(() => {
          clearTimeout(timeout);
          if (!alive.current) return;
          dispatch(sideNoAnswer(sideKind, sideRequestId, Date.now(), null));
        });
    }, delay);
    return () => clearTimeout(timer);
  }, [sideKind, sideRequestId, sideSeq, sideVersion, sideSending, sideAttempts, sideRetryAfterMs, stop, matchId, queryClient, pauseMs]);

  // A stored finish (SCO-007 AC3): the match is off the list at once, the list is read again, and the screen goes back to it.
  // The notice for the list is remembered for one visit; the leave question stays off (no request waits any more).
  useEffect(() => {
    if (!stored) return;
    clearStoredTaps(tapStorage, storageKey);
    rememberStoredResult();
    queryClient.setQueryData<RefereeMatches>(refereeMatchesKey, (old) => (old ? withoutMatch(old, matchId) : old));
    void queryClient.invalidateQueries({ queryKey: refereeMatchesKey });
    void navigate({ to: "/t/$tournamentId/referee", params: { tournamentId }, ignoreBlocker: true });
  }, [stored, matchId, navigate, queryClient, tapStorage, storageKey, tournamentId]);

  const unansweredSince =
    state.unansweredSince ?? state.undo?.unansweredSince ?? state.confirm?.unansweredSince ?? state.finish?.unansweredSince ?? null;
  useEffect(() => {
    if (unansweredSince === null) return;
    const timer = setTimeout(() => setNow(Date.now()), Math.max(0, unansweredSince + DESK_HINT_MS - Date.now()) + 50);
    return () => clearTimeout(timer);
  }, [unansweredSince]);

  // Waiting points and a waiting undo, confirm or finish are not silently lost: leaving the screen in the app asks first, and reloading asks too.
  const waiting = state.queue.length > 0 || state.undo !== null || state.confirm !== null || state.finish !== null;

  // SCO-013 items 5 to 7: a sign-out from the header sends what this screen holds first, or discards it.
  const latest = useRef(state);
  useLayoutEffect(() => {
    latest.current = state;
  });
  useEffect(
    () =>
      registerScoringScreen({
        matchId,
        waiting: () => {
          if (discarded.current) return 0;
          const now = latest.current;
          return now.queue.length + (now.undo !== null || now.confirm !== null || now.finish !== null ? 1 : 0);
        },
        // a stop (a refusal, the session, a lock) or a hold for a refreshed list sends nothing more by itself
        stuck: () => latest.current.stop !== null || latest.current.holdSince !== null,
        discard: () => {
          discarded.current = true;
          clearStoredTaps(tapStorage, storageKey);
        },
        sendNow: (deadline) => setRushUntil(deadline),
      }),
    [matchId, tapStorage, storageKey],
  );
  const blocker = useBlocker({
    shouldBlockFn: () => true,
    disabled: !waiting,
    enableBeforeUnload: waiting,
    withResolver: true,
  });

  const tap = useCallback((side: Side) => dispatch({ type: "tap", side, requestId: randomRequestId() }), []);
  const undoLast = useCallback(() => dispatch({ type: "undo-start", requestId: randomRequestId() }), []);
  const confirmSet = useCallback(() => dispatch({ type: "confirm-start", requestId: randomRequestId() }), []);
  const confirmFinish = useCallback(() => dispatch({ type: "finish-start", requestId: randomRequestId() }), []);
  const cancelPrompt = useCallback(() => dispatch({ type: "prompt-cancel" }), []);
  const cancelFinish = useCallback(() => dispatch({ type: "finish-cancel" }), []);
  const openPrompt = useCallback(() => dispatch({ type: "prompt-open" }), []);
  const openFinish = useCallback(() => dispatch({ type: "finish-reopen" }), []);
  const leaveToPin = useCallback(() => {
    queryClient.removeQueries({ queryKey: refereeMatchesKey });
    void navigate({ to: "/t/$tournamentId/referee/pin", params: { tournamentId }, replace: true });
  }, [navigate, queryClient, tournamentId]);
  const dismiss = useCallback(() => {
    if (state.notice?.kind === "session") {
      leaveToPin();
      return;
    }
    dispatch({ type: "dismiss" });
  }, [state.notice, leaveToPin]);
  const retry = useCallback(() => void query.refetch(), [query]);
  const seqUsed = useCallback((seq: number) => dispatch({ type: "seq-used", seq }), []);

  const promptOpen = finishPromptOpen(state);
  const finishOpen = finishMatchOpen(state);
  const sideWaiting = sideKind !== null;
  return {
    loaded: fresh,
    /**
     * The not-synced badge (SCO-013 AC1) while taps wait: the phone is offline, a send's answer was lost, or the taps were
     * kept over a reload (`state.unsynced`). A normal online tap in flight is not an offline tap and shows no badge.
     */
    unsynced: offline || state.unsynced,
    failed,
    ended,
    offline,
    // The match as the list shows it; while a finish is out or stored, the last one it showed (the names stay on the question).
    match: match ?? (state.finish !== null || stored ? lastMatch : null),
    state,
    shown: displayed(state),
    canTap: canTap(state),
    deskHint: unansweredSince !== null && now - unansweredSince >= DESK_HINT_MS,
    held: state.holdSince !== null,
    tap,
    canUndo: canUndo(state),
    undoWaiting: state.undo !== null,
    undoLast,
    /** The question that finishes the set is open (SCO-006 AC1). */
    promptOpen,
    /** The visible button may open the question for the finished score (not while it is open or a request waits). */
    canOpenPrompt: !promptOpen && canConfirm(state),
    /** The confirm of the set is out or waiting for its answer: the question says it waits. */
    confirmWaiting: state.confirm !== null,
    sideWaiting,
    confirmSet,
    cancelPrompt,
    openPrompt,
    /** The finish question is open for a stored won match (SCO-007 AC1). */
    finishOpen,
    /** The visible button may open the finish question (not while it is open or a request waits). */
    canOpenFinish: !finishOpen && canFinish(state),
    /** The finish is out or waiting for its answer: the question says it waits. */
    finishWaiting: state.finish !== null,
    confirmFinish,
    cancelFinish,
    openFinish,
    /** The match is stored as completed: the screen is leaving for the list (SCO-007 AC3). */
    stored,
    dismiss,
    retry,
    /** The server took sequence number `seq` on a live action that is not a tap (the timeout): the next tap follows it. */
    seqUsed,
    /** The next sequence number a live action takes (a tap, a timeout, a retirement). */
    nextSeq: nextSeq(state),
    /** No tap waits, nothing is out and the screen may take a live action (SCO-009: the timeout needs this). */
    actionIdle: canTap(state) && state.queue.length === 0 && !state.sending,
    blocker,
  };
}

export type ScoringState = TapState;
