import { Link } from "@tanstack/react-router";
import { ArrowLeft } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useRefereeMatches } from "./use-referee-matches";
import { RefereeShell } from "./RefereeShell";

/**
 * Stands in for the scoring screen (#368). It says what it can show and what it cannot: the names and the state of
 * the match, but no points can be entered here yet. "PREBIEHA" only for a match that is really in play.
 */
export function MatchPlaceholder({ matchId }: { matchId: string }) {
  const { t } = useTranslation("referee");
  const { query, ended, offline } = useRefereeMatches();
  const all = query.data ? [...query.data.tables.flatMap((tb) => tb.matches), ...query.data.rest] : [];
  const match = all.find((m) => m.id === matchId);
  const state = match?.status === "in_play" ? "in_play" : match?.status === "called" ? "called" : match?.status === "scheduled" ? "queued" : null;
  return (
    <RefereeShell offline={offline}>
      <section className="ref-screen">
        <div className="ref-screen-top">
          <Link className="ref-back-button" to="/referee"><ArrowLeft /> {t("match.back")}</Link>
          <span className="ref-stage-label">{t("match.stage")}</span>
        </div>
        {match && state ? (
          <article className="ref-current-match" style={{ marginTop: 18 }}>
            <div className="ref-match-card-head">
              <span>{state === "in_play" ? t("match.live") : state === "called" ? t("list.status_called") : t("list.status_scheduled")}</span>
              <span>{match.divisionName}</span>
            </div>
            <div className="ref-player-line"><strong>{match.playerA.name}</strong><b>{match.score?.setsA ?? 0}</b></div>
            <div className="ref-player-line"><strong>{match.playerB.name}</strong><b>{match.score?.setsB ?? 0}</b></div>
            <div className="ref-current-match-foot">
              <span>{state === "in_play" ? t("match.points_line", { a: match.score?.pointsA ?? 0, b: match.score?.pointsB ?? 0 }) : t("match.not_started")}</span>
              <span>{state === "in_play" ? t("match.referee_line", { name: match.refereeName ?? "—" }) : null}</span>
            </div>
            <p className="ref-list-note" role="status">{t("match.no_scoring_yet")}</p>
          </article>
        ) : (
          <p className="ref-list-note" role="status">{query.isPending && !ended ? t("list.loading") : t("match.not_found")}</p>
        )}
      </section>
    </RefereeShell>
  );
}
