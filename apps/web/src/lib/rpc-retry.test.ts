import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createTypedApiClient, RpcNetworkError } from './rpc';

type PostApi = { test: { $post: (args: { json?: Record<string, unknown>; form?: Record<string, string> }) => Promise<Response> } };
const idOf = (fetchMock: ReturnType<typeof vi.fn>, call: number) =>
  (fetchMock.mock.calls[call][1].headers as Headers).get('X-Request-ID');
const okReply = () => new Response(JSON.stringify({ ok: true }), { status: 201, headers: { 'Content-Type': 'application/json' } });

describe('REG-002 AC4: one person must not become two after a lost answer', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('REG-002 AC4: a retry with a new Turnstile token is still the same request and keeps its id', async () => {
    const fetchMock = vi.fn().mockRejectedValueOnce(new TypeError('Failed to fetch')).mockResolvedValueOnce(okReply());
    vi.stubGlobal('fetch', fetchMock);
    let counter = 0;
    const api = createTypedApiClient('http://localhost:3000', { generateRequestId: () => `req-uuid-${++counter}` }).client.api as unknown as PostApi;

    await expect(api.test.$post({ json: { name: 'Jakub Kováč', cfTurnstileToken: 'first-token-not-real' } })).rejects.toBeInstanceOf(RpcNetworkError);
    await api.test.$post({ json: { name: 'Jakub Kováč', cfTurnstileToken: 'second-token-not-real' } });
    expect(idOf(fetchMock, 0)).toBe('req-uuid-1');
    expect(idOf(fetchMock, 1)).toBe('req-uuid-1');
  });

  it('REG-002 AC4: a different person with the same token is a different request and gets a new id', async () => {
    const fetchMock = vi.fn().mockRejectedValueOnce(new TypeError('Failed to fetch')).mockResolvedValueOnce(okReply());
    vi.stubGlobal('fetch', fetchMock);
    let counter = 0;
    const api = createTypedApiClient('http://localhost:3000', { generateRequestId: () => `req-uuid-${++counter}` }).client.api as unknown as PostApi;

    await expect(api.test.$post({ json: { name: 'Jakub Kováč', cfTurnstileToken: 'token-not-real' } })).rejects.toBeInstanceOf(RpcNetworkError);
    await api.test.$post({ json: { name: 'Mária Horváthová', cfTurnstileToken: 'token-not-real' } });
    expect(idOf(fetchMock, 1)).toBe('req-uuid-2');
  });

  it('REG-002 AC4: if the answer is cut off while its body is read, the id is kept for the retry', async () => {
    const cut = new Response(
      new ReadableStream({
        start(controller) {
          controller.error(new TypeError('network error'));
        },
      }),
      { status: 201 },
    );
    const fetchMock = vi.fn().mockResolvedValueOnce(cut).mockResolvedValueOnce(okReply());
    vi.stubGlobal('fetch', fetchMock);
    let counter = 0;
    const wrapper = createTypedApiClient('http://localhost:3000', { generateRequestId: () => `req-uuid-${++counter}` });
    const api = wrapper.client.api as unknown as PostApi;

    await expect(api.test.$post({ json: { name: 'Jakub Kováč' } })).rejects.toBeInstanceOf(RpcNetworkError);
    expect(wrapper.pendingAttempts()).toBe(1);
    await api.test.$post({ json: { name: 'Jakub Kováč' } });
    expect(idOf(fetchMock, 1)).toBe('req-uuid-1');
    expect(wrapper.pendingAttempts()).toBe(0);
  });

  it('REG-002 AC4: a body that is not text gets a new id each time and is not remembered', async () => {
    const fetchMock = vi.fn().mockRejectedValue(new TypeError('Failed to fetch'));
    vi.stubGlobal('fetch', fetchMock);
    let counter = 0;
    const wrapper = createTypedApiClient('http://localhost:3000', { generateRequestId: () => `req-uuid-${++counter}` });
    const api = wrapper.client.api as unknown as PostApi;

    await expect(api.test.$post({ form: { name: 'Jakub Kováč' } })).rejects.toBeInstanceOf(RpcNetworkError);
    await expect(api.test.$post({ form: { name: 'Jakub Kováč' } })).rejects.toBeInstanceOf(RpcNetworkError);
    expect(idOf(fetchMock, 0)).toBe('req-uuid-1');
    expect(idOf(fetchMock, 1)).toBe('req-uuid-2');
    expect(wrapper.pendingAttempts()).toBe(0);
  });
});
