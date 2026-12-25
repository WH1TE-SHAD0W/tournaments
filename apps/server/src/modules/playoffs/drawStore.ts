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

const departureSchema = z.object({ decider: z.string(), playerId: z.string(), because: z.string() });
/**
 * A player who left the tie of a finished decider (RUL-010 item 2, #1622), noted when it happens: they withdrew or got a
 * club mark (`because` is the player), or moved up in the group because `because` did. `decider` is a `deciderId`. A
 * decider is used for a smaller tie only when every missing player is noted, so without notes (a column written before
 * #1622, a decider that was waiting or set aside by a corrected result) it decides only its own tie, as before.
 */
export type Departure = z.infer<typeof departureSchema>;

/** What the column holds, entry by entry: the entries that can be read, and the ones that cannot. */
export type StoredDrawsRead =
  | { readonly ok: true; readonly draws: StoredDraw[]; readonly unreadable: unknown[]; readonly departures: readonly Departure[] }
  | { readonly ok: false };

/**
 * Reads `divisions.tie_draw` entry by entry: one unreadable entry never voids the others, and it is kept
 * (`unreadable`) so that a write puts it back. `null` is an empty list. A column that is not the
 * `{ version: 1, draws: [...] }` envelope at all is `ok: false`: it is never overwritten.
 */
export function readStoredDraws(raw: unknown): StoredDrawsRead {
  if (raw === null || raw === undefined) return { ok: true, draws: [], unreadable: [], departures: [] };
  const envelope = z
    .object({ version: z.literal(1), draws: z.array(z.unknown()), departures: z.array(departureSchema).catch([]).default([]) })
    .safeParse(raw);
  if (!envelope.success) return { ok: false };
  const draws: StoredDraw[] = [];
  const unreadable: unknown[] = [];
  for (const entry of envelope.data.draws) {
    const one = storedDrawSchema.safeParse(entry);
    if (one.success) draws.push(one.data);
    else unreadable.push(entry);
  }
  return { ok: true, draws, unreadable, departures: envelope.data.departures };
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

/** How a departure names a decider: its first match, or for a draw the key of its tie. */
export const deciderId = (d: Pick<StoredDraw, 'matchIds' | 'key'>): string => d.matchIds?.[0] ?? d.key;

/**
 * The finished decider that still decides the tie of `players` although it was made for more of them (RUL-010 item 2), the
 * newest first, or undefined. Every player of it who is not in the tie must be noted as departed. `position` is the tie's
 * finishing position, or null for a tie inside one group, which is found by its players alone.
 */
export function standingEntry(
  read: { draws: readonly StoredDraw[]; departures: readonly Departure[] },
  position: number | null,
  players: readonly TiedPlayer[],
): StoredDraw | undefined {
  const inTie = new Set(players.map((p) => `${p.groupId}:${p.playerId}`));
  return [...read.draws].reverse().find((d) => {
    if (d.kind !== 'tie_decider' || (position !== null && d.position !== position)) return false;
    const missing = d.players.filter((p) => !inTie.has(`${p.groupId}:${p.playerId}`));
    if (missing.length === 0 || d.players.length - missing.length !== players.length) return false;
    const id = deciderId(d);
    return missing.every((p) => read.departures.some((x) => x.decider === id && x.playerId === p.playerId));
  });
}

/** The column value to write: the entries that could not be read stay exactly as they were. */
export function serializeDraws(
  read: { unreadable: readonly unknown[]; departures: readonly Departure[] },
  draws: readonly StoredDraw[],
): { version: 1; draws: unknown[]; departures?: Departure[] } {
  const known = new Set(draws.map(deciderId));
  const departures = read.departures.filter((x) => known.has(x.decider));
  return { version: 1, draws: [...read.unreadable, ...draws], ...(departures.length > 0 ? { departures } : {}) };
}
