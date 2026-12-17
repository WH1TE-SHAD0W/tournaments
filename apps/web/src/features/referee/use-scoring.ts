import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import { useBlocker, useNavigate } from "@tanstack/react-router";
import { useQueryClient } from "@tanstack/react-query";
import { getDeviceId } from "@/lib/device";
import { randomRequestId } from "@/lib/rpc";
import { refereeMatchesKey, type RefereeMatch } from "./matches-query";
import { useRefereeMatches } from "./use-referee-matches";
import {
  canConfirm,
  canTap,
  canUndo,
  displayed,
  finishPromptOpen,
  initialTapState,
  reduceTap,
  retryDelayMs,
  toBestOf,
  type ConfirmReply,
  type ListSeed,
  type Side,
  type Stop,
  type TapState,
  type UndoReply,
} from "./tap-queue";
import { sendConfirm, sendTap, sendUndo, type ConfirmOutcome, type UndoOutcome } from "./tap-send";

/** How long one tap may wait for its answer before it counts as lost and is sent again (same id, same seq). */
export const SEND_TIMEOUT_MS = 8_000;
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
  return {
    version: match.version,
    lastTapSeq: match.lock === "own" ? match.score.lastTapSeq : null,
    points: [match.score.pointsA, match.score.pointsB],
    sets: [match.score.setsA, match.score.setsB],
    currentSet: match.score.currentSet,
    bestOf: toBestOf(match.bestOf),
  };
}

/**
 * The scoring screen's state and its one sender (SCO-005, SCO-006, SCO-008, LIV-003). The reducer decides; this hook
 * sends the head of the queue, or the one undo or confirm that is out, one request at a time, and feeds the answers
 * back. Nothing is shown from the list until a list fetched after this screen mounted has arrived: a cached list can
 * be older than the last start or the last tap.
 */
export function useScoring(matchId: string) {
  const navigate = useNavigate();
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

  const dataUpdatedAt = query.dataUpdatedAt;
  // A list fetched after this screen mounted (a cache from before the start is not enough).
  const fresh = query.data !== undefined && query.isFetchedAfterMount;
  const failed = query.isError && !fresh && !ended;

  const match = useMemo(() => {
    if (!query.data) return null;
    const all = [...query.data.tables.flatMap((tb) => tb.matches), ...query.data.rest];
    return all.find((m) => m.id === matchId) ?? null;
  }, [query.data, matchId]);

  useEffect(() => {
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
  }, [ended, fresh, match, dataUpdatedAt]);

  // The one side request that is out or waiting: an undo or the confirm of a finished set. Never both at once (the reducer).
  const sideKind: "undo" | "confirm" | null = state.undo !== null ? "undo" : state.confirm !== null ? "confirm" : null;
  const side = state.undo ?? state.confirm;
  const sideRequestId = side?.requestId;
  const sideSeq = side?.seq;
  const sideVersion = side?.version;
  const sideSending = side?.sending ?? false;
  const sideAttempts = side?.attempts ?? 0;
  const sideRetryAfterMs = side?.retryAfterMs ?? null;

  // One sender: a tap, an undo and a confirm are never out at the same time (the reducer keeps them apart).
  const head = state.queue[0];
  const version = state.confirmed?.version;
  const { attempts, sending, stop, retryAfterMs } = state;
  useEffect(() => {
    if (!head || sending || stop !== null || version === undefined || sideKind !== null) return;
    const delay = Math.max(retryDelayMs(attempts), retryAfterMs ?? 0);
    const timer = setTimeout(() => {
      if (!alive.current) return;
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
  }, [head, version, attempts, sending, stop, retryAfterMs, matchId, queryClient, sideKind]);

  // The side request's own sender: the same request id, seq and version on every retry (SCO-008, SCO-006, LIV-003 AC3).
  // An undo is answered with `undone`, a confirm with `set-confirmed`; the refusals and the lost answers are the same.
  useEffect(() => {
    if (sideKind === null || sideRequestId === undefined || sideSeq === undefined || sideVersion === undefined) return;
    if (sideSending || stop !== null) return;
    const delay = Math.max(retryDelayMs(sideAttempts), sideRetryAfterMs ?? 0);
    const timer = setTimeout(() => {
      if (!alive.current) return;
      dispatch({ type: sideKind === "undo" ? "undo-sent" : "confirm-sent" });
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), SEND_TIMEOUT_MS);
      const input = { deviceId: getDeviceId(), signal: controller.signal };
      const target = { requestId: sideRequestId, seq: sideSeq, version: sideVersion };
      const request: Promise<UndoOutcome | ConfirmOutcome> =
        sideKind === "undo" ? sendUndo(matchId, target, input) : sendConfirm(matchId, target, input);
      void request
        .then((outcome) => {
          clearTimeout(timeout);
          if (!alive.current) return;
          const at = Date.now();
          if (outcome.kind === "no-answer") {
            dispatch(
              sideKind === "undo"
                ? { type: "undo-no-answer", requestId: sideRequestId, at, retryAfterMs: outcome.retryAfterMs }
                : { type: "confirm-no-answer", requestId: sideRequestId, at, retryAfterMs: outcome.retryAfterMs },
            );
          } else if (outcome.kind === "refused") {
            dispatch(
              sideKind === "undo"
                ? { type: "undo-refused", requestId: sideRequestId, code: outcome.code, server: outcome.server, at }
                : { type: "confirm-refused", requestId: sideRequestId, code: outcome.code, server: outcome.server, at },
            );
            if (outcome.code !== "SESSION") void queryClient.invalidateQueries({ queryKey: refereeMatchesKey });
          } else if (sideKind === "undo") {
            dispatch({ type: "undone", requestId: sideRequestId, reply: outcome.reply as UndoReply });
          } else {
            dispatch({ type: "set-confirmed", requestId: sideRequestId, reply: outcome.reply as ConfirmReply });
            // The list is refreshed too: the next set's score is the server's, and the list keeps it for a reload.
            void queryClient.invalidateQueries({ queryKey: refereeMatchesKey });
          }
        })
        .catch(() => {
          clearTimeout(timeout);
          if (!alive.current) return;
          dispatch(
            sideKind === "undo"
              ? { type: "undo-no-answer", requestId: sideRequestId, at: Date.now(), retryAfterMs: null }
              : { type: "confirm-no-answer", requestId: sideRequestId, at: Date.now(), retryAfterMs: null },
          );
        });
    }, delay);
    return () => clearTimeout(timer);
  }, [sideKind, sideRequestId, sideSeq, sideVersion, sideSending, sideAttempts, sideRetryAfterMs, stop, matchId, queryClient]);

  const unansweredSince = state.unansweredSince ?? state.undo?.unansweredSince ?? state.confirm?.unansweredSince ?? null;
  useEffect(() => {
    if (unansweredSince === null) return;
    const timer = setTimeout(() => setNow(Date.now()), Math.max(0, unansweredSince + DESK_HINT_MS - Date.now()) + 50);
    return () => clearTimeout(timer);
  }, [unansweredSince]);

  // Waiting points and a waiting undo or confirm are not silently lost: leaving the screen in the app asks first, and reloading asks too.
  const waiting = state.queue.length > 0 || state.undo !== null || state.confirm !== null;
  const blocker = useBlocker({
    shouldBlockFn: () => true,
    disabled: !waiting,
    enableBeforeUnload: waiting,
    withResolver: true,
  });

  const tap = useCallback((side: Side) => dispatch({ type: "tap", side, requestId: randomRequestId() }), []);
  const undoLast = useCallback(() => dispatch({ type: "undo-start", requestId: randomRequestId() }), []);
  const confirmSet = useCallback(() => dispatch({ type: "confirm-start", requestId: randomRequestId() }), []);
  const cancelPrompt = useCallback(() => dispatch({ type: "prompt-cancel" }), []);
  const openPrompt = useCallback(() => dispatch({ type: "prompt-open" }), []);
  const leaveToPin = useCallback(() => {
    queryClient.removeQueries({ queryKey: refereeMatchesKey });
    void navigate({ to: "/referee/pin", replace: true });
  }, [navigate, queryClient]);
  const dismiss = useCallback(() => {
    if (state.notice?.kind === "session") {
      leaveToPin();
      return;
    }
    dispatch({ type: "dismiss" });
  }, [state.notice, leaveToPin]);
  const retry = useCallback(() => void query.refetch(), [query]);

  const promptOpen = finishPromptOpen(state);
  const sideWaiting = sideKind !== null;
  return {
    loaded: fresh,
    failed,
    ended,
    offline,
    match,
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
    dismiss,
    retry,
    blocker,
  };
}

export type ScoringState = TapState;
