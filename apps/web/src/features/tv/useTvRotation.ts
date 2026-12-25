import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { TV_START, tvAdvance, tvOpen, tvSettle, tvSkip, tvWithHiddenToggled, tvWithTime, type TvPlan, type TvPosition, type TvPrefs, type TvRotationOptions, type TvSlide } from './rotation';
import { readTvPrefs, writeTvPrefs } from './tv-prefs';

/** How often the screen looks at the clock to move the rotation on. */
export const TV_TICK_MS = 1_000;

/** The rotation of one TV: where it stands, on what plan, and what a person at the TV can do with it. */
export interface TvRotation {
  position: TvPosition;
  plan: TvPlan;
  /** The clock's latest reading. */
  at: number;
  open: (step: TvSlide) => void;
  skip: (direction: 1 | -1) => void;
  togglePause: () => void;
  /** Changes the time of the page on screen (DSH-007 item 11). */
  changeTime: (deltaMs: number) => void;
  /** Hides the page on screen or puts it back (item 12). */
  toggleHidden: () => void;
}

/** Runs the rotation (rotation.ts) on the injected clock, read once a second and at every action. */
export function useTvRotation(options: TvRotationOptions, tournamentId: string, now: () => number): TvRotation {
  const [prefs, setPrefs] = useState<TvPrefs>(() => readTvPrefs(tournamentId));
  const [state, setState] = useState(() => ({ position: TV_START, at: now() }));
  const plan: TvPlan = { ...options, prefs };
  const latest = useRef(plan);
  useLayoutEffect(() => {
    latest.current = plan;
  });

  /** Brings the position up to now, then changes it. */
  const update = useCallback(
    (change: (position: TvPosition) => TvPosition = (p) => p) => {
      const at = now();
      const current = latest.current;
      setState((s) => ({ at, position: change(tvAdvance(s.position, at - s.at, current)) }));
    },
    [now],
  );
  useEffect(() => {
    const id = setInterval(() => update(), TV_TICK_MS);
    return () => clearInterval(id);
  }, [update]);

  const position = tvSettle(state.position, plan);
  const save = (next: TvPrefs, change: (position: TvPosition) => TvPosition = (p) => p) => {
    const nextPlan = { ...plan, prefs: next };
    setPrefs(next);
    writeTvPrefs(tournamentId, next);
    // Zero more time on the new plan: a page past its new time, or hidden now, gives way at once.
    update((p) => tvAdvance(change(p), 0, nextPlan));
  };
  return {
    position,
    plan,
    at: state.at,
    open: (step) => update((p) => tvOpen(p, step, plan)),
    skip: (direction) => update((p) => tvSkip(p, direction, plan)),
    togglePause: () => update((p) => ({ ...p, paused: !p.paused })),
    changeTime: (deltaMs) => save(tvWithTime(position.view, deltaMs, plan)),
    toggleHidden: () => save(tvWithHiddenToggled(position.view, plan), (p) => ({ ...p, opened: false })),
  };
}
