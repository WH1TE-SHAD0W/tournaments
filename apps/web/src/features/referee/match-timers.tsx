import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { TimerReset } from "lucide-react";
import { formatElapsed, serverNow } from "./server-clock";

/**
 * The running set and match times (SCO-014 AC2; port of the "ČAS AKTUÁLNEHO SETU" block of `referee-console.tsx`).
 * Both are computed from the server's stamps (the set's start and the match's first set start) and the server clock
 * (server-clock.ts), never from the phone clock alone. The match runs from its first set's start to now.
 */
export function MatchTimers({ setStartedAt, matchStartedAt }: { setStartedAt: string | null; matchStartedAt: string | null }) {
  const { t } = useTranslation("referee");
  const [now, setNow] = useState(() => serverNow());

  useEffect(() => {
    const id = setInterval(() => setNow(serverNow()), 1000);
    return () => clearInterval(id);
  }, []);

  const setStart = setStartedAt ? Date.parse(setStartedAt) : NaN;
  const matchStart = matchStartedAt ? Date.parse(matchStartedAt) : NaN;
  const setElapsed = Number.isNaN(setStart) ? "—" : formatElapsed(now - setStart);
  const matchElapsed = Number.isNaN(matchStart) ? "—" : formatElapsed(now - matchStart);

  return (
    <div className="ref-game-timer ref-match-timers">
      <div>
        <TimerReset />
        <span>{t("score.timer_set")}</span>
        <strong data-testid="set-timer">{setElapsed}</strong>
      </div>
      <div>
        <span>{t("score.timer_match")}</span>
        <strong data-testid="match-timer">{matchElapsed}</strong>
      </div>
    </div>
  );
}
