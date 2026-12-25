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

/**
 * The deciders (`deciderId`) that were not finished when a player left their tie (RUL-010 item 2), noted each time a player
 * withdraws or gets a club mark. Undefined in a column written before #1622, or when nobody has left since: then no
 * decider made for other players is used, as before #1622.
 */
export type LeftUnfinished = readonly string[] | undefined;

/** What the column holds, entry by entry: the entries that can be read, and the ones that cannot. */
export type StoredDrawsRead =
  | { readonly ok: true; readonly draws: StoredDraw[]; readonly unreadable: unknown[]; readonly leftUnfinished: LeftUnfinished }
  | { readonly ok: false };

/**
 * Reads `divisions.tie_draw` entry by entry: one unreadable entry never voids the others, and it is kept
 * (`unreadable`) so that a write puts it back. `null` is an empty list. A column that is not the
 * `{ version: 1, draws: [...] }` envelope at all is `ok: false`: it is never overwritten.
 */
export function readStoredDraws(raw: unknown): StoredDrawsRead {
  if (raw === null || raw === undefined) return { ok: true, draws: [], unreadable: [], leftUnfinished: undefined };
  const envelope = z
    .object({ version: z.literal(1), draws: z.array(z.unknown()), leftUnfinished: z.array(z.string()).optional().catch(undefined) })
    .safeParse(raw);
  if (!envelope.success) return { ok: false };
  const draws: StoredDraw[] = [];
  const unreadable: unknown[] = [];
  for (const entry of envelope.data.draws) {
    const one = storedDrawSchema.safeParse(entry);
    if (one.success) draws.push(one.data);
    else unreadable.push(entry);
  }
  return { ok: true, draws, unreadable, leftUnfinished: envelope.data.leftUnfinished };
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

/** How `leftUnfinished` names a decider: its first match, or for a draw the key of its tie. */
export const deciderId = (d: Pick<StoredDraw, 'matchIds' | 'key'>): string => d.matchIds?.[0] ?? d.key;

/**
 * The recorded decider that still decides the tie of `players` although it was made for more of them (RUL-010 item 2: the
 * result of a finished decider stands), the newest first; undefined when there is none, or when one was chosen for exactly
 * these players (that one comes first). Every player of it who is not in the tie must have left it (`gone`): withdrawn,
 * a club player, or moved up in the group; anything else means another result changed who is level. `position` is the tie's
 * finishing position, or null for a tie inside one group, which is found by its players alone.
 */
export function standingEntry(
  read: { draws: readonly StoredDraw[]; leftUnfinished: LeftUnfinished },
  position: number | null,
  players: readonly TiedPlayer[],
  gone: (player: TiedPlayer, position: number) => boolean,
): StoredDraw | undefined {
  const inTie = new Set(players.map((p) => `${p.groupId}:${p.playerId}`));
  const covers = (d: StoredDraw) => {
    const others = d.players.filter((p) => !inTie.has(`${p.groupId}:${p.playerId}`));
    return d.players.length - others.length === players.length && { others };
  };
  const candidates = read.draws.filter((d) => d.kind === 'tie_decider' && (position === null || d.position === position));
  let found: StoredDraw | undefined;
  for (const d of candidates) {
    const cover = covers(d);
    if (!cover) continue;
    if (cover.others.length === 0) return undefined;
    if (!read.leftUnfinished || read.leftUnfinished.includes(deciderId(d))) continue;
    if (cover.others.every((p) => gone(p, d.position))) found = d;
  }
  return found;
}

/** The column value to write: the entries that could not be read stay exactly as they were. */
export function serializeDraws(
  read: { unreadable: readonly unknown[]; leftUnfinished: LeftUnfinished },
  draws: readonly StoredDraw[],
): { version: 1; draws: unknown[]; leftUnfinished?: string[] } {
  const known = new Set(draws.map(deciderId));
  const leftUnfinished = read.leftUnfinished?.filter((id) => known.has(id));
  return { version: 1, draws: [...read.unreadable, ...draws], ...(leftUnfinished ? { leftUnfinished } : {}) };
}
