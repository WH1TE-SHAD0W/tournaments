import { useEffect, useRef, useState } from "react";
import { Check, RotateCcw } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useDialogFocus } from "./use-dialog-focus";
import { CONFIRM_GRACE_MS } from "./FinishSetDialog";

/**
 * The change of ends in the deciding set (SCO-015 AC8): "Výmena strán" when a player first reaches 5 points, as the
 * panels swap. Composed from the set question's sheet (FinishSetDialog): the same backdrop, sheet, heading, primary
 * button and text button. It is modal, so a panel tap adds no point while it is open; **Rozumiem** (or Escape) dismisses
 * it, after the same short grace as the set question (the finger that made the 5th point may still be on the glass). The sheet
 * covers the screen's Undo, so it carries its own **Späť** (SCO-005 AC2): undoing below 5 closes it (ScoringScreen).
 */
export function ChangeEndsDialog({
  canUndo,
  onDismiss,
  onUndo,
  fallbackFocus,
}: {
  canUndo: boolean;
  onDismiss: () => void;
  onUndo: () => void;
  fallbackFocus: () => HTMLElement | null;
}) {
  const { t } = useTranslation("referee");
  const sheet = useRef<HTMLElement>(null);
  const [armed, setArmed] = useState(false);

  useEffect(() => {
    const timer = setTimeout(() => setArmed(true), CONFIRM_GRACE_MS);
    return () => clearTimeout(timer);
  }, []);

  // Escape dismisses like the button, after the same grace. Focus starts on Rozumiem (never on Späť, which takes a
  // point back), so the button stays focusable during the grace and ignores a press until then.
  const dismiss = () => {
    if (armed) onDismiss();
  };
  useDialogFocus(sheet, dismiss, fallbackFocus);

  return (
    <div className="ref-sheet-backdrop">
      <section ref={sheet} className="ref-action-sheet" role="dialog" aria-modal="true" aria-labelledby="ref-change-ends-title" aria-describedby="ref-change-ends-text">
        <div className="ref-sheet-heading">
          <h2 id="ref-change-ends-title">{t("score.change_ends_title")}</h2>
        </div>
        <div className="ref-sheet-content">
          <p id="ref-change-ends-text">{t("score.change_ends_text")}</p>
          <button type="button" data-dialog-start className="ref-primary-button" aria-disabled={!armed} onClick={dismiss}>
            {t("score.change_ends_ok")} <Check />
          </button>
          <button type="button" className="ref-sheet-text-button" disabled={!canUndo} onClick={onUndo}>
            <RotateCcw /> {t("score.undo")}
          </button>
        </div>
      </section>
    </div>
  );
}
