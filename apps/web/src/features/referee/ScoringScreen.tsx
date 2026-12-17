import { Link } from "@tanstack/react-router";
import { ArrowLeft, RotateCcw } from "lucide-react";
import { useTranslation } from "react-i18next";
import { RefereeShell } from "./RefereeShell";
// Loaded after the shell's stylesheets, so these rules win over the prototype polish they share selectors with.
import "./referee-scoring.css";
import { useScoring } from "./use-scoring";
import type { Notice, Stop } from "./tap-queue";

const STOP_KEY = {
  "not-started": "score.not_started",
  "other-holder": "score.other_holder",
  "expired-holder": "score.expired_holder",
  "not-held": "score.not_held",
  locked: "score.locked",
  session: "score.session",
  "not-found": "score.not_found",
  invalid: "score.invalid",
} as const satisfies Record<Stop, string>;

/**
 * The referee's scoring screen (SCO-005 items 1, 2 and 4; port of `referee-console.tsx`, `screen === "scoring"`).
 * Two big panels, one per player: a tap adds one point to that player through the tap queue (LIV-003). Shown points
 * are the server's plus the taps still waiting; a waiting tap is marked as pending until the server answers.
 * Not here yet: number entry (forbidden by SCO-005), the set and match confirmations, timers, timeout, walkover,
 * takeover; Undo is visible and disabled.
 */
export function ScoringScreen({ matchId }: { matchId: string }) {
  const { t } = useTranslation("referee");
  const s = useScoring(matchId);
  const { match, state, shown, canTap, tap } = s;

  if (s.ended) return <RefereeShell offline={s.offline}>{null}</RefereeShell>;

  const stopText = state.stop ? t(STOP_KEY[state.stop]) : null;
  const confirmed = state.confirmed;
  const pendingCount = state.queue.length;
  const inPlay = match?.status === "in_play" && confirmed !== null;

  return (
    <RefereeShell offline={s.offline}>
      <section className="ref-screen ref-scoring-screen">
        <div className="ref-screen-top">
          <Link className="ref-back-button" to="/referee">
            <ArrowLeft /> {t("score.back")}
          </Link>
          <span className="ref-stage-label">{t("match.stage")}</span>
        </div>

        {!s.loaded && !stopText && <p className="ref-list-note" role="status">{t("list.loading")}</p>}

        {s.loaded && match && (
          <div className="ref-score-matchline">
            <span>{[match.divisionName, match.groupName].filter(Boolean).join(" · ")}</span>
            <span>{match.stage === "playoff" ? t("list.playoff", { round: match.round }) : match.stage === "decider" ? t("list.decider") : t("list.round", { round: match.round })}</span>
            {match.status === "in_play" && <span className="ref-score-live"><i />{t("match.live")}</span>}
            {match.status === "in_play" && <span>{t("match.referee_line", { name: match.refereeName ?? "—" })}</span>}
          </div>
        )}

        {stopText && (
          <p className="ref-score-stop" role="alert">{stopText}</p>
        )}

        {s.loaded && !match && !stopText && <p className="ref-list-note" role="status">{t("score.not_found")}</p>}

        {match && inPlay && confirmed && (
          <div className="ref-score-layout">
            <div className="ref-score-main">
              <div className="ref-game-summary">
                <span>{t("score.set_line", { set: confirmed.currentSet })}</span>
                <b>{confirmed.sets[0]} <i>{t("score.sets_sep")}</i> {confirmed.sets[1]}</b>
              </div>

              <div className="ref-player-panels">
                {(["A", "B"] as const).map((side) => {
                  const i = side === "A" ? 0 : 1;
                  const name = side === "A" ? match.playerA.name : match.playerB.name;
                  const points = shown.points[i];
                  return (
                    <button
                      key={side}
                      type="button"
                      className="ref-score-player"
                      disabled={!canTap}
                      aria-label={t("score.panel_label", { name, sets: confirmed.sets[i], points })}
                      onClick={() => tap(side)}
                    >
                      <span className="ref-score-side">{t(side === "A" ? "score.side_a" : "score.side_b")}</span>
                      <strong>{name}</strong>
                      <span className="ref-game-points">
                        <b>{confirmed.sets[i]}</b>
                        <i>{t("score.sets")}</i>
                        <span className="ref-point-separator">{t("score.points_sep")}</span>
                        <b className="ref-current-points">{points}</b>
                        <i>{t("score.points")}</i>
                      </span>
                      {shown.pending[i] > 0 && <span className="ref-pending-chip">{t("score.pending_chip", { count: shown.pending[i] })}</span>}
                      <span className="ref-select-score">{canTap ? t("score.tap_hint") : t("score.tap_blocked")}</span>
                    </button>
                  );
                })}
              </div>

              {shown.finished && !shown.matchWon && <p className="ref-score-stop" role="status">{t("score.set_finished")}</p>}
              {shown.matchWon && <p className="ref-score-stop" role="status">{t("score.match_won")}</p>}

              {pendingCount > 0 && <p className="ref-score-pending" role="status">{t("score.pending", { count: pendingCount })}</p>}
              {pendingCount > 0 && state.attempts > 0 && <p className="ref-score-pending" role="status">{t("score.lost")}</p>}

              {state.notice && <NoticeLine notice={state.notice} onDismiss={s.dismiss} />}

              <div className="ref-score-footer">
                <button type="button" className="ref-undo-button" disabled aria-describedby="ref-undo-note">
                  <RotateCcw />
                  {t("score.undo")}
                </button>
              </div>
              <p id="ref-undo-note" className="ref-score-note">{t("score.undo_later")}</p>

              {/* Only the confirmed score is announced, and only when no tap waits: a burst of taps is one announcement. */}
              <p className="ref-sr-only" aria-live="polite">
                {pendingCount === 0 ? t("score.announce", { a: confirmed.points[0], b: confirmed.points[1] }) : ""}
              </p>
            </div>
          </div>
        )}
      </section>
    </RefereeShell>
  );
}

function NoticeLine({ notice, onDismiss }: { notice: Notice; onDismiss: () => void }) {
  const { t } = useTranslation("referee");
  const text = (() => {
    switch (notice.kind) {
      case "stale":
        return t("score.stale");
      case "conflict-counted":
        return t("score.conflict_counted");
      case "conflict-lost":
        return t("score.conflict_lost");
      case "invalid":
        return t("score.invalid");
      case "unknown":
        return t("score.refused_unknown");
    }
  })();
  const dropped = notice.dropped > 0 ? t("score.dropped", { count: notice.dropped }) : null;
  return (
    <div className="ref-score-notice" role="alert">
      <p>{text}</p>
      {dropped && <p>{dropped}</p>}
      <button type="button" onClick={onDismiss}>{t("score.notice_ok")}</button>
    </div>
  );
}
