// @vitest-environment jsdom
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { advancingSide, noShowLeftMs, noShowMinutes, postMatchOutcome } from '../match-outcome';
import referee from '../../../locales/sk/referee.json';

const fetchMock = vi.fn();

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  vi.unstubAllGlobals();
});

function reply(status: number, body: unknown = null): Response {
  return new Response(body === null ? null : JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

describe('SCO-010 AC1: the side that advances is the other player', () => {
  it('SCO-010 AC1: the player who did not come is A, so B advances, and the reverse', () => {
    expect(advancingSide('A')).toBe('B');
    expect(advancingSide('B')).toBe('A');
  });
});

describe('SCO-011 AC1: the no-show timer runs to the server mark', () => {
  it('SCO-011 AC1: counts down to noShowAt and stops at zero', () => {
    const at = '2026-12-29T10:10:00.000Z';
    const mark = Date.parse(at);
    expect(noShowLeftMs(at, mark - 90_000)).toBe(90_000);
    expect(noShowLeftMs(at, mark)).toBe(0);
    expect(noShowLeftMs(at, mark + 5_000)).toBe(0);
    expect(noShowLeftMs('not a time', mark)).toBe(0);
  });

  it('SCO-011 AC1: the minutes shown are the set length from the call time (10 when unknown)', () => {
    expect(noShowMinutes('2026-12-29T10:00:00.000Z', '2026-12-29T10:07:00.000Z')).toBe(7);
    expect(noShowMinutes(null, '2026-12-29T10:07:00.000Z')).toBe(10);
  });
});

describe('SCO-010 AC1, AC3: one sender for the walkover and the flag', () => {
  it('SCO-010 AC1: an applied answer carries the body; the request id goes in X-Request-ID', async () => {
    fetchMock.mockResolvedValue(reply(200, { walkover: { version: 5, status: 'walkover', winner: 'B', sets: [0, 2] } }));
    const answer = await postMatchOutcome<{ walkover: { version: number } }>('m1', 'walkover', 'req-1', { winner: 'B' });
    expect(answer).toEqual({ kind: 'applied', body: { walkover: { version: 5, status: 'walkover', winner: 'B', sets: [0, 2] } } });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('/api/referee/matches/m1/walkover');
    expect((init as RequestInit).headers).toMatchObject({ 'X-Request-ID': 'req-1' });
  });

  it('SCO-010 AC1: a 500, a 520 and a 429 are no answer, so the same request id is sent again', async () => {
    for (const status of [500, 520, 429]) {
      fetchMock.mockResolvedValueOnce(reply(status, { code: 'SERVER_BUSY' }));
      expect(await postMatchOutcome('m1', 'walkover', 'req-2', {})).toEqual({ kind: 'no-answer' });
    }
  });

  it('SCO-010 AC1: a lost connection is no answer', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    expect(await postMatchOutcome('m1', 'walkover', 'req-3', {})).toEqual({ kind: 'no-answer' });
  });

  it('SCO-010 AC1: a 409 with a stale version is a refusal with its code', async () => {
    fetchMock.mockResolvedValueOnce(reply(409, { code: 'STALE_VERSION' }));
    expect(await postMatchOutcome('m1', 'walkover', 'req-4', {})).toEqual({ kind: 'refused', code: 'STALE_VERSION', status: 409 });
  });

  it('SCO-010 AC1: a 409 CONFLICT from the request-id check is no answer: the reply cannot be read, the same id is sent again', async () => {
    fetchMock.mockResolvedValueOnce(reply(409, { code: 'CONFLICT' }));
    expect(await postMatchOutcome('m1', 'walkover', 'req-7', {})).toEqual({ kind: 'no-answer' });
  });

  it('SCO-010 AC3: a 409 that is not readable is no answer, and a 401 ends the session', async () => {
    fetchMock.mockResolvedValueOnce(reply(409));
    expect(await postMatchOutcome('m1', 'flag', 'req-5', {})).toEqual({ kind: 'no-answer' });
    fetchMock.mockResolvedValueOnce(reply(401, { code: 'UNAUTHORIZED' }));
    expect(await postMatchOutcome('m1', 'flag', 'req-6', {})).toEqual({ kind: 'refused', code: 'SESSION', status: 401 });
  });
});

describe('SCO-011 AC2: the minutes line has its Slovak plural forms (ADR 0008)', () => {
  it('SCO-011 AC2: one, few and other forms exist, and Slovak plural rules pick them for 1, 3 and 10 minutes', () => {
    const forms = referee.no_show as Record<string, string>;
    expect(forms.elapsed_one).toContain('Uplynula {{count}} minúta');
    expect(forms.elapsed_few).toContain('Uplynuli {{count}} minúty');
    expect(forms.elapsed_other).toContain('Uplynulo {{count}} minút');
    const rules = new Intl.PluralRules('sk');
    expect(rules.select(1)).toBe('one');
    expect(rules.select(3)).toBe('few');
    expect(rules.select(10)).toBe('other');
  });
});
