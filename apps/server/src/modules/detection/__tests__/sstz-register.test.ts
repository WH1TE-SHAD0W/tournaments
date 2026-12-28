import { createServer, type IncomingHttpHeaders, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { createLogger } from '../../../lib/logger.js';
import { createSstzRegister, SSTZ_REGISTER_URL } from '../sstz-register.js';
import { emptyHtml, listHtml, sessionPage } from './sstz-pages.test-util.js';

// The adapter against a register on this machine that behaves like the SSTZ's; the real one is never called.
interface Seen {
  method: string;
  url: string;
  headers: IncomingHttpHeaders;
  body: URLSearchParams;
}
const JAN = listHtml([{ name: 'Vlček Ján', number: '900001' }]);
const answer = (content: string) => JSON.stringify({ content, url: '/hraci' });

describe('the adapter for the SSTZ register', () => {
  let server: Server | undefined;
  afterEach(async () => {
    server?.closeAllConnections();
    await new Promise((done) => (server ? server.close(done) : done(null)));
    server = undefined;
  });

  /** `reply` answers the searches; the session page always gives a new token and cookie. */
  async function start(reply: (res: ServerResponse, nth: number) => void = (res) => res.end(answer(JAN)), token = true) {
    const seen: Seen[] = [];
    let pages = 0;
    let searches = 0;
    server = createServer((req, res) => {
      let body = '';
      req.on('data', (chunk) => (body += String(chunk)));
      req.on('end', () => {
        seen.push({ method: req.method!, url: req.url!, headers: req.headers, body: new URLSearchParams(body) });
        if (req.method === 'GET') {
          pages += 1;
          res.setHeader('Set-Cookie', [`system_sstz=s${pages}; path=/; httponly`, 'lang=sk; path=/']);
          res.end(sessionPage(token ? `t${pages}` : null));
        } else reply(res, (searches += 1));
      });
    });
    await new Promise<void>((done) => server!.listen(0, '127.0.0.1', done));
    const lines: string[] = [];
    const turns: number[] = [];
    const register = createSstzRegister({
      logger: createLogger((line) => lines.push(line)),
      url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/hraci`,
      beforeRequest: async () => void turns.push(seen.length),
    });
    return { register, seen, lines, turns };
  }
  const word = { term: 'vlcek', menOnly: false };

  it('DET-003 AC7: the address is fixed in the code', () => {
    expect(SSTZ_REGISTER_URL).toBe('https://www.sstz.sk/hraci');
  });

  it('DET-003 AC2: the session page is loaded once, and its cookie and token serve every search', async () => {
    const { register, seen, turns } = await start();
    expect(await register.search(word)).toMatchObject({ foundCount: 1, people: [{ number: '900001', name: 'Vlček Ján' }] });
    await register.search({ term: 'hruska', menOnly: false });
    expect(seen.map((r) => `${r.method} ${r.url}`)).toEqual(['GET /hraci', 'POST /hraci?onpage=240', 'POST /hraci?onpage=240']);
    for (const search of seen.slice(1)) expect(search.headers).toMatchObject({ cookie: 'system_sstz=s1; lang=sk', 'x-csrf-token': 't1', 'x-requested-with': 'XMLHttpRequest' });
    // DET-003 AC1: each of them, the page included, waited for its own turn.
    expect(turns).toEqual([0, 1, 2]);
  });

  it('DET-003 AC2: a cookie that the register renews with an answer is used from then on', async () => {
    const { register, seen } = await start((res) => res.setHeader('Set-Cookie', 'system_sstz=renewed; path=/').end(answer(JAN)));
    await register.search(word);
    await register.search(word);
    expect(seen[2]!.headers.cookie).toBe('system_sstz=renewed; lang=sk');
  });

  it.each([401, 419])('DET-003 AC2: after %i the session is renewed and the refused search sent once more', async (status) => {
    const { register, seen, lines } = await start((res, nth) => (nth === 1 ? res.writeHead(status).end() : res.end(answer(JAN))));
    expect(await register.search(word)).toMatchObject({ foundCount: 1 });
    expect(seen.map((r) => r.method)).toEqual(['GET', 'POST', 'GET', 'POST']);
    expect(seen[3]!.headers).toMatchObject({ cookie: 'system_sstz=s2; lang=sk', 'x-csrf-token': 't2' });
    expect(seen[3]!.body.get('fulltext')).toBe('vlcek');
    expect(lines).toHaveLength(1);
  });

  it('DET-003 AC2: a second refusal ends the search; the next search starts a new session', async () => {
    const { register, seen } = await start((res) => res.writeHead(419).end());
    await expect(register.search(word)).rejects.toMatchObject({ reason: 'SESSION_EXPIRED' });
    await expect(register.search(word)).rejects.toMatchObject({ reason: 'SESSION_EXPIRED' });
    expect(seen.map((r) => r.method)).toEqual(['GET', 'POST', 'GET', 'POST', 'GET', 'POST', 'GET', 'POST']);
  });

  it('DET-003 AC3, AC5: other failures are passed on and not repeated here', async () => {
    const { register, seen } = await start((res) => res.writeHead(429, { 'Retry-After': '90' }).end());
    await expect(register.search(word)).rejects.toMatchObject({ reason: 'RATE_LIMITED', retryAfterMs: 90_000 });
    expect(seen).toHaveLength(2);
  });

  it('DET-003 AC6: only the searched text and the filter for men are sent, in the body, never in an address', async () => {
    const { register, seen } = await start();
    await register.search({ term: 'vlcek jan', menOnly: false });
    await register.search({ term: 'vlcek jan', menOnly: true });
    const fixed = {
      _request: 'App\\Requests\\Frontend\\SstzPlayersFilterRequest', act: 'itemsubmit', class: 'players', iid: '1', lng: 'default',
      goto: '/hraci', tset: 'default', tname: 'default', itemclickparam: 'filter', fulltext: 'vlcek jan',
    };
    expect(Object.fromEntries(seen[1]!.body)).toEqual(fixed);
    expect(Object.fromEntries(seen[2]!.body)).toEqual({ ...fixed, 'gender[]': '1' });
    for (const { url, headers } of seen) {
      expect(url).toMatch(/^\/hraci(\?onpage=240)?$/);
      expect(JSON.stringify(headers)).not.toMatch(/vlcek|jan/i);
      expect(headers['user-agent']).toMatch(/^Choppa\//);
    }
  });

  it('DET-003 AC2: without a token in the page the search is sent without one', async () => {
    const { register, seen } = await start(undefined, false);
    expect(await register.search(word)).toMatchObject({ foundCount: 1 });
    expect(seen[1]!.headers['x-csrf-token']).toBeUndefined();
  });

  it('DET-005 AC1: an answer without anybody is "nobody found"', async () => {
    const { register, lines } = await start((res) => res.end(answer(emptyHtml('vlcek'))));
    expect(await register.search(word)).toEqual({ foundCount: 0, listedCount: 0, people: [] });
    expect(lines).toEqual([]);
  });

  it('DET-005 AC2, DET-003 AC8: an answer in another shape is FORMAT_CHANGED with one line that holds none of it', async () => {
    const shapes = ['<html>Vlček Ján</html>', '[]', '{"url":"/hraci"}', '{"content":null}', answer(listHtml([{ name: 'Vlček Ján', number: '900001' }], 3))];
    for (const body of shapes) {
      const { register, lines } = await start((res) => res.end(body));
      await expect(register.search(word)).rejects.toMatchObject({ reason: 'FORMAT_CHANGED', message: 'FORMAT_CHANGED' });
      expect(lines).toHaveLength(1);
      expect(JSON.parse(lines[0]!)).toMatchObject({ reason: 'FORMAT_CHANGED', status: 200, size: Buffer.byteLength(body) });
      expect(lines[0]).not.toMatch(/vl[cč]ek|900001/i);
      server!.closeAllConnections();
      await new Promise((done) => server!.close(done));
      server = undefined;
    }
  });
});
