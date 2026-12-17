// @vitest-environment jsdom
import { describe, it, expect } from 'vitest';
import { QueryClient } from '@tanstack/react-query';
import { RpcError } from '@/lib/rpc';
import { adminKey, adminRequest } from '../admin-api';
import { SESSION_KEY } from '../session';

describe('ADM-001 AC2: the shared helper for admin requests', () => {
  it('ADM-001 AC2: cache keys start with "admin", so one removal on sign-out drops them all', () => {
    expect(adminKey('tournament')).toEqual(['admin', 'tournament']);
    expect(adminKey()).toEqual(['admin']);
  });

  it('ADM-001 AC2: a 401 answer is reported to the guard, and the error still reaches the caller', async () => {
    const qc = new QueryClient();
    qc.setQueryData(SESSION_KEY, 'signed-in');
    await expect(adminRequest(qc, async () => Promise.reject(new RpcError(401, 'UNAUTHORIZED')))).rejects.toBeInstanceOf(RpcError);
    expect(qc.getQueryData(SESSION_KEY)).toBe('signed-out');
  });

  it('ADM-001 AC2: other errors and answers pass through and do not end the session', async () => {
    const qc = new QueryClient();
    qc.setQueryData(SESSION_KEY, 'signed-in');
    await expect(adminRequest(qc, async () => Promise.reject(new RpcError(500, 'INTERNAL_ERROR')))).rejects.toBeInstanceOf(RpcError);
    expect(await adminRequest(qc, async () => 'ok')).toBe('ok');
    expect(qc.getQueryData(SESSION_KEY)).toBe('signed-in');
  });
});
