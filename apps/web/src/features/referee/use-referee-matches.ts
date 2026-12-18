import { useTournamentId } from "@/lib/tournament-path";
import { useEffect, useMemo } from "react";
import { useNavigate } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useLiveConnection } from "@/lib/live";
import { RpcError } from "@/lib/rpc";
import { useRefereeListLive } from "./live-list";
import { DOWN_REFRESH_MS, FALLBACK_REFRESH_MS, refereeMatchesKey, refereeMatchesOptions } from "./matches-query";

/**
 * The one query of the referee's screens: the list and the match placeholder share it, with the same timers,
 * the same live feed and the same session rule. A 401 means the PIN was changed or the session ended: the cached
 * error is dropped and the referee goes to the PIN page (replacing this entry, so Back does not return here).
 */
export function useRefereeMatches(options: { leaveOnEnd?: boolean } = {}) {
  // The scoring screen shows a session end itself and leaves only after its notice is read (`leaveOnEnd: false`).
  const leaveOnEnd = options.leaveOnEnd ?? true;
  const navigate = useNavigate();
  const tournamentId = useTournamentId();
  const queryClient = useQueryClient();
  const connection = useLiveConnection();
  const query = useQuery({
    ...refereeMatchesOptions(),
    // The scoring screen shows nothing from a cached list, so it always asks for a new one: with the app's stale time
    // (5 s) a match opened right after the list loaded would otherwise wait for the next timer or event.
    refetchOnMount: leaveOnEnd ? true : "always",
    // Live updates come through lib/live. The fallback timer is 60 s while the socket is up and 3 s while it is down.
    refetchInterval: connection.connected ? FALLBACK_REFRESH_MS : DOWN_REFRESH_MS,
  });
  const tableIds = useMemo(() => query.data?.tables.map((tb) => tb.id) ?? [], [query.data]);
  useRefereeListLive(tableIds);

  // `!isFetching`: a 401 cached from before the PIN was entered again does not count while a new request is out.
  const ended = query.error instanceof RpcError && query.error.status === 401 && !query.isFetching;
  useEffect(() => {
    if (!ended || !leaveOnEnd) return;
    queryClient.removeQueries({ queryKey: refereeMatchesKey });
    void navigate({ to: "/t/$tournamentId/referee/pin", params: { tournamentId }, replace: true });
  }, [ended, leaveOnEnd, navigate, queryClient, tournamentId]);

  // Offline: the request failed, or the browser is offline and the request waits (paused).
  const offline = (query.isError && !ended) || query.fetchStatus === "paused";
  return { query, ended, offline };
}
