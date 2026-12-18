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

type Side = "A" | "B";

/** The cards given in a match, by side (SCO-016 item 1). */
export type MatchCards = { A: { yellow: boolean; red: boolean }; B: { yellow: boolean; red: boolean } };
export const NO_CARDS: MatchCards = { A: { yellow: false, red: false }, B: { yellow: false, red: false } };

/** What the referee is asked to confirm from a player's control row (SCO-009 items 1 and 5, SCO-016 items 2 to 4). */
export type ControlKind = "timeout" | "timeout-remove" | "yellow" | "yellow-remove" | "red";

type CardReply = { card: { seq: number; version: number; cards: MatchCards; status: "in_play" | "walkover"; winner?: Side } };

const TITLE_KEY = {
  timeout: "control.timeout_title",
  "timeout-remove": "control.timeout_remove_title",
  yellow: "control.yellow_title",
  "yellow-remove": "control.yellow_remove_title",
  red: "control.red_title",
} as const satisfies Record<ControlKind, string>;

const TEXT_KEY = {
  timeout: "control.timeout_text",
  "timeout-remove": "control.timeout_remove_text",
  yellow: "control.yellow_text",
  "yellow-remove": "control.yellow_remove_text",
  red: "control.red_text",
} as const satisfies Record<ControlKind, string>;

const CONFIRM_KEY = {
  timeout: "control.timeout_confirm",
  "timeout-remove": "control.timeout_remove_confirm",
  yellow: "control.yellow_confirm",
  "yellow-remove": "control.yellow_remove_confirm",
  red: "control.red_confirm",
} as const satisfies Record<ControlKind, string>;

/**
 * The confirmation of a control-row action, naming the player (SCO-009 items 1 and 5, SCO-016 items 2 to 4; composed
 * from the retirement sheet, ADR 0015). A timeout's start or take-back is handed back to the screen (`onTimeout`), whose
 * timeout hook sends it. A card is sent from here with the sequence number and version fixed when the sheet opened, so a
 * retry is the same request (one request id). A yellow card's answer goes back to the screen (`onCards`); a red card ends
 * the match (the opponent wins) and the phone returns to the list with a status line, as after a retirement.
 */
export function ControlSheet({
  match,
  kind,
  side,
  seq,
  version,
  seqUsed,
  onTimeout,
  onCards,
  onClose,
}: {
  match: RefereeMatch;
  kind: ControlKind;
  side: Side;
  seq: number;
  version: number;
  seqUsed: (seq: number) => void;
  onTimeout: (action: "start" | "remove", side: Side) => void;
  onCards: (cards: MatchCards) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation("referee");
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const sheet = useRef<HTMLElement>(null);
  const [sending, setSending] = useState(false);
  const [retry, setRetry] = useState(false);
  const [error, setError] = useState("");
  const requestId = useRef(randomRequestId());
  const busy = useRef(false);
  useDialogFocus(sheet, onClose);

  const name = side === "A" ? match.playerA.name : match.playerB.name;
  const winner = advancingSide(side);
  const winnerName = winner === "A" ? match.playerA.name : match.playerB.name;

  const leaveWith = (text: string, tone: "status" | "alert") => {
    rememberVisitNotice(text, tone);
    void queryClient.invalidateQueries({ queryKey: refereeMatchesKey });
    void navigate({ to: "/referee", ignoreBlocker: true });
  };

  const confirm = async () => {
    if (kind === "timeout" || kind === "timeout-remove") {
      onTimeout(kind === "timeout" ? "start" : "remove", side);
      onClose();
      return;
    }
    if (busy.current) return;
    busy.current = true;
    setSending(true);
    setError("");
    const path = kind === "yellow-remove" ? "card/remove" : "card";
    const body = kind === "yellow-remove" ? { version, seq, player: side } : { version, seq, player: side, color: kind === "red" ? "red" : "yellow" };
    const answer: OutcomeAnswer<CardReply> = await postMatchOutcome<CardReply>(match.id, path, requestId.current, body);
    busy.current = false;
    setSending(false);
    if (answer.kind === "no-answer") {
      setRetry(true);
      setError(t("control.no_answer"));
      return;
    }
    if (answer.kind === "applied") {
      seqUsed(answer.body.card.seq);
      if (answer.body.card.status === "walkover") {
        leaveWith(t("control.red_done", { name: winnerName }), "status");
        return;
      }
      onCards(answer.body.card.cards);
      void queryClient.invalidateQueries({ queryKey: refereeMatchesKey });
      onClose();
      return;
    }
    // A refusal is final for this request id: the next try is a new request.
    requestId.current = randomRequestId();
    setRetry(false);
    void queryClient.invalidateQueries({ queryKey: refereeMatchesKey });
    if (answer.code === "SESSION") {
      void navigate({ to: "/referee/pin", replace: true });
      return;
    }
    if (answer.code === "STALE_VERSION") setError(t("control.stale"));
    else if (answer.code === "MATCH_LOCKED") leaveWith(t("control.locked"), "alert");
    else if (answer.code === "INVALID_STATE") setError(t("control.not_possible"));
    else setError(t("control.other"));
  };

  return (
    <div className="ref-sheet-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget && !sending) onClose(); }}>
      <section ref={sheet} className="ref-action-sheet" role="dialog" aria-modal="true" aria-labelledby="ref-control-title">
        <div className="ref-sheet-heading">
          <div>
            <h2 id="ref-control-title">{t(TITLE_KEY[kind])}</h2>
          </div>
          <button type="button" className="ref-sheet-close" aria-label={t("start.close")} disabled={sending} onClick={() => { if (!sending) onClose(); }}>
            <X />
          </button>
        </div>
        <form className="ref-sheet-content" onSubmit={(event) => { event.preventDefault(); void confirm(); }} noValidate>
          <div className="ref-outcome-alert"><TriangleAlert /><span>{t(TEXT_KEY[kind], { name, winner: winnerName })}</span></div>
          {error && <p className="ref-sheet-error" role="alert">{error}</p>}
          <button type="submit" data-dialog-start className="ref-primary-button ref-outcome-action" disabled={sending} aria-busy={sending}>
            {sending ? t("control.sending") : retry ? t("control.retry") : t(CONFIRM_KEY[kind])} <Check />
          </button>
          <button type="button" className="ref-sheet-text-button ref-outcome-action" disabled={sending} onClick={onClose}>
            {t("control.cancel")}
          </button>
        </form>
      </section>
    </div>
  );
}
