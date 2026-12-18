import { describe, expect, it } from 'vitest';
import { scopeApiUrl, tournamentIdOfPath } from './tournament-path';

describe('DSH-001 item 4: a public page calls its own tournament\'s endpoints (#1030)', () => {
  it('DSH-001 AC4: the tournament id is read from /t/<id>/… and nowhere else', () => {
    expect(tournamentIdOfPath('/t/abc_1-2/tables')).toBe('abc_1-2');
    expect(tournamentIdOfPath('/t/abc')).toBe('abc');
    expect(tournamentIdOfPath('/t/abc?x=1')).toBe('abc');
    expect(tournamentIdOfPath('/tables')).toBeNull();
    expect(tournamentIdOfPath('/admin/setup')).toBeNull();
    expect(tournamentIdOfPath('/turnaje')).toBeNull();
    expect(tournamentIdOfPath('/t/')).toBeNull();
    // An id the server would refuse is no tournament.
    expect(tournamentIdOfPath('/t/%3Cscript%3E/tables')).toBeNull();
    expect(tournamentIdOfPath(`/t/${'a'.repeat(65)}/tables`)).toBeNull();
  });

  it('DSH-001 AC4: public, registration, player and referee requests go to the tournament\'s endpoints', () => {
    expect(scopeApiUrl('/api/public/tables', 't1')).toBe('/api/public/t/t1/tables');
    expect(scopeApiUrl('/api/public/standings?division=d1', 't1')).toBe('/api/public/t/t1/standings?division=d1');
    expect(scopeApiUrl('/api/register?t=k', 't1')).toBe('/api/public/t/t1/register?t=k');
    expect(scopeApiUrl('/api/player?token=x', 't1')).toBe('/api/public/t/t1/player?token=x');
    expect(scopeApiUrl('/api/referee/signin', 't1')).toBe('/api/referee/t/t1/signin');
    expect(scopeApiUrl('/api/referee/matches/m1/tap', 't1')).toBe('/api/referee/t/t1/matches/m1/tap');
    expect(scopeApiUrl('http://localhost:3000/api/public/bracket', 't1')).toBe('http://localhost:3000/api/public/t/t1/bracket');
  });

  it('DSH-001 AC4: the platform list, admin, auth and already scoped addresses are left alone', () => {
    for (const url of ['/api/public/tournaments', '/api/public/tournaments/t2', '/api/admin/players', '/api/auth/get-session', '/api/public/t/t2/tables', '/api/referee/t/t2/matches']) {
      expect(scopeApiUrl(url, 't1')).toBe(url);
    }
    // Outside a tournament's site nothing is rewritten.
    expect(scopeApiUrl('/api/public/tables', null)).toBe('/api/public/tables');
  });
});

describe('SCO-001 item 7: the referee screens of a tournament live under /t/<id>/referee (#1030)', () => {
  it('SCO-001 AC7: a page under /t/<id>/referee signs in, lists and scores against that tournament only', () => {
    expect(tournamentIdOfPath('/t/t1/referee')).toBe('t1');
    expect(tournamentIdOfPath('/t/t1/referee/pin')).toBe('t1');
    expect(tournamentIdOfPath('/t/t1/referee/match/m1')).toBe('t1');
    expect(scopeApiUrl('/api/referee/signin', 't1')).toBe('/api/referee/t/t1/signin');
    expect(scopeApiUrl('/api/referee/matches', 't1')).toBe('/api/referee/t/t1/matches');
    expect(scopeApiUrl('/api/referee/matches/m1/start', 't1')).toBe('/api/referee/t/t1/matches/m1/start');
    // The old root address is no tournament's referee screen.
    expect(tournamentIdOfPath('/referee')).toBeNull();
  });
});
