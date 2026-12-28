import { createServer, type RequestListener, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { createLogger } from '../../../lib/logger.js';
import { createRegisterHttp, REGISTER_MAX_BYTES, REGISTER_USER_AGENT, retryAfterMs, type RegisterHttpOptions } from '../register-http.js';

// DET-003: how one request to the register behaves, against a server on this machine. Synthetic answers only.
const NOW = Date.parse('2026-12-28T10:00:00Z');

describe('a request to the register', () => {
  const servers: Server[] = [];
  afterEach(async () => {
    await Promise.all(servers.splice(0).map((s) => new Promise((done) => { s.closeAllConnections(); s.close(done); })));
  });

  async function start(handler: RequestListener, options: Partial<RegisterHttpOptions> = {}) {
    const server = createServer(handler);
    servers.push(server);
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    const lines: Record<string, unknown>[] = [];
    const http = createRegisterHttp({ logger: createLogger((line) => lines.push(JSON.parse(line) as Record<string, unknown>)), now: () => NOW, ...options });
    return { http, lines, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/hraci` };
  }
  const answer = (status: number, headers: Record<string, string> = {}, body = 'Vlček Ján 1990'): RequestListener => (_req, res) => {
    res.writeHead(status, headers).end(body);
  };
  const post = { method: 'POST', body: 'name=vlcek' } as const;

  it('DET-003 AC5: the app names itself without a person, an address or a browser', async () => {
    let agent: string | undefined;
    const { http, url } = await start((req, res) => { agent = req.headers['user-agent']; res.end('ok'); });
    await http.request(url, { ...post, headers: { 'X-Test': '1' } });
    expect(agent).toBe(REGISTER_USER_AGENT);
    expect(agent).not.toMatch(/Mozilla|Chrome|Safari|@|https?:/);
  });

  it.each([
    [401, 'SESSION_EXPIRED'], [419, 'SESSION_EXPIRED'], [429, 'RATE_LIMITED'], [500, 'UNAVAILABLE'], [503, 'UNAVAILABLE'], [403, 'REFUSED'], [404, 'REFUSED'],
  ])('DET-003 AC8: an answer %i writes one line with the reason %s, the status and the size, and nothing of the answer', async (status, reason) => {
    const { http, lines, url } = await start(answer(status));
    await expect(http.request(url, post)).rejects.toMatchObject({ reason, message: reason });
    expect(lines).toEqual([{ msg: 'register request failed', reason, status, size: Buffer.byteLength('Vlček Ján 1990'), level: 'warn', ts: expect.any(String) as string }]);
    expect(JSON.stringify(lines)).not.toMatch(/vl[cč]ek|1990|hraci|127\.0/i);
  });

  it('DET-003 AC8: a good answer writes no line', async () => {
    const { http, lines, url } = await start(answer(200));
    expect(await http.request(url, post)).toMatchObject({ status: 200, text: 'Vlček Ján 1990', size: 16 });
    expect(lines).toEqual([]);
  });

  it('DET-003 AC3: Retry-After is read as seconds or as a date, on 429 and on 5xx', async () => {
    for (const [status, header, wait] of [[429, '120', 120_000], [503, 'Mon, 28 Dec 2026 10:05:00 GMT', 300_000], [429, '', null]] as const) {
      const { http, url } = await start(answer(status, header ? { 'Retry-After': header } : {}));
      await expect(http.request(url, post)).rejects.toMatchObject({ retryAfterMs: wait });
    }
    expect(retryAfterMs('Mon, 28 Dec 2026 09:00:00 GMT', NOW)).toBe(0);
    for (const unreadable of [null, '-5', 'soon', '1.5', '2026-12-28']) expect(retryAfterMs(unreadable, NOW)).toBeNull();
  });

  it('DET-003 AC7: a redirect is not followed', async () => {
    let followed = false;
    const other = await start((_req, res) => { followed = true; res.end(); });
    const { http, lines, url } = await start(answer(302, { Location: other.url }));
    await expect(http.request(url, { method: 'GET' })).rejects.toMatchObject({ reason: 'REFUSED' });
    expect(followed).toBe(false);
    expect(lines).toMatchObject([{ reason: 'REFUSED', status: 302 }]);
  });

  it('DET-003 AC7: an answer over 2 MB is refused, one of exactly 2 MB is read', async () => {
    const exact = await start(answer(200, {}, 'a'.repeat(REGISTER_MAX_BYTES)));
    expect((await exact.http.request(exact.url, post)).size).toBe(REGISTER_MAX_BYTES);
    const over = await start(answer(200, {}, 'a'.repeat(REGISTER_MAX_BYTES + 1)));
    await expect(over.http.request(over.url, post)).rejects.toMatchObject({ reason: 'FORMAT_CHANGED' });
    expect(over.lines).toMatchObject([{ reason: 'FORMAT_CHANGED', status: 200, size: null }]);
  });

  it('DET-003 AC7: a request ends at the time limit, before the answer starts or in the middle of it', async () => {
    const silent = await start(() => undefined, { timeoutMs: 100 });
    await expect(silent.http.request(silent.url, post)).rejects.toMatchObject({ reason: 'TIMEOUT' });
    const stuck = await start((_req, res) => { res.writeHead(200); res.write('Vl'); }, { timeoutMs: 100 });
    await expect(stuck.http.request(stuck.url, post)).rejects.toMatchObject({ reason: 'TIMEOUT' });
    expect(stuck.lines).toMatchObject([{ reason: 'TIMEOUT', status: 200, size: null }]);
  });

  it('DET-003 AC3, AC5: a refusal keeps its reason and its Retry-After when its body stalls or breaks off', async () => {
    const stalled = await start((_req, res) => { res.writeHead(429, { 'Retry-After': '3600' }); res.write('x'); }, { timeoutMs: 100 });
    await expect(stalled.http.request(stalled.url, post)).rejects.toMatchObject({ reason: 'RATE_LIMITED', retryAfterMs: 3_600_000 });
    expect(stalled.lines).toMatchObject([{ reason: 'RATE_LIMITED', status: 429, size: null }]);
    const broken = await start((req, res) => { res.writeHead(403, { 'Content-Length': '100' }); res.write('x', () => req.socket.destroy()); });
    await expect(broken.http.request(broken.url, post)).rejects.toMatchObject({ reason: 'REFUSED' });
  });

  it('DET-003 AC3: a lost connection is UNAVAILABLE, and the error does not carry the address', async () => {
    const { http, lines, url } = await start((req) => req.socket.destroy());
    const err = await http.request(url, post).catch((e: unknown) => e);
    expect(err).toMatchObject({ reason: 'UNAVAILABLE', message: 'UNAVAILABLE' });
    expect((err as Error).cause).toBeUndefined();
    expect(lines).toMatchObject([{ reason: 'UNAVAILABLE', status: null, size: null }]);
  });

  it('DET-003 AC1: every request waits for its turn first', async () => {
    const order: string[] = [];
    const { http, url } = await start((_req, res) => { order.push('request'); res.end('ok'); }, { beforeRequest: async () => { order.push('turn'); } });
    await http.request(url, { method: 'GET' });
    await http.request(url, post);
    expect(order).toEqual(['turn', 'request', 'turn', 'request']);
  });
});
