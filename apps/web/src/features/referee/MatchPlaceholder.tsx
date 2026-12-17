import { useMemo } from "react";
import { Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft } from "lucide-react";
import { useTranslation } from "react-i18next";
import { refereeMatchesOptions } from "./matches-query";
import { useRefereeListLive } from "./live-list";
import { RefereeShell } from "./RefereeShell";

/** Stands in for the scoring screen (#368): both names and the score of the match the referee just started. */
export function MatchPlaceholder({ matchId }: { matchId: string }) {
  const { t } = useTranslation("referee");
  const query = useQuery(refereeMatchesOptions());
  const tableIds = useMemo(() => query.data?.tables.map((tb) => tb.id) ?? [], [query.data]);
  useRefereeListLive(tableIds);
  const all = query.data ? [...query.data.tables.flatMap((tb) => tb.matches), ...query.data.rest] : [];
  const match = all.find((m) => m.id === matchId);
  return (
    <RefereeShell offline={query.isError}>
      <section className="ref-screen">
        <div className="ref-screen-top">
          <Link className="ref-back-button" to="/referee"><ArrowLeft /> {t("match.back")}</Link>
          <span className="ref-stage-label">{t("match.stage")}</span>
        </div>
        {match ? (
          <article className="ref-current-match" style={{ marginTop: 18 }}>
            <div className="ref-match-card-head"><span>{t("match.live")}</span><span>{match.divisionName}</span></div>
            <div className="ref-player-line"><strong>{match.playerA.name}</strong><b>{match.score?.setsA ?? 0}</b></div>
            <div className="ref-player-line"><strong>{match.playerB.name}</strong><b>{match.score?.setsB ?? 0}</b></div>
            <div className="ref-current-match-foot">
              <span>{t("match.points_line", { a: match.score?.pointsA ?? 0, b: match.score?.pointsB ?? 0 })}</span>
              <span>{t("match.referee_line", { name: match.refereeName ?? "—" })}</span>
            </div>
          </article>
        ) : (
          <p className="ref-list-note" role="status">{query.isPending ? t("list.loading") : t("match.not_found")}</p>
        )}
      </section>
    </RefereeShell>
  );
}
