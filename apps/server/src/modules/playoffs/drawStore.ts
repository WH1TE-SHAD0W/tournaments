import { drawTie, type TiedPlayer } from '@tournaments/rules';
import { z } from 'zod';
import { storedDrawSchema, type StoredDraw } from './schemas.js';

/**
 * How a stored draw is matched to a tie (RUL-010 Default, seed order): by its key, which is the finishing
 * position plus the exact set of level players with their groups. Players and groups are sorted, so the
 * key does not depend on any order. If a corrected result changes who is level (a player leaves or joins,
 * or moves to another group) the key changes and the old draw is not used; if the same players are level
 * again the same draw applies again, which is what "never drawn again for the same tie" asks for.
 */
export function tieKey(position: number, players: readonly TiedPlayer[]): string {
  const ids = players.map((p) => `${p.groupId}:${p.playerId}`).sort();
  return `${position}|${ids.join(',')}`;
}

/** What the column holds, entry by entry: the entries that can be read, and the ones that cannot. */
export type StoredDrawsRead =
  | { readonly ok: true; readonly draws: StoredDraw[]; readonly unreadable: unknown[] }
  | { readonly ok: false };

/**
 * Reads `divisions.tie_draw` entry by entry: one unreadable entry never voids the others, and it is kept
 * (`unreadable`) so that a write puts it back. `null` is an empty list. A column that is not the
 * `{ version: 1, draws: [...] }` envelope at all is `ok: false`: it is never overwritten.
 */
export function readStoredDraws(raw: unknown): StoredDrawsRead {
  if (raw === null || raw === undefined) return { ok: true, draws: [], unreadable: [] };
  const envelope = z.object({ version: z.literal(1), draws: z.array(z.unknown()) }).safeParse(raw);
  if (!envelope.success) return { ok: false };
  const draws: StoredDraw[] = [];
  const unreadable: unknown[] = [];
  for (const entry of envelope.data.draws) {
    const one = storedDrawSchema.safeParse(entry);
    if (one.success) draws.push(one.data);
    else unreadable.push(entry);
  }
  return { ok: true, draws, unreadable };
}

/**
 * The drawn order of the level players of one tie, or null when there is no usable draw for exactly this
 * tie. The stored result is checked by drawing again from the stored seed: a record that does not
 * reproduce (edited by hand, or made by another version of the rules) is not used.
 */
export function drawnOrder(draws: readonly StoredDraw[], position: number, players: readonly TiedPlayer[]): string[] | null {
  const key = tieKey(position, players);
  const found = draws.find((d) => d.kind === 'seed_order' && d.key === key);
  if (!found || found.seed === undefined) return null;
  const again = drawTie({ players, spots: players.length, position }, found.seed);
  if (!again.ok) return null;
  const expected = again.draw.chosen;
  if (expected.length !== found.chosen.length || expected.some((id, i) => id !== found.chosen[i])) return null;
  return [...found.chosen];
}

/** The stored decider of the last spot for exactly this tie, or undefined (BRK-003). */
export function deciderEntry(draws: readonly StoredDraw[], position: number, players: readonly TiedPlayer[]): StoredDraw | undefined {
  const key = tieKey(position, players);
  return draws.find((d) => d.kind === 'tie_decider' && d.key === key);
}

/**
 * The stored record for a tie inside one group, found by its players alone (RUL-010 item 5): their recorded order stays
 * valid when only the cut, or a player above them, moves.
 */
export function groupTieEntry(draws: readonly StoredDraw[], kind: StoredDraw['kind'], players: readonly TiedPlayer[]): StoredDraw | undefined {
  const key = tieKey(1, players);
  return draws.find((d) => d.kind === kind && tieKey(1, d.players) === key);
}

/** The column value to write: the entries that could not be read stay exactly as they were. */
export function serializeDraws(read: { unreadable: readonly unknown[] }, draws: readonly StoredDraw[]): { version: 1; draws: unknown[] } {
  return { version: 1, draws: [...read.unreadable, ...draws] };
}
