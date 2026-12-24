import { and, asc, eq, inArray, ne } from 'drizzle-orm';
import { knockOn, type MatchRow as BracketRow } from '@tournaments/rules';
import type { Db } from '../../lib/db.js';
import { AppError, ERROR_CODES } from '../../lib/errors.js';
import { players } from '../registration/schema.js';
import { matches } from '../scoring/schema.js';
import { computeQualifiers, groupRanking, type ComputeInput, type LastSpotDecider, type QualifiersView } from './compute.js';

/** A result the caller would store on a match: its status, its winner and its sets (in order). */
export interface ResultChange {
  matchId: string;
  status: string;
  winnerId: string | null;
  games: ReadonlyArray<{ index: number; pointsA: number; pointsB: number }>;
}

/** A player as the preview names them, for a signed-in screen: the real name and the nickname (REG-008 item 6), nothing else. */
export interface PlayerBrief {
  playerId: string;
  name: string;
  nickname: string | null;
}

/** A later bracket match the change touches: which slot changes, from whom to whom (`null`: empty until replayed). */
export interface BracketEffect {
  matchId: string;
  round: number;
  status: string;
  completed: boolean;
  changes: Array<{ slot: 'A' | 'B'; before: PlayerBrief | null; after: PlayerBrief | null }>;
}

/**
 * The knock-on effect of a result change (SCO-012 item 3, ADM-006 item 2, #415), read before anything is written.
 * - `standings`: the match's group when its order changes (before and after, best first).
 * - `qualifiers`: who would advance that does not now (`added`), who would no longer (`removed`), and whether the seed
 *   order changes (`seedsChanged`), or who is still in a tie the admin decides (`tieChanged`). Computed as before the bracket's confirmation, so it is shown after it too.
 * - `bracket`: the later bracket matches a new winner of a bracket match changes (BRK-005 item 3, `knockOn`):
 *   `notStarted` would be reset, `started` (in play or decided) would be played again.
 * - `advancesChange`: the change alters who advances, so it is applied only once confirmed.
 * - `needsReset`: applying it would need the decider or bracket matches built on the group stage made again (a group
 *   or decider change once a later match exists that moves the qualifiers, their seeds or the group order; a decider
 *   change that leaves another decider without its tie once a match of that one has started). The app
 *   cannot do that, so the change is refused. A new winner of a bracket match is not this: its later matches are reset
 *   on confirm (`bracket`, BRK-005 item 3, #429).
 * - `replaysStarted`: confirming a new bracket winner replays later matches that have started or are decided
 *   (`bracket.started`); only the admin can confirm that (BRK-005 item 3 Default).
 */
export interface KnockOnPreview {
  advancesChange: boolean;
  needsReset: boolean;
  replaysStarted: boolean;
  standings: Array<{ groupId: string; groupName: string; before: PlayerBrief[]; after: PlayerBrief[] }>;
  qualifiers: { added: PlayerBrief[]; removed: PlayerBrief[]; seedsChanged: boolean; tieChanged: boolean };
  bracket: { notStarted: BracketEffect[]; started: BracketEffect[] };
}

const NONE: KnockOnPreview = {
  advancesChange: false,
  needsReset: false,
  replaysStarted: false,
  standings: [],
  qualifiers: { added: [], removed: [], seedsChanged: false, tieChanged: false },
  bracket: { notStarted: [], started: [] },
};

/** The same input with the match's status, winner and sets replaced by the change. */
function withChange(input: ComputeInput, change: ResultChange): ComputeInput {
  const swap = <T extends { id: string; status: string; winnerId: string | null }>(rows: ReadonlyArray<T>) =>
    rows.map((r) => (r.id === change.matchId ? { ...r, status: change.status, winnerId: change.winnerId } : r));
  return {
    ...input,
    matches: swap(input.matches),
    deciderMatches: swap(input.deciderMatches),
    games: [...input.games.filter((g) => g.matchId !== change.matchId), ...change.games.map((g) => ({ matchId: change.matchId, ...g }))],
  };
}

/** Who advances and in which seed order: two answers with the same signature advance the same players the same way. */
const signature = (v: QualifiersView) => `${v.status}|${v.qualifiers.map((q) => `${q.playerId}:${q.seed}-${q.seedTo}`).join(',')}`;

/** Who is still in a tie the admin decides: a change can move this alone, with the same qualifiers and seeds. */
const openTie = (v: QualifiersView) =>
  v.status !== 'ties_to_settle'
    ? ''
    : [v.lastSpotTie, ...v.groupTies.filter((t) => t.heldBack)].map((t) => (t?.players ?? []).map((p) => p.playerId).sort().join()).join('|');

/** One decider: its matches, or its seed for a draw. */
const deciderKey = (d: LastSpotDecider) => (d.kind === 'draw' ? `draw:${d.seed}` : d.matchIds.join());

/** A match nobody has begun: it can leave the queues with its tie (BRK-003 item 2). */
const NOT_STARTED: readonly string[] = ['scheduled', 'called', 'cancelled'];

const NO_NAMES = { name: '', nickname: null };

async function namesOf(db: Db, ids: ReadonlyArray<string | null>): Promise<Map<string, Omit<PlayerBrief, 'playerId'>>> {
  const wanted = [...new Set(ids.filter((id): id is string => !!id))];
  if (wanted.length === 0) return new Map();
  const rows = await db.select({ id: players.id, name: players.name, nickname: players.nickname }).from(players).where(inArray(players.id, wanted));
  return new Map(rows.map((r) => [r.id, { name: r.name, nickname: r.nickname }]));
}

/**
 * The knock-on preview of storing `change` on its match (see `KnockOnPreview`). Read only: it runs on the rows as they
 * are, in the caller's transaction when given one, so a mutation sees the same rows it then writes.
 * `load` reads the division's group stage (the playoffs service's loader).
 */
export async function previewResultChange(
  db: Db,
  change: ResultChange,
  load: (db: Db, divisionId: string) => Promise<{ input: ComputeInput }>,
): Promise<KnockOnPreview> {
  const [m] = await db.select().from(matches).where(eq(matches.id, change.matchId)).limit(1);
  if (!m) throw new AppError(404, ERROR_CODES.NOT_FOUND);

  if (m.stage === 'playoff') {
    // BRK-005 item 3: only a new winner of a decided bracket match moves later matches.
    if (m.winnerId === null || change.winnerId === null || change.winnerId === m.winnerId) return NONE;
    const rows = await db
      .select()
      .from(matches)
      .where(and(eq(matches.divisionId, m.divisionId), eq(matches.stage, 'playoff')))
      .orderBy(asc(matches.round), asc(matches.id));
    const toRule = (r: (typeof rows)[number]): BracketRow => ({
      id: r.id, round: r.round, playerA: r.playerAId, playerB: r.playerBId,
      // A cancelled match decides nothing (advance.ts): it has no winner for the rule.
      winnerId: r.status === 'cancelled' ? null : r.winnerId,
      nextMatchId: r.nextMatchId, nextSlot: r.nextMatchSlot, loserNextMatchId: r.loserNextMatchId, loserNextSlot: r.loserNextMatchSlot,
    });
    const started = new Set(rows.filter((r) => r.status === 'in_play').map((r) => r.id));
    const result = knockOn(rows.map(toRule), m.id, change.winnerId, started);
    if (!result.ok || !result.changed) return NONE;
    const all = [...result.notStarted, ...result.started];
    const names = await namesOf(db, all.flatMap((a) => a.changes.flatMap((c) => [c.before, c.after])));
    const brief = (id: string | null): PlayerBrief | null => (id ? { playerId: id, ...(names.get(id) ?? NO_NAMES) } : null);
    const byId = new Map(rows.map((r) => [r.id, r]));
    const effect = (a: (typeof all)[number]): BracketEffect => ({
      matchId: a.matchId,
      round: byId.get(a.matchId)?.round ?? 0,
      status: byId.get(a.matchId)?.status ?? 'scheduled',
      completed: a.completed,
      changes: a.changes.map((c) => ({ slot: c.slot, before: brief(c.before), after: brief(c.after) })),
    });
    return {
      ...NONE,
      // A new winner of a bracket match always changes who goes on (or who places, for the final and the third place).
      advancesChange: true,
      replaysStarted: result.started.length > 0,
      bracket: { notStarted: result.notStarted.map(effect), started: result.started.map(effect) },
    };
  }

  // A group or decider match: the standings and the qualifiers, computed as before the bracket's confirmation.
  const { input } = await load(db, m.divisionId);
  const before: ComputeInput = { ...input, division: { ...input.division, stage: 'group_stage' } };
  const after = withChange(before, change);
  const { view: qBefore, deciders: decidersBefore } = computeQualifiers(before);
  const { view: qAfter, deciders: decidersAfter } = computeQualifiers(after);
  const namesById = new Map(input.members.map((p) => [p.playerId, { name: p.name, nickname: p.nickname ?? null }]));
  const brief = (id: string): PlayerBrief => ({ playerId: id, ...(namesById.get(id) ?? NO_NAMES) });

  const standings: KnockOnPreview['standings'] = [];
  if (m.groupId) {
    const was = groupRanking(before, m.groupId);
    const now = groupRanking(after, m.groupId);
    if (was.join() !== now.join()) {
      const groupName = input.groups.find((g) => g.id === m.groupId)?.name ?? '';
      standings.push({ groupId: m.groupId, groupName, before: was.map(brief), after: now.map(brief) });
    }
  }

  const idsBefore = new Set(qBefore.qualifiers.map((q) => q.playerId));
  const idsAfter = new Set(qAfter.qualifiers.map((q) => q.playerId));
  const added = [...idsAfter].filter((id) => !idsBefore.has(id)).map(brief);
  const removed = [...idsBefore].filter((id) => !idsAfter.has(id)).map(brief);
  const setChanged = added.length > 0 || removed.length > 0;
  const orderChanged = signature(qBefore) !== signature(qAfter);

  // Later matches that rest on this stage's result: for a group match any decider or bracket match of the division
  // (a decider settles a tie of the group ranking), for a decider match the bracket matches.
  const [later] = await db
    .select({ id: matches.id })
    .from(matches)
    .where(and(eq(matches.divisionId, m.divisionId), m.stage === 'group' ? ne(matches.stage, 'group') : eq(matches.stage, 'playoff')))
    .limit(1);

  // Another decider may rest on this one's result: the players it left level, or a tie that depends on it (ADM-006
  // item 5 Default). The change drops it when its tie is gone. That needs a confirm while none of its matches has
  // started; once one has, the change is refused. A change that moves nobody is applied as it is.
  const others = m.stage === 'decider' ? decidersBefore.filter((d) => !d.matchIds.includes(m.id)) : [];
  const kept = new Set(decidersAfter.map(deciderKey));
  const dropped = others.filter((d) => !kept.has(deciderKey(d)));
  const tieChanged = openTie(qBefore) !== openTie(qAfter);
  const moved = setChanged || orderChanged || tieChanged;
  const startedIds = new Set(input.deciderMatches.filter((d) => !NOT_STARTED.includes(d.status)).map((d) => d.id));
  const dropsStarted = moved && dropped.some((d) => d.matchIds.some((id) => startedIds.has(id)));

  return {
    advancesChange: setChanged || (!!later && orderChanged) || (others.length > 0 && moved),
    replaysStarted: false,
    // A changed group order may also change a decider (which tie it settles, who plays it), so it counts too; so does a
    // new winner of a group match in no group, whose standing cannot be read.
    needsReset: dropsStarted || (!!later && (setChanged || orderChanged || standings.length > 0 || (!m.groupId && m.stage === 'group' && change.winnerId !== m.winnerId))),
    standings,
    qualifiers: { added, removed, seedsChanged: orderChanged && !setChanged, tieChanged },
    bracket: { notStarted: [], started: [] },
  };
}
