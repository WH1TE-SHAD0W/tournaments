import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
// First, so the app loads the modules in its own order (as in production): scoring and live import each other, and
// the board schema needs scoring loaded.
import { HIDDEN, MATCH, NOVAK, TOTH, withApp } from './nickname-fixture.js';
import { confirmRefreshment, getBuffetPlayer, listBuffetPlayers, undoRefreshment } from '../../buffet/service.js';
import { games, matches, issueFlags } from '../../scoring/schema.js';
import { listRefereeMatches } from '../../scoring/service.js';
import { divisions } from '../../divisions/schema.js';
import { groupMemberships } from '../../divisions/group-schema.js';
import { getBracketPreview, getFinalPlacings, getQualifiers, previewResultChange } from '../../playoffs/service.js';
import { players } from '../../registration/schema.js';
import { listDuplicatePairs } from '../../registration/service.js';
import { signIn } from '../../playoffs/helpers.test-util.js';

/**
 * REG-008 items 3, 6 and 7 (#1412): the signed-in answers carry the real name and, beside it, the nickname (null when
 * none). The public answers are checked in `public-name.test.ts` and `public-routes-walk.test.ts`.
 */

const ADMIN = 'admin-1412@example.test';
const T = '/api/admin/t/current';
const hidden = { name: HIDDEN.name, nickname: HIDDEN.nickname };
const novak = { name: 'Peter Novák', nickname: null };

type Get = (url: string, cookie?: string) => Promise<Response>;
const json = async (get: Get, url: string, cookie: string) => {
  const res = await get(url, cookie);
  expect(res.status, url).toBe(200);
  return (await res.json()) as never;
};

describe('REG-008: the signed-in screens get the real name and the nickname', () => {
  it('REG-008 AC6: the console reads of the matches, standings and bracket carry the real name with the nickname beside it', () => withApp(async ({ db, get }) => {
    const cookie = await signIn(db, ADMIN, 'platform_admin');
    await db.insert(matches).values({ id: randomUUID(), divisionId: 'd1', stage: 'playoff', round: 1, playerAId: HIDDEN.id, playerBId: NOVAK, status: 'scheduled', bestOf: 3 });
    type Fixture = { id: string; playerA: unknown; playerB: unknown };

    const list = (await json(get, `${T}/play/matches`, cookie)) as { matches: Fixture[]; total: number };
    expect(list.total).toBe(4);
    expect(list.matches.find((m) => m.id === MATCH.hidden)).toMatchObject({ playerA: { id: HIDDEN.id, ...hidden }, playerB: { id: NOVAK, ...novak } });

    const standings = (await json(get, `${T}/play/standings?divisionId=d1`, cookie)) as { divisions: Array<{ groups: Array<{ standings: Array<{ playerId: string }>; fixtures: Fixture[] }> }> };
    const group = standings.divisions[0]!.groups[0]!;
    // All three are tied: listed by the real name (Ján, Martin, Peter), not by the nickname (Žabka would be last).
    expect(group.standings.map((r) => r.playerId)).toEqual([HIDDEN.id, TOTH, NOVAK]);
    expect(group.standings.find((r) => r.playerId === HIDDEN.id)).toMatchObject(hidden);
    expect(group.standings.find((r) => r.playerId === NOVAK)).toMatchObject(novak);
    expect(group.fixtures.find((m) => m.id === MATCH.hidden)).toMatchObject({ playerA: hidden, playerB: novak });

    const bracket = (await json(get, `${T}/play/bracket`, cookie)) as { divisions: Array<{ rounds: Array<{ matches: Fixture[] }> }> };
    expect(bracket.divisions[0]!.rounds[0]!.matches[0]).toMatchObject({ playerA: hidden, playerB: novak });
  }));

  it('REG-008 AC6, ADM-011 AC3: the console reads need a session with access to the tournament', () => withApp(async ({ db, get }) => {
    const organiser = await signIn(db, 'organiser-1412@example.test', 'organiser');
    for (const read of ['matches', 'standings', 'bracket']) {
      for (const base of [T, '/api/admin']) {
        const refused = await get(`${base}/play/${read}`);
        expect(refused.status, `${base} ${read}`).toBe(401);
        expect(await refused.text()).not.toContain(HIDDEN.name);
      }
      expect((await get(`${T}/play/${read}`, organiser)).status, read).toBe(403);
      expect((await get(`/api/admin/play/${read}`, organiser)).status, read).toBe(401);
    }
  }));

  it('REG-008 AC6, TAB-006 AC1, DIV-007 AC1, BRK-001 AC2, ADM-006 AC1: the control room, flags, groups, unplayed matches and match editor carry both', () => withApp(async ({ db, get }) => {
    const cookie = await signIn(db, ADMIN, 'platform_admin');
    await db.insert(issueFlags).values({ kind: 'dispute', refereeName: 'Martin Tóth', tableId: 't1', matchId: MATCH.hidden });
    const sides = { playerA: HIDDEN.name, nicknameA: HIDDEN.nickname, playerB: 'Peter Novák', nicknameB: null };

    const board = (await json(get, `${T}/tables/board`, cookie)) as { tables: Array<{ current: unknown; queue: unknown[] }> };
    expect(board.tables[0]!.current).toMatchObject(sides);
    expect(board.tables[0]!.queue[0]).toMatchObject({ playerA: 'Martin Tóth', nicknameA: null, playerB: HIDDEN.name, nicknameB: HIDDEN.nickname });

    expect(((await json(get, `${T}/flags`, cookie)) as { flags: unknown[] }).flags[0]).toMatchObject({ match: sides });
    expect(((await json(get, `${T}/playoffs/d1/unplayed-matches`, cookie)) as { matches: Array<{ id: string }> }).matches.find((m) => m.id === MATCH.hidden)).toMatchObject({ playerA: hidden, playerB: novak });

    const groups = (await json(get, `${T}/divisions/d1/groups`, cookie)) as Array<{ members: Array<{ playerId: string }> }>;
    expect(groups[0]!.members.find((m) => m.playerId === HIDDEN.id)).toMatchObject(hidden);
    expect(groups[0]!.members.find((m) => m.playerId === NOVAK)).toMatchObject(novak);

    expect(await json(get, `${T}/matches/${MATCH.hidden}`, cookie)).toMatchObject({ match: { playerA: hidden, playerB: novak } });
  }));

  it('REG-008 AC6, SCO-002 AC4: the referee list gives each player the real name and the nickname, completed matches included', () => withApp(async ({ db }) => {
    const open = await listRefereeMatches(db, { tournamentId: 'current' });
    expect(open.tables[0]!.matches.find((m) => m.id === MATCH.hidden)).toMatchObject({ playerA: hidden, playerB: novak });
    await db.update(matches).set({ status: 'completed', winnerId: HIDDEN.id }).where(eq(matches.id, MATCH.hidden));
    const done = await listRefereeMatches(db, { tournamentId: 'current' });
    expect(done.completed.find((m) => m.id === MATCH.hidden)).toMatchObject({ playerA: hidden, playerB: novak });
  }));

  it('BUF-004 AC1, AC3, REG-008 AC7: the buffet list carries the nickname and finds a player by the real name or the nickname', () => withApp(async ({ db }) => {
    expect((await listBuffetPlayers(db, 'current')).find((p) => p.id === HIDDEN.id)).toMatchObject(hidden);
    for (const q of ['zabka', 'MRKVICKA']) expect((await listBuffetPlayers(db, 'current', q)).map((p) => p.id), q).toEqual([HIDDEN.id]);
    expect((await listBuffetPlayers(db, 'current', 'novak')).map((p) => p.id)).toEqual([NOVAK]);
  }));

  it('BUF-005 AC1, REG-008 AC6: the buffet popup, a serving and its undo answer with the real name and the nickname', () => withApp(async ({ db }) => {
    expect(await getBuffetPlayer(db, 'current', HIDDEN.id)).toMatchObject(hidden);
    expect(await confirmRefreshment(db, 'current', HIDDEN.id, 'buffet: Test')).toMatchObject(hidden);
    expect(await undoRefreshment(db, 'current', HIDDEN.id, 'buffet: Test')).toMatchObject(hidden);
  }));

  it('REG-008 AC6, BRK-002 AC1, SCO-012 AC3, BRK-006 AC1: qualifiers, bracket preview, result-change preview and placings carry both', () => withApp(async ({ db }) => {
    // Six players, so there is a bracket; every match played, and the hidden player wins the group.
    const extra = ['Jozef Horváth', 'Mária Kováčová', 'Anna Balážová'].map((name) => ({ id: randomUUID(), name }));
    await db.insert(players).values(extra.map((p) => ({ ...p, tournamentId: 'current', divisionId: 'd1', age: 30, sex: 'M', personalTokenHash: `test-hash-not-real-${p.id}` })));
    await db.insert(groupMemberships).values(extra.map((p, i) => ({ id: `gx${i}`, groupId: 'g1', playerId: p.id, position: 4 + i })));
    const order = [HIDDEN.id, NOVAK, TOTH, ...extra.map((p) => p.id)];
    await db.delete(games);
    await db.delete(matches);
    const rows = order.flatMap((a, i) => order.slice(i + 1).map((b) => ({ id: randomUUID(), divisionId: 'd1', groupId: 'g1', round: 1, bestOf: 3, playerAId: a, playerBId: b, winnerId: a, status: 'completed' as const })));
    await db.insert(matches).values(rows);
    const sets = (winner: 'A' | 'B') => [1, 2].map((index) => ({ index, pointsA: winner === 'A' ? 11 : 5, pointsB: winner === 'A' ? 5 : 11, endedAt: new Date() }));
    await db.insert(games).values(rows.flatMap((m) => sets('A').map((s) => ({ id: randomUUID(), matchId: m.id, ...s }))));

    expect((await getQualifiers(db, 'd1')).qualifiers.find((q) => q.playerId === HIDDEN.id)).toMatchObject(hidden);
    expect((await getBracketPreview(db, 'd1')).qualifiers.find((q) => q.playerId === HIDDEN.id)).toMatchObject(hidden);

    const change = { matchId: rows[0]!.id, status: 'completed', winnerId: NOVAK, games: sets('B') };
    const knockOn = await previewResultChange(db, change);
    expect(knockOn.standings[0]!.before[0]).toEqual({ playerId: HIDDEN.id, ...hidden });
    expect(knockOn.standings[0]!.after[1]).toEqual({ playerId: HIDDEN.id, ...hidden });

    // A club player who would have advanced is skipped (ADM-019 item 4).
    await db.update(players).set({ clubPlayer: true }).where(eq(players.id, HIDDEN.id));
    expect(JSON.stringify((await getQualifiers(db, 'd1')).skipped)).toContain(JSON.stringify(HIDDEN.nickname));

    // A new winner of a bracket match changes who plays the next one.
    const [semi, final] = [randomUUID(), randomUUID()];
    const playoff = { divisionId: 'd1', stage: 'playoff' as const, bestOf: 3 };
    await db.insert(matches).values({ ...playoff, id: final, round: 2, playerAId: HIDDEN.id, status: 'scheduled' });
    await db.insert(matches).values({ ...playoff, id: semi, round: 1, playerAId: HIDDEN.id, playerBId: NOVAK, winnerId: HIDDEN.id, status: 'completed', nextMatchId: final, nextMatchSlot: 'A' });
    const later = await previewResultChange(db, { ...change, matchId: semi });
    expect(later.bracket.notStarted[0]!.changes[0]!.before).toEqual({ playerId: HIDDEN.id, ...hidden });

    await db.update(divisions).set({ stage: 'completed' });
    expect((await getFinalPlacings(db, 'd1')).placings[0]).toMatchObject({ place: 1, ...hidden });
  }));

  it('REG-008 AC6, BRK-006 AC4: the placings of a division without a bracket carry both before it completes', () => withApp(async ({ db }) => {
    await db.update(matches).set({ status: 'completed', winnerId: HIDDEN.id }).where(eq(matches.id, MATCH.hidden));
    await db.update(matches).set({ status: 'completed', winnerId: HIDDEN.id }).where(eq(matches.id, MATCH.toth));
    await db.update(matches).set({ status: 'completed', winnerId: NOVAK }).where(eq(matches.id, MATCH.novak));
    const placings = await getFinalPlacings(db, 'd1');
    expect(placings.status).toBe('fixed');
    expect(placings.placings[0]).toMatchObject({ place: 1, ...hidden });
  }));

  it('REG-008 AC6, REG-004 AC2: a possible duplicate pair carries both names of each player', () => withApp(async ({ db }) => {
    await db.insert(players).values({ id: randomUUID(), name: HIDDEN.name, tournamentId: 'current', age: 30, sex: 'M', personalTokenHash: 'test-hash-not-real-twin' });
    const pairs = await listDuplicatePairs(db, 'current');
    expect(pairs).toHaveLength(1);
    expect([pairs[0]!.a, pairs[0]!.b].map((p) => ({ name: p.name, nickname: p.nickname }))).toEqual(expect.arrayContaining([hidden, { name: HIDDEN.name, nickname: null }]));
  }));

  it('REG-008 AC6: the old console address answers a platform admin with the same reads, never stored', () => withApp(async ({ db, get }) => {
    const cookie = await signIn(db, ADMIN, 'platform_admin');
    for (const read of ['matches', 'standings', 'bracket']) {
      const res = await get(`/api/admin/play/${read}`, cookie);
      expect(res.status, read).toBe(200);
      expect(res.headers.get('cache-control'), read).toBe('no-store');
    }
    const list = (await json(get, '/api/admin/play/matches', cookie)) as { matches: Array<{ id: string }> };
    // One round, sorted by player A's real name (Ján, Martin, Peter), not by the nickname.
    expect(list.matches.map((m) => m.id)).toEqual([MATCH.hidden, MATCH.toth, MATCH.novak]);
  }));

  it('REG-008 AC3, AC6, AC7: the players list carries the choice, is searched by both names, and says why a nickname looks odd', () => withApp(async ({ db, get }) => {
    const cookie = await signIn(db, ADMIN, 'platform_admin');
    type Row = { id: string; name: string; showName: boolean; nickname: string | null; oddNickname: string | null };
    const list = async (q = '') => ((await json(get, `${T}/players${q}`, cookie)) as { players: Row[] }).players;
    const of = (rows: Row[], id: string) => rows.find((r) => r.id === id)!;

    const all = await list();
    expect(of(all, HIDDEN.id)).toMatchObject({ ...hidden, showName: false, oddNickname: null });
    expect(of(all, NOVAK)).toMatchObject({ ...novak, showName: true, oddNickname: null });
    for (const q of ['zabka', 'mrkvicka']) expect((await list(`?q=${q}`)).map((r) => r.id), q).toEqual([HIDDEN.id]);

    // Computed on read: it appears with an odd nickname, never for a withdrawn player, and goes with the next change.
    await db.update(players).set({ showName: false, nickname: 'xkqzvw' }).where(eq(players.id, TOTH));
    expect(of(await list(), TOTH).oddNickname).toBe('no_vowel');
    await db.update(players).set({ status: 'withdrawn' }).where(eq(players.id, TOTH));
    expect(of(await list(), TOTH).oddNickname).toBeNull();
    await db.update(players).set({ status: 'active', nickname: 'Maťo' }).where(eq(players.id, TOTH));
    expect(of(await list(), TOTH).oddNickname).toBeNull();
  }));
});
