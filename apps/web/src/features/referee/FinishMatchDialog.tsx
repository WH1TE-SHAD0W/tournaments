import { useEffect, useRef, useState } from "react";
import { Check } from "lucide-react";
import { useTranslation } from "react-i18next";
import { CONFIRM_GRACE_MS } from "./FinishSetDialog";
import { useDialogFocus } from "./use-dialog-focus";
import type { FinishedSet } from "./tap-queue";
import { PlayerName } from "@/components/PlayerName";
import type { NamedPlayer } from "@/lib/player-name";

/**
 * The question that finishes the match (SCO-007 AC1, AC2, AC3): "Potvrdiť výsledok zápasu" with the result in sets (both
 * names and the sets won) and the points of every finished set. The safe start is "Pokračovať v zápase" (cancel); the
 * confirm is off for the first moment after the question opens. While the finish is out the dialog says it waits and
 * both buttons are off. Port of the prototype's `sheet === "finish"` in `referee-console.tsx`; the winner picker of the
 * prototype is not here, because the server takes the winner from the confirmed sets (SCO-007 AC2).
 */
export function FinishMatchDialog({
  players,
  sets,
  games,
  waiting,
  deskHint,
  onConfirm,
  onCancel,
  fallbackFocus,
}: {
  players: [NamedPlayer, NamedPlayer];
  /** Sets won by each side, the confirmed ones (the result in sets). */
  sets: [number, number];
  /** Every finished set with its points, in order, the deciding one included; null when the list did not carry them. */
  games: FinishedSet[] | null;
  waiting: boolean;
  /** No answer for 30 s while the finish waits: the dialog says to call the desk, inside the dialog so it is seen. */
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

  // Escape is cancel; while the finish is out the cancel is off, so the question stays until the answer.
  useDialogFocus(sheet, onCancel, fallbackFocus);

  return (
    <div className="ref-sheet-backdrop">
      <section
        ref={sheet}
        className="ref-action-sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby="ref-finish-match-title"
        aria-describedby="ref-finish-match-text ref-finish-match-score"
      >
        <div className="ref-sheet-heading">
          <h2 id="ref-finish-match-title">{t("score.finish_title")}</h2>
        </div>
        <div className="ref-sheet-content">
          <p id="ref-finish-match-text">{t("score.finish_text")}</p>
          <div className="ref-finish-score ref-finish-match-score" id="ref-finish-match-score">
            <span><PlayerName player={players[0]} /></span>
            <strong className="ref-finish-score-points">{t("score.finish_sets", { a: sets[0], b: sets[1] })}</strong>
            <span><PlayerName player={players[1]} /></span>
          </div>
          {games !== null && games.length > 0 && (
            <ol className="ref-finish-match-sets">
              {games.map((g) => (
                <li key={g.index}>{t("score.finish_set_points", { set: g.index, a: g.pointsA, b: g.pointsB })}</li>
              ))}
            </ol>
          )}
          {waiting && <p className="ref-score-pending" role="status">{t("score.finish_waiting")}</p>}
          {waiting && deskHint && <p className="ref-score-stop" role="alert">{t("score.finish_call_desk")}</p>}
          <button type="button" className="ref-primary-button ref-finish-match-action" disabled={waiting || !armed} onClick={onConfirm}>
            {t("score.finish_confirm")} <Check />
          </button>
          <button type="button" data-dialog-start className="ref-sheet-text-button ref-finish-match-action" disabled={waiting} onClick={onCancel}>
            {t("score.finish_cancel")}
          </button>
        </div>
      </section>
    </div>
  );
}
