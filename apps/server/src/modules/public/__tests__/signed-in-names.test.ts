import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
// First, so the app loads the modules in its own order (as in production): scoring and live import each other, and
// the board schema needs scoring loaded.
import { HIDDEN, MATCH, NOVAK, TOTH, withApp } from './nickname-fixture.js';
import { listBuffetPlayers } from '../../buffet/service.js';
import { matches, issueFlags } from '../../scoring/schema.js';
import { listRefereeMatches } from '../../scoring/service.js';
import { players } from '../../registration/schema.js';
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
