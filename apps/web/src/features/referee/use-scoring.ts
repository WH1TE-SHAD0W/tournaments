import { useCallback, useEffect, useMemo, useReducer, useRef } from "react";
import { useNavigate } from "@tanstack/react-router";
import { useQueryClient } from "@tanstack/react-query";
import { getDeviceId } from "@/lib/device";
import { randomRequestId } from "@/lib/rpc";
import { refereeMatchesKey, type RefereeMatch } from "./matches-query";
import { useRefereeMatches } from "./use-referee-matches";
import { displayed, canTap, initialTapState, reduceTap, retryDelayMs, type ListSeed, type Side, type Stop } from "./tap-queue";
import { sendTap } from "./tap-send";

/** How long one tap may wait for its answer before it counts as lost and is sent again (same id, same seq). */
export const SEND_TIMEOUT_MS = 8_000;

/** Why this phone cannot tap the match, from the list (SCO-003, SCO-004). Null when the phone holds it and it runs. */
export function stopOf(match: RefereeMatch): Stop | null {
  if (match.status !== "in_play") return "not-started";
  if (match.lock === "own") return null;
  if (match.lock === "expired") return "expired-holder";
  if (match.lock === "other") return "other-holder";
  return "not-held";
}

/** The starting state of the screen for the phone that holds the match: the list carries the last sequence number only for it. */
export function seedOf(match: RefereeMatch): ListSeed | null {
  if (match.lock !== "own" || !match.score || match.score.lastTapSeq === null) return null;
  return {
    version: match.version,
    lastTapSeq: match.score.lastTapSeq,
    points: [match.score.pointsA, match.score.pointsB],
    sets: [match.score.setsA, match.score.setsB],
    currentSet: match.score.currentSet,
  };
}

/**
 * The scoring screen's state and its one sender (SCO-005, LIV-003). The reducer decides; this hook only sends the
 * head of the queue, one request at a time, and feeds the answer back. The list is the read side: it gives the
 * starting state after a reload and the stop reasons; the server's answers to taps win over it while taps are pending.
 */
export function useScoring(matchId: string) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { query, ended, offline } = useRefereeMatches();
  const [state, dispatch] = useReducer(reduceTap, initialTapState);

  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const loaded = query.data !== undefined;
  const match = useMemo(() => {
    if (!query.data) return null;
    const all = [...query.data.tables.flatMap((tb) => tb.matches), ...query.data.rest];
    return all.find((m) => m.id === matchId) ?? null;
  }, [query.data, matchId]);

  useEffect(() => {
    if (!loaded) return;
    if (!match) {
      dispatch({ type: "list", stop: "not-found", seed: null });
      return;
    }
    dispatch({ type: "list", stop: stopOf(match), seed: seedOf(match) });
  }, [loaded, match]);

  const head = state.queue[0];
  const version = state.confirmed?.version;
  const { attempts, sending, stop } = state;
  useEffect(() => {
    if (!head || sending || stop !== null || version === undefined) return;
    const timer = setTimeout(() => {
      if (!alive.current) return;
      dispatch({ type: "sent" });
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), SEND_TIMEOUT_MS);
      void sendTap(matchId, head, { version, deviceId: getDeviceId(), signal: controller.signal }).then((outcome) => {
        clearTimeout(timeout);
        if (!alive.current) return;
        if (outcome.kind === "applied") {
          dispatch({ type: "confirmed", reply: outcome.reply });
        } else if (outcome.kind === "no-answer") {
          dispatch({ type: "no-answer" });
        } else {
          dispatch({ type: "refused", code: outcome.code, server: outcome.server });
          if (outcome.code === "SESSION") void navigate({ to: "/referee/pin", replace: true });
          else void queryClient.invalidateQueries({ queryKey: refereeMatchesKey });
        }
      });
    }, retryDelayMs(attempts));
    return () => clearTimeout(timer);
  }, [head, version, attempts, sending, stop, matchId, navigate, queryClient]);

  const tap = useCallback((side: Side) => dispatch({ type: "tap", side, requestId: randomRequestId() }), []);
  const dismiss = useCallback(() => dispatch({ type: "dismiss" }), []);

  return {
    loaded,
    ended,
    offline,
    match,
    state,
    shown: displayed(state),
    canTap: canTap(state),
    tap,
    dismiss,
  };
}
