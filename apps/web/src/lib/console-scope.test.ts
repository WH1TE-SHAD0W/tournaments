// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { consoleTournamentId, scopeConsoleUrl } from './console-scope';
import { createTypedApiClient } from './rpc';

describe('ADM-011 items 3 and 8: the chosen tournament comes from the console address only', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    window.history.replaceState(null, '', '/');
  });

  it('ADM-011 AC8: reads the tournament id of /admin/t/<id>/… and nothing else', () => {
    expect(consoleTournamentId('/admin/t/abc123defg/players')).toBe('abc123defg');
    expect(consoleTournamentId('/admin/t/abc123defg')).toBe('abc123defg');
    expect(consoleTournamentId('/admin/t/abc123defg/')).toBe('abc123defg');
    expect(consoleTournamentId('/admin')).toBeNull();
    expect(consoleTournamentId('/admin/new')).toBeNull();
    expect(consoleTournamentId('/admin/accounts')).toBeNull();
    expect(consoleTournamentId('/t/abc123defg/tables')).toBeNull();
  });

  it('ADM-011 AC3: per-tournament admin requests go to the chosen tournament, keeping the query', () => {
    expect(scopeConsoleUrl('/api/admin/players?status=pool', 'abc')).toBe('/api/admin/t/abc/players?status=pool');
    expect(scopeConsoleUrl('/api/admin/tournament', 'abc')).toBe('/api/admin/t/abc/tournament');
    expect(scopeConsoleUrl('/api/admin/divisions/d1/groups', 'abc')).toBe('/api/admin/t/abc/divisions/d1/groups');
    expect(scopeConsoleUrl('http://localhost:3000/api/admin/audit?page=2', 'abc')).toBe('http://localhost:3000/api/admin/t/abc/audit?page=2');
  });

  it('ADM-011 AC3: the tournament list, accounts, already scoped, public and auth requests are never rewritten', () => {
    for (const url of ['/api/admin/tournaments', '/api/admin/tournaments/abc/archive', '/api/admin/accounts/pending', '/api/admin/system/export', '/api/admin/t/xyz/players', '/api/public/tournament', '/api/auth/get-session']) {
      expect(scopeConsoleUrl(url, 'abc')).toBe(url);
    }
    expect(scopeConsoleUrl('/api/admin/players', null)).toBe('/api/admin/players');
  });

  it('ADM-011 AC3: the typed client sends a screen\'s admin request to the tournament of the open console address', async () => {
    const fetchMock = vi.fn().mockImplementation(async () => new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } }));
    vi.stubGlobal('fetch', fetchMock);
    const { client } = createTypedApiClient('');

    window.history.replaceState(null, '', '/admin/t/turnaj0001/players');
    await client.api.admin.players.$get({ query: {} });
    await client.api.admin.tournaments.$get();
    window.history.replaceState(null, '', '/admin');
    await client.api.admin.players.$get({ query: {} });

    expect(fetchMock.mock.calls.map((c) => String(c[0]))).toEqual(['/api/admin/t/turnaj0001/players', '/api/admin/tournaments', '/api/admin/players']);
  });
});
