// @vitest-environment node
import { describe, it, expect, afterEach, vi } from 'vitest';
import { sendFinish } from '../tap-send';

// SCO-007 AC1, AC3: the finish goes to the finish route with its request id, its reply is the `finish` of the answer,
// and a refusal says what it says, with the match status of its state when the answer carries one.
const finish = { requestId: 'req-fin-1', seq: 23, version: 4 };
const input = { deviceId: 'device-test-not-real', signal: new AbortController().signal };

function answerWith(status: number, body: unknown, headers: Record<string, string> = {}) {
  const fetchMock = vi.fn(async () => new Response(body === undefined ? null : JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } }));
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

afterEach(() => vi.unstubAllGlobals());

describe('SCO-007 AC3: the finish is sent to the finish route with the request id, seq and version', () => {
  it('SCO-007 AC3: the request goes to /finish with the request id header, the seq and the version the referee sees', async () => {
    const fetchMock = answerWith(200, { finish: { seq: 23, version: 5, status: 'completed', winner: 'A', sets: [2, 0], games: [] } });
    await sendFinish('m1', finish, input);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('/api/referee/matches/m1/finish');
    expect(init.headers).toMatchObject({ 'X-Request-ID': 'req-fin-1' });
    expect(JSON.parse(init.body as string)).toEqual({ version: 4, seq: 23, deviceId: 'device-test-not-real' });
  });

  it('SCO-007 AC3: an applied finish is the reply under `finish`', async () => {
    answerWith(200, { finish: { seq: 23, version: 5, status: 'completed', winner: 'A', sets: [2, 0], games: [{ index: 1, pointsA: 11, pointsB: 9 }] } });
    expect(await sendFinish('m1', finish, input)).toEqual({
      kind: 'applied',
      reply: { seq: 23, version: 5, status: 'completed', winner: 'A', sets: [2, 0], games: [{ index: 1, pointsA: 11, pointsB: 9 }] },
    });
  });

  it('SCO-007 AC3: a refusal carries the match status of its state, so a completed match is seen as stored', async () => {
    answerWith(409, { code: 'INVALID_STATE', match: { id: 'm1', version: 5, status: 'completed', bestOf: 3, live: null, games: [] } });
    expect(await sendFinish('m1', finish, input)).toEqual({ kind: 'refused', code: 'INVALID_STATE', server: null, status: 'completed', games: [] });
  });

  it('SCO-007 AC3: a refusal without a state has no status: nothing proves the result is stored', async () => {
    answerWith(409, { code: 'STALE_VERSION' });
    expect(await sendFinish('m1', finish, input)).toEqual({ kind: 'refused', code: 'STALE_VERSION', server: null });
  });

  it.each([500, 502, 503, 408, 429])('SCO-007 AC3: status %i is no answer, and the same request is sent again', async (status) => {
    answerWith(status, { code: 'SERVER_BUSY' });
    expect(await sendFinish('m1', finish, input)).toEqual({ kind: 'no-answer', retryAfterMs: null });
  });

  it('SCO-007 AC3: a 409 without a readable code is no answer, not a refusal', async () => {
    answerWith(409, undefined);
    expect(await sendFinish('m1', finish, input)).toEqual({ kind: 'no-answer', retryAfterMs: null });
  });

  it('SCO-007 AC3: 401 and 404 are the session and the match not found', async () => {
    answerWith(401, { code: 'UNAUTHORIZED' });
    expect(await sendFinish('m1', finish, input)).toEqual({ kind: 'refused', code: 'SESSION', server: null });
    answerWith(404, { code: 'NOT_FOUND' });
    expect(await sendFinish('m1', finish, input)).toEqual({ kind: 'refused', code: 'NOT_FOUND', server: null });
  });
});
