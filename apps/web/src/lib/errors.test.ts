import { describe, expect, it } from 'vitest';
import { ERROR_CODES } from '../../../server/src/lib/errors';
import errorsSk from '../locales/sk/errors.json';
import i18n, { translateErrorCode } from './i18n';

describe('I18N-001 AC3: server error code translations', () => {
  it('I18N-001 AC3: every server error code has a Slovak translation in locales/sk/errors.json', () => {
    const serverCodes = Object.values(ERROR_CODES);
    const translations = errorsSk as Record<string, string>;

    expect(serverCodes.length).toBeGreaterThan(0);
    expect(i18n.hasResourceBundle('sk', 'errors')).toBe(true);

    const missing = serverCodes.filter((code) => {
      const text = translations[code];
      return typeof text !== 'string' || text.trim().length === 0 || text === code;
    });

    expect(missing).toEqual([]);

    for (const code of serverCodes) {
      const translated = translateErrorCode(code);
      expect(translated).toBe(translations[code]);
      expect(translated.trim().length).toBeGreaterThan(0);
      expect(translated).not.toBe(code);
    }
  });

  it('I18N-001 AC3: locales/sk/errors.json has no extra keys outside the server catalogue', () => {
    const serverCodes = new Set<string>(Object.values(ERROR_CODES));
    const extraKeys = Object.keys(errorsSk).filter((key) => !serverCodes.has(key));
    expect(extraKeys).toEqual([]);
  });

  it('I18N-001 AC3: translateErrorCode falls back to INTERNAL_ERROR for unknown or empty codes', () => {
    const fallback = errorsSk.INTERNAL_ERROR;
    expect(translateErrorCode('UNKNOWN_FUTURE_CODE')).toBe(fallback);
    expect(translateErrorCode('')).toBe(fallback);
    expect(translateErrorCode('   ')).toBe(fallback);
  });
});
