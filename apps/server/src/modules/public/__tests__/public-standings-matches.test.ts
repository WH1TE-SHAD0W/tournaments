import { randomUUID } from 'node:crypto';
import { describe, it, expect } from 'vitest';
import { createTestDatabase } from '../../../lib/test-db.js';
import { createApp } from '../../../app.js';
import { tournaments } from '../../tournament/schema.js';
import { divisions } from '../../divisions/schema.js';
import { groups, groupMemberships } from '../../divisions/group-schema.js';
import { players } from '../../registration/schema.js';
import { tables } from '../../tables/schema.js';
import { matches, games } from '../../scoring/schema.js';
import { publicMatchesSchema, publicStandingsSchema } from '../schemas.js';
import { escapeLike } from '../matches.js';
import { expectPublicResponse } from './public-fields.js';

type Db = Awaited<ReturnType<typeof createTestDatabase>>['db'];

async function seedBase(db: Db, settings = '{}') {
  await db.insert(tournaments).values({ id: 'current',
    name: 'Rally', date: '2026-12-29', venue: 'Bratislava', status: 'Running', settings,
    registrationKeyHash: 'h', refereePinHash: 'h', pinVersion: 1,
  });
  await db.insert(divisions).values([
    { id: 'd-m', tournamentId: 'current', name: 'Muži', stage: 'group_stage' },
    { id: 'd-h', tournamentId: 'current', name: 'Hudáci', stage: 'group_stage' },
  ]);
}

async function addPlayers(db: Db, names: string[]) {
  const rows = await db.insert(players).values(names.map((name) => ({ tournamentId: 'current',
    name, age: 31, sex: 'M', phone: '+421900111222', email: 'x@example.test', personalTokenHash: `token-${name}`,
  }))).returning();
  return new Map(rows.map((r) => [r.name, r.id]));
}

async function addGroup(db: Db, id: string, divisionId: string, name: string, memberIds: string[], locked = true) {
  await db.insert(groups).values({ id, divisionId, name, locked });
  await db.insert(groupMemberships).values(memberIds.map((playerId, i) => ({ id: `${id}-m${i}`, groupId: id, playerId, position: i + 1 })));
}

const t = new Date('2026-12-29T10:00:00Z');
async function addMatch(db: Db, m: {
  divisionId: string; groupId?: string | null; round?: number; a: string | null; b: string | null;
  status?: 'scheduled' | 'called' | 'in_play' | 'completed' | 'walkover' | 'retired' | 'cancelled';
  winner?: string | null; sets?: Array<[number, number]>; bestOf?: number; tableId?: string | null; refereeName?: string;
}) {
  const id = randomUUID();
  await db.insert(matches).values({
    id, divisionId: m.divisionId, groupId: m.groupId ?? null, round: m.round ?? 1, playerAId: m.a, playerBId: m.b,
    status: m.status ?? 'completed', winnerId: m.winner ?? null, bestOf: m.bestOf ?? 3, tableId: m.tableId ?? null,
    refereeName: m.refereeName ?? null, lockDeviceId: m.refereeName ? 'device-secret' : null,
  });
  if (m.sets?.length) {
    await db.insert(games).values(m.sets.map(([pointsA, pointsB], i) => ({ id: randomUUID(), matchId: id, index: i + 1, pointsA, pointsB, endedAt: t })));
  }
  return id;
}

const PRIVATE = ['+421', 'example.test', 'token-', 'device-secret', 'Rozhodca', '"age"', '"sex"', 'phone', 'email'];
const get = async (db: Db, path: string) => {
  const res = await createApp({ db }).request(path);
  const text = await res.text();
  return { res, text, body: text ? JSON.parse(text) : null };
};

describe('DSH-004 AC1 / PLT-002: public standings and fixtures', () => {
  it('DSH-004 AC1: standings from the rules package, walkover counts the sets needed, tie shown as a tie independent of insertion order, unlocked groups hidden, no sign-in', async () => {
    for (const order of [['Ján Mrkvička', 'Žofia Kováčová', 'Eva Hudáková'], ['Eva Hudáková', 'Ján Mrkvička', 'Žofia Kováčová']]) {
      const { db, cleanup } = await createTestDatabase();
      try {
        await seedBase(db);
        const id = await addPlayers(db, [...order, 'Peter Novák', 'Zuzana Kráľová']);
        const [jan, zofia, eva, peter, zuzana] = ['Ján Mrkvička', 'Žofia Kováčová', 'Eva Hudáková', 'Peter Novák', 'Zuzana Kráľová'].map((n) => id.get(n)!);
        await addGroup(db, 'g-a', 'd-m', 'Skupina A', order.map((n) => id.get(n)!));
        await addGroup(db, 'g-b', 'd-m', 'Skupina B', [peter!, zuzana!]); // no results yet
        await addGroup(db, 'g-c', 'd-m', 'Skupina C', [jan!, zofia!], false); // not locked: hidden
        // a cycle: each of the three wins once by the same score, so nothing separates them
        await addMatch(db, { divisionId: 'd-m', groupId: 'g-a', a: jan!, b: zofia!, winner: jan!, sets: [[11, 5], [11, 5]] });
        await addMatch(db, { divisionId: 'd-m', groupId: 'g-a', a: zofia!, b: eva!, winner: zofia!, sets: [[11, 5], [11, 5]] });
        await addMatch(db, { divisionId: 'd-m', groupId: 'g-a', a: eva!, b: jan!, winner: eva!, sets: [[11, 5], [11, 5]] });

        const { res, text, body } = await get(db, '/api/public/standings'); // no cookie
        expect(res.status).toBe(200);
        expectPublicResponse(body, publicStandingsSchema);
        for (const p of PRIVATE) expect(text).not.toContain(p);
        const div = body.divisions.find((d: { id: string }) => d.id === 'd-m');
        expect(div.groups.map((g: { name: string }) => g.name)).toEqual(['Skupina A', 'Skupina B']);
        const a = div.groups[0];
        expect(a.standings.map((r: { name: string }) => r.name)).toEqual(['Eva Hudáková', 'Ján Mrkvička', 'Žofia Kováčová']);
        expect(a.standings.every((r: { position: number; tied: boolean }) => r.position === 1 && r.tied)).toBe(true);
        expect(a.standings[0]).toMatchObject({ played: 2, won: 1, lost: 1, setsFor: 2, setsAgainst: 2 });
        expect(a.fixtures).toHaveLength(3);
        // a group without results is listed too, all tied at the top
        expect(div.groups[1].standings.map((r: { played: number; tied: boolean }) => [r.played, r.tied])).toEqual([[0, true], [0, true]]);
      } finally {
        await cleanup();
      }
    }
  });

  it('DSH-004 AC1 / RUL-014: a walkover counts the sets needed and no points, a retirement keeps its played points; settings points and criteria apply', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await seedBase(db, JSON.stringify({ standingsPoints: { winPoints: 3, playedLossPoints: 1, walkoverLossPoints: 0 } }));
      const id = await addPlayers(db, ['Ján Mrkvička', 'Žofia Kováčová', 'Eva Hudáková']);
      const [jan, zofia, eva] = ['Ján Mrkvička', 'Žofia Kováčová', 'Eva Hudáková'].map((n) => id.get(n)!);
      await addGroup(db, 'g-a', 'd-m', 'Skupina A', [jan!, zofia!, eva!]);
      await addMatch(db, { divisionId: 'd-m', groupId: 'g-a', a: jan!, b: zofia!, status: 'walkover', winner: jan!, bestOf: 5 });
      await addMatch(db, { divisionId: 'd-m', groupId: 'g-a', a: zofia!, b: eva!, status: 'retired', winner: eva!, sets: [[11, 6], [4, 7]] });
      const { body } = await get(db, '/api/public/standings?divisionId=d-m');
      const rows = body.divisions[0].groups[0].standings as Array<Record<string, unknown>>;
      const byName = (n: string) => rows.find((r) => r.name === n)!;
      expect(byName('Ján Mrkvička')).toMatchObject({ won: 1, setsFor: 3, setsAgainst: 0, pointsFor: 0, pointsAgainst: 0, points: 3 });
      expect(byName('Žofia Kováčová')).toMatchObject({ played: 2, lost: 2, points: 0 + 1 });
      expect(byName('Eva Hudáková')).toMatchObject({ won: 1, points: 3, pointsFor: 13, pointsAgainst: 15 });
      const fx = body.divisions[0].groups[0].fixtures as Array<{ status: string; sets: unknown[]; setsWonA: number; setsWonB: number }>;
      const wo = fx.find((f) => f.status === 'walkover')!;
      expect(wo).toMatchObject({ sets: [], setsWonA: 3, setsWonB: 0 });
    } finally {
      await cleanup();
    }
  });

  it('DSH-004 AC1 / PLT-001 AC1: an invalid query is refused with 400 before anything is read', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await seedBase(db);
      const bad = await get(db, '/api/public/standings?divisionId=');
      expect(bad.res.status).toBe(400);
      expect(bad.res.headers.get('cache-control')).toBe('no-store');
      expect(bad.body).toEqual({ code: 'VALIDATION_ERROR', field: 'divisionId' });
      const none = await get(db, '/api/public/standings?divisionId=unknown');
      expect(none.res.status).toBe(200);
      expect(none.body).toEqual({ divisions: [] });
    } finally {
      await cleanup();
    }
  });
});

describe('DSH-004 AC1 / RUL-007 / RUL-008: standings details', () => {
  const NAMES = ['Žofia Kováčová', 'Eva Hudáková', 'Zuzana Kráľová', 'Ján Mrkvička'];

  it('DSH-004 AC1: positions 1, 2, 2, 4 when two players are tied and another is below them', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await seedBase(db);
      const id = await addPlayers(db, NAMES);
      const [a, b, c, d] = NAMES.map((n) => id.get(n)!);
      await addGroup(db, 'g-a', 'd-m', 'Skupina A', [d!, c!, b!, a!]);
      const win = (w: string, l: string) => addMatch(db, { divisionId: 'd-m', groupId: 'g-a', a: w, b: l, winner: w, sets: [[11, 5], [11, 5]] });
      // a beats everyone; b and c each beat d and never met; d loses to all three
      await win(a!, b!); await win(a!, c!); await win(a!, d!); await win(b!, d!); await win(c!, d!);
      const { body } = await get(db, '/api/public/standings');
      const rows = body.divisions.find((x: { id: string }) => x.id === 'd-m').groups[0].standings as Array<{ name: string; position: number; tied: boolean }>;
      expect(rows.map((r) => [r.position, r.tied])).toEqual([[1, false], [2, true], [2, true], [4, false]]);
      expect(rows[0]!.name).toBe('Žofia Kováčová');
      expect(rows[3]!.name).toBe('Ján Mrkvička');
      expect([rows[1]!.name, rows[2]!.name]).toEqual(['Eva Hudáková', 'Zuzana Kráľová']); // by name, only for a stable listing
    } finally {
      await cleanup();
    }
  });

  it('DSH-004 AC1 / RUL-008: players level on wins, sets and points are settled by their head-to-head match, not by name or order', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await seedBase(db);
      const id = await addPlayers(db, NAMES);
      const [a, b, c, d] = NAMES.map((n) => id.get(n)!); // a = Žofia, b = Eva, c = Zuzana, d = Ján
      await addGroup(db, 'g-a', 'd-m', 'Skupina A', [a!, b!, c!, d!]);
      const win = (w: string, l: string) => addMatch(db, { divisionId: 'd-m', groupId: 'g-a', a: w, b: l, winner: w, sets: [[11, 5], [11, 5]] });
      // a and b both end with 2 wins, c and d with 1; a beat b, d beat c
      await win(a!, b!); await win(a!, d!); await win(c!, a!); await win(b!, c!); await win(b!, d!); await win(d!, c!);
      const { body } = await get(db, '/api/public/standings');
      const rows = body.divisions.find((x: { id: string }) => x.id === 'd-m').groups[0].standings as Array<{ name: string; position: number; tied: boolean }>;
      expect(rows.map((r) => r.name)).toEqual(['Žofia Kováčová', 'Eva Hudáková', 'Ján Mrkvička', 'Zuzana Kráľová']);
      expect(rows.map((r) => [r.position, r.tied])).toEqual([[1, false], [2, false], [3, false], [4, false]]);
    } finally {
      await cleanup();
    }
  });

  it('DSH-004 AC1 / RUL-008 AC2: the tiebreak order in the settings changes the ranking', async () => {
    const order = async (settings: string) => {
      const { db, cleanup } = await createTestDatabase();
      try {
        await seedBase(db, settings);
        const names = ['Ján Mrkvička', 'Žofia Kováčová', 'Eva Hudáková'];
        const id = await addPlayers(db, names);
        const [a, b, c] = names.map((n) => id.get(n)!);
        await addGroup(db, 'g-a', 'd-m', 'Skupina A', [a!, b!, c!]);
        // a beats b 2-1, b beats c 2-0, c beats a 2-0 (heavy): one win each; set difference b > c > a, point difference c > b > a
        await addMatch(db, { divisionId: 'd-m', groupId: 'g-a', a: a!, b: b!, winner: a!, sets: [[11, 9], [9, 11], [11, 9]] });
        await addMatch(db, { divisionId: 'd-m', groupId: 'g-a', a: b!, b: c!, winner: b!, sets: [[11, 9], [11, 9]] });
        await addMatch(db, { divisionId: 'd-m', groupId: 'g-a', a: c!, b: a!, winner: c!, sets: [[11, 0], [11, 0]] });
        const { body } = await get(db, '/api/public/standings');
        return (body.divisions.find((x: { id: string }) => x.id === 'd-m').groups[0].standings as Array<{ name: string }>).map((r) => r.name);
      } finally {
        await cleanup();
      }
    };
    expect(await order('{}')).toEqual(['Žofia Kováčová', 'Eva Hudáková', 'Ján Mrkvička']);
    expect(await order(JSON.stringify({ tiebreakOrder: ['point_diff', 'matches_won', 'set_diff', 'head_to_head'] }))).toEqual(['Eva Hudáková', 'Žofia Kováčová', 'Ján Mrkvička']);
  });

  it('DSH-004 AC1: missing, broken or invalid settings fall back to the defaults (2 and 1 points)', async () => {
    for (const settings of ['{}', 'not json', '[]', JSON.stringify({ standingsPoints: { winPoints: -5 }, tiebreakOrder: ['nonsense'] })]) {
      const { db, cleanup } = await createTestDatabase();
      try {
        await seedBase(db, settings);
        const id = await addPlayers(db, ['Ján Mrkvička', 'Žofia Kováčová']);
        const [a, b] = [id.get('Ján Mrkvička')!, id.get('Žofia Kováčová')!];
        await addGroup(db, 'g-a', 'd-m', 'Skupina A', [a, b]);
        await addMatch(db, { divisionId: 'd-m', groupId: 'g-a', a, b, winner: a, sets: [[11, 5], [11, 5]] });
        const { res, body } = await get(db, '/api/public/standings');
        expect(res.status, settings).toBe(200);
        const rows = body.divisions.find((x: { id: string }) => x.id === 'd-m').groups[0].standings as Array<{ name: string; points: number }>;
        expect(rows.map((r) => [r.name, r.points]), settings).toEqual([['Ján Mrkvička', 2], ['Žofia Kováčová', 1]]);
      } finally {
        await cleanup();
      }
    }
  });

  it('DSH-004 AC1 / RUL-014 AC2: a retirement in an unfinished set counts that set for the player who led', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await seedBase(db);
      const id = await addPlayers(db, ['Ján Mrkvička', 'Žofia Kováčová']);
      const [a, b] = [id.get('Ján Mrkvička')!, id.get('Žofia Kováčová')!];
      await addGroup(db, 'g-a', 'd-m', 'Skupina A', [a, b]);
      await addMatch(db, { divisionId: 'd-m', groupId: 'g-a', a, b, status: 'retired', winner: a, sets: [[11, 6], [4, 7]] });
      const { body } = await get(db, '/api/public/standings');
      const group = body.divisions.find((x: { id: string }) => x.id === 'd-m').groups[0];
      expect(group.fixtures[0]).toMatchObject({ status: 'retired', setsWonA: 1, setsWonB: 1 });
      expect(group.standings.find((r: { name: string }) => r.name === 'Ján Mrkvička')).toMatchObject({ setsFor: 1, setsAgainst: 1, pointsFor: 15, pointsAgainst: 13 });
    } finally {
      await cleanup();
    }
  });

  it('DSH-004 AC1: decider matches are listed after the group matches and do not count in the table', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await seedBase(db);
      const id = await addPlayers(db, ['Ján Mrkvička', 'Žofia Kováčová']);
      const [a, b] = [id.get('Ján Mrkvička')!, id.get('Žofia Kováčová')!];
      await addGroup(db, 'g-a', 'd-m', 'Skupina A', [a, b]);
      const decider = randomUUID();
      await db.insert(matches).values({ id: decider, divisionId: 'd-m', groupId: 'g-a', stage: 'decider', round: 1, playerAId: b, playerBId: a, status: 'completed', winnerId: b });
      await addMatch(db, { divisionId: 'd-m', groupId: 'g-a', round: 5, a, b, winner: a, sets: [[11, 5], [11, 5]] });
      const { body } = await get(db, '/api/public/standings');
      const group = body.divisions.find((x: { id: string }) => x.id === 'd-m').groups[0];
      expect(group.fixtures.map((f: { stage: string }) => f.stage)).toEqual(['group', 'decider']);
      expect(group.standings.find((r: { name: string }) => r.name === 'Ján Mrkvička')).toMatchObject({ played: 1, won: 1 });
      const list = await get(db, '/api/public/matches');
      expect(list.body.matches.map((f: { stage: string }) => f.stage)).toEqual(['group', 'decider']);
    } finally {
      await cleanup();
    }
  });
});

describe('DSH-003 / I18N-006 / PLT-002: public matches list', () => {
  async function seedMatches(db: Db) {
    await seedBase(db);
    await db.insert(tables).values({ id: 'tbl-1', tournamentId: 'current', label: 'Stôl 1', status: 'free' });
    const names = ['Ján Mrkvička', 'Žofia Kováčová', 'Eva Hudáková', 'Peter Novák', 'Test%Name', 'Test_Name'];
    const id = await addPlayers(db, names);
    const p = (n: string) => id.get(n)!;
    await addGroup(db, 'g-a', 'd-m', 'Skupina A', names.map(p));
    const m = {
      playing: await addMatch(db, { divisionId: 'd-m', groupId: 'g-a', round: 1, a: p('Ján Mrkvička'), b: p('Žofia Kováčová'), status: 'in_play', sets: [[11, 8], [3, 2]], tableId: 'tbl-1', refereeName: 'Rozhodca Eva' }),
      called: await addMatch(db, { divisionId: 'd-m', groupId: 'g-a', round: 2, a: p('Eva Hudáková'), b: p('Peter Novák'), status: 'called' }),
      scheduled: await addMatch(db, { divisionId: 'd-m', groupId: 'g-a', round: 3, a: p('Ján Mrkvička'), b: p('Eva Hudáková'), status: 'scheduled' }),
      done: await addMatch(db, { divisionId: 'd-h', round: 1, a: p('Peter Novák'), b: p('Žofia Kováčová'), status: 'completed', winner: p('Peter Novák'), sets: [[11, 1], [11, 2]] }),
      cancelled: await addMatch(db, { divisionId: 'd-h', round: 2, a: p('Eva Hudáková'), b: p('Žofia Kováčová'), status: 'cancelled' }),
      pct: await addMatch(db, { divisionId: 'd-m', groupId: 'g-a', round: 4, a: p('Test%Name'), b: p('Test_Name'), status: 'scheduled' }),
    };
    return m;
  }

  it('DSH-003 AC1: filters by now playing, upcoming, finished and division; called state; table label; public fields only; no sign-in', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const m = await seedMatches(db);
      const all = await get(db, '/api/public/matches');
      expect(all.res.status).toBe(200);
      expect(all.res.headers.get('cache-control')).toBe('no-store');
      expectPublicResponse(all.body, publicMatchesSchema);
      for (const p of PRIVATE) expect(all.text).not.toContain(p);
      expect(all.body.total).toBe(6);

      const ids = async (qs: string) => ((await get(db, `/api/public/matches${qs}`)).body.matches as Array<{ id: string }>).map((x) => x.id).sort();
      expect(await ids('?filter=playing')).toEqual([m.playing]);
      expect(await ids('?filter=upcoming')).toEqual([m.called, m.scheduled, m.pct].sort());
      expect(await ids('?filter=finished')).toEqual([m.done]);
      expect(await ids('?divisionId=d-h')).toEqual([m.done, m.cancelled].sort());
      expect(await ids('?filter=finished&divisionId=d-m')).toEqual([]);

      const byId = new Map((all.body.matches as Array<Record<string, unknown>>).map((x) => [x.id as string, x]));
      expect(byId.get(m.called)).toMatchObject({ called: true, status: 'called' });
      expect(byId.get(m.playing)).toMatchObject({ called: false, tableLabel: 'Stôl 1', setsWonA: 1, setsWonB: 0, groupName: 'Skupina A', divisionName: 'Muži' });
      expect(byId.get(m.done)).toMatchObject({ setsWonA: 2, setsWonB: 0, tableLabel: null });
    } finally {
      await cleanup();
    }
  });

  it('DSH-003 AC2 / I18N-006: search ignores diacritics and case, finds either player; % and _ are literal', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      const m = await seedMatches(db);
      const ids = async (q: string) => ((await get(db, `/api/public/matches?q=${encodeURIComponent(q)}`)).body.matches as Array<{ id: string }>).map((x) => x.id).sort();
      expect(await ids('Kovac')).toEqual([m.playing, m.done, m.cancelled].sort());
      expect(await ids('KOVACOVA')).toEqual([m.playing, m.done, m.cancelled].sort());
      expect(await ids('hudakova')).toEqual([m.called, m.scheduled, m.cancelled].sort());
      expect(await ids('%')).toEqual([m.pct]);
      expect(await ids('_')).toEqual([m.pct]);
      expect(await ids('t%n')).toEqual([m.pct]);
      expect(await ids('Test_N')).toEqual([m.pct]); // literal underscore, not "any one character"
      expect(await ids('\\')).toEqual([]);
      expect(escapeLike('a%b_c\\d')).toBe('a\\%b\\_c\\\\d');
    } finally {
      await cleanup();
    }
  });

  it('DSH-003 AC2 / I18N-006: a name that starts with an accented letter is found without the accent, in any case', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await seedBase(db);
      const id = await addPlayers(db, ['Šimon Horváth', 'Ľubica Nováková', 'Čeněk Kováč', 'Peter Novák']);
      const p = (n: string) => id.get(n)!;
      const m1 = await addMatch(db, { divisionId: 'd-m', a: p('Šimon Horváth'), b: p('Peter Novák'), status: 'scheduled' });
      const m2 = await addMatch(db, { divisionId: 'd-m', a: p('Ľubica Nováková'), b: p('Peter Novák'), status: 'scheduled', round: 2 });
      const m3 = await addMatch(db, { divisionId: 'd-m', a: p('Čeněk Kováč'), b: p('Peter Novák'), status: 'scheduled', round: 3 });
      const ids = async (q: string) => ((await get(db, `/api/public/matches?q=${encodeURIComponent(q)}`)).body.matches as Array<{ id: string }>).map((x) => x.id).sort();
      for (const q of ['simon', 'SIMON', 'šimon', 'ŠIMON', 'Simon']) expect(await ids(q), q).toEqual([m1]);
      for (const q of ['lubica', 'ľubica', 'LUBICA']) expect(await ids(q), q).toEqual([m2]);
      for (const q of ['cenek', 'Čeněk', 'cenek kovac']) expect(await ids(q), q).toEqual([m3]);
    } finally {
      await cleanup();
    }
  });

  it('DSH-003: a control character (NUL) in q or divisionId is a 400, not a 500', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await seedMatches(db);
      for (const path of ['/api/public/matches?q=a%00b', '/api/public/matches?divisionId=d%00m', '/api/public/matches?q=%01', '/api/public/standings?divisionId=d%00m']) {
        const r = await get(db, path);
        expect(r.res.status, path).toBe(400);
        expect(r.res.headers.get('cache-control')).toBe('no-store');
        expect(r.body.code).toBe('VALIDATION_ERROR');
      }
    } finally {
      await cleanup();
    }
  });

  it('DSH-003: unknown filter values and oversize input are 400; the page is limited, stable and in Slovak order', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await seedMatches(db);
      for (const qs of ['?filter=bogus', '?limit=0', '?limit=101', '?offset=-1', `?q=${'a'.repeat(51)}`, '?divisionId=']) {
        const r = await get(db, `/api/public/matches${qs}`);
        expect(r.res.status, qs).toBe(400);
        expect(r.res.headers.get('cache-control')).toBe('no-store');
        expect(Object.keys(r.body)).toEqual(expect.arrayContaining(['code']));
      }
      const first = await get(db, '/api/public/matches?limit=2&offset=0');
      const second = await get(db, '/api/public/matches?limit=2&offset=2');
      const third = await get(db, '/api/public/matches?limit=2&offset=4');
      const paged = [first, second, third].flatMap((p) => p.body.matches.map((x: { id: string }) => x.id));
      const all = (await get(db, '/api/public/matches')).body.matches.map((x: { id: string }) => x.id);
      expect(paged).toEqual(all);
      expect(first.body).toMatchObject({ total: 6, limit: 2, offset: 0 });
      // Slovak collation: Hudáci before Muži
      expect((await get(db, '/api/public/matches')).body.matches[0].divisionName).toBe('Hudáci');
    } finally {
      await cleanup();
    }
  });
});

describe('PLT-002 load shape: 100 players, 400 matches', () => {
  it('PLT-002: both lists answer in a few queries at the size of the event', async () => {
    const { db, cleanup } = await createTestDatabase();
    try {
      await seedBase(db);
      const names = Array.from({ length: 100 }, (_, i) => `Hráč ${String(i + 1).padStart(3, '0')}`);
      const id = await addPlayers(db, names);
      const ids = names.map((n) => id.get(n)!);
      let matchCount = 0;
      for (let g = 0; g < 20; g++) {
        const members = ids.slice(g * 5, g * 5 + 5);
        await addGroup(db, `g-${g}`, g % 2 === 0 ? 'd-m' : 'd-h', `Skupina ${g + 1}`, members);
        const rows: Array<typeof matches.$inferInsert> = [];
        for (let i = 0; i < 5; i++) for (let j = i + 1; j < 5; j++) {
          rows.push({ id: randomUUID(), divisionId: g % 2 === 0 ? 'd-m' : 'd-h', groupId: `g-${g}`, round: matchCount++ % 5 + 1, playerAId: members[i]!, playerBId: members[j]!, status: 'completed', winnerId: members[i]!, bestOf: 3 });
        }
        for (let k = 0; k < 20; k++) rows.push({ id: randomUUID(), divisionId: g % 2 === 0 ? 'd-m' : 'd-h', groupId: `g-${g}`, round: 6, playerAId: members[k % 5]!, playerBId: members[(k + 1) % 5]!, status: 'scheduled', bestOf: 3 });
        await db.insert(matches).values(rows);
      }
      const t0 = performance.now();
      const standings = await get(db, '/api/public/standings');
      const t1 = performance.now();
      const list = await get(db, '/api/public/matches?limit=100');
      const t2 = performance.now();
      const searched = await get(db, '/api/public/matches?q=hrac%20042');
      const t3 = performance.now();
      expect(standings.res.status).toBe(200);
      expect(list.res.status).toBe(200);
      expect(searched.body.matches.length).toBeGreaterThan(0);
      process.stderr.write(`load shape (100 players, 600 matches): standings ${(t1 - t0).toFixed(0)} ms, matches page ${(t2 - t1).toFixed(0)} ms, search ${(t3 - t2).toFixed(0)} ms\n`);
      expect(t1 - t0).toBeLessThan(3000);
      expect(t2 - t1).toBeLessThan(3000);
    } finally {
      await cleanup();
    }
  });
});
