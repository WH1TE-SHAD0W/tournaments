import { useTournamentId } from "@/lib/tournament-path";
import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { useQueryClient } from "@tanstack/react-query";
import { ArrowRight, Play } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { api } from "@/lib/api";
import { getDeviceId } from "@/lib/device";
import { RpcError, RpcNetworkError } from "@/lib/rpc";
import { refereeMatchesKey, type RefereeCompletedMatch, type RefereeMatch, type RefereeMatches } from "./matches-query";
import { buildListModel, rowKind, type ListRow } from "./list-model";
import { rememberRefereeName } from "./referee-name";
import { clearStoredResult, peekStoredResult } from "./finish-notice";
import { clearVisitNotice, peekVisitNotice } from "./visit-notice";
import { clearDiscardedNotice, peekDiscardedNotice } from "./sign-out-outbox";
import { RefereeShell } from "./RefereeShell";
import { StartSheet } from "./StartSheet";
import { WalkoverSheet } from "./WalkoverSheet";
import { CorrectionSheet } from "./CorrectionSheet";
import { TakeoverSheet } from "./TakeoverSheet";
import { trackRequest } from "./sign-out-outbox";
import { useRefereeMatches } from "./use-referee-matches";
import { PlayerName } from "@/components/PlayerName";

// The server's start route validates its body in middleware, so its type does not reach the client: the body is
// typed here, from `startMatchBodySchema` (apps/server/src/modules/scoring/start-match.ts).
type StartBody = { version: number; refereeName: string; firstServer: "A" | "B"; startLeft: "A" | "B"; deviceId: string };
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

function findMatch(data: RefereeMatches | undefined, id: string): RefereeMatch | undefined {
  if (!data) return undefined;
  return [...data.tables.flatMap((tb) => tb.matches), ...data.rest].find((m) => m.id === id);
}

/** The sets a side has won in a completed match (SCO-012): the sets whose points that side took. */
function setsWon(match: RefereeCompletedMatch, side: "A" | "B"): number {
  return match.sets.filter((s) => (side === "A" ? s.pointsA > s.pointsB : s.pointsB > s.pointsA)).length;
}

function tableLabelOf(data: RefereeMatches | undefined, id: string): string | null {
  return buildListModel(data).tables.find((tb) => tb.rows.some((r) => r.match.id === id))?.label ?? null;
}

/** SCO-002: one list grouped by table, each table's next matches first, then the rest. SCO-003: start a match. */
export function RefereeMatchList() {
  const { t } = useTranslation("referee");
  const { t: commonT } = useTranslation("common");
  const navigate = useNavigate();
  const tournamentId = useTournamentId();
  const queryClient = useQueryClient();
  const [selectedMatch, setSelectedMatch] = useState<RefereeMatch | null>(null);
  // The match whose walkover is being recorded (SCO-010 item 1); the match is read from the list, so its version is the list's.
  const [walkoverId, setWalkoverId] = useState<string | null>(null);
  // The match whose lock this phone takes over (SCO-004 AC2): a live or expired match another phone holds.
  const [takeoverId, setTakeoverId] = useState<string | null>(null);
  // The completed match whose set score is being corrected (SCO-012 items 1 and 2), read from the list so its version is the list's.
  const [correctionId, setCorrectionId] = useState<string | null>(null);
  // The success line of an outcome (a walkover recorded): a status for the referee, not an alert.
  const [statusNotice, setStatusNotice] = useState("");
  const [notice, setNotice] = useState("");
  // The result of a match this referee just finished (SCO-007 AC3): shown once, on the visit that follows the finish.
  const [storedResult] = useState(() => peekStoredResult());
  // The notice of the scoring screen (a retirement recorded, SCO-010 item 2): shown once, on the visit that follows.
  const [visitNotice] = useState(() => peekVisitNotice());
  // SCO-013 item 7: a sign-in that discarded an earlier session's actions warns here, once.
  const [discardedNotice] = useState(() => peekDiscardedNotice());
  useEffect(() => {
    clearStoredResult();
    clearVisitNotice();
    clearDiscardedNotice();
  }, []);
  const { query, ended, offline } = useRefereeMatches();
  const model = useMemo(() => buildListModel(query.data), [query.data]);
  const walkoverMatch = walkoverId ? findMatch(query.data, walkoverId) ?? null : null;
  const walkoverTable = walkoverId ? tableLabelOf(query.data, walkoverId) : null;
  const correctionMatch = correctionId ? query.data?.completed?.find((m) => m.id === correctionId) ?? null : null;
  // A walkover for a match the list no longer has is not shown; the list says so until another row is opened.
  const walkoverGone = Boolean(walkoverId && query.data && !walkoverMatch);
  const takeoverMatch = takeoverId ? findMatch(query.data, takeoverId) ?? null : null;
  const takeoverTable = takeoverId ? tableLabelOf(query.data, takeoverId) : null;

  const selectedTable = selectedMatch ? tableLabelOf(query.data, selectedMatch.id) : null;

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

  const openMatch = (id: string) => {
    setSelectedMatch(null);
    setNotice("");
    void navigate({ to: "/t/$tournamentId/referee/match/$id", params: { tournamentId, id } });
  };

  /**
   * After a stale version or a lost answer, the list is fetched again and the sheet follows what the server holds now.
   * Runs after the text is already on screen, so the referee never waits for the list to read the refusal.
   */
  const reconcile = async (target: RefereeMatch, targetTable: string | null, after: "stale" | "lost") => {
    // The referee may have closed this sheet or opened another match meanwhile: only the sheet of `target` is touched.
    const closeTarget = () => setSelectedMatch((open) => (open?.id === target.id ? null : open));
    await queryClient.invalidateQueries({ queryKey: refereeMatchesKey });
    const data = queryClient.getQueryData<RefereeMatches>(refereeMatchesKey);
    const fresh = findMatch(data, target.id);
    if (!fresh) {
      closeTarget();
      setNotice(t("start.error_not_found"));
      return;
    }
    const kind = rowKind(fresh);
    if (kind === "own") return openMatch(target.id); // the start went through (lost answer) or this device holds it
    if (kind === "live" || kind === "expired") {
      closeTarget();
      setNotice(t("start.error_already_live"));
      return;
    }
    if (after === "stale") {
      const changed = fresh.playerA.id !== target.playerA.id || fresh.playerB.id !== target.playerB.id || tableLabelOf(data, target.id) !== targetTable;
      if (changed) {
        closeTarget();
        setNotice(t("start.error_changed"));
      } else {
        // Nothing the referee saw has changed: the sheet keeps the name and takes the new version.
        setSelectedMatch((open) => (open?.id === target.id ? fresh : open));
      }
    }
  };

  const start = async (input: { refereeName: string; firstServer: "A" | "B"; startLeft: "A" | "B" }): Promise<string | null> => {
    // The version the referee was looking at when the sheet was opened (SCO-003, the review of #322 item 25c).
    const target = selectedMatch;
    if (!target) return t("start.error_not_found");
    setNotice("");
    rememberRefereeName(input.refereeName);
    try {
      // SCO-013 item 5: a sign-out waits for the start while it is out
      await trackRequest(
        startMatchCall({
          param: { id: target.id },
          json: { version: target.version, refereeName: input.refereeName, firstServer: input.firstServer, startLeft: input.startLeft, deviceId: getDeviceId() },
        }),
      );
    } catch (err) {
      if (err instanceof RpcError && err.status === 401) {
        void navigate({ to: "/t/$tournamentId/referee/pin", params: { tournamentId }, replace: true });
        return null;
      }
      const text = refusalText(err);
      if (err instanceof RpcError && (err.code === "MATCH_ALREADY_LIVE" || err.code === "INVALID_STATE" || err.code === "NOT_FOUND")) {
        // The start can no longer happen: the sheet closes and the list says why.
        setSelectedMatch(null);
        setNotice(text);
        void queryClient.invalidateQueries({ queryKey: refereeMatchesKey });
        return null;
      }
      const lost = err instanceof RpcNetworkError;
      const stale = err instanceof RpcError && err.code === "STALE_VERSION";
      if (lost || stale) void reconcile(target, selectedTable, lost ? "lost" : "stale");
      else void queryClient.invalidateQueries({ queryKey: refereeMatchesKey });
      return text;
    }
    // Success: the match opens at once; the list catches up in the background.
    void queryClient.invalidateQueries({ queryKey: refereeMatchesKey });
    openMatch(target.id);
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
        <span className="ref-table-pair"><PlayerName player={m.playerA} /> <i>{t("list.versus")}</i> <PlayerName player={m.playerB} /></span>
        {r.kind !== "startable" && m.score && (
          <span className="ref-table-queue-label">{t("list.sets_points", { setsA: m.score.setsA, setsB: m.score.setsB, pointsA: m.score.pointsA, pointsB: m.score.pointsB })}</span>
        )}
        <span className="ref-table-picker-bottom">{whereText(t, m)}</span>
      </>
    );
    // Only a match this device can start is a button; a match held elsewhere is read only and has no action.
    return r.kind === "startable" ? (
      <li key={m.id}><button type="button" className="ref-match-row" onClick={() => { setWalkoverId(null); setStatusNotice(""); setSelectedMatch(m); }}>{body}</button></li>
    ) : (
      <li key={m.id}>
        <div className="ref-match-row ref-match-row-live">
          {body}
          {/* SCO-004 AC2: the lock of a match another phone holds can be taken over, after the confirmation. */}
          <button type="button" className="ref-takeover-button" onClick={() => { setStatusNotice(""); setNotice(""); setTakeoverId(m.id); }}>
            {t("takeover.open")}
          </button>
        </div>
      </li>
    );
  };

  const empty = Boolean(query.data) && model.total === 0;

  return (
    <RefereeShell offline={offline} signedIn={query.data !== undefined && !ended}>
      <section className="ref-screen">
        <div className="ref-screen-top"><span className="ref-stage-label">{t("list.stage")}</span></div>
        <div className="ref-page-title">
          <div>
            <span className="ref-kicker">{t("list.kicker")}</span>
            <h1>{t("list.title")}</h1>
            <p>{t("list.subtitle")}</p>
          </div>
        </div>

        {storedResult && <p className="ref-list-note" role="status">{t("list.finish_stored")}</p>}
        {notice && <p className="ref-form-error" role="alert">{notice}</p>}
        {discardedNotice && <p className="ref-form-error" role="alert">{commonT("header.signOutDiscarded")}</p>}
        {statusNotice && <p className="ref-list-note" role="status">{statusNotice}</p>}
        {visitNotice && (visitNotice.tone === "status"
          ? <p className="ref-list-note" role="status">{visitNotice.text}</p>
          : <p className="ref-form-error" role="alert">{visitNotice.text}</p>)}
        {walkoverGone && !notice && <p className="ref-form-error" role="alert">{t("start.error_not_found")}</p>}
        {query.isPending && !ended && <p className="ref-list-note" role="status">{t("list.loading")}</p>}
        {offline && !query.data && <p className="ref-list-note" role="status">{t("list.load_error")}</p>}
        {empty && <p className="ref-list-note" role="status">{t("list.empty")}</p>}

        {model.own.map((m) => (
          <article key={m.id} className="ref-current-match ref-own-match">
            <div className="ref-match-card-head"><span>{t("list.own_label")}</span><span>{whereText(t, m)}</span></div>
            <div className="ref-player-line"><strong><PlayerName player={m.playerA} /></strong><b>{m.score?.setsA ?? 0}</b></div>
            <div className="ref-player-line"><strong><PlayerName player={m.playerB} /></strong><b>{m.score?.setsB ?? 0}</b></div>
            <button type="button" className="ref-start-button" onClick={() => void navigate({ to: "/t/$tournamentId/referee/match/$id", params: { tournamentId, id: m.id } })}>
              <Play fill="currentColor" />{t("list.own_open")}<ArrowRight />
            </button>
          </article>
        ))}

        {model.tables.map((tb) => (
          <section key={tb.id} className="ref-table-section" aria-label={t("list.table", { label: tb.label })}>
            <div className="ref-table-section-head">
              <span className="ref-table-number">{tb.label}</span>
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
        {(query.data?.completed?.length ?? 0) > 0 && (
          <section className="ref-table-section" aria-label={t("correction.section_heading")}>
            <div className="ref-table-section-head"><h2>{t("correction.section_heading")}</h2></div>
            <p className="ref-list-note">{t("correction.section_hint")}</p>
            <ul className="ref-match-list" style={{ listStyle: "none", margin: 0, padding: 0 }}>
              {query.data?.completed?.map((m) => (
                <li key={m.id}>
                  <article className="ref-current-match">
                    <div className="ref-match-card-head"><span>{[m.divisionName, m.groupName].filter(Boolean).join(" · ")}</span></div>
                    <div className="ref-player-line"><strong><PlayerName player={m.playerA} /></strong><b>{setsWon(m, "A")}</b></div>
                    <div className="ref-player-line"><strong><PlayerName player={m.playerB} /></strong><b>{setsWon(m, "B")}</b></div>
                    <button type="button" className="ref-takeover-button" onClick={() => { setStatusNotice(""); setNotice(""); setCorrectionId(m.id); }}>
                      {t("correction.open")}
                    </button>
                  </article>
                </li>
              ))}
            </ul>
          </section>
        )}
      </section>

      {selectedMatch && (
        <StartSheet
          key={selectedMatch.id}
          match={selectedMatch}
          tableLabel={selectedTable}
          onStart={start}
          onClose={() => setSelectedMatch(null)}
          onWalkover={() => {
            setWalkoverId(selectedMatch.id);
            setSelectedMatch(null);
          }}
        />
      )}

      {takeoverMatch && (
        <TakeoverSheet
          key={takeoverMatch.id}
          match={takeoverMatch}
          tableLabel={takeoverTable}
          expired={rowKind(takeoverMatch) === "expired"}
          onTaken={() => {
            setTakeoverId(null);
            openMatch(takeoverMatch.id);
          }}
          onFailed={(text) => {
            setTakeoverId(null);
            setNotice(text);
          }}
          onClose={() => setTakeoverId(null)}
        />
      )}

      {correctionMatch && (
        <CorrectionSheet
          key={correctionMatch.id}
          match={correctionMatch}
          onClose={() => setCorrectionId(null)}
          onDone={(text, tone) => {
            setCorrectionId(null);
            if (tone === "status") setStatusNotice(text);
            else setNotice(text);
          }}
        />
      )}

      {walkoverMatch && (
        <WalkoverSheet
          key={walkoverMatch.id}
          match={walkoverMatch}
          tableLabel={walkoverTable}
          onClose={() => setWalkoverId(null)}
          onDone={(text, tone) => {
            setWalkoverId(null);
            if (tone === "status") setStatusNotice(text);
            else setNotice(text);
          }}
        />
      )}
    </RefereeShell>
  );
}
