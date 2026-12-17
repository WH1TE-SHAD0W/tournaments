// @vitest-environment jsdom
import { afterEach, describe, it, expect, vi } from 'vitest';
import { QueryClient } from '@tanstack/react-query';
import { RpcError } from '@/lib/rpc';
import { adminKey, adminRequest, clearAdminData } from '../admin-api';
import { SESSION_KEY } from '../session';

const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });

describe('ADM-001 AC2: the shared helper for admin requests', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('ADM-001 AC2: cache keys start with "admin", so one removal drops them all', () => {
    expect(adminKey('tournament')).toEqual(['admin', 'tournament']);
    expect(adminKey()).toEqual(['admin']);
    const qc = new QueryClient();
    qc.setQueryData(adminKey('players'), [1]);
    qc.setQueryData(adminKey('tournament'), { name: 'x' });
    qc.setQueryData(['public', 'tournament'], { name: 'y' });
    clearAdminData(qc);
    expect(qc.getQueryData(adminKey('players'))).toBeUndefined();
    expect(qc.getQueryData(adminKey('tournament'))).toBeUndefined();
    expect(qc.getQueryData(['public', 'tournament'])).toEqual({ name: 'y' });
  });

  it('ADM-001 AC2: with keepSession the guard\'s own answer stays and everything else goes', () => {
    const qc = new QueryClient();
    qc.setQueryData(SESSION_KEY, 'signed-out');
    qc.setQueryData(adminKey('players'), [1]);
    clearAdminData(qc, { keepSession: true });
    expect(qc.getQueryData(SESSION_KEY)).toBe('signed-out');
    expect(qc.getQueryData(adminKey('players'))).toBeUndefined();
  });

  it('ADM-001 AC2: a 401 is reported to the guard only when get-session also says nobody is signed in', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => reply(200, null)));
    const qc = new QueryClient();
    qc.setQueryData(SESSION_KEY, 'signed-in');
    await expect(adminRequest(qc, async () => Promise.reject(new RpcError(401, 'UNAUTHORIZED')))).rejects.toBeInstanceOf(RpcError);
    expect(qc.getQueryData(SESSION_KEY)).toBe('signed-out');
  });

  it('ADM-001 AC2: a 401 while get-session still shows a session, or cannot be asked, does not sign the admin out', async () => {
    const qc = new QueryClient();
    qc.setQueryData(SESSION_KEY, 'signed-in');
    vi.stubGlobal('fetch', vi.fn(async () => reply(200, { session: { id: 's' }, user: { id: 'u' } })));
    await expect(adminRequest(qc, async () => Promise.reject(new RpcError(401, 'UNAUTHORIZED')))).rejects.toBeInstanceOf(RpcError);
    expect(qc.getQueryData(SESSION_KEY)).toBe('signed-in');
    vi.stubGlobal('fetch', vi.fn(async () => reply(502, 'bad gateway')));
    await expect(adminRequest(qc, async () => Promise.reject(new RpcError(401, 'UNAUTHORIZED')))).rejects.toBeInstanceOf(RpcError);
    expect(qc.getQueryData(SESSION_KEY)).toBe('signed-in');
  });

  it('ADM-001 AC2: other errors and answers pass through and do not ask get-session', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const qc = new QueryClient();
    qc.setQueryData(SESSION_KEY, 'signed-in');
    await expect(adminRequest(qc, async () => Promise.reject(new RpcError(500, 'INTERNAL_ERROR')))).rejects.toBeInstanceOf(RpcError);
    expect(await adminRequest(qc, async () => 'ok')).toBe('ok');
    expect(qc.getQueryData(SESSION_KEY)).toBe('signed-in');
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
