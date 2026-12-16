import { describe, it, expect } from 'vitest';
import { AppError, ERROR_CODES } from '../../../lib/errors.js';
import { resolveInitialPlayerStatus } from '../service.js';

describe('REG-005 AC1, AC2: resolveInitialPlayerStatus', () => {
  it('REG-005 AC2: defaults to active when approvalMode is false', () => {
    expect(
      resolveInitialPlayerStatus({
        source: 'qr',
        approvalMode: false,
        playerCap: null,
        waitlistEnabled: false,
        currentActiveCount: 0,
      }),
    ).toBe('active');
  });

  it('REG-005 AC2: sets pending for public qr registrations when approvalMode is true', () => {
    expect(
      resolveInitialPlayerStatus({
        source: 'qr',
        approvalMode: true,
        playerCap: null,
        waitlistEnabled: false,
        currentActiveCount: 0,
      }),
    ).toBe('pending');
  });

  it('REG-005 AC2: keeps admin hand-added players active even when approvalMode is true', () => {
    expect(
      resolveInitialPlayerStatus({
        source: 'admin',
        approvalMode: true,
        playerCap: null,
        waitlistEnabled: false,
        currentActiveCount: 0,
      }),
    ).toBe('active');
  });

  it('REG-005 AC1, AC2: respects playerCap and waitlistEnabled when cap is reached', () => {
    expect(
      resolveInitialPlayerStatus({
        source: 'qr',
        approvalMode: true,
        playerCap: 5,
        waitlistEnabled: true,
        currentActiveCount: 5,
      }),
    ).toBe('waitlist');

    expect(() =>
      resolveInitialPlayerStatus({
        source: 'qr',
        approvalMode: true,
        playerCap: 5,
        waitlistEnabled: false,
        currentActiveCount: 5,
      }),
    ).toThrowError(AppError);

    try {
      resolveInitialPlayerStatus({
        source: 'qr',
        approvalMode: true,
        playerCap: 5,
        waitlistEnabled: false,
        currentActiveCount: 5,
      });
    } catch (err) {
      expect(err).toBeInstanceOf(AppError);
      expect((err as AppError).code).toBe(ERROR_CODES.REGISTRATION_FULL);
      expect((err as AppError).status).toBe(409);
    }
  });
});
