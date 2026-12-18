import { useEffect, useState } from "react";
import { Check, RotateCcw } from "lucide-react";
import { useTranslation } from "react-i18next";
import { formatElapsed, serverNow } from "./server-clock";
import { TIMEOUT_ERROR_KEY, TIMEOUT_TICK_MS, type TimeoutError } from "./use-timeout";

/**
 * SCO-009 AC1, AC2: the one-minute countdown of the timeout, full-screen on the referee's phone. The end time is the
 * server's (`endsAt`) and the clock is the server's offset (`serverNow`). When it runs out the screen calls `onExpired`
 * and the scoring screen is back. The cancel ends the timeout early; while it is sent the buttons say so.
 */

export function TimeoutCountdown({
  endsAt,
  busy,
  error,
  canRetry,
  onCancel,
  onRetry,
  onExpired,
}: {
  endsAt: string;
  busy: "start" | "cancel" | null;
  error: TimeoutError | null;
  canRetry: boolean;
  onCancel: () => void;
  onRetry: () => void;
  onExpired: () => void;
}) {
  const { t } = useTranslation("referee");
  const [now, setNow] = useState(() => serverNow());
  const remaining = Date.parse(endsAt) - now;

  useEffect(() => {
    const timer = setInterval(() => setNow(serverNow()), TIMEOUT_TICK_MS);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    if (remaining <= 0) onExpired();
  }, [remaining, onExpired]);

  return (
    <section className="ref-timeout-screen" role="dialog" aria-modal="true" aria-labelledby="ref-timeout-title">
      <div className="ref-timeout-inner">
        <span className="ref-kicker">{t("timeout.kicker")}</span>
        <h2 id="ref-timeout-title">{t("timeout.title")}</h2>
        <p className="ref-timeout-clock" data-testid="timeout-clock" aria-live="off">
          {formatElapsed(Math.max(0, remaining))}
        </p>
        <p>{t("timeout.text")}</p>
        {busy === "cancel" && <p className="ref-score-pending" role="status">{t("timeout.cancelling")}</p>}
        {error && <p className="ref-sheet-error" role="alert">{t(TIMEOUT_ERROR_KEY[error])}</p>}
        {canRetry ? (
          <button type="button" className="ref-primary-button" disabled={busy !== null} onClick={onRetry}>
            <RotateCcw /> {t("timeout.retry")}
          </button>
        ) : (
          <button type="button" className="ref-primary-button" disabled={busy !== null} aria-busy={busy === "cancel"} onClick={onCancel}>
            {busy === "cancel" ? t("timeout.cancelling") : t("timeout.cancel")} <Check />
          </button>
        )}
      </div>
    </section>
  );
}
