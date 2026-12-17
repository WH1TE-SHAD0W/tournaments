import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowRight, MapPin, Play } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { api } from "@/lib/api";
import { getDeviceId } from "@/lib/device";
import { useLiveConnection } from "@/lib/live";
import { RpcError, RpcNetworkError } from "@/lib/rpc";
import { DOWN_REFRESH_MS, FALLBACK_REFRESH_MS, refereeMatchesKey, refereeMatchesOptions, type RefereeMatch, type RefereeMatches } from "./matches-query";
import { buildListModel, type ListRow } from "./list-model";
import { useRefereeListLive } from "./live-list";
import { rememberRefereeName } from "./referee-name";
import { RefereeShell } from "./RefereeShell";
import { StartSheet } from "./StartSheet";

// The server's start route validates its body in middleware, so its type does not reach the client: the body is
// typed here, from `startMatchBodySchema` (apps/server/src/modules/scoring/start-match.ts).
type StartBody = { version: number; refereeName: string; firstServer: "A" | "B"; deviceId: string };
const startMatchCall = api.api.referee.matches[":id"].start.$post as unknown as (args: {
  param: { id: string };
  json: StartBody;
}) => Promise<Response>;

function roundText(t: TFunction<"referee">, match: RefereeMatch) {
  if (match.stage === "playoff") return t("list.playoff", { round: match.round });
  if (match.stage === "decider") return t("list.decider");
  return t("list.round", { round: match.round });
}

function whereText(t: TFunction<"referee">, match: RefereeMatch) {
  return [match.divisionName, match.groupName, roundText(t, match)].filter(Boolean).join(" · ");
}

function statusLabel(t: TFunction<"referee">, match: RefereeMatch, kind: ListRow["kind"]) {
  if (kind === "expired") return t("list.status_expired");
  if (kind === "live") return t("list.status_live");
  return match.status === "called" ? t("list.status_called") : t("list.status_scheduled");
}

/** Where a refused or lost start leaves the referee: the sheet stays (name kept) or the list says why. */
type Outcome = { kind: "sheet"; text: string } | { kind: "list"; text: string } | { kind: "pin" } | { kind: "ok" };

function findMatch(data: RefereeMatches | undefined, id: string): RefereeMatch | undefined {
  if (!data) return undefined;
  return [...data.tables.flatMap((tb) => tb.matches), ...data.rest].find((m) => m.id === id);
}

/** SCO-002: one list grouped by table, each table's next matches first, then the rest. SCO-003: start a match. */
export function RefereeMatchList() {
  const { t } = useTranslation("referee");
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [selectedMatch, setSelectedMatch] = useState<RefereeMatch | null>(null);
  const [notice, setNotice] = useState("");

  const connection = useLiveConnection();
  const query = useQuery({
    ...refereeMatchesOptions(),
    // Live updates come from lib/live; the fallback timer only runs while the socket is down (every 3 s).
    refetchInterval: connection.connected ? FALLBACK_REFRESH_MS : DOWN_REFRESH_MS,
  });
  const tableIds = useMemo(() => query.data?.tables.map((tb) => tb.id) ?? [], [query.data]);
  useRefereeListLive(tableIds);

  const model = useMemo(() => buildListModel(query.data), [query.data]);

  // No session (the PIN was changed, the cookie expired): back to the PIN; signing in lands on this list again.
  const ended = query.error instanceof RpcError && query.error.status === 401;
  useEffect(() => {
    if (ended) void navigate({ to: "/referee/pin" });
  }, [ended, navigate]);

  const offline = query.isError && !ended;
  const selectedTable = selectedMatch
    ? model.tables.find((tb) => tb.rows.some((r) => r.match.id === selectedMatch.id))?.label ?? null
    : null;

  const refusalText = (err: unknown): string => {
    if (err instanceof RpcError) {
      switch (err.code) {
        case "MATCH_ALREADY_LIVE": return t("start.error_already_live");
        case "INVALID_STATE": return t("start.error_invalid_state");
        case "STALE_VERSION": return t("start.error_stale");
        case "NOT_FOUND": return t("start.error_not_found");
        case "SERVER_BUSY": return t("start.error_busy");
        default: return t("start.error_general");
      }
    }
    if (err instanceof RpcNetworkError) return t("start.error_lost");
    return t("start.error_general");
  };

  const start = async (input: { refereeName: string; firstServer: "A" | "B" }): Promise<string | null> => {
    // The version the referee was looking at when the sheet was opened (SCO-003, #322 item 25c).
    const target = selectedMatch;
    if (!target) return t("start.error_not_found");
    setNotice("");
    rememberRefereeName(input.refereeName);
    try {
      await startMatchCall({
        param: { id: target.id },
        json: { version: target.version, refereeName: input.refereeName, firstServer: input.firstServer, deviceId: getDeviceId() },
      });
    } catch (err) {
      let outcome: Outcome = { kind: "sheet", text: refusalText(err) };
      if (err instanceof RpcError && err.status === 401) outcome = { kind: "pin" };
      else if (err instanceof RpcError && (err.code === "MATCH_ALREADY_LIVE" || err.code === "INVALID_STATE" || err.code === "NOT_FOUND")) {
        outcome = { kind: "list", text: refusalText(err) };
      }
      // Every refusal and every lost answer gets a fresh list, so the next try uses what the server holds now.
      await queryClient.invalidateQueries({ queryKey: refereeMatchesKey });
      if (outcome.kind === "pin") {
        void navigate({ to: "/referee/pin" });
        return null;
      }
      if (outcome.kind === "list") {
        setSelectedMatch(null);
        setNotice(outcome.text);
        return null;
      }
      if (err instanceof RpcError && err.code === "STALE_VERSION") {
        // The sheet now holds the reloaded match, so the next tap sends the version on the screen.
        const fresh = findMatch(queryClient.getQueryData(refereeMatchesKey), target.id);
        if (fresh && (fresh.status === "called" || fresh.status === "scheduled")) setSelectedMatch(fresh);
        else {
          setSelectedMatch(null);
          setNotice(t("start.error_not_found"));
          return null;
        }
      }
      return outcome.text;
    }
    await queryClient.invalidateQueries({ queryKey: refereeMatchesKey });
    setSelectedMatch(null);
    void navigate({ to: "/referee/match/$id", params: { id: target.id } });
    return null;
  };

  const row = (r: ListRow) => {
    const m = r.match;
    const body = (
      <>
        <span className="ref-table-queue-label">
          {statusLabel(t, m, r.kind)}
          {r.kind !== "startable" && ` · ${m.refereeName ? t("list.live_referee", { name: m.refereeName }) : t("list.live_unknown_referee")}`}
        </span>
        <span className="ref-table-pair">{m.playerA.name} <i>{t("list.versus")}</i> {m.playerB.name}</span>
        {r.kind !== "startable" && m.score && (
          <span className="ref-table-queue-label">{t("list.sets_points", { setsA: m.score.setsA, setsB: m.score.setsB, pointsA: m.score.pointsA, pointsB: m.score.pointsB })}</span>
        )}
        <span className="ref-table-picker-bottom">{whereText(t, m)}</span>
      </>
    );
    // Only a match this device can start is a button; a match held elsewhere is read only and has no action.
    return r.kind === "startable" ? (
      <li key={m.id}><button type="button" className="ref-match-row" onClick={() => setSelectedMatch(m)}>{body}</button></li>
    ) : (
      <li key={m.id}><div className="ref-match-row ref-match-row-live">{body}</div></li>
    );
  };

  const empty = Boolean(query.data) && model.total === 0;

  return (
    <RefereeShell offline={offline}>
      <section className="ref-screen">
        <div className="ref-screen-top"><span className="ref-stage-label">{t("list.stage")}</span></div>
        <div className="ref-page-title">
          <div>
            <span className="ref-kicker">{t("list.kicker")}</span>
            <h1>{t("list.title")}</h1>
            <p>{t("list.subtitle")}</p>
          </div>
        </div>

        {notice && <p className="ref-form-error" role="alert">{notice}</p>}
        {query.isPending && !ended && <p className="ref-list-note" role="status">{t("list.loading")}</p>}
        {offline && !query.data && <p className="ref-list-note" role="status">{t("list.load_error")}</p>}
        {empty && <p className="ref-list-note" role="status">{t("list.empty")}</p>}

        {model.own.map((m) => (
          <article key={m.id} className="ref-current-match ref-own-match">
            <div className="ref-match-card-head"><span>{t("list.own_label")}</span><span>{whereText(t, m)}</span></div>
            <div className="ref-player-line"><strong>{m.playerA.name}</strong><b>{m.score?.setsA ?? 0}</b></div>
            <div className="ref-player-line"><strong>{m.playerB.name}</strong><b>{m.score?.setsB ?? 0}</b></div>
            <button type="button" className="ref-start-button" onClick={() => void navigate({ to: "/referee/match/$id", params: { id: m.id } })}>
              <Play fill="currentColor" />{t("list.own_open")}<ArrowRight />
            </button>
          </article>
        ))}

        {model.tables.map((tb) => (
          <section key={tb.id} className="ref-table-section" aria-label={t("list.table", { label: tb.label })}>
            <div className="ref-table-section-head">
              <span className="ref-table-number"><MapPin size={14} /> {tb.label}</span>
              <h2>{t("list.table", { label: tb.label })}</h2>
              <span className={`ref-table-state ${tb.status === "free" ? "free" : tb.status === "in_play" ? "taken" : ""}`}>
                <i />{tb.status === "free" ? t("list.table_free") : tb.status === "in_play" ? t("list.table_in_play") : t("list.table_out")}
              </span>
            </div>
            <ul className="ref-match-list" style={{ listStyle: "none", margin: 0, padding: 0 }}>{tb.rows.map(row)}</ul>
          </section>
        ))}

        {model.rest.length > 0 && (
          <section className="ref-table-section" aria-label={t("list.rest_heading")}>
            <div className="ref-table-section-head"><h2>{t("list.rest_heading")}</h2><span className="ref-table-state"><i />{t("list.rest_label")}</span></div>
            <ul className="ref-match-list" style={{ listStyle: "none", margin: 0, padding: 0 }}>{model.rest.map(row)}</ul>
          </section>
        )}
      </section>

      {selectedMatch && (
        <StartSheet match={selectedMatch} tableLabel={selectedTable} onStart={start} onClose={() => setSelectedMatch(null)} />
      )}
    </RefereeShell>
  );
}
