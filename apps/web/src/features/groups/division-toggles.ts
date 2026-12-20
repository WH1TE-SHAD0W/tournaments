import type { AdminDivision } from '../divisions/divisions-model';

/** A division whose groups exist: every stage after `pool` (DIV-004 item 3: the start draws the groups). */
export function hasGroups(division: Pick<AdminDivision, 'stage'>): boolean {
  return division.stage !== 'pool';
}

/**
 * The divisions the groups page shows (DIV-013 items 1 and 2), in the order of `divisions` (the divisions screen's).
 * Only divisions whose groups exist can be on. With no such choice (a first visit, or ids that no longer fit), the
 * first division whose groups exist is on (DIV-013 Default).
 */
export function divisionsShown<D extends Pick<AdminDivision, 'id' | 'stage'>>(divisions: readonly D[], chosen: readonly string[]): D[] {
  const on = divisions.filter((d) => hasGroups(d) && chosen.includes(d.id));
  if (on.length > 0) return on;
  const first = divisions.find(hasGroups);
  return first ? [first] : [];
}

/**
 * The choice after pressing one toggle (multi-select): an off division turns on, an on division turns off, except the
 * last one on, which stays (null: nothing changes), so the page never shows nothing while a division has groups. The
 * ids come back in the divisions' order, so the URL and the stack keep one order.
 */
export function toggleDivision(divisions: ReadonlyArray<Pick<AdminDivision, 'id' | 'stage'>>, shownIds: readonly string[], id: string): string[] | null {
  const division = divisions.find((d) => d.id === id);
  if (!division || !hasGroups(division)) return null;
  const on = shownIds.includes(id);
  if (on && shownIds.length === 1) return null;
  const next = new Set(on ? shownIds.filter((x) => x !== id) : [...shownIds, id]);
  return divisions.filter((d) => next.has(d.id)).map((d) => d.id);
}

/** `?divisions=<id>,<id>` of the groups page (DIV-013 Default); `?division=<id>` (#1118) still opens one. */
export function groupsSearch(search: Record<string, unknown>): { divisions?: string } {
  const ID = /^[A-Za-z0-9_-]{1,64}$/;
  const raw = typeof search.divisions === 'string' ? search.divisions : typeof search.division === 'string' ? search.division : '';
  const ids = raw.split(',').filter((id) => ID.test(id)).slice(0, 32);
  return ids.length > 0 ? { divisions: ids.join(',') } : {};
}
