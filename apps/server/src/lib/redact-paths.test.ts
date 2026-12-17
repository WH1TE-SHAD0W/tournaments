import { describe, expect, it } from 'vitest';
import { redact } from './redact.js';

describe('Token paths in logs (PRV-001)', () => {
  it('PRV-001 AC1: a token in the path of a link is masked', () => {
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
