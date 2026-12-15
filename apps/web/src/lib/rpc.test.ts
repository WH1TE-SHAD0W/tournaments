import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createTypedApiClient, RpcError } from './rpc';
import { ERROR_CODES } from '@tournaments/server/lib/errors';

describe('PLT-001 Typed RPC Client', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('PLT-001 AC2: generates a request ID for mutations and reuses it on retry', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ success: true }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    );
    vi.stubGlobal('fetch', fetchMock);

    let idCounter = 0;
    const generateRequestId = () => `req-uuid-${++idCounter}`;

    const wrapper = createTypedApiClient('http://localhost:3000', { generateRequestId });

    const api = wrapper.client.api as unknown as {
      test: { $post: (args: { json: Record<string, unknown> }) => Promise<unknown> };
    };

    // First call (mutation POST)
    await api.test.$post({ json: { foo: 'bar' } });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const firstCallHeaders = fetchMock.mock.calls[0][1].headers as Headers;
    const firstReqId = firstCallHeaders.get('X-Request-ID');
    expect(firstReqId).toBe('req-uuid-1');

    // Second call (retry of the same mutation endpoint) should reuse the same request ID
    await api.test.$post({ json: { foo: 'bar' } });

    expect(fetchMock).toHaveBeenCalledTimes(2);
    const secondCallHeaders = fetchMock.mock.calls[1][1].headers as Headers;
    const secondReqId = secondCallHeaders.get('X-Request-ID');
    expect(secondReqId).toBe('req-uuid-1'); // Reused on retry per PLT-001 AC2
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
});
