import { describe, expect, it } from 'vitest';
import type { AdminDivision } from '../../divisions/divisions-model';
import { phaseStats } from '../../divisions/timeline-model';
import { unplacedPlayers } from '../placement-filter';
import type { AdminPlayer } from '../players-api';

const division = (id: string, stage: AdminDivision['stage'], minAge: number, maxAge: number, sexRule: AdminDivision['sexRule'] = 'any') => ({ id, name: id, stage, minAge, maxAge, sexRule }) as AdminDivision;
const player = (id: string, extra: Partial<AdminPlayer> = {}): AdminPlayer => ({ id, name: id, age: 10, sex: 'M', status: 'active', source: 'qr', divisionId: null, phone: null, email: null, createdAt: null, arrivedAt: '2026-12-29T08:00:00Z', ...extra });

const DIVISIONS = [division('deti', 'started', 0, 17), division('hrajuci', 'group_stage', 0, 17), division('pavuk', 'playoffs', 0, 17), division('muzi', 'pool', 18, 60, 'male')];

describe('ADM-003 AC8: who still needs a category or a group', () => {
  it('ADM-003 AC8: "Bez kategórie" is who the divisions screen counts as Nepriradení', () => {
    const players = [
      player('late'), // the category they fit has started
      player('adult', { age: 30 }), // counted in muzi, though stored nowhere
      player('unstated', { age: 30, sex: 'other' }), // fits no category for one sex
      player('absent', { arrivedAt: null }),
      player('withdrawn', { status: 'withdrawn' }),
      player('playing', { divisionId: 'deti', inGroup: true }),
    ];
    const { noDivision } = unplacedPlayers(DIVISIONS, players);
    expect([...noDivision].sort()).toEqual(['late', 'unstated']);
    expect(phaseStats(DIVISIONS, players.map((p) => ({ ...p, arrived: Boolean(p.arrivedAt) }))).unassigned).toBe(noDivision.size);
  });

  it('DIV-015 AC3, AC6, ADM-003 AC8: an SSTZ player is in no category until one of the SSTZ pool fits them', () => {
    const players = [player('sstz', { age: 30, memberState: 'sstz' }), player('club', { age: 30, memberState: 'club' })];
    expect([...unplacedPlayers(DIVISIONS, players).noDivision]).toEqual(['sstz']);
    const sstzMen = { ...division('sstz-muzi', 'pool', 18, 60), pool: 'sstz' as const };
    expect([...unplacedPlayers([...DIVISIONS, sstzMen], players).noDivision]).toEqual([]);
    // Without a normal category that fits, the SSTZ one does not count for the club player.
    expect([...unplacedPlayers([sstzMen], players).noDivision]).toEqual(['club']);
  });

  it('ADM-003 AC8: "Bez skupiny" is who has no place in a started category, ticked or not', () => {
    const { noGroup } = unplacedPlayers(DIVISIONS, [
      player('stuck', { divisionId: 'deti' }),
      player('unticked', { divisionId: 'hrajuci', arrivedAt: null }),
      player('playing', { divisionId: 'deti', inGroup: true }),
      player('pool', { divisionId: 'muzi', divisionManual: true }),
      player('bracket', { divisionId: 'pavuk' }),
      player('withdrawn', { divisionId: 'deti', status: 'withdrawn' }),
      player('late'),
    ]);
    expect([...noGroup].sort()).toEqual(['stuck', 'unticked']);
  });
});
