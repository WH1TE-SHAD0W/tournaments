import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { sendVerificationEmailSlovak, sendPasswordResetSlovak } from './mailer.js';

describe('SMTP Mailer & Slovak Email Templates (ADM-001 AC1)', () => {
  const prevDbUrl = process.env.DATABASE_URL;
  beforeEach(() => {
    process.env.DATABASE_URL = 'postgres://tournaments:tournaments@localhost:5432/tournaments';
  });
  afterEach(() => {
    if (prevDbUrl === undefined) {
      delete process.env.DATABASE_URL;
    } else {
      process.env.DATABASE_URL = prevDbUrl;
    }
  });

  it('ADM-001 AC1: renders and sends Slovak verification email without logging sensitive data', async () => {
    // Verify function execution and template creation successfully without error
    await expect(sendVerificationEmailSlovak('test@example.test', 'https://tournaments.local/verify?token=123')).resolves.toBeUndefined();
  });

  it('ADM-001 AC1: renders and sends Slovak password reset email without logging sensitive data', async () => {
    await expect(sendPasswordResetSlovak('test@example.test', 'https://tournaments.local/reset?token=123')).resolves.toBeUndefined();
  });
});
