import { useEffect, useRef, useState } from "react";
import { Check, RotateCcw } from "lucide-react";
import { useTranslation } from "react-i18next";
import { formatElapsed, serverNow } from "./server-clock";
import { TIMEOUT_TICK_MS, type TimeoutError } from "./use-timeout";
import { timeoutNotice } from "./timeout-notice";
import { useDialogFocus } from "./use-dialog-focus";
import { inertOutside } from "./inert-outside";

/**
 * SCO-009 AC1, AC2: the one-minute countdown of the timeout, full-screen on the referee's phone. The end time is the
 * server's (`endsAt`) and the clock is the server's offset (`serverNow`). When it runs out the screen calls `onExpired`
 * and the scoring screen is back. The cancel ends the timeout early; while it is sent the buttons say so. It is a modal:
 * focus goes to the cancel button, Tab stays inside it, and the screen behind it is inert. Escape does nothing here:
 * the timeout is ended by its cancel or by the clock, never by a key. SCO-009 item 1: the title, the text and the
 * cancel name the player whose timeout it is (`playerName`, null only when the server did not say).
 */
export function TimeoutCountdown({
  endsAt,
  playerName,
  busy,
  error,
  canRetry,
  onCancel,
  onRetry,
  onExpired,
}: {
  endsAt: string;
  playerName: string | null;
  busy: "start" | "cancel" | "remove" | null;
  error: TimeoutError | null;
  canRetry: boolean;
  onCancel: () => void;
  onRetry: () => void;
  onExpired: () => void;
}) {
  const { t } = useTranslation("referee");
  const sheet = useRef<HTMLElement>(null);
  const [now, setNow] = useState(() => serverNow());
  const remaining = Date.parse(endsAt) - now;

  // Declared before the focus hook: on close the focus goes back to the opener only after the screen behind is live again.
  useEffect(() => {
    const el = sheet.current;
    if (!el) return;
    return inertOutside(el);
  }, []);

  useDialogFocus(sheet, () => undefined);

  useEffect(() => {
    const timer = setInterval(() => setNow(serverNow()), TIMEOUT_TICK_MS);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    if (remaining <= 0) onExpired();
  }, [remaining, onExpired]);

  return (
    <section ref={sheet} className="ref-timeout-screen" role="dialog" aria-modal="true" aria-labelledby="ref-timeout-title">
      <div className="ref-timeout-inner">
        <span className="ref-kicker">{t("timeout.kicker")}</span>
        <h2 id="ref-timeout-title">{playerName ? t("timeout.title_named", { name: playerName }) : t("timeout.title")}</h2>
        <p className="ref-timeout-clock" data-testid="timeout-clock" aria-live="off">
          {formatElapsed(Math.max(0, remaining))}
        </p>
        <p>{playerName ? t("timeout.text_named", { name: playerName }) : t("timeout.text")}</p>
        {busy === "cancel" && <p className="ref-score-pending" role="status">{t("timeout.cancelling")}</p>}
        {error && <p className="ref-sheet-error" role="alert">{timeoutNotice(t, error, playerName)}</p>}
        {canRetry ? (
          <button type="button" data-dialog-start className="ref-primary-button" disabled={busy !== null} onClick={onRetry}>
            <RotateCcw /> {t("timeout.retry")}
          </button>
        ) : (
          <button type="button" data-dialog-start className="ref-primary-button" disabled={busy !== null} aria-busy={busy === "cancel"} onClick={onCancel}>
            {busy === "cancel" ? t("timeout.cancelling") : playerName ? t("timeout.cancel_named", { name: playerName }) : t("timeout.cancel")} <Check />
          </button>
        )}
      </div>
    </section>
  );
}
