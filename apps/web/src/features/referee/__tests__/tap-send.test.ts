// @vitest-environment node
import { describe, it, expect, afterEach, vi } from 'vitest';
import { sendTap, sendUndo } from '../tap-send';

// SCO-005 AC4, LIV-003 AC3: which answers say what happened, and which may hide whether the tap was applied.
const tap = { requestId: 'req-1', seq: 11, side: 'A' as const };
const input = { version: 4, deviceId: 'device-test-not-real', signal: new AbortController().signal };

function answerWith(status: number, body: unknown, headers: Record<string, string> = {}) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(body === undefined ? null : JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } })),
  );
}

afterEach(() => vi.unstubAllGlobals());

describe('LIV-003 AC3: no answer, or a gateway answer, is sent again with the same request id', () => {
  it.each([500, 502, 503, 504, 520, 522, 524, 530])('LIV-003 AC3: status %i is no answer', async (status) => {
    answerWith(status, { code: 'INTERNAL_ERROR' });
    expect(await sendTap('m1', tap, input)).toEqual({ kind: 'no-answer', retryAfterMs: null });
  });

  it('LIV-003 AC3: 408 and 429 are no answer, and Retry-After is honoured in ms (clamped to 30 s)', async () => {
    answerWith(429, { code: 'RATE_LIMITED' }, { 'Retry-After': '2' });
    expect(await sendTap('m1', tap, input)).toEqual({ kind: 'no-answer', retryAfterMs: 2000 });
    answerWith(408, undefined);
    expect(await sendTap('m1', tap, input)).toEqual({ kind: 'no-answer', retryAfterMs: null });
    answerWith(503, { code: 'SERVER_BUSY' }, { 'Retry-After': '999' });
    expect(await sendTap('m1', tap, input)).toEqual({ kind: 'no-answer', retryAfterMs: 30000 });
  });

  it('LIV-003 AC3: a 409 without a readable code is no answer', async () => {
    answerWith(409, { unexpected: true });
    expect(await sendTap('m1', tap, input)).toEqual({ kind: 'no-answer', retryAfterMs: null });
  });

  it('LIV-003 AC3: REQUEST_IN_PROGRESS is no answer', async () => {
    answerWith(409, { code: 'REQUEST_IN_PROGRESS' });
    expect(await sendTap('m1', tap, input)).toEqual({ kind: 'no-answer', retryAfterMs: null });
  });

  it('LIV-003 AC3: a connection that fails is no answer', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('network lost'); }));
    expect(await sendTap('m1', tap, input)).toEqual({ kind: 'no-answer', retryAfterMs: null });
  });

  it('LIV-003 AC3: an answer whose body cannot be read is no answer', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('not json', { status: 200 })));
    expect(await sendTap('m1', tap, input)).toEqual({ kind: 'no-answer', retryAfterMs: null });
  });
});

describe('SCO-005 AC4: a readable answer is a result', () => {
  it('LIV-003 AC2: a 409 CONFLICT with the match state gives the server state', async () => {
    answerWith(409, {
      code: 'CONFLICT',
      match: { version: 4, bestOf: 3, live: { currentSet: 1, pointsA: 3, pointsB: 2, lastTapSeq: 10 }, games: [] },
    });
    expect(await sendTap('m1', tap, input)).toMatchObject({ kind: 'refused', code: 'CONFLICT', server: { lastTapSeq: 10, points: [3, 2] } });
  });

  it('LIV-003 AC2: a 409 CONFLICT without the match gives no server state', async () => {
    answerWith(409, { code: 'CONFLICT' });
    expect(await sendTap('m1', tap, input)).toEqual({ kind: 'refused', code: 'CONFLICT', server: null });
  });

  it('SCO-004 AC4: MATCH_LOCKED, STALE_VERSION and INVALID_STATE are refusals; an unknown 409 code is OTHER', async () => {
    answerWith(409, { code: 'MATCH_LOCKED' });
    expect(await sendTap('m1', tap, input)).toMatchObject({ kind: 'refused', code: 'MATCH_LOCKED' });
    answerWith(409, { code: 'STALE_VERSION' });
    expect(await sendTap('m1', tap, input)).toMatchObject({ kind: 'refused', code: 'STALE_VERSION' });
    answerWith(409, { code: 'INVALID_STATE' });
    expect(await sendTap('m1', tap, input)).toMatchObject({ kind: 'refused', code: 'INVALID_STATE' });
    answerWith(409, { code: 'SOMETHING_NEW' });
    expect(await sendTap('m1', tap, input)).toMatchObject({ kind: 'refused', code: 'OTHER' });
  });

  it('SCO-005 AC4: 401 is the session ending, 404 an unknown match, other 4xx a refusal', async () => {
    answerWith(401, { code: 'UNAUTHORIZED' });
    expect(await sendTap('m1', tap, input)).toEqual({ kind: 'refused', code: 'SESSION', server: null });
    answerWith(404, { code: 'NOT_FOUND' });
    expect(await sendTap('m1', tap, input)).toEqual({ kind: 'refused', code: 'NOT_FOUND', server: null });
    answerWith(400, { code: 'VALIDATION_ERROR' });
    expect(await sendTap('m1', tap, input)).toEqual({ kind: 'refused', code: 'OTHER', server: null });
  });

  it('LIV-003 AC1: a 200 with the tap reply is applied', async () => {
    answerWith(200, { tap: { seq: 11, version: 4, currentSet: 1, points: [4, 2], sets: [0, 0], server: 'A', setFinished: false, matchWon: false } });
    expect(await sendTap('m1', tap, input)).toMatchObject({ kind: 'applied', reply: { seq: 11, points: [4, 2] } });
  });
});

// SCO-008 AC1: undo is sent to its own route with the same request id and seq on a repeat, and reads the same answers.
describe('SCO-008 AC1: an undo is one request to /undo with its id, seq and version', () => {
  const undo = { requestId: 'undo-1', seq: 11, version: 4 };
  const undoInput = { deviceId: 'device-test-not-real', signal: new AbortController().signal };

  it('SCO-008 AC1: the request goes to /undo with the id in the header and the seq and version in the body', async () => {
    const fetchSpy = vi.fn(async () => new Response(JSON.stringify({ undo: { seq: 11, version: 4, currentSet: 1, points: [2, 2], sets: [0, 0], server: 'A', reopened: false, setFinished: false, matchWon: false } }), { status: 200, headers: { 'Content-Type': 'application/json' } }));
    vi.stubGlobal('fetch', fetchSpy);
    const outcome = await sendUndo('m1', undo, undoInput);
    const [url, init] = fetchSpy.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('/api/referee/matches/m1/undo');
    expect((init.headers as Record<string, string>)['X-Request-ID']).toBe('undo-1');
    expect(JSON.parse(String(init.body))).toEqual({ version: 4, seq: 11, deviceId: 'device-test-not-real' });
    expect(outcome).toMatchObject({ kind: 'applied', reply: { seq: 11, version: 4, points: [2, 2], reopened: false } });
  });

  it('SCO-008 AC1: a 200 without the undo reply is no answer, so the same request is sent again', async () => {
    answerWith(200, { tap: { seq: 11 } });
    expect(await sendUndo('m1', undo, undoInput)).toEqual({ kind: 'no-answer', retryAfterMs: null });
  });

  it('SCO-008 AC1: NOTHING_TO_UNDO, ORDER_UNKNOWN and STALE_VERSION are readable refusals that carry the match', async () => {
    const match = { version: 4, bestOf: 3, live: { currentSet: 1, pointsA: 0, pointsB: 0, lastTapSeq: 10 }, games: [] };
    answerWith(409, { code: 'NOTHING_TO_UNDO', match });
    expect(await sendUndo('m1', undo, undoInput)).toMatchObject({ kind: 'refused', code: 'NOTHING_TO_UNDO', server: { lastTapSeq: 10, points: [0, 0] } });
    answerWith(409, { code: 'ORDER_UNKNOWN', match });
    expect(await sendUndo('m1', undo, undoInput)).toMatchObject({ kind: 'refused', code: 'ORDER_UNKNOWN' });
    answerWith(409, { code: 'STALE_VERSION', match });
    expect(await sendUndo('m1', undo, undoInput)).toMatchObject({ kind: 'refused', code: 'STALE_VERSION' });
  });

  it('SCO-008 AC1: a 5xx or 429 on an undo is no answer, and 401 and 404 are the session and the match ending', async () => {
    answerWith(503, { code: 'SERVER_BUSY' }, { 'Retry-After': '1' });
    expect(await sendUndo('m1', undo, undoInput)).toEqual({ kind: 'no-answer', retryAfterMs: 1000 });
    answerWith(429, {});
    expect(await sendUndo('m1', undo, undoInput)).toMatchObject({ kind: 'no-answer' });
    answerWith(401, { code: 'UNAUTHORIZED' });
    expect(await sendUndo('m1', undo, undoInput)).toEqual({ kind: 'refused', code: 'SESSION', server: null });
    answerWith(404, { code: 'NOT_FOUND' });
    expect(await sendUndo('m1', undo, undoInput)).toEqual({ kind: 'refused', code: 'NOT_FOUND', server: null });
  });

  it('LIV-003 AC3: a connection that fails is no answer for an undo too', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('network'); }));
    expect(await sendUndo('m1', undo, undoInput)).toEqual({ kind: 'no-answer', retryAfterMs: null });
  });
});
