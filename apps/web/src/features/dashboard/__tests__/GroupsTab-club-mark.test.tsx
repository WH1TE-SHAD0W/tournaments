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
