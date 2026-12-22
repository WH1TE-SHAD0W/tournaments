import { playerNameText } from "@/lib/player-name";
import { useTournamentId } from "@/lib/tournament-path";
import { useRef, useState } from "react";
import { Link } from "@tanstack/react-router";
import { ArrowLeft, Check, RotateCcw, Timer, WifiOff } from "lucide-react";
import { useTranslation } from "react-i18next";
import { RefereeShell } from "./RefereeShell";
// Loaded after the shell's stylesheets, so these rules win over the prototype polish they share selectors with.
import "./referee-scoring.css";
import { FinishSetDialog } from "./FinishSetDialog";
import { FinishMatchDialog } from "./FinishMatchDialog";
import { useScoring } from "./use-scoring";
import { isSetToConfirm, isStoredWon, toBestOf, type Notice, type Stop } from "./tap-queue";
import { useDialogFocus } from "./use-dialog-focus";
import { servingIndex } from "./serve";
import { panelOrder, pastChangeOfEnds, reachesChangeOfEnds, type EndsScore } from "./sides";
import { ChangeEndsDialog } from "./ChangeEndsDialog";
import { MatchTimers } from "./match-timers";
import { IssueSheet } from "./IssueSheet";
import { useTimeout } from "./use-timeout";
import { TimeoutCountdown } from "./TimeoutCountdown";
import { timeoutNotice } from "./timeout-notice";
import { RetireSheet } from "./RetireSheet";
import { TakeoverSheet } from "./TakeoverSheet";
import { ControlSheet } from "./ControlSheet";
import { NO_CARDS, type ControlKind, type MatchCards } from "./control-model";
import { PlayerName } from "@/components/PlayerName";

const STOP_KEY = {
  "invalid-undo": "score.undo_invalid",
  "not-started": "score.not_started",
  "other-holder": "score.other_holder",
  "expired-holder": "score.expired_holder",
  "not-held": "score.not_held",
  locked: "score.locked",
  session: "score.session",
  "not-found": "score.not_found",
  invalid: "score.invalid",
} as const satisfies Record<Stop, string>;

const NOTICE_KEY = {
  stale: "score.stale",
  "conflict-lost": "score.conflict_lost",
  "conflict-unknown": "score.conflict_unknown",
  invalid: "score.invalid",
  locked: "score.notice_locked",
  session: "score.notice_session",
  "not-found": "score.notice_not_found",
  stopped: "score.notice_stopped",
  unknown: "score.refused_unknown",
  undone: "score.undo_done",
  "nothing-to-undo": "score.undo_nothing",
  "order-unknown": "score.undo_order_unknown",
  "undo-invalid": "score.undo_invalid",
  "undo-stale": "score.undo_stale",
  "undo-conflict": "score.undo_conflict",
  "undo-failed": "score.undo_failed",
  "undo-unknown": "score.undo_unknown",
  "set-confirmed": "score.set_confirmed",
  "confirm-stale": "score.confirm_stale",
  "confirm-conflict": "score.confirm_conflict",
  "confirm-invalid": "score.confirm_invalid",
  "confirm-failed": "score.confirm_failed",
  "confirm-unknown": "score.confirm_unknown",
  "finish-stale": "score.finish_stale",
  "finish-conflict": "score.finish_conflict",
  "finish-invalid": "score.finish_invalid",
  "finish-failed": "score.finish_failed",
  "finish-unknown": "score.finish_unknown",
} as const satisfies Record<Notice["kind"], string>;

/**
 * The referee's scoring screen (SCO-005 items 1, 2 and 4, SCO-006 items 1 to 3, SCO-008 item 1; port of
 * `referee-console.tsx`, `screen === "scoring"`). Two big panels, one per player: a tap adds one point to that player
 * through the tap queue (LIV-003). Shown points are the server's plus the taps still waiting; a waiting tap is marked
 * as pending until the server answers. Undo (SCO-008) and the confirm of a finished set (SCO-006) go through the same
 * tap queue and sender (use-scoring.ts). Not here: number entry (forbidden by SCO-005). Each player's card has a control row (SCO-005 item 5): the timeout (SCO-009, once per player, counted down
 * full-screen by use-timeout.ts), then a yellow and a red card (SCO-016), each after a confirmation (ControlSheet.tsx).
 *
 * The finish of a won match (SCO-007 AC1 to AC3) is the question below: it opens for a stored won match, and a stored
 * finish leaves for the match list (use-scoring.ts).
 */
export function ScoringScreen({ matchId }: { matchId: string }) {
  const { t } = useTranslation("referee");
  const tournamentId = useTournamentId();
  const s = useScoring(matchId);
  const { match, state, shown, canTap, tap } = s;
  const undoWaiting = s.undoWaiting;
  const confirmed = state.confirmed;
  // SCO-009 AC1, AC2: the one-minute timeout; its end time is the server's and the countdown is full-screen.
  // SCO-013 AC4: the first list of this screen says whether a timeout runs; a reloaded phone counts down from its end.
  const tmo = useTimeout({
    matchId,
    version: confirmed?.version,
    nextSeq: s.nextSeq,
    idle: s.actionIdle,
    seqUsed: s.seqUsed,
    listedEndsAt: s.loaded ? (match?.score?.timeoutEnd ?? null) : undefined,
    listedPlayer: match?.score?.timeoutPlayer ?? null,
    listedUsed: match?.score?.timeoutUsed ?? null,
  });
  // SCO-016 item 1: the cards given; this phone's last card answer goes over the list until the list has it too.
  const [repliedCards, setRepliedCards] = useState<MatchCards | null>(null);
  const cards: MatchCards = repliedCards ?? match?.score?.cards ?? NO_CARDS;
  // The control-row question that is open (SCO-009 items 1 and 5, SCO-016 items 2 to 4), with the seq and version it opened with.
  const [control, setControl] = useState<{ kind: ControlKind; side: "A" | "B"; seq: number; version: number } | null>(null);
  // While a timeout choice is unresolved its sequence number is not known to be free: nothing else takes a live action.
  const frozen = tmo.unresolved;
  // SCO-009 item 1: every timeout view names the player whose timeout it is (name and nickname, as on every referee screen).
  const nameOf = (side: "A" | "B" | null): string | null => (side === null || !match ? null : playerNameText(side === "A" ? match.playerA : match.playerB));
  const subjectName = nameOf(tmo.subject);
  const pendingCount = state.queue.length;
  const stopText = state.stop ? t(STOP_KEY[state.stop]) : null;
  const panelsShown = match !== null && match.status === "in_play" && confirmed !== null;
  const undoRef = useRef<HTMLButtonElement>(null);
  // SCO-010 item 3: the flag sheet, and the line that says a flag was sent or refused.
  const [issueOpen, setIssueOpen] = useState(false);
  const [issueNotice, setIssueNotice] = useState<string | null>(null);
  // SCO-010 item 2: the retirement sheet, with the sequence number and version it was opened with (fixed for its retries).
  const [retireAt, setRetireAt] = useState<{ seq: number; version: number } | null>(null);
  // SCO-004 AC2: the takeover sheet for a match another phone holds, and the line that says it was refused.
  const [takeoverOpen, setTakeoverOpen] = useState(false);
  const [takeoverNotice, setTakeoverNotice] = useState<string | null>(null);
  const canTakeOver = state.stop === "other-holder" || state.stop === "expired-holder";
  // A finished confirmed score that is not stored yet: the set is asked and the referee may confirm it (SCO-006).
  const setToConfirm = isSetToConfirm(state);
  // A stored won match: no set is the current one any more.
  const wonStored = confirmed !== null && isStoredWon(confirmed);
  // Who serves now (SCO-005 AC2, RUL-002): the list's first server, the set index and the shown score, through packages/rules.
  const firstServer = match?.score?.firstServer ?? null;
  // A won match shows no serve: no point is played on (SCO-005 AC2).
  const serving = firstServer !== null && confirmed !== null && !wonStored && !shown.matchWon
    ? servingIndex({ firstServer, setIndex: confirmed.currentSet - 1, points: shown.points, bestOf: toBestOf(match?.bestOf ?? 0) ?? 3 })
    : null;
  // SCO-015 AC5: the left panel is the player on the referee's left in this set; the ends change after each confirmed set
  // (an undo that reopens one changes them back), and in the deciding set once more at 5 points, from the shown score
  // (an undo below 5 changes them back). Display only: taps, points and sets stay keyed by player A and B.
  const order = panelOrder(match?.score?.startLeft, confirmed?.currentSet ?? 1, { bestOf: match?.bestOf, points: shown.points });
  // SCO-015 AC8: the change-of-ends popup, opened when the shown score reaches 5 in the deciding set on this screen (not
  // on the first score it shows), closed by the referee or when an undo takes the score below 5 again. Nothing is stored.
  const ends: EndsScore | null = panelsShown && confirmed
    ? { startLeft: match?.score?.startLeft, setNumber: confirmed.currentSet, bestOf: match?.bestOf, points: shown.points }
    : null;
  const [endsOpen, setEndsOpen] = useState(false);
  const endsKey = ends ? `${ends.startLeft ?? ""}|${ends.setNumber}|${ends.bestOf ?? ""}|${ends.points[0]}|${ends.points[1]}` : "";
  // The score the popup last read, updated while rendering when the score changes (React's state-on-change pattern).
  // Only this phone's tap opens it (SCO-015 Default): a list refresh that brings 5 (a stale list on opening) does not.
  const [localTaps, setLocalTaps] = useState(0);
  const [lastEnds, setLastEnds] = useState<{ key: string; ends: EndsScore | null; taps: number }>({ key: "", ends: null, taps: 0 });
  if (lastEnds.key !== endsKey) {
    setLastEnds({ key: endsKey, ends, taps: localTaps });
    if (ends !== null && localTaps !== lastEnds.taps && reachesChangeOfEnds(lastEnds.ends, ends)) setEndsOpen(true);
    else if (endsOpen && (ends === null || !pastChangeOfEnds(ends))) setEndsOpen(false);
  }

  return (
    <RefereeShell offline={s.offline} signedIn={s.loaded && !s.ended}>
      <section className="ref-screen ref-scoring-screen">
        <div className="ref-screen-top">
          <Link className="ref-back-button" to="/t/$tournamentId/referee" params={{ tournamentId }}>
            <ArrowLeft /> {t("score.back")}
          </Link>
          <span className="ref-stage-label">{t("match.stage")}</span>
        </div>

        {!s.loaded && !s.failed && !s.ended && <p className="ref-list-note" role="status">{t("list.loading")}</p>}
        {s.failed && (
          <div className="ref-list-note" role="alert">
            <p>{t("score.load_error")}</p>
            <button type="button" className="ref-score-retry" onClick={s.retry}>{t("score.retry")}</button>
          </div>
        )}

        {s.loaded && match && (
          <div className="ref-score-matchline">
            <span>{[match.divisionName, match.groupName].filter(Boolean).join(" · ")}</span>
            <span>{match.stage === "playoff" ? t("list.playoff", { round: match.round }) : match.stage === "decider" ? t("list.decider") : t("list.round", { round: match.round })}</span>
            {match.status === "in_play" && <span className="ref-score-live"><i />{t("match.live")}</span>}
            {match.status === "in_play" && <span>{t("match.referee_line", { name: match.refereeName ?? "—" })}</span>}
          </div>
        )}

        {stopText && <p className="ref-score-stop" role="alert">{stopText}</p>}
        {canTakeOver && match && (
          <button type="button" className="ref-primary-button" onClick={() => { setTakeoverNotice(null); setTakeoverOpen(true); }}>
            {t("takeover.open")}
          </button>
        )}
        {takeoverNotice && <p className="ref-score-stop" role="alert">{takeoverNotice}</p>}
        {s.loaded && !match && !stopText && <p className="ref-list-note" role="status">{t("score.not_found")}</p>}

        {panelsShown && confirmed && match && (
          <div className="ref-score-layout">
            <div className="ref-score-main">
              <MatchTimers setStartedAt={match.score?.setStartedAt ?? null} matchStartedAt={match.score?.matchStartedAt ?? null} />

              <div className="ref-player-panels">
                {order.map((side, column) => {
                  const i = side === "A" ? 0 : 1;
                  const name = side === "A" ? match.playerA.name : match.playerB.name;
                  const points = shown.points[i];
                  const used = tmo.used[side];
                  const given = cards[side];
                  const controlsOff = !s.actionIdle || frozen;
                  const ask = (kind: ControlKind) => {
                    if (confirmed) setControl({ kind, side, seq: s.nextSeq, version: confirmed.version });
                  };
                  return (
                    <div key={side} className="ref-player-card" data-side={column === 0 ? "left" : "right"}>
                      <button
                        type="button"
                        data-side={column === 0 ? "left" : "right"}
                        className="ref-score-player"
                        disabled={!canTap || frozen || endsOpen}
                        aria-label={t("score.panel_label", { name, sets: confirmed.sets[i], points })}
                        onClick={() => {
                          setLocalTaps((n) => n + 1);
                          tap(side);
                        }}
                      >
                        <strong><PlayerName player={side === "A" ? match.playerA : match.playerB} /></strong>
                        <span className="ref-score-side">{t(side === "A" ? "score.side_a" : "score.side_b")}</span>
                        <span className="ref-game-points">
                          <span className="ref-sets-won"><b>{confirmed.sets[i]}</b><i>{t("score.sets")}</i></span>
                          {/* SCO-005 item 5 (#1314): the points fill the card's free height; a two-digit score shrinks to its width. */}
                          <span className="ref-points-fit">
                            <b className="ref-current-points" data-digits={String(points).length > 1 ? "2" : "1"}>{points}</b>
                          </span>
                          <i>{t("score.points")}</i>
                        </span>
                        {shown.pending[i] > 0 && <span className="ref-pending-chip">{t("score.pending_chip", { count: shown.pending[i] })}</span>}
                        <span className="ref-select-score">{canTap ? t("score.tap_hint") : t("score.tap_blocked")}</span>
                        {/* SCO-005 item 5: the serve ball, filled for the player who serves, empty for the other. */}
                        {serving === i ? (
                          <span className="ref-panel-ball ball-serving" data-testid="serving" role="img" aria-label={t("score.serving")} />
                        ) : (
                          serving !== null && <span className="ref-panel-ball" aria-hidden="true" />
                        )}
                      </button>
                      <div className="ref-control-row" role="group" aria-label={t("control.row_label", { name })}>
                        <button
                          type="button"
                          className={`ref-control-button ref-control-timeout${used ? " control-used" : ""}`}
                          aria-pressed={used}
                          disabled={controlsOff || tmo.running}
                          aria-label={t(used ? "control.timeout_used_label" : "control.timeout_label", { name })}
                          onClick={() => ask(used ? "timeout-remove" : "timeout")}
                        >
                          <Timer />
                          <span>{t("control.timeout_short")}</span>
                        </button>
                        <button
                          type="button"
                          className={`ref-control-button ref-card-yellow${given.yellow ? " card-given" : ""}`}
                          aria-pressed={given.yellow}
                          disabled={controlsOff}
                          aria-label={t(given.yellow ? "control.yellow_given_label" : "control.yellow_label")}
                          onClick={() => ask(given.yellow ? "yellow-remove" : "yellow")}
                        >
                          <span className="ref-card-shape" aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          className={`ref-control-button ref-card-red${given.red ? " card-given" : ""}`}
                          aria-pressed={given.red}
                          disabled={controlsOff || given.red}
                          aria-label={t("control.red_label")}
                          onClick={() => ask("red")}
                        >
                          <span className="ref-card-shape" aria-hidden="true" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* #1448: the set and match question's line; a plain wrapper on a phone held upright, an overlay sideways. */}
              {(shown.matchWon || setToConfirm || ((s.canOpenPrompt || s.canOpenFinish) && !frozen)) && (
                <div className="ref-score-ask">
                  {shown.matchWon && <p className="ref-score-stop" role="status">{t("score.match_won")}</p>}
                  {!shown.matchWon && setToConfirm && <p className="ref-score-stop" role="status">{t("score.set_finished")}</p>}
                  {s.canOpenPrompt && !frozen && (
                    <button type="button" className="ref-primary-button" onClick={s.openPrompt}>
                      {t("score.confirm_open")} <Check />
                    </button>
                  )}
                  {s.canOpenFinish && !frozen && (
                    <button type="button" className="ref-primary-button" onClick={s.openFinish}>
                      {t("score.finish_open")} <Check />
                    </button>
                  )}
                </div>
              )}
              {s.held && !state.stop && <p className="ref-score-pending" role="status">{t("score.refreshing")}</p>}

              {pendingCount > 0 && s.unsynced && <span className="ref-offline-badge ref-score-status" role="status"><WifiOff />{t("score.not_synced")}</span>}
              {pendingCount > 0 && <p className="ref-score-pending" role="status">{t("score.pending", { count: pendingCount })}</p>}
              {pendingCount > 0 && state.attempts > 0 && <p className="ref-score-pending" role="status">{t("score.lost")}</p>}
              {s.deskHint && !s.confirmWaiting && !s.finishWaiting && <p className="ref-score-stop" role="alert">{t(undoWaiting ? "score.undo_call_desk" : "score.call_desk")}</p>}

              {state.notice && <NoticeLine notice={state.notice} onDismiss={s.dismiss} />}

              <div className="ref-score-footer">
                <button
                  ref={undoRef}
                  type="button"
                  className="ref-undo-button ref-undo-large"
                  disabled={!s.canUndo || frozen}
                  aria-describedby={undoWaiting ? "ref-undo-note" : undefined}
                  onClick={s.undoLast}
                >
                  <RotateCcw />
                  {t("score.undo")}
                </button>
              </div>
              {undoWaiting && <p id="ref-undo-note" className="ref-score-pending" role="status">{t("score.undo_waiting")}</p>}
              {/* SCO-005 item 7: retirement and the issue flag side by side under Undo. */}
              <div className="ref-score-bottom-row">
                <button
                  type="button"
                  className="ref-flag-button"
                  disabled={!s.actionIdle || frozen}
                  onClick={() => { if (confirmed) setRetireAt({ seq: s.nextSeq, version: confirmed.version }); }}
                >
                  {t("retire.open")}
                </button>
                <button type="button" className="ref-flag-button" onClick={() => { setIssueNotice(null); setIssueOpen(true); }}>
                  {t("issue.open")}
                </button>
              </div>
              {issueNotice && <p className="ref-score-pending ref-score-status" role="status">{issueNotice}</p>}
              {frozen && !tmo.running && (
                <p className="ref-score-pending ref-score-status" role="status">
                  {subjectName ? t("timeout.unresolved_named", { name: subjectName }) : t("timeout.unresolved")}
                </p>
              )}
              {/* #1448: a failed timeout and its retry; a plain wrapper upright, an overlay sideways. */}
              {(tmo.error || tmo.canRetry) && !tmo.running && (
                <div className="ref-score-ask">
                  {tmo.error && <p className="ref-sheet-error" role="alert">{timeoutNotice(t, tmo.error, subjectName)}</p>}
                  {tmo.canRetry && (
                    <button type="button" className="ref-primary-button" disabled={tmo.busy !== null} onClick={tmo.retry}>
                      {t("timeout.retry")}
                    </button>
                  )}
                </div>
              )}

              {/* Only the confirmed score is announced, and only when no tap waits: a burst of taps is one announcement. */}
              <p className="ref-sr-only" aria-live="polite">
                {pendingCount === 0 ? t("score.announce", { a: confirmed.points[0], b: confirmed.points[1] }) : ""}
              </p>
            </div>
          </div>
        )}

        {!panelsShown && state.notice && <NoticeLine notice={state.notice} onDismiss={s.dismiss} />}

        {/* Never under the leave question: while the referee is asked to stay or leave, only that question is open. */}
        {s.promptOpen && s.blocker.status !== "blocked" && confirmed && match && (
          <FinishSetDialog
            set={confirmed.currentSet}
            players={[match.playerA, match.playerB]}
            points={[confirmed.points[0], confirmed.points[1]]}
            waiting={s.confirmWaiting}
            deskHint={s.deskHint}
            onConfirm={s.confirmSet}
            onCancel={s.cancelPrompt}
            fallbackFocus={() => undoRef.current}
          />
        )}

        {/* One question at a time: the finish question waits for the set question and the leave question (SCO-007). */}
        {s.finishOpen && s.blocker.status !== "blocked" && !s.promptOpen && confirmed && match && (
          <FinishMatchDialog
            players={[match.playerA, match.playerB]}
            sets={[confirmed.sets[0], confirmed.sets[1]]}
            games={confirmed.games ?? null}
            waiting={s.finishWaiting}
            deskHint={s.deskHint}
            onConfirm={s.confirmFinish}
            onCancel={s.cancelFinish}
            fallbackFocus={() => undoRef.current}
          />
        )}

        {/* SCO-015 AC8: the change of ends; one question at a time with the set, finish and leave questions. */}
        {endsOpen && s.blocker.status !== "blocked" && !s.promptOpen && !s.finishOpen && (
          <ChangeEndsDialog
            canUndo={s.canUndo && !frozen}
            onDismiss={() => setEndsOpen(false)}
            onUndo={s.undoLast}
            fallbackFocus={() => undoRef.current}
          />
        )}

        {/* One question at a time: the retirement sheet waits for the set, finish and leave questions (SCO-010 item 2). */}
        {retireAt && match && s.blocker.status !== "blocked" && !s.promptOpen && !s.finishOpen && !issueOpen && (
          <RetireSheet match={match} seq={retireAt.seq} version={retireAt.version} onClose={() => setRetireAt(null)} />
        )}

        {/* SCO-004 AC2: the confirmation of a takeover; one question at a time with the other sheets. */}
        {takeoverOpen && canTakeOver && match && s.blocker.status !== "blocked" && !s.promptOpen && !s.finishOpen && !issueOpen && !retireAt && (
          <TakeoverSheet
            match={match}
            tableLabel={null}
            expired={state.stop === "expired-holder"}
            onTaken={() => setTakeoverOpen(false)}
            onFailed={(text) => {
              setTakeoverOpen(false);
              setTakeoverNotice(text);
            }}
            onClose={() => setTakeoverOpen(false)}
          />
        )}

        {/* One question at a time: the flag sheet waits for the set, finish and leave questions. */}
        {issueOpen && s.blocker.status !== "blocked" && !s.promptOpen && !s.finishOpen && match && (
          <IssueSheet
            match={match}
            tableLabel={null}
            onClose={() => setIssueOpen(false)}
            onDone={(text) => {
              setIssueOpen(false);
              setIssueNotice(text);
            }}
          />
        )}

        {/* SCO-009 items 1 and 5, SCO-016 items 2 to 4: one question at a time with the other sheets. */}
        {control && match && s.blocker.status !== "blocked" && !s.promptOpen && !s.finishOpen && !issueOpen && !retireAt && (
          <ControlSheet
            match={match}
            kind={control.kind}
            side={control.side}
            seq={control.seq}
            version={control.version}
            seqUsed={s.seqUsed}
            onTimeout={(action, side) => (action === "start" ? tmo.start(side) : tmo.remove(side))}
            onCards={setRepliedCards}
            onClose={() => setControl(null)}
          />
        )}

        {tmo.running && tmo.endsAt && confirmed && (
          <TimeoutCountdown
            endsAt={tmo.endsAt}
            playerName={nameOf(tmo.player)}
            busy={tmo.busy}
            error={tmo.error}
            canRetry={tmo.canRetry}
            onCancel={tmo.cancel}
            onRetry={tmo.retry}
            onExpired={tmo.expire}
          />
        )}

        {s.blocker.status === "blocked" && (
          <LeaveDialog
            tapWaiting={pendingCount > 0}
            undoWaiting={undoWaiting}
            confirmWaiting={s.confirmWaiting}
            finishWaiting={s.finishWaiting}
            deskHint={s.deskHint}
            onStay={() => s.blocker.reset?.()}
            onLeave={() => s.blocker.proceed?.()}
          />
        )}
      </section>
    </RefereeShell>
  );
}

/**
 * The leave question (SCO-005 item 4, SCO-006, SCO-008): Escape keeps the screen, Tab stays inside the dialog, and focus
 * goes back to what had it when the dialog opened. Its buttons are the only ones reached while it is open.
 */
function LeaveDialog({
  tapWaiting,
  undoWaiting,
  confirmWaiting,
  finishWaiting,
  deskHint,
  onStay,
  onLeave,
}: {
  tapWaiting: boolean;
  undoWaiting: boolean;
  confirmWaiting: boolean;
  finishWaiting: boolean;
  deskHint: boolean;
  onStay: () => void;
  onLeave: () => void;
}) {
  const { t } = useTranslation("referee");
  const sheet = useRef<HTMLElement>(null);
  useDialogFocus(sheet, onStay);

  return (
    <div className="ref-sheet-backdrop">
      <section ref={sheet} className="ref-action-sheet" role="dialog" aria-modal="true" aria-labelledby="ref-leave-title">
        <div className="ref-sheet-heading">
          <h2 id="ref-leave-title">{t("score.leave_title")}</h2>
        </div>
        <div className="ref-sheet-content">
          {tapWaiting && <p>{t("score.leave_text")}</p>}
          {undoWaiting && <p>{t("score.leave_undo")}</p>}
          {confirmWaiting && <p>{t("score.leave_confirm")}</p>}
          {confirmWaiting && deskHint && <p className="ref-score-stop" role="alert">{t("score.confirm_call_desk")}</p>}
          {finishWaiting && <p>{t("score.leave_finish")}</p>}
          {finishWaiting && deskHint && <p className="ref-score-stop" role="alert">{t("score.finish_call_desk")}</p>}
          <button type="button" data-dialog-start className="ref-primary-button" onClick={onStay}>{t("score.stay")}</button>
          <button type="button" className="ref-sheet-text-button" onClick={onLeave}>{t("score.leave")}</button>
        </div>
      </section>
    </div>
  );
}

function NoticeLine({ notice, onDismiss }: { notice: Notice; onDismiss: () => void }) {
  const { t } = useTranslation("referee");
  const dropped = notice.dropped > 0 ? t("score.dropped", { count: notice.dropped }) : null;
  // A confirmed undo or set is a status for the referee, not an alarm; the refusals are alerts.
  const role = notice.kind === "undone" || notice.kind === "set-confirmed" ? "status" : "alert";
  // The "unsure" line names the thing that may not have counted: a tap, an undo or a confirm.
  const unsure = notice.finish ? "score.finish_unsure" : notice.confirm ? "score.confirm_unsure" : notice.undo ? "score.undo_unsure" : "score.last_unsure";
  return (
    <div className="ref-score-notice" role={role}>
      <p>{t(NOTICE_KEY[notice.kind])}</p>
      {dropped && <p>{dropped}</p>}
      {notice.unsure && <p>{t(unsure)}</p>}
      <button type="button" onClick={onDismiss}>{t("score.notice_ok")}</button>
    </div>
  );
}
