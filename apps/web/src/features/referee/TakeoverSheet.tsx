import { useTournamentId } from "@/lib/tournament-path";
import { useRef, useState, type FormEvent } from "react";
import { useNavigate } from "@tanstack/react-router";
import { useQueryClient } from "@tanstack/react-query";
import { Check, TriangleAlert, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import { randomRequestId } from "@/lib/rpc";
import { refereeMatchesKey, type RefereeMatch } from "./matches-query";
import { getRememberedRefereeName, rememberRefereeName } from "./referee-name";
import { postMatchOutcome, type OutcomeAnswer } from "./match-outcome";
import { useDialogFocus } from "./use-dialog-focus";
import "./referee-outcome.css";
import { PlayerName } from "@/components/PlayerName";

/**
 * SCO-004 AC2: another referee takes over a match that another phone holds, after the confirmation on this sheet. The
 * referee types the name, and the confirm moves the lock to this phone (`POST /matches/:id/takeover`, `confirmed: true`).
 * A failed send keeps the typed name; a retry of the same takeover keeps its request id, so a stored answer comes back
 * and nothing is applied twice. A refusal says what the server shows; a match that can no longer be taken closes the
 * sheet through `onFailed`. The old phone is told at its next tap (AC4, the locked stop on the scoring screen).
 */
type TakeoverReply = { takeover: { version: number; match: unknown } };

export function TakeoverSheet({
  match,
  tableLabel,
  expired,
  onTaken,
  onFailed,
  onClose,
}: {
  match: RefereeMatch;
  tableLabel: string | null;
  /** The holder's lock ran out: the text says so (no difference in the request). */
  expired: boolean;
  /** The takeover is recorded: this phone holds the match now. */
  onTaken: () => void;
  /** The match can no longer be taken: the sheet closes and the text is shown by the parent. */
  onFailed: (text: string) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation("referee");
  const navigate = useNavigate();
  const tournamentId = useTournamentId();
  const queryClient = useQueryClient();
  const sheet = useRef<HTMLElement>(null);
  const [name, setName] = useState(getRememberedRefereeName);
  const [nameError, setNameError] = useState("");
  const [sending, setSending] = useState(false);
  const [retry, setRetry] = useState(false);
  const [error, setError] = useState("");
  // The request id of the takeover on its way: the same on every retry, a new one for a new name.
  const pending = useRef<{ key: string; requestId: string } | null>(null);
  const busy = useRef(false);

  useDialogFocus(sheet, onClose);

  const send = async (event?: FormEvent) => {
    event?.preventDefault();
    if (busy.current) return;
    const cleanName = name.trim();
    if (cleanName.length < 1 || cleanName.length > 40) {
      setNameError(t("start.error_name"));
      return;
    }
    if (pending.current?.key !== cleanName) pending.current = { key: cleanName, requestId: randomRequestId() };
    const requestId = pending.current.requestId;
    busy.current = true;
    setSending(true);
    setError("");
    const answer: OutcomeAnswer<TakeoverReply> = await postMatchOutcome<TakeoverReply>(match.id, "takeover", requestId, {
      version: match.version,
      refereeName: cleanName,
      confirmed: true,
    });
    busy.current = false;
    setSending(false);
    if (answer.kind === "no-answer") {
      setRetry(true);
      setError(t("takeover.no_answer"));
      return;
    }
    if (answer.kind === "applied") {
      pending.current = null;
      rememberRefereeName(cleanName);
      // The list is read again here: the refetch reseeds lastTapSeq from the server, so this phone's next tap carries the
      // right sequence number (the reducer takes the list's seq when it is not lower than its own).
      void queryClient.invalidateQueries({ queryKey: refereeMatchesKey });
      onTaken();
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
      setError(t("takeover.stale"));
      return;
    }
    if (answer.code === "INVALID_STATE" || answer.code === "NOT_FOUND") {
      onFailed(t("takeover.not_possible"));
      return;
    }
    setError(t("takeover.other"));
  };

  return (
    <div className="ref-sheet-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget && !sending) onClose(); }}>
      <section ref={sheet} className="ref-action-sheet" role="dialog" aria-modal="true" aria-labelledby="ref-takeover-title">
        <div className="ref-sheet-heading">
          <div>
            {tableLabel && <span className="ref-kicker">{t("start.kicker", { label: tableLabel })}</span>}
            <h2 id="ref-takeover-title">{t("takeover.title")}</h2>
          </div>
          <button type="button" className="ref-sheet-close" aria-label={t("start.close")} disabled={sending} onClick={() => { if (!sending) onClose(); }}>
            <X />
          </button>
        </div>
        <form className="ref-sheet-content" onSubmit={(event) => void send(event)} noValidate>
          <div className="ref-outcome-alert"><TriangleAlert /><span>{expired ? t("takeover.expired_text") : t("takeover.text")}</span></div>
          <div className="ref-finish-score">
            <span><PlayerName player={match.playerA} /></span>
            <strong>{t("list.versus")}</strong>
            <span><PlayerName player={match.playerB} /></span>
          </div>

          <label className="ref-label" htmlFor="ref-takeover-name">{t("takeover.name_label")}</label>
          <input
            id="ref-takeover-name"
            className="ref-name-input"
            autoComplete="name"
            maxLength={40}
            placeholder={t("takeover.name_placeholder")}
            value={name}
            disabled={sending}
            onChange={(event) => { setName(event.target.value); setNameError(""); }}
            aria-invalid={Boolean(nameError)}
          />
          {nameError && <p className="ref-form-error" role="alert">{nameError}</p>}
          {error && <p className="ref-sheet-error" role="alert">{error}</p>}

          <button type="submit" className="ref-primary-button ref-outcome-action" disabled={sending} aria-busy={sending}>
            {sending ? t("takeover.sending") : retry ? t("takeover.retry") : t("takeover.confirm")} <Check />
          </button>
          <button type="button" className="ref-sheet-text-button ref-outcome-action" disabled={sending} onClick={onClose}>
            {t("takeover.cancel")}
          </button>
        </form>
      </section>
    </div>
  );
}
