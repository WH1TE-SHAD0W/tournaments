import { describe, expect, it } from 'vitest';
import { signIn } from '../../playoffs/helpers.test-util.js';
import { exportMatchesCsv } from '../../admin/service.js';
import { listRefereeMatches } from '../../scoring/service.js';
import { listOpenFlags } from '../../issue-flags/service.js';
import { issueFlags } from '../../scoring/schema.js';
import { divisions } from '../../divisions/schema.js';
import { groups, groupMemberships } from '../../divisions/group-schema.js';
import { players } from '../../registration/schema.js';
import { hashPersonalToken } from '../../registration/service.js';
import { matches } from '../../scoring/schema.js';
import type { Db } from '../../../lib/db.js';
import { withApp } from './nickname-fixture.js';

/**
 * DIV-015 item 8 (#1672): an SSTZ category is named "SSTZ · …" and listed after the normal ones wherever both pools are
 * listed. The fixture's normal "Muži" gets an SSTZ "Muži" beside it: the same name and ages, told apart by the pool only.
 * Synthetic Slovak names (docs/05-slovak.md).
 */
const SSTZ = 'SSTZ · Muži';
const TOKEN = 'test-token-not-real-1672';
const IDS = { a: '00000000-0000-4000-8000-000000001672', b: '00000000-0000-4000-8000-000000001673', match: '00000000-0000-4000-8000-0000000016a1' };

async function addSstz(db: Db) {
  await db.insert(divisions).values({ id: 'd-sstz', tournamentId: 'current', name: 'Muži', pool: 'sstz', stage: 'group_stage' });
  const person = (id: string, name: string) => ({ id, name, tournamentId: 'current', divisionId: 'd-sstz', age: 30, sex: 'M', memberState: 'sstz' as const, finalPlacing: null });
  await db.insert(players).values([{ ...person(IDS.a, 'Jozef Horváth'), personalTokenHash: hashPersonalToken(TOKEN) }, { ...person(IDS.b, 'Tomáš Blaho'), personalTokenHash: 'test-hash-not-real-1673' }]);
  await db.insert(groups).values({ id: 'g-sstz', divisionId: 'd-sstz', name: 'Skupina A', locked: true });
  await db.insert(groupMemberships).values([IDS.a, IDS.b].map((playerId, i) => ({ id: `gm-s${i}`, groupId: 'g-sstz', playerId, position: i + 1 })));
  await db.insert(matches).values({ id: IDS.match, divisionId: 'd-sstz', groupId: 'g-sstz', round: 1, bestOf: 3, playerAId: IDS.a, playerBId: IDS.b, status: 'called', tableId: 't1', queuePosition: 2 });
}

type Named = { divisions: Array<{ name: string }> };

describe('DIV-015 AC8: SSTZ categories are named and ordered on every list of both pools', () => {
  it('DIV-015 AC8, DSH-004 AC7, DSH-006 AC5, DSH-007 AC17, DSH-017 AC6: the public answers, with no player state', () => withApp(async ({ db, get }) => {
    await addSstz(db);
    for (const url of ['/api/public/tournament', '/api/public/standings', '/api/public/bracket']) {
      const text = await (await get(url)).text();
      expect((JSON.parse(text) as Named).divisions.map((d) => d.name), url).toEqual(['Muži', SSTZ]);
      expect(text, url).not.toMatch(/memberState|member_state|"pool"/);
    }
    const list = await (await get('/api/public/matches')).text();
    const names = (JSON.parse(list) as { matches: Array<{ divisionName: string }> }).matches.map((m) => m.divisionName);
    expect(names).toEqual(['Muži', 'Muži', 'Muži', SSTZ]);
    const page = await (await get(`/api/player?token=${TOKEN}`)).text();
    expect((JSON.parse(page) as { division: { name: string } }).division.name).toBe(SSTZ);
    for (const text of [list, page]) expect(text).not.toMatch(/memberState|member_state|"pool"/);
  }));

  it('DIV-015 AC8: the referee\'s list, the control room\'s groups and the reported problems', () => withApp(async ({ db, get }) => {
    await addSstz(db);
    const referee = await listRefereeMatches(db);
    expect(referee.tables[0]!.matches.find((m) => m.id === IDS.match)?.divisionName).toBe(SSTZ);
    const cookie = await signIn(db, 'admin-1672@example.test', 'platform_admin');
    const board = (await (await get('/api/admin/tables/board', cookie)).json()) as { tables: Array<{ groups: Array<{ divisionName: string }> }> };
    expect(board.tables[0]!.groups.map((g) => g.divisionName)).toEqual(['Muži', SSTZ]);
    await db.insert(issueFlags).values({ id: '00000000-0000-4000-8000-0000000016f1', matchId: IDS.match, tableId: 't1', kind: 'dispute', refereeName: 'Peter Novák' });
    expect((await listOpenFlags(db))[0]!.match?.divisionName).toBe(SSTZ);
  }));

  it('DIV-015 AC8, ADM-007 AC6, ADM-008 AC5: the matches export, the results file and the diplomas name the pool', () => withApp(async ({ db, get }) => {
    await addSstz(db);
    const rows = (await exportMatchesCsv(db)).trim().split('\n').slice(1);
    expect(rows.map((r) => r.includes(SSTZ))).toEqual([false, false, false, true]);
    await db.update(divisions).set({ pool: 'sstz' });
    const cookie = await signIn(db, 'admin-1672@example.test', 'platform_admin');
    for (const file of ['placings.csv', 'results.pdf', 'diplomas.pdf']) {
      const res = await get(`/api/admin/export/divisions/d1/${file}`, cookie);
      expect(res.status, file).toBe(200);
      expect(res.headers.get('content-disposition'), file).toContain('sstz-muzi');
      if (file === 'placings.csv') expect(await res.text()).toContain(SSTZ);
    }
  }, { stage: 'completed' }));
});
