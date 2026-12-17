import { useEffect, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowRight, MapPin, Play } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { api } from "@/lib/api";
import { getDeviceId } from "@/lib/device";
import { RpcError, RpcNetworkError } from "@/lib/rpc";
import { refereeMatchesKey, refereeMatchesOptions, type RefereeMatch } from "./matches-query";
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

function statusLabel(t: TFunction<"referee">, match: RefereeMatch) {
  if (match.status === "in_play") return t("list.status_live");
  return match.status === "called" ? t("list.status_called") : t("list.status_scheduled");
}

/** SCO-002: one list grouped by table, each table's next matches first, then the rest. SCO-003: start a match. */
export function RefereeMatchList() {
  const { t } = useTranslation("referee");
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const query = useQuery(refereeMatchesOptions());
  // The match whose start sheet is open, as it was when tapped: the sheet stays even if the list moves on under it.
  const [selectedMatch, setSelectedMatch] = useState<RefereeMatch | null>(null);

  // No session (the PIN was changed, the cookie expired): back to the PIN; signing in lands on this list again.
  const ended = query.error instanceof RpcError && query.error.status === 401;
  useEffect(() => {
    if (ended) void navigate({ to: "/referee/pin" });
  }, [ended, navigate]);

  const data = query.data;
  const all = data ? [...data.tables.flatMap((tb) => tb.matches), ...data.rest] : [];
  const own = all.filter((m) => m.status === "in_play" && m.lock === "own");
  const selected = selectedMatch;
  const selectedTable = selected && data ? data.tables.find((tb) => tb.matches.some((m) => m.id === selected.id))?.label ?? null : null;
  const offline = query.isError && !ended;

  // A refused start tells the referee why; the list is reloaded so the next try uses the newest version.
  const refusalText = (err: unknown): string | null => {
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
    if (err instanceof RpcNetworkError) return t("start.error_offline");
    return t("start.error_general");
  };

  const start = async (input: { refereeName: string; firstServer: "A" | "B" }): Promise<string | null> => {
    // The newest version in the list, so a repeated tap sends the same request (and the same request id).
    const current = selectedMatch ? all.find((m) => m.id === selectedMatch.id) ?? selectedMatch : undefined;
    if (!current) return t("start.error_not_found");
    rememberRefereeName(input.refereeName);
    try {
      await startMatchCall({
        param: { id: current.id },
        json: { version: current.version, refereeName: input.refereeName, firstServer: input.firstServer, deviceId: getDeviceId() },
      });
    } catch (err) {
      if (err instanceof RpcError && err.status === 401) {
        void navigate({ to: "/referee/pin" });
        return null;
      }
      if (err instanceof RpcError) await queryClient.invalidateQueries({ queryKey: refereeMatchesKey });
      return refusalText(err);
    }
    await queryClient.invalidateQueries({ queryKey: refereeMatchesKey });
    setSelectedMatch(null);
    void navigate({ to: "/referee/match/$id", params: { id: current.id } });
    return null;
  };

  const row = (m: RefereeMatch) => {
    const live = m.status === "in_play";
    const body = (
      <>
        <span className="ref-table-queue-label">
          {statusLabel(t, m)}
          {live && ` · ${m.refereeName ? t("list.live_referee", { name: m.refereeName }) : t("list.live_unknown_referee")}`}
        </span>
        <span className="ref-table-pair">{m.playerA.name} <i>{t("list.versus")}</i> {m.playerB.name}</span>
        {live && m.score && (
          <span className="ref-table-queue-label">{t("list.sets_points", { setsA: m.score.setsA, setsB: m.score.setsB, pointsA: m.score.pointsA, pointsB: m.score.pointsB })}</span>
        )}
        <span className="ref-table-picker-bottom">{whereText(t, m)}</span>
      </>
    );
    return live ? (
      <li key={m.id}><button type="button" className="ref-match-row ref-match-row-live" disabled>{body}</button></li>
    ) : (
      <li key={m.id}><button type="button" className="ref-match-row" onClick={() => setSelectedMatch(m)}>{body}</button></li>
    );
  };

  const tablesToShow = data?.tables.map((tb) => ({ ...tb, matches: tb.matches.filter((m) => !own.includes(m)) })).filter((tb) => tb.matches.length > 0) ?? [];
  const rest = data?.rest.filter((m) => !own.includes(m)) ?? [];
  const empty = Boolean(data) && all.length === 0;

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

        {query.isPending && !ended && <p className="ref-list-note" role="status">{t("list.loading")}</p>}
        {offline && !data && <p className="ref-list-note" role="status">{t("list.load_error")}</p>}
        {empty && <p className="ref-list-note" role="status">{t("list.empty")}</p>}

        {own.map((m) => (
          <article key={m.id} className="ref-current-match ref-own-match">
            <div className="ref-match-card-head"><span>{t("list.own_label")}</span><span>{whereText(t, m)}</span></div>
            <div className="ref-player-line"><strong>{m.playerA.name}</strong><b>{m.score?.setsA ?? 0}</b></div>
            <div className="ref-player-line"><strong>{m.playerB.name}</strong><b>{m.score?.setsB ?? 0}</b></div>
            <button type="button" className="ref-start-button" onClick={() => void navigate({ to: "/referee/match/$id", params: { id: m.id } })}>
              <Play fill="currentColor" />{t("list.own_open")}<ArrowRight />
            </button>
          </article>
        ))}

        {tablesToShow.map((tb) => (
          <section key={tb.id} className="ref-table-section" aria-label={t("list.table", { label: tb.label })}>
            <div className="ref-table-section-head">
              <span className="ref-table-number"><MapPin size={14} /> {tb.label}</span>
              <h2>{t("list.table", { label: tb.label })}</h2>
              <span className={`ref-table-state ${tb.status === "free" ? "free" : tb.status === "in_play" ? "taken" : ""}`}>
                <i />{tb.status === "free" ? t("list.table_free") : tb.status === "in_play" ? t("list.table_in_play") : t("list.table_out")}
              </span>
            </div>
            <ul className="ref-match-list" style={{ listStyle: "none", margin: 0, padding: 0 }}>{tb.matches.map(row)}</ul>
          </section>
        ))}

        {rest.length > 0 && (
          <section className="ref-table-section" aria-label={t("list.rest_heading")}>
            <div className="ref-table-section-head"><h2>{t("list.rest_heading")}</h2><span className="ref-table-state"><i />{t("list.rest_label")}</span></div>
            <ul className="ref-match-list" style={{ listStyle: "none", margin: 0, padding: 0 }}>{rest.map(row)}</ul>
          </section>
        )}
      </section>

      {selected && (
        <StartSheet match={selected} tableLabel={selectedTable} onStart={start} onClose={() => setSelectedMatch(null)} />
      )}
    </RefereeShell>
  );
}
