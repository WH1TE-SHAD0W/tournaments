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

/** DSH-007 item 18: how this TV looks, today's look or the projector mode. */
export type TvLook = 'standard' | 'projector';

/** Kept like the page times, but on its own, so neither setting can spoil the other. */
export const tvLookKey = (tournamentId: string) => `tv-look:${tournamentId}`;

/** The look chosen on this TV; today's look without a choice, or when it cannot be read. */
export function readTvLook(tournamentId: string): TvLook {
  try {
    return window.localStorage.getItem(tvLookKey(tournamentId)) === 'projector' ? 'projector' : 'standard';
  } catch {
    return 'standard';
  }
}

/** Keeps the look; a browser that cannot store it has it until the page is closed. */
export function writeTvLook(tournamentId: string, look: TvLook): void {
  try {
    window.localStorage.setItem(tvLookKey(tournamentId), look);
  } catch {
    // Storage is full or blocked: the look holds in memory.
  }
}
