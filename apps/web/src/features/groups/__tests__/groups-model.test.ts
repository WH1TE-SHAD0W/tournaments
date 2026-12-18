import { describe, it, expect } from 'vitest';
import { applyStaged, hasUnevenSizes, keepValid, type StagedChange } from '../groups-model';
import type { BoardGroup } from '../groups-model';

// Synthetic names from docs/05-slovak.md.
const group = (id: string, names: string[]): BoardGroup => ({
  id,
  name: id,
  locked: false,
  pinned: false,
  members: names.map((name, i) => ({ playerId: `${id}-${i}`, name, position: i + 1, pinned: false, preAssigned: false })),
});

describe('DIV-007 AC2: uneven sizes warn but do not block', () => {
  it('DIV-007 AC2: an empty group is left out of the uneven check, as the server leaves it out (relocate.ts)', () => {
    expect(hasUnevenSizes([group('a', ['Peter Novák', 'Jozef Horváth', 'Mária Kováčová']), group('b', ['Martin Tóth', 'Lucia Hudecová', 'Tomáš Blaho', 'Zuzana Balážová']), group('c', [])])).toBe(false);
    expect(hasUnevenSizes([group('a', ['Peter Novák', 'Jozef Horváth']), group('b', ['Martin Tóth', 'Lucia Hudecová', 'Tomáš Blaho'])])).toBe(true);
    expect(hasUnevenSizes([])).toBe(false);
  });
});

describe('DIV-007 AC3: an uncertain change is not applied twice', () => {
  const board = () => [group('a', ['Peter Novák', 'Mária Kováčová']), group('b', ['Ivan Kollár'])];
  const swap: StagedChange = { kind: 'swap', player1Id: 'a-1', name1: 'Mária Kováčová', player2Id: 'b-0', name2: 'Ivan Kollár' };

  it('DIV-007 AC3: applyStaged leaves an uncertain change out of the preview', () => {
    const preview = applyStaged(board(), [{ ...swap, uncertain: true }]);
    expect(preview[0].members.map((m) => m.name)).toEqual(['Peter Novák', 'Mária Kováčová']);
  });

  it('DIV-007 AC3: keepValid keeps an uncertain change even when the board already shows it applied', () => {
    const applied = applyStaged(board(), [swap]);
    expect(keepValid(applied, [{ ...swap, uncertain: true }])).toHaveLength(1);
    expect(keepValid(applied, [swap])).toHaveLength(1);
  });
});
