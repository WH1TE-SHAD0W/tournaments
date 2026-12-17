// @vitest-environment jsdom
import { describe, it, expect } from 'vitest';
import i18next from '@/lib/i18n';
import { RpcError, RpcNetworkError } from '@/lib/rpc';
import { MERGE_REASONS, mergeFailureText, mergeOutcomeOf, mergeOutcomeOfError, type MergeFailure } from '../duplicates-model';

// Synthetic names only (docs/05-slovak.md). The Slovak texts are read from the real locale, as the screen reads them.
const t = i18next.getFixedT('sk', 'players');

describe('REG-004 AC2: a merge answer becomes one outcome the screen can state', () => {
  it('REG-004 AC2: a merged answer keeps the kept id and what moved, and never names a removed id', () => {
    expect(mergeOutcomeOf({ kind: 'merged', keptId: 'k1', movedMatches: 2, movedMembership: true })).toEqual({
      kind: 'merged',
      keptId: 'k1',
      movedMatches: 2,
      movedMembership: true,
    });
  });

  it.each(MERGE_REASONS)('REG-004 AC2: a 409 with the reason %s is a refusal with that reason and the matches in the way', (reason) => {
    const outcome = mergeOutcomeOf({ kind: 'answer', status: 409, code: 'CONFLICT', reason, matchCount: 3 });
    expect(outcome).toEqual({ kind: 'refused', reason, matchCount: 3 });
  });

  it('REG-004 AC2: a refusal of a live match reads as the refusal PLAYER_IN_PLAY with its code', () => {
    expect(mergeOutcomeOf({ kind: 'answer', status: 409, code: 'MATCH_ALREADY_LIVE', reason: 'PLAYER_IN_PLAY', matchCount: 1 })).toEqual({
      kind: 'refused',
      reason: 'PLAYER_IN_PLAY',
      matchCount: 1,
    });
  });

  it('REG-004 AC2: a 404 is "gone": one record is already removed, perhaps by a merge done before', () => {
    expect(mergeOutcomeOf({ kind: 'answer', status: 404, code: 'NOT_FOUND', matchCount: 0 })).toEqual({ kind: 'gone' });
  });

  it('REG-004 AC2: a 401 is a session that ended, not a refusal of the merge', () => {
    expect(mergeOutcomeOf({ kind: 'answer', status: 401, code: 'UNAUTHORIZED', matchCount: 0 })).toEqual({ kind: 'session' });
  });

  it('REG-004 AC2: no answer at all is unknown, and so is a gateway failure or a request still running with its id', () => {
    expect(mergeOutcomeOfError(new RpcNetworkError(false))).toEqual({ kind: 'unknown' });
    expect(mergeOutcomeOfError(new RpcNetworkError(true))).toEqual({ kind: 'unknown' });
    expect(mergeOutcomeOf({ kind: 'answer', status: 502, code: 'INTERNAL_ERROR', matchCount: 0 })).toEqual({ kind: 'unknown' });
    expect(mergeOutcomeOf({ kind: 'answer', status: 504, code: 'INTERNAL_ERROR', matchCount: 0 })).toEqual({ kind: 'unknown' });
    expect(mergeOutcomeOf({ kind: 'answer', status: 409, code: 'REQUEST_IN_PROGRESS', matchCount: 0 })).toEqual({ kind: 'unknown' });
    expect(mergeOutcomeOf({ kind: 'answer', status: 530, code: 'INTERNAL_ERROR', matchCount: 0 })).toEqual({ kind: 'unknown' });
  });

  it('REG-004 AC2: a 500 or an unknown error code is a plain failure with its code', () => {
    expect(mergeOutcomeOf({ kind: 'answer', status: 500, code: 'INTERNAL_ERROR', matchCount: 0 })).toEqual({ kind: 'failed', code: 'INTERNAL_ERROR' });
    expect(mergeOutcomeOfError(new RpcError(400, 'VALIDATION_ERROR'))).toEqual({ kind: 'failed', code: 'VALIDATION_ERROR' });
    expect(mergeOutcomeOfError(new Error('boom'))).toEqual({ kind: 'failed', code: 'INTERNAL_ERROR' });
  });
});

describe('REG-004 AC2: every refusal reason has its own Slovak text with the next step', () => {
  it.each(MERGE_REASONS)('REG-004 AC2: the reason %s has its own text, not the generic one', (reason) => {
    const text = mergeFailureText({ kind: 'refused', reason, matchCount: 0 }, t);
    expect(text.length).toBeGreaterThan(40);
    expect(text).not.toBe(t('duplicates.refusal.failed'));
    expect(text).toContain('Záznamy zostávajú');
  });

  it('REG-004 AC2: a refused merge with a match in play names how many matches (plural forms)', () => {
    const one = mergeFailureText({ kind: 'refused', reason: 'PLAYER_IN_PLAY', matchCount: 1 }, t);
    const three = mergeFailureText({ kind: 'refused', reason: 'PLAYER_IN_PLAY', matchCount: 3 }, t);
    const five = mergeFailureText({ kind: 'refused', reason: 'PLAYER_IN_PLAY', matchCount: 5 }, t);
    expect(one).toContain('Zápas v ceste: 1.');
    expect(three).toContain('Zápasy v ceste: 3.');
    expect(five).toContain('Zápasov v ceste: 5.');
  });

  it('REG-004 AC2: the other outcomes name what really happened and do not claim more', () => {
    const cases: MergeFailure[] = [{ kind: 'gone' }, { kind: 'session' }, { kind: 'unknown' }, { kind: 'failed', code: 'INTERNAL_ERROR' }];
    const texts = cases.map((failure) => mergeFailureText(failure, t));
    expect(texts[0]).toContain('pravdepodobne zlúčenie už prebehlo');
    expect(texts[1]).toContain('Prihláste sa znova');
    expect(texts[2]).toContain('nie je isté, či sa zlúčenie uložilo');
    expect(texts[2]).toContain('server ho uloží iba raz');
    expect(texts[3]).toContain('Zlúčenie sa nepodarilo.');
  });
});
