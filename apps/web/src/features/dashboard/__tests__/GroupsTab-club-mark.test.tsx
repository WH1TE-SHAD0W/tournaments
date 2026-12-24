// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, screen, within } from '@testing-library/react';
import { GroupsTab } from '../GroupsTab';
import { okJson, renderTab } from './tab-helpers';
import '@/lib/i18n';

const standingsGet = vi.fn();
const tablesGet = vi.fn();

vi.mock('@/lib/api', () => ({
  api: {
    api: {
      public: {
        standings: { $get: (...args: unknown[]) => standingsGet(...args) },
        tables: { $get: (...args: unknown[]) => tablesGet(...args) },
      },
    },
  },
}));

const row = (position: number, playerId: string, name: string, ineligible = false) => ({
  position, tied: false, playerId, name, played: 2, won: 3 - position, lost: position - 1, points: 5 - position,
  setsFor: 4 - position, setsAgainst: position, pointsFor: 60, pointsAgainst: 50, ineligible,
});

beforeEach(() => {
  // Mária Kováčová wins the group but is "mimo postupu" (a club player, ADM-018): Lucia Szabová takes the one spot.
  standingsGet.mockReset().mockResolvedValue(okJson({
    divisions: [{
      id: 'd1', name: 'Ženy', stage: 'group_stage',
      qualifiers: { mode: 'per_group', count: 1, status: 'final', qualified: ['p2'], tied: [] },
      groups: [{
        id: 'g1', name: 'Skupina A', fixtures: [],
        standings: [row(1, 'p1', 'Mária Kováčová', true), row(2, 'p2', 'Lucia Szabová'), row(3, 'p3', 'Zuzana Balážová')],
      }],
    }],
  }));
  tablesGet.mockReset().mockResolvedValue(okJson({ tables: [] }));
});

afterEach(() => cleanup());

describe('DSH-004 AC3: a club player is listed at their place with "mimo postupu"', () => {
  it('DSH-004 AC3: the first-placed club player keeps position 1 with MIMO POSTUPU and no POSTUPUJE; the next player goes through', async () => {
    renderTab(<GroupsTab />);
    const table = await screen.findByRole('table', { name: 'Tabuľka: Ženy, Skupina A' });
    const rows = within(table).getAllByRole('row');
    expect(rows[1]!.textContent).toContain('1Mária Kováčová');
    expect(within(rows[1]!).getByText('MIMO POSTUPU')).toBeTruthy();
    expect(within(rows[1]!).queryByText('POSTUPUJE')).toBeNull();
    expect(within(rows[2]!).getByText('POSTUPUJE')).toBeTruthy();
    expect(within(rows[2]!).queryByText('MIMO POSTUPU')).toBeNull();
    expect(table.textContent).not.toMatch(/klub/i);
  });
});

describe('ADM-019 AC6: the public cut line is drawn under the last eligible qualifier (DSH-004 AC4)', () => {
  /** Two go through per group; Lucia Szabová is ranked 2nd but skipped, so Zuzana Balážová takes her spot. */
  const clubSecond = () => okJson({
    divisions: [{
      id: 'd1', name: 'Ženy', stage: 'group_stage',
      qualifiers: { mode: 'per_group', count: 2, status: 'final', qualified: ['p1', 'p3'], tied: [] },
      groups: [{
        id: 'g1', name: 'Skupina A', fixtures: [],
        standings: [
          row(1, 'p1', 'Mária Kováčová'),
          row(2, 'p2', 'Lucia Szabová', true),
          row(3, 'p3', 'Zuzana Balážová'),
          row(4, 'p4', 'Katarína Molnárová'),
        ],
      }],
    }],
  });

  it('ADM-019 AC6: a club player ranked 2nd leaves the line under the 3rd row and is never marked as going through', async () => {
    standingsGet.mockReset().mockResolvedValue(clubSecond());
    renderTab(<GroupsTab />);
    const table = await screen.findByRole('table', { name: 'Tabuľka: Ženy, Skupina A' });
    const rows = within(table).getAllByRole('row').slice(1);
    expect(rows.map((r) => r.className.includes('standings-cut'))).toEqual([false, false, true, false]);
    expect(within(rows[1]!).getByText('MIMO POSTUPU')).toBeTruthy();
    expect(within(rows[1]!).queryByText('POSTUPUJE')).toBeNull();
    expect(within(rows[2]!).getByText('POSTUPUJE')).toBeTruthy();
  });

  it('DSH-004 AC4: a club player ranked last keeps the line under the 2nd row', async () => {
    standingsGet.mockReset().mockResolvedValue(okJson({
      divisions: [{
        id: 'd1', name: 'Ženy', stage: 'group_stage',
        qualifiers: { mode: 'per_group', count: 2, status: 'final', qualified: ['p1', 'p2'], tied: [] },
        groups: [{
          id: 'g1', name: 'Skupina A', fixtures: [],
          standings: [row(1, 'p1', 'Mária Kováčová'), row(2, 'p2', 'Zuzana Balážová'), row(3, 'p3', 'Lucia Szabová', true)],
        }],
      }],
    }));
    renderTab(<GroupsTab />);
    const table = await screen.findByRole('table', { name: 'Tabuľka: Ženy, Skupina A' });
    const rows = within(table).getAllByRole('row').slice(1);
    expect(rows.map((r) => r.className.includes('standings-cut'))).toEqual([false, true, false]);
  });

  it('BRK-002 AC4: when everyone advances from one group there is no line, also with a club player ranked last', async () => {
    standingsGet.mockReset().mockResolvedValue(okJson({
      divisions: [{
        id: 'd1', name: 'Ženy', stage: 'group_stage',
        qualifiers: { mode: 'per_group', count: 2, everyone: true, status: 'final', qualified: ['p1', 'p2'], tied: [] },
        groups: [{
          id: 'g1', name: 'Skupina A', fixtures: [],
          standings: [row(1, 'p1', 'Mária Kováčová'), row(2, 'p2', 'Zuzana Balážová'), row(3, 'p3', 'Lucia Szabová', true)],
        }],
      }],
    }));
    renderTab(<GroupsTab />);
    const table = await screen.findByRole('table', { name: 'Tabuľka: Ženy, Skupina A' });
    const rows = within(table).getAllByRole('row').slice(1);
    expect(rows.some((r) => r.className.includes('standings-cut'))).toBe(false);
    expect(within(table).getAllByText('POSTUPUJE')).toHaveLength(2);
  });
});
