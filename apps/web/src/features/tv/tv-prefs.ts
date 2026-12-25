import { TV_NO_PREFS, TV_TIME, TV_VIEWS, type TvPrefs, type TvView } from './rotation';

/** DSH-007 item 13: this TV's page times and hidden pages, in its browser only, one entry per tournament. */
export const tvPrefsKey = (tournamentId: string) => `tv-rotation:${tournamentId}`;

const isView = (value: unknown): value is TvView => (TV_VIEWS as readonly unknown[]).includes(value);

/** What is stored, cleaned: anything that cannot be read is ignored, a time outside the limits goes to the nearest one. */
export function readTvPrefs(tournamentId: string): TvPrefs {
  try {
    const stored = JSON.parse(window.localStorage.getItem(tvPrefsKey(tournamentId)) ?? 'null') as { times?: unknown; hidden?: unknown } | null;
    if (!stored || typeof stored !== 'object') return TV_NO_PREFS;
    const times: TvPrefs['times'] = {};
    for (const [view, ms] of Object.entries(stored.times && typeof stored.times === 'object' ? stored.times : {})) {
      if (!isView(view) || typeof ms !== 'number' || !Number.isFinite(ms)) continue;
      times[view] = Math.min(TV_TIME.maxMs, Math.max(TV_TIME.minMs, Math.round(ms / TV_TIME.stepMs) * TV_TIME.stepMs));
    }
    return { times, hidden: Array.isArray(stored.hidden) ? TV_VIEWS.filter((v) => (stored.hidden as unknown[]).includes(v)) : [] };
  } catch {
    return TV_NO_PREFS;
  }
}

/** Keeps the settings; a browser that cannot store them has them until the page is closed. */
export function writeTvPrefs(tournamentId: string, prefs: TvPrefs): void {
  try {
    window.localStorage.setItem(tvPrefsKey(tournamentId), JSON.stringify(prefs));
  } catch {
    // Storage is full or blocked: the settings hold in memory.
  }
}
