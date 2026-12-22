import { playerNameText } from "@/lib/player-name";
import { useTournamentId } from "@/lib/tournament-path";
import { useRef, useState, type FormEvent } from "react";
import { useNavigate } from "@tanstack/react-router";
import { useQueryClient } from "@tanstack/react-query";
import { Check, TriangleAlert, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import { randomRequestId } from "@/lib/rpc";
import { refereeMatchesKey, type RefereeMatch } from "./matches-query";
import { getRememberedRefereeName, rememberRefereeName } from "./referee-name";
import { advancingSide, postMatchOutcome, type OutcomeAnswer } from "./match-outcome";
import { useDialogFocus } from "./use-dialog-focus";
import "./referee-outcome.css";
import { PlayerName } from "@/components/PlayerName";

type WalkoverReply = { walkover: { version: number; status: "walkover"; winner: "A" | "B"; sets: [number, number] } };

/**
 * SCO-010 item 1 (RUL-014 AC1, AC3): the referee records a walkover. The referee picks the player who did not come and
 * confirms; the other player advances. Port of the prototype's `sheet === "walkover"`. A failed send keeps the choice and
 * the name; a retry of the same choice keeps its request id, so a stored answer comes back and nothing is applied twice.
 * A refusal says what the server's state shows; a state that is no longer a walkover closes the sheet with a notice.
 */
export function WalkoverSheet({
  match,
  tableLabel,
  onDone,
  onClose,
}: {
  match: RefereeMatch;
  tableLabel: string | null;
  /** The walkover is recorded (status) or the match can no longer take one (alert): the sheet closes with this text for the list. */
  onDone: (notice: string, tone: "status" | "alert") => void;
  onClose: () => void;
}) {
  const { t } = useTranslation("referee");
  const navigate = useNavigate();
  const tournamentId = useTournamentId();
  const queryClient = useQueryClient();
  const sheet = useRef<HTMLElement>(null);
  const [absent, setAbsent] = useState<"A" | "B" | null>(null);
  const [name, setName] = useState(getRememberedRefereeName);
  const [nameError, setNameError] = useState("");
  const [sending, setSending] = useState(false);
  const [retry, setRetry] = useState(false);
  const [error, setError] = useState("");
  // The request id of the choice on its way: the same on every retry of that choice, a new one for another choice or name.
  const pending = useRef<{ key: string; requestId: string } | null>(null);
  const busy = useRef(false);

  useDialogFocus(sheet, onClose);

  const advancing = absent ? playerNameText(advancingSide(absent) === "A" ? match.playerA : match.playerB) : null;

  const send = async (event?: FormEvent) => {
    event?.preventDefault();
    if (busy.current || !absent) return;
    const cleanName = name.trim();
    if (cleanName.length < 1 || cleanName.length > 40) {
      setNameError(t("start.error_name"));
      return;
    }
    const winner = advancingSide(absent);
    const key = `${winner}|${cleanName}`;
    if (pending.current?.key !== key) pending.current = { key, requestId: randomRequestId() };
    const requestId = pending.current.requestId;
    busy.current = true;
    setSending(true);
    setError("");
    const answer: OutcomeAnswer<WalkoverReply> = await postMatchOutcome<WalkoverReply>(match.id, "walkover", requestId, {
      version: match.version,
      refereeName: cleanName,
      winner,
    });
    busy.current = false;
    setSending(false);
    if (answer.kind === "no-answer") {
      setRetry(true);
      setError(t("walkover.no_answer"));
      return;
    }
    if (answer.kind === "applied") {
      pending.current = null;
      rememberRefereeName(cleanName);
      void queryClient.invalidateQueries({ queryKey: refereeMatchesKey });
      onDone(t("walkover.done", { name: advancing ?? "" }), "status");
      return;
    }
    // A refusal is final for this request id: the next try is a new request.
    pending.current = null;
    setRetry(false);
    if (answer.code === "SESSION") {
      void navigate({ to: "/t/$tournamentId/referee/pin", params: { tournamentId }, replace: true });
      return;
    }
    void queryClient.invalidateQueries({ queryKey: refereeMatchesKey });
    if (answer.code === "STALE_VERSION") {
      setError(t("walkover.stale"));
      return;
    }
    if (answer.code === "INVALID_STATE" || answer.code === "NOT_FOUND") {
      onDone(t("walkover.not_possible"), "alert");
      return;
    }
    setError(t("walkover.other"));
  };

  return (
    <div className="ref-sheet-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget && !sending) onClose(); }}>
      <section ref={sheet} className="ref-action-sheet" role="dialog" aria-modal="true" aria-labelledby="ref-walkover-title">
        <div className="ref-sheet-heading">
          <div>
            {tableLabel && <span className="ref-kicker">{t("start.kicker", { label: tableLabel })}</span>}
            <h2 id="ref-walkover-title">{t("walkover.title")}</h2>
          </div>
          <button type="button" className="ref-sheet-close" aria-label={t("start.close")} disabled={sending} onClick={() => { if (!sending) onClose(); }}>
            <X />
          </button>
        </div>
        <form className="ref-sheet-content" onSubmit={(event) => void send(event)} noValidate>
          <div className="ref-outcome-alert"><TriangleAlert /><span>{t("walkover.alert")}</span></div>
          <div className="ref-finish-score">
            <span><PlayerName player={match.playerA} /></span>
            <strong>{t("list.versus")}</strong>
            <span><PlayerName player={match.playerB} /></span>
          </div>
          <fieldset className="ref-winner-select" aria-describedby="ref-absent-hint">
            <legend>{t("walkover.absent_legend")}</legend>
            <p id="ref-absent-hint" className="ref-pin-hint">{t("walkover.absent_hint")}</p>
            {(["A", "B"] as const).map((side) => (
              <button
                key={side}
                type="button"
                className={absent === side ? "winner-selected" : ""}
                aria-pressed={absent === side}
                disabled={sending}
                onClick={() => { setAbsent(side); setError(""); }}
              >
                <PlayerName player={side === "A" ? match.playerA : match.playerB} />
                {absent === side && <Check />}
              </button>
            ))}
          </fieldset>
          {advancing && <p className="ref-pin-hint" role="status">{t("walkover.advances", { name: advancing })}</p>}

          <label className="ref-label" htmlFor="ref-walkover-name">{t("start.name_label")}</label>
          <input
            id="ref-walkover-name"
            className="ref-name-input"
            autoComplete="name"
            maxLength={40}
            placeholder={t("start.name_placeholder")}
            value={name}
            disabled={sending}
            onChange={(event) => { setName(event.target.value); setNameError(""); }}
            aria-invalid={Boolean(nameError)}
          />
          {nameError && <p className="ref-form-error" role="alert">{nameError}</p>}
          {error && <p className="ref-sheet-error" role="alert">{error}</p>}

          {retry ? (
            <button type="submit" className="ref-primary-button ref-outcome-action" disabled={sending || !absent} aria-busy={sending}>
              {t("walkover.retry")} <Check />
            </button>
          ) : (
            <button type="submit" className="ref-primary-button ref-outcome-action" disabled={sending || !absent} aria-busy={sending}>
              {sending ? t("walkover.sending") : t("walkover.confirm")} <Check />
            </button>
          )}
          <button type="button" className="ref-sheet-text-button ref-outcome-action" disabled={sending} onClick={onClose}>
            {t("walkover.cancel")}
          </button>
        </form>
      </section>
    </div>
  );
}
