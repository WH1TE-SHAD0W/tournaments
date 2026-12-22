import { playerNameText } from "@/lib/player-name";
import { useTournamentId } from "@/lib/tournament-path";
import { useRef, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { useQueryClient } from "@tanstack/react-query";
import { Check, TriangleAlert, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import { randomRequestId } from "@/lib/rpc";
import { refereeMatchesKey, type RefereeMatch } from "./matches-query";
import { advancingSide, postMatchOutcome, type OutcomeAnswer } from "./match-outcome";
import { rememberVisitNotice } from "./visit-notice";
import { useDialogFocus } from "./use-dialog-focus";
import "./referee-outcome.css";
import { PlayerName } from "@/components/PlayerName";

type Side = "A" | "B";
type RetireReply = { retire: { seq: number; version: number; status: "retired"; winner: Side; sets: [number, number] } };

/**
 * SCO-010 item 2 (RUL-014 AC2): the referee records a retirement in the middle of a match. The referee picks the player
 * who retires and confirms; the other player wins and the match ends with the sets and points kept. Port of the
 * prototype's `sheet === "retirement"`, built on the walkover sheet's pattern. The sheet keeps the sequence number and the
 * version it was opened with, so a retry of the same choice is the same request (one request id per side). A failed
 * send keeps the choice; a stored answer comes back on the retry. On success the list shows a status line.
 */
export function RetireSheet({
  match,
  seq,
  version,
  onClose,
}: {
  match: RefereeMatch;
  /** The sequence number the retirement takes (the screen's next one), fixed when the sheet opened. */
  seq: number;
  /** The match version the screen confirmed, fixed when the sheet opened. */
  version: number;
  onClose: () => void;
}) {
  const { t } = useTranslation("referee");
  const navigate = useNavigate();
  const tournamentId = useTournamentId();
  const queryClient = useQueryClient();
  const sheet = useRef<HTMLElement>(null);
  const [retiring, setRetiring] = useState<Side | null>(null);
  const [sending, setSending] = useState(false);
  const [retry, setRetry] = useState(false);
  const [error, setError] = useState("");
  // The request id of the choice on its way: the same on every retry of that side.
  const pending = useRef<{ side: Side; requestId: string } | null>(null);
  const busy = useRef(false);

  useDialogFocus(sheet, onClose);

  const winner = retiring ? advancingSide(retiring) : null;
  const winnerName = winner ? playerNameText(winner === "A" ? match.playerA : match.playerB) : null;

  const leaveWith = (text: string, tone: "status" | "alert") => {
    rememberVisitNotice(text, tone);
    void queryClient.invalidateQueries({ queryKey: refereeMatchesKey });
    void navigate({ to: "/t/$tournamentId/referee", params: { tournamentId }, ignoreBlocker: true });
  };

  const send = async () => {
    if (busy.current || !retiring || !winnerName) return;
    if (pending.current?.side !== retiring) pending.current = { side: retiring, requestId: randomRequestId() };
    const requestId = pending.current.requestId;
    busy.current = true;
    setSending(true);
    setError("");
    const answer: OutcomeAnswer<RetireReply> = await postMatchOutcome<RetireReply>(match.id, "retire", requestId, {
      version,
      seq,
      retiringSide: retiring,
    });
    busy.current = false;
    setSending(false);
    if (answer.kind === "no-answer") {
      setRetry(true);
      setError(t("retire.no_answer"));
      return;
    }
    if (answer.kind === "applied") {
      pending.current = null;
      leaveWith(t("retire.done", { name: winnerName }), "status");
      return;
    }
    // A refusal is final for this request id: the next try is a new request.
    pending.current = null;
    setRetry(false);
    if (answer.code === "SESSION") {
      void navigate({ to: "/t/$tournamentId/referee/pin", params: { tournamentId }, replace: true });
      return;
    }
    if (answer.code === "STALE_VERSION") {
      void queryClient.invalidateQueries({ queryKey: refereeMatchesKey });
      setError(t("retire.stale"));
      return;
    }
    if (answer.code === "INVALID_STATE" || answer.code === "NOT_FOUND") {
      leaveWith(t("retire.not_possible"), "alert");
      return;
    }
    if (answer.code === "MATCH_LOCKED") {
      leaveWith(t("retire.locked"), "alert");
      return;
    }
    setError(t("retire.other"));
  };

  return (
    <div className="ref-sheet-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget && !sending) onClose(); }}>
      <section ref={sheet} className="ref-action-sheet" role="dialog" aria-modal="true" aria-labelledby="ref-retire-title">
        <div className="ref-sheet-heading">
          <div>
            <h2 id="ref-retire-title">{t("retire.title")}</h2>
          </div>
          <button type="button" className="ref-sheet-close" aria-label={t("start.close")} disabled={sending} onClick={() => { if (!sending) onClose(); }}>
            <X />
          </button>
        </div>
        <form className="ref-sheet-content" onSubmit={(event) => { event.preventDefault(); void send(); }} noValidate>
          <div className="ref-outcome-alert"><TriangleAlert /><span>{t("retire.alert")}</span></div>
          <div className="ref-finish-score">
            <span><PlayerName player={match.playerA} /></span>
            <strong>{t("list.versus")}</strong>
            <span><PlayerName player={match.playerB} /></span>
          </div>
          <fieldset className="ref-winner-select" aria-describedby="ref-retire-hint">
            <legend>{t("retire.legend")}</legend>
            <p id="ref-retire-hint" className="ref-pin-hint">{t("retire.hint")}</p>
            {(["A", "B"] as const).map((side) => (
              <button
                key={side}
                type="button"
                className={retiring === side ? "winner-selected" : ""}
                aria-pressed={retiring === side}
                disabled={sending}
                onClick={() => { setRetiring(side); setError(""); }}
              >
                <PlayerName player={side === "A" ? match.playerA : match.playerB} />
                {retiring === side && <Check />}
              </button>
            ))}
          </fieldset>
          {winnerName && <p className="ref-pin-hint" role="status">{t("retire.advances", { name: winnerName })}</p>}
          {error && <p className="ref-sheet-error" role="alert">{error}</p>}

          <button type="submit" className="ref-primary-button ref-outcome-action" disabled={sending || !retiring} aria-busy={sending}>
            {sending ? t("retire.sending") : retry ? t("retire.retry") : t("retire.confirm")} <Check />
          </button>
          <button type="button" className="ref-sheet-text-button ref-outcome-action" disabled={sending} onClick={onClose}>
            {t("retire.cancel")}
          </button>
        </form>
      </section>
    </div>
  );
}
