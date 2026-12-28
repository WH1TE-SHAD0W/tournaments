import { z } from 'zod';
import { createRegisterHttp, type RegisterHttpOptions } from './register-http.js';
import { REGISTER_PAGE_SIZE, RegisterError, type PlayerRegister, type RegisterQuery } from './register.js';
import { parseSstzList, sstzToken } from './sstz-page.js';

/** The register's address: fixed here, never a setting (DET-003 item 7). */
export const SSTZ_REGISTER_URL = 'https://www.sstz.sk/hraci';

const answerSchema = z.object({ content: z.string() });

/** The form of the register's own page. The searched text and the filter for men are the only things that change (item 6). */
function searchForm({ term, menOnly }: RegisterQuery): string {
  const form = new URLSearchParams({
    _request: 'App\\Requests\\Frontend\\SstzPlayersFilterRequest',
    act: 'itemsubmit',
    class: 'players',
    iid: '1',
    lng: 'default',
    goto: '/hraci',
    tset: 'default',
    tname: 'default',
    itemclickparam: 'filter',
    fulltext: term,
  });
  if (menOnly) form.append('gender[]', '1');
  return form.toString();
}

/** Remembers the cookies the register sets, by name; attributes such as the path are not needed for one address. */
function addCookies(jar: Map<string, string>, headers: Headers): void {
  for (const line of headers.getSetCookie()) {
    const pair = /^\s*([\x21-\x7e]+?)=([\x20-\x7e]*?)\s*(?:;|$)/.exec(line);
    if (pair) jar.set(pair[1]!, pair[2]!.trim());
  }
}

/**
 * The public register of the SSTZ (DET-003, #1658). One session serves all searches; its page is loaded at the start and
 * after a `401` or `419`, and the refused search is then sent once more (item 2). Every request, the session's page
 * included, waits for its turn (`beforeRequest`). `url` is for the tests' register only.
 */
export function createSstzRegister(options: RegisterHttpOptions & { url?: string }): PlayerRegister {
  const { url = SSTZ_REGISTER_URL, ...httpOptions } = options;
  const http = createRegisterHttp(httpOptions);
  let session: { cookies: Map<string, string>; token: string | null } | null = null;

  async function startSession() {
    const page = await http.request(url, { method: 'GET' });
    const cookies = new Map<string, string>();
    addCookies(cookies, page.headers);
    return { cookies, token: sstzToken(page.text) };
  }

  async function send(query: RegisterQuery) {
    session ??= await startSession();
    const { cookies, token } = session;
    const response = await http.request(`${url}?onpage=${REGISTER_PAGE_SIZE}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
        'X-Requested-With': 'XMLHttpRequest',
        Referer: url,
        ...(token ? { 'X-CSRF-TOKEN': token } : {}),
        ...(cookies.size > 0 ? { Cookie: [...cookies].map(([name, value]) => `${name}=${value}`).join('; ') } : {}),
      },
      body: searchForm(query),
    });
    addCookies(cookies, response.headers);
    return response;
  }

  /** A session that the register refused is never used again, whichever try it was. */
  async function sendOnce(query: RegisterQuery) {
    try {
      return await send(query);
    } catch (err) {
      if (err instanceof RegisterError && err.reason === 'SESSION_EXPIRED') session = null;
      throw err;
    }
  }

  return {
    async search(query) {
      const response = await sendOnce(query).catch((err: unknown) => {
        if (!(err instanceof RegisterError) || err.reason !== 'SESSION_EXPIRED') throw err;
        return sendOnce(query);
      });
      let body: unknown;
      try {
        body = JSON.parse(response.text);
      } catch {
        throw http.formatChanged(response);
      }
      const parsed = answerSchema.safeParse(body);
      const answer = parsed.success ? parseSstzList(parsed.data.content) : null;
      if (!answer) throw http.formatChanged(response);
      return answer;
    },
  };
}
