import { describe, it, expect } from 'vitest';
import i18n from './i18n';

describe('I18N-002 AC1: Slovak Plurals', () => {
  it('I18N-002 AC1: correctly formats match count for 0, 1, 3, 5 matches', () => {
    expect(i18n.t('terms.match_count', { count: 0 })).toBe('0 zápasov');
    expect(i18n.t('terms.match_count', { count: 1 })).toBe('1 zápas');
    expect(i18n.t('terms.match_count', { count: 3 })).toBe('3 zápasy');
    expect(i18n.t('terms.match_count', { count: 5 })).toBe('5 zápasov');
  });
});
