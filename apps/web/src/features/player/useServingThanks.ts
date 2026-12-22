import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { playerServerNow } from './player-clock';

/** How old a serving may be for its thank-you: it opens up to this age and closes once the serving is older (SPN-010 items 3 and 8). */
export const THANKS_MS = 120_000;

const timeOf = (at: string | null | undefined): number => (at ? Date.parse(at) : Number.NEGATIVE_INFINITY);

/**
 * Whether the page shows the thank-you popup for a serving now (SPN-010 items 3, 6 and 8). `latestServingAt` is the
 * newest answer's (SPN-009). The first one only sets the mark. One later than every serving this page has seen opens the
 * popup, but only while it is at most 2 minutes old on the server's clock (`now`); an older one only moves the mark. The
 * popup closes on `end` (a tap, Escape), once the serving is more than 2 minutes old, or with an answer that no longer
 * has that serving as the latest (it was undone).
 */
export function useServingThanks(
  latestServingAt: string | null | undefined,
  now: () => number = playerServerNow,
): { thanking: boolean; end: () => void } {
  const latest = timeOf(latestServingAt);
  const seen = useRef(latest);
  const clock = useRef(now);
  useLayoutEffect(() => {
    clock.current = now;
  });
  // The serving's time while its thank-you is open.
  const [serving, setServing] = useState<number | null>(null);
  const end = useCallback(() => setServing(null), []);

  useEffect(() => {
    if (latest > seen.current) {
      seen.current = latest;
      setServing(clock.current() - latest <= THANKS_MS ? latest : null);
    } else {
      setServing((current) => (current !== null && current !== latest ? null : current));
    }
  }, [latest]);

  useEffect(() => {
    if (serving === null) return;
    const until = serving + THANKS_MS;
    const check = () => {
      if (clock.current() > until) end();
    };
    // One millisecond past the 2 minutes: a serving exactly 120 s old still shows.
    const timer = setTimeout(end, Math.max(0, until - clock.current() + 1));
    // A sleeping phone stops its timers: the time is read again when the page comes back to the front.
    const onVisible = () => {
      if (document.visibilityState === 'visible') check();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [serving, end]);

  return { thanking: serving !== null, end };
}
