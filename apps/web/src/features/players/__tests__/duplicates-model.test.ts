// @vitest-environment jsdom
import { describe, it, expect } from 'vitest';
import i18next from '@/lib/i18n';
import { RpcError, RpcNetworkError } from '@/lib/rpc';
import { MERGE_REASONS, mergeFailureText, mergeOutcomeOfError, type MergeFailure } from '../duplicates-model';

// Synthetic names only (docs/05-slovak.md). The Slovak texts are read from the real locale, as the screen reads them.
const t = i18next.getFixedT('sk', 'players');

/** A refusal as the client throws it: a 409 with its reason and the ids of the matches in the way. */
const refusal = (reason: string, matchIds: string[] = []) => new RpcError(409, 'CONFLICT', undefined, undefined, { reason, matchIds });

describe('REG-004 AC2: a merge answer becomes one outcome the screen can state', () => {
  it.each(MERGE_REASONS)('REG-004 AC2: a 409 with the reason %s is a refusal with that reason and the matches in the way', (reason) => {
    expect(mergeOutcomeOfError(refusal(reason, ['m1', 'm2', 'm3']))).toEqual({ kind: 'refused', reason, matchCount: 3 });
  });

  it('REG-004 AC2: a refusal of a live match reads as the refusal PLAYER_IN_PLAY with the matches in the way', () => {
    expect(mergeOutcomeOfError(new RpcError(409, 'MATCH_ALREADY_LIVE', undefined, undefined, { reason: 'PLAYER_IN_PLAY', matchIds: ['m1'] }))).toEqual({
      kind: 'refused',
      reason: 'PLAYER_IN_PLAY',
      matchCount: 1,
    });
  });

  it('REG-004 AC2: a 404 is "gone": one record is already removed, perhaps by a merge done before', () => {
    expect(mergeOutcomeOfError(new RpcError(404, 'NOT_FOUND'))).toEqual({ kind: 'gone' });
  });

  it('REG-004 AC2: a 401 is a session that ended, not a refusal of the merge', () => {
    expect(mergeOutcomeOfError(new RpcError(401, 'UNAUTHORIZED'))).toEqual({ kind: 'session' });
  });

  it('REG-004 AC2: no answer at all is unknown, and so is a gateway failure, a request still running, or a 409 without a reason', () => {
    expect(mergeOutcomeOfError(new RpcNetworkError(false))).toEqual({ kind: 'unknown' });
    expect(mergeOutcomeOfError(new RpcNetworkError(true))).toEqual({ kind: 'unknown' });
    expect(mergeOutcomeOfError(new RpcError(502, 'INTERNAL_ERROR'))).toEqual({ kind: 'unknown' });
    expect(mergeOutcomeOfError(new RpcError(503, 'INTERNAL_ERROR'))).toEqual({ kind: 'unknown' });
    expect(mergeOutcomeOfError(new RpcError(504, 'INTERNAL_ERROR'))).toEqual({ kind: 'unknown' });
    expect(mergeOutcomeOfError(new RpcError(429, 'RATE_LIMITED'))).toEqual({ kind: 'unknown' });
    expect(mergeOutcomeOfError(new RpcError(530, 'INTERNAL_ERROR'))).toEqual({ kind: 'unknown' });
    expect(mergeOutcomeOfError(new RpcError(409, 'REQUEST_IN_PROGRESS'))).toEqual({ kind: 'unknown' });
    expect(mergeOutcomeOfError(new RpcError(409, 'CONFLICT'))).toEqual({ kind: 'unknown' });
  });

  it('REG-004 AC2: a 500 or a 400 is a plain failure with its code', () => {
    expect(mergeOutcomeOfError(new RpcError(500, 'INTERNAL_ERROR'))).toEqual({ kind: 'failed', code: 'INTERNAL_ERROR' });
    expect(mergeOutcomeOfError(new RpcError(400, 'VALIDATION_ERROR'))).toEqual({ kind: 'failed', code: 'VALIDATION_ERROR' });
    expect(mergeOutcomeOfError(new Error('boom'))).toEqual({ kind: 'failed', code: 'INTERNAL_ERROR' });
  });
});

describe('REG-004 AC2: every refusal reason has its own Slovak text with the next step', () => {
  it.each(MERGE_REASONS)('REG-004 AC2: the reason %s has its own text, not the generic one', (reason) => {
    const text = mergeFailureText({ kind: 'refused', reason, matchCount: 0 }, t);
    expect(text.length).toBeGreaterThan(40);
    expect(text).not.toBe(t('duplicates.refusal.failed'));
    expect(text).toMatch(/[Zz]áznamy zostávajú/);
  });

  it('REG-004 AC2: a refused merge with a match in play names how many matches (the count is true and plural)', () => {
    const one = mergeFailureText({ kind: 'refused', reason: 'PLAYER_IN_PLAY', matchCount: 1 }, t);
    const three = mergeFailureText({ kind: 'refused', reason: 'PLAYER_IN_PLAY', matchCount: 3 }, t);
    expect(one).toContain('Počet zápasov, ktoré bránia zlúčeniu: 1');
    expect(three).toContain('Počet zápasov, ktoré bránia zlúčeniu: 3');
  });

  it('REG-004 AC2: a count is named only for the reasons where matches are in the way, and only when there are some', () => {
    expect(mergeFailureText({ kind: 'refused', reason: 'BOTH_IN_GROUPS', matchCount: 4 }, t)).not.toMatch(/Počet zápasov/);
    expect(mergeFailureText({ kind: 'refused', reason: 'MATCH_CONFLICT', matchCount: 0 }, t)).not.toMatch(/Počet zápasov/);
    expect(mergeFailureText({ kind: 'refused', reason: 'MATCH_CONFLICT', matchCount: 2 }, t)).toContain('Počet zápasov, ktoré bránia zlúčeniu: 2');
  });

  it('REG-004 AC2: a locked group says that the merge is not possible, not a generic error', () => {
    expect(mergeFailureText({ kind: 'refused', reason: 'BOTH_IN_GROUPS', matchCount: 0 }, t)).toContain('zlúčenie nie je možné');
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
