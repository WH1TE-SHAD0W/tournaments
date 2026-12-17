import { describe, it, expect } from 'vitest';
import { openDivisionCount, refusedOutcome, startMissing, type LifecycleFacts } from '../lifecycle-model';

// ADM-002 item 2: the warnings only come from facts that were read, and never block; a refusal is read as "already done" or "moved on".

const division = (stage: 'pool' | 'started' | 'group_stage' | 'playoffs' | 'completed') => ({ id: stage, name: 'Synthetic', stage, bestOfOverrides: {} });
const table = { id: 't1', tournamentId: 'current', label: 'A', status: 'free', eventSeq: 0 } as never;

const facts = (over: Partial<LifecycleFacts> = {}): LifecycleFacts => ({ tables: [table], refereePinSet: true, divisions: [division('started')], ...over });

describe('ADM-002 AC2: what the start and complete warnings say', () => {
  it('ADM-002 AC2: a start warns about no tables, no referee PIN and no started division, from the facts read', () => {
    expect(startMissing(facts({ tables: [], refereePinSet: false, divisions: [division('pool')] }))).toEqual(['noTables', 'noPin', 'noDivisionStarted']);
  });

  it('ADM-002 AC2: a start with everything in place warns about nothing', () => {
    expect(startMissing(facts())).toEqual([]);
  });

  it('ADM-002 AC2: a fact that was not read is left out, not guessed', () => {
    expect(startMissing(facts({ tables: null, divisions: null, refereePinSet: true }))).toEqual([]);
  });

  it('ADM-002 AC2: a complete counts the divisions that are not completed yet', () => {
    expect(openDivisionCount(facts({ divisions: [division('completed'), division('started'), division('playoffs')] }))).toBe(2);
    expect(openDivisionCount(facts({ divisions: [division('completed')] }))).toBe(0);
  });

  it('ADM-002 AC2: no divisions read means no count, so no warning', () => {
    expect(openDivisionCount(facts({ divisions: null }))).toBeNull();
  });

  it('ADM-002 AC2: a refused change reads as "already done" only when the status is the target, else as "changed"', () => {
    expect(refusedOutcome('start', 'Running')).toBe('alreadyDone');
    expect(refusedOutcome('complete', 'Completed')).toBe('alreadyDone');
    expect(refusedOutcome('start', 'Completed')).toBe('changed');
    expect(refusedOutcome('complete', 'Draft')).toBe('changed');
  });
});
