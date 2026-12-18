import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { TimerReset } from "lucide-react";
import { formatElapsed, serverNow } from "./server-clock";
import { noShowLeftMs, noShowMinutes } from "./match-outcome";
import "./referee-outcome.css";

/**
 * SCO-011 AC1, AC2 (port of the prototype's "ČASOVAČ NEDOSTAVENIA"). The timer is not started by the referee: it runs
 * to the server's `noShowAt` and is read on the server clock (server-clock.ts). When it has run out with the match not
 * started, the referee is prompted to record a walkover, and the button opens the walkover sheet (SCO-010 item 1).
 */
export function NoShowTimer({
  calledAt,
  noShowAt,
  onWalkover,
}: {
  calledAt: string | null;
  noShowAt: string;
  onWalkover: () => void;
}) {
  const { t } = useTranslation("referee");
  const [now, setNow] = useState(() => serverNow());

  useEffect(() => {
    const id = setInterval(() => setNow(serverNow()), 1000);
    return () => clearInterval(id);
  }, []);

  const left = noShowLeftMs(noShowAt, now);
  const due = left === 0;
  return (
    <div className={`ref-no-show ${due ? "ref-no-show-due" : ""}`} data-testid="no-show">
      <div className="ref-no-show-head">
        <span><TimerReset />{t("no_show.title")}</span>
        <strong data-testid="no-show-clock">{formatElapsed(left)}</strong>
      </div>
      <p role={due ? "alert" : "status"}>
        {due ? t("no_show.elapsed", { minutes: noShowMinutes(calledAt, noShowAt) }) : t("no_show.waiting")}
      </p>
      {due && (
        <button type="button" className="ref-primary-button ref-outcome-action" onClick={onWalkover}>
          {t("no_show.record")}
        </button>
      )}
    </div>
  );
}
