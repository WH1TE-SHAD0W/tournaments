import { describe, expect, it } from 'vitest';
import { redact } from './redact.js';

describe('Token paths in logs (PRV-005)', () => {
  it('PRV-005 AC3: a token in the path of a link is masked', () => {
    for (const path of [
      '/register/confirmation/test-token-not-real',
      '/api/register/confirmation/test-token-not-real',
      '/api/auth/reset-password/test-token-not-real',
      '/p/test-token-not-real',
    ]) {
      expect(redact(path), path).not.toContain('test-token-not-real');
    }
  });
});
