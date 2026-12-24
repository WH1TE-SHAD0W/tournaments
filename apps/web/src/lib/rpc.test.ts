import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createTypedApiClient, randomRequestId, RpcError, RpcNetworkError } from './rpc';
import { ERROR_CODES } from '@tournaments/server/lib/errors';

describe('PLT-001 Typed RPC Client', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  const okReply = () =>
    new Response(JSON.stringify({ success: true }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  const errReply = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  type PostApi = { test: { $post: (args: { json: Record<string, unknown> }) => Promise<unknown> } };
  const idOf = (fetchMock: ReturnType<typeof vi.fn>, call: number) =>
    (fetchMock.mock.calls[call][1].headers as Headers).get('X-Request-ID');

  it('PLT-001 AC2: every mutation carries a request ID and each new attempt gets a new one', async () => {
    const fetchMock = vi.fn().mockImplementation(async () => okReply());
    vi.stubGlobal('fetch', fetchMock);
    let counter = 0;
    const wrapper = createTypedApiClient('http://localhost:3000', { generateRequestId: () => `req-uuid-${++counter}` });
    const api = wrapper.client.api as unknown as PostApi;

    await api.test.$post({ json: { foo: 'bar' } });
    await api.test.$post({ json: { foo: 'bar' } });

    expect(idOf(fetchMock, 0)).toBe('req-uuid-1');
    // The first one was answered: the same content again is a new attempt, not a retry.
    expect(idOf(fetchMock, 1)).toBe('req-uuid-2');
  });

  it('PLT-001 AC2: the same request repeated after no answer arrived (lost connection, 504, 429) reuses its ID', async () => {
    const fetchMock = vi
      .fn()
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValueOnce(errReply(504, {}))
      .mockResolvedValueOnce(errReply(429, { code: ERROR_CODES.RATE_LIMITED, retryAfter: 5 }))
      .mockResolvedValueOnce(okReply());
    vi.stubGlobal('fetch', fetchMock);
    let counter = 0;
    const wrapper = createTypedApiClient('http://localhost:3000', { generateRequestId: () => `req-uuid-${++counter}` });
    const api = wrapper.client.api as unknown as PostApi;

    await expect(api.test.$post({ json: { foo: 'bar' } })).rejects.toBeInstanceOf(RpcNetworkError);
    await expect(api.test.$post({ json: { foo: 'bar' } })).rejects.toBeInstanceOf(RpcError);
    await expect(api.test.$post({ json: { foo: 'bar' } })).rejects.toBeInstanceOf(RpcError);
    await api.test.$post({ json: { foo: 'bar' } });

    expect([0, 1, 2, 3].map((i) => idOf(fetchMock, i))).toEqual(Array(4).fill('req-uuid-1'));
    expect(wrapper.pendingAttempts()).toBe(0);
  });

  it('PLT-001 AC2: after a refusal, or with other content, the next attempt gets a new ID', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(errReply(400, { code: ERROR_CODES.VALIDATION_ERROR, field: 'age' }))
      .mockResolvedValueOnce(okReply())
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValueOnce(okReply());
    vi.stubGlobal('fetch', fetchMock);
    let counter = 0;
    const wrapper = createTypedApiClient('http://localhost:3000', { generateRequestId: () => `req-uuid-${++counter}` });
    const api = wrapper.client.api as unknown as PostApi;

    await expect(api.test.$post({ json: { age: 3 } })).rejects.toBeInstanceOf(RpcError);
    await api.test.$post({ json: { age: 30 } });
    await expect(api.test.$post({ json: { name: 'Mária Horváthová' } })).rejects.toBeInstanceOf(RpcNetworkError);
    // Another person on the same phone, same address, other content: never the first one's ID.
    await api.test.$post({ json: { name: 'Peter Novák' } });

    expect([0, 1, 2, 3].map((i) => idOf(fetchMock, i))).toEqual(['req-uuid-1', 'req-uuid-2', 'req-uuid-3', 'req-uuid-4']);
  });

  it('PLT-001 AC2: a timeout counts as no answer', async () => {
    const fetchMock = vi.fn().mockImplementation(
      (_url: unknown, init: RequestInit) =>
        new Promise((_resolve, reject) => {
          init.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
        }),
    );
    vi.stubGlobal('fetch', fetchMock);
    const wrapper = createTypedApiClient('http://localhost:3000', { timeoutMs: 10 });
    const api = wrapper.client.api as unknown as PostApi;

    const err = await api.test.$post({ json: { a: 1 } }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(RpcNetworkError);
    expect((err as RpcNetworkError).timedOut).toBe(true);
    expect(wrapper.pendingAttempts()).toBe(1);
  });

  it('PLT-001 AC2: the request ID works where crypto.randomUUID is missing (plain http)', () => {
    vi.stubGlobal('crypto', { getRandomValues: (a: Uint8Array) => a.fill(7) });
    expect(randomRequestId()).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });

  it('PLT-001 AC5: a 429 carries the waiting time from the body or the Retry-After header', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(errReply(429, { code: ERROR_CODES.RATE_LIMITED, retryAfter: 42 }))
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ code: ERROR_CODES.RATE_LIMITED }), {
          status: 429,
          headers: { 'Content-Type': 'application/json', 'Retry-After': '7' },
        }),
      );
    vi.stubGlobal('fetch', fetchMock);
    const api = createTypedApiClient('http://localhost:3000').client.api as unknown as PostApi;

    const first = (await api.test.$post({ json: { a: 1 } }).catch((e: unknown) => e)) as RpcError;
    const second = (await api.test.$post({ json: { a: 2 } }).catch((e: unknown) => e)) as RpcError;
    expect([first.status, first.code, first.retryAfter]).toEqual([429, ERROR_CODES.RATE_LIMITED, 42]);
    expect(second.retryAfter).toBe(7);
  });

  it('PLT-001 AC5: throws typed RpcError with machine-readable error code on non-2xx response', async () => {
    const errorBody = { code: ERROR_CODES.VALIDATION_ERROR, field: 'email' };
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify(errorBody), {
        status: 400,
        headers: { 'Content-Type': 'application/json' },
      })
    );
    vi.stubGlobal('fetch', fetchMock);

    const wrapper = createTypedApiClient('http://localhost:3000');

    const api = wrapper.client.api as unknown as {
      test: { $post: (args: { json: Record<string, unknown> }) => Promise<unknown> };
    };

    let thrownError: unknown;
    try {
      await api.test.$post({ json: {} });
    } catch (err) {
      thrownError = err;
    }

    expect(thrownError).toBeInstanceOf(RpcError);
    const rpcErr = thrownError as RpcError;
    expect(rpcErr.status).toBe(400);
    expect(rpcErr.code).toBe(ERROR_CODES.VALIDATION_ERROR);
    expect(rpcErr.field).toBe('email');
  });

  it('REG-004 AC2: a 409 keeps its reason and the ids of the matches in the way on the error', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(errReply(409, { code: ERROR_CODES.CONFLICT, reason: 'MATCH_CONFLICT', matchIds: ['m1', 'm2'] })));
    const api = createTypedApiClient('http://localhost:3000').client.api as unknown as PostApi;
    const thrown = await api.test.$post({ json: {} }).catch((err: unknown) => err);
    expect(thrown).toBeInstanceOf(RpcError);
    expect(thrown).toMatchObject({ status: 409, code: ERROR_CODES.CONFLICT, reason: 'MATCH_CONFLICT', matchIds: ['m1', 'm2'] });
  });

  it('TAB-004 AC2: a 409 whose reason is an object of codes and ids keeps it as the refusal, without other values', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValueOnce(errReply(409, { code: ERROR_CODES.CONFLICT, reason: { code: 'player_clash', playerId: 'p1', clashingMatchId: 'm9', extra: 3 } })),
    );
    const api = createTypedApiClient('http://localhost:3000').client.api as unknown as PostApi;
    const thrown = (await api.test.$post({ json: {} }).catch((err: unknown) => err)) as RpcError;
    expect(thrown).toBeInstanceOf(RpcError);
    expect(thrown.reason).toBeUndefined();
    expect(thrown.refusal).toEqual({ code: 'player_clash', playerId: 'p1', clashingMatchId: 'm9' });
  });

  it('PLT-001 AC2: a REQUEST_IN_PROGRESS answer keeps the ID for the next attempt, and so does 520', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(errReply(409, { code: ERROR_CODES.REQUEST_IN_PROGRESS }))
      .mockResolvedValueOnce(errReply(520, {}))
      .mockResolvedValueOnce(okReply());
    vi.stubGlobal('fetch', fetchMock);
    let counter = 0;
    const wrapper = createTypedApiClient('http://localhost:3000', { generateRequestId: () => `req-uuid-${++counter}` });
    const api = wrapper.client.api as unknown as PostApi;

    await expect(api.test.$post({ json: { foo: 'bar' } })).rejects.toBeInstanceOf(RpcError);
    await expect(api.test.$post({ json: { foo: 'bar' } })).rejects.toBeInstanceOf(RpcError);
    await api.test.$post({ json: { foo: 'bar' } });

    expect([0, 1, 2].map((i) => idOf(fetchMock, i))).toEqual(Array(3).fill('req-uuid-1'));
    expect(wrapper.pendingAttempts()).toBe(0);
  });

  it('PLT-001 AC2: a 409 CONFLICT without a reason ends the ID, as every other answer does', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(errReply(409, { code: ERROR_CODES.CONFLICT })).mockResolvedValueOnce(okReply());
    vi.stubGlobal('fetch', fetchMock);
    let counter = 0;
    const api = createTypedApiClient('http://localhost:3000', { generateRequestId: () => `req-uuid-${++counter}` }).client.api as unknown as PostApi;
    await expect(api.test.$post({ json: { foo: 'bar' } })).rejects.toBeInstanceOf(RpcError);
    await api.test.$post({ json: { foo: 'bar' } });
    expect([0, 1].map((i) => idOf(fetchMock, i))).toEqual(['req-uuid-1', 'req-uuid-2']);
  });

  it('PLT-006 AC1: a failed call carries the id the server answered with, or the one it sent when none came back (#1540)', async () => {
    const [server, sent] = [randomRequestId(), randomRequestId()];
    const withId = errReply(500, { code: ERROR_CODES.INTERNAL_ERROR });
    withId.headers.set('X-Request-ID', server);
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(withId)
      .mockResolvedValueOnce(errReply(504, {}))
      .mockRejectedValueOnce(new TypeError('Failed to fetch'));
    vi.stubGlobal('fetch', fetchMock);
    const wrapper = createTypedApiClient('http://localhost:3000', { generateRequestId: () => sent });
    const api = wrapper.client.api as unknown as PostApi & { test: { $get: () => Promise<unknown> } };

    await expect(api.test.$get()).rejects.toMatchObject({ status: 500, requestId: server });
    await expect(api.test.$post({ json: { a: 1 } })).rejects.toMatchObject({ status: 504, requestId: sent });
    await expect(api.test.$post({ json: { a: 1 } })).rejects.toMatchObject({ name: 'RpcNetworkError', requestId: sent });
  });
});
