import { useCallback, useEffect, useRef, useState } from 'react';

/** How long the thank-you stays before the QR card comes back (SPN-010 item 3). */
export const THANKS_MS = 120_000;

const timeOf = (at: string | null | undefined): number => (at ? Date.parse(at) : Number.NEGATIVE_INFINITY);

/**
 * Whether the page thanks the player for a serving now (SPN-010 items 3 and 6). `latestServingAt` is the newest answer's
 * (SPN-009). The first one only sets the mark; one later than every serving this page has seen starts the two minutes,
 * and an answer that no longer has that serving as the latest (it was undone) ends them.
 */
export function useServingThanks(latestServingAt: string | null | undefined): { thanking: boolean; end: () => void } {
  const latest = timeOf(latestServingAt);
  const seen = useRef(latest);
  const [thanks, setThanks] = useState<{ serving: number; until: number } | null>(null);
  const end = useCallback(() => setThanks(null), []);

  useEffect(() => {
    if (latest > seen.current) {
      seen.current = latest;
      setThanks({ serving: latest, until: Date.now() + THANKS_MS });
    } else {
      setThanks((current) => (current && current.serving !== latest ? null : current));
    }
  }, [latest]);

  useEffect(() => {
    if (!thanks) return;
    const timer = setTimeout(end, thanks.until - Date.now());
    // A sleeping phone stops its timers: the time is read again when the page comes back to the front.
    const onVisible = () => {
      if (document.visibilityState === 'visible' && Date.now() >= thanks.until) end();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [thanks, end]);

  return { thanking: thanks !== null, end };
}
