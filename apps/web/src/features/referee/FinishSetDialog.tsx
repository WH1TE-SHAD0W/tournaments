import { useEffect, useRef, useState } from "react";
import { Check } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useDialogFocus } from "./use-dialog-focus";
import { PlayerName } from "@/components/PlayerName";
import type { NamedPlayer } from "@/lib/player-name";

/**
 * How long the Confirm button stays disabled after the question opens. The tap that finished the set may still be
 * under the referee's finger, and the button lies where a second tap would land; the first moment is ignored.
 */
export const CONFIRM_GRACE_MS = 600;

/**
 * The question that finishes a set (SCO-006 AC1, AC2, AC3): "Potvrdiť ukončenie setu" with the set number, both names
 * and the points (the confirmed score). The safe start is "Pokračovať v hre" (cancel), so a fast tapping finger does not
 * confirm by accident. While the confirm is out the dialog says it waits and both buttons are off. Port of the
 * prototype's `sheet === "set"` in `referee-console.tsx`; the copy follows the spec, not the prototype's sample score.
 */
export function FinishSetDialog({
  set,
  players,
  points,
  waiting,
  deskHint,
  onConfirm,
  onCancel,
  fallbackFocus,
}: {
  set: number;
  players: [NamedPlayer, NamedPlayer];
  points: [number, number];
  waiting: boolean;
  /** No answer for 30 s while the confirm waits: the dialog says to call the desk, inside the dialog so it is seen. */
  deskHint: boolean;
  onConfirm: () => void;
  onCancel: () => void;
  fallbackFocus: () => HTMLElement | null;
}) {
  const { t } = useTranslation("referee");
  const sheet = useRef<HTMLElement>(null);
  const [armed, setArmed] = useState(false);

  useEffect(() => {
    const timer = setTimeout(() => setArmed(true), CONFIRM_GRACE_MS);
    return () => clearTimeout(timer);
  }, []);

  // Escape is cancel; while the confirm is out the reducer ignores it, so the set stays open until the answer.
  useDialogFocus(sheet, onCancel, fallbackFocus);

  return (
    <div className="ref-sheet-backdrop">
      <section ref={sheet} className="ref-action-sheet" role="dialog" aria-modal="true" aria-labelledby="ref-finish-set-title" aria-describedby="ref-finish-set-text ref-finish-set-score">
        <div className="ref-sheet-heading">
          <h2 id="ref-finish-set-title">{t("score.confirm_title")}</h2>
        </div>
        <div className="ref-sheet-content">
          <p id="ref-finish-set-text">{t("score.confirm_text", { set })}</p>
          <div className="ref-finish-score" id="ref-finish-set-score">
            <span><PlayerName player={players[0]} /></span>
            <strong className="ref-finish-score-points">{t("score.confirm_score", { a: points[0], b: points[1] })}</strong>
            <span><PlayerName player={players[1]} /></span>
          </div>
          {waiting && <p className="ref-score-pending" role="status">{t("score.confirm_waiting")}</p>}
          {waiting && deskHint && <p className="ref-score-stop" role="alert">{t("score.confirm_call_desk")}</p>}
          <button type="button" className="ref-primary-button" disabled={waiting || !armed} onClick={onConfirm}>
            {t("score.confirm_set")} <Check />
          </button>
          <button type="button" data-dialog-start className="ref-sheet-text-button" disabled={waiting} onClick={onCancel}>
            {t("score.confirm_cancel")}
          </button>
        </div>
      </section>
    </div>
  );
}
